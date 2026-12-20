package com.dsdemo.shell.voice;

import android.Manifest;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import com.getcapacitor.JSObject;
import java.util.Arrays;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * VoiceCall 原生插件（Android）：
 *  - 权限：RECORD_AUDIO、POST_NOTIFICATIONS
 *  - 外部网关模式：采集 PCM base64 audioFrame 交给 Web；播放 Web 下发的 TTS PCM（保留桌面调试）
 *  - 本机直连模式：VoiceAudioEngine 的 PCM 直接喂给 NativeVoiceSession，
 *    VAD / DeepSeek ASR / LLM / TTS / AudioTrack 播放 / 上下文全部在原生后台线程闭环，
 *    Web UI 只接收 callState / caption / callError 状态与字幕。
 *  - 路由：听筒/扬声器切换、耳机/蓝牙监听
 *  - 后台：麦克风类型前台服务 + partial wake lock
 */
@CapacitorPlugin(
    name = "VoiceCall",
    permissions = {
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
    }
)
public class VoiceCallPlugin extends Plugin implements VoiceAudioEngine.Listener {

    private static final String TAG = "DSVoiceNative";

    private VoiceAudioEngine engine;
    private final Object engineLock = new Object();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    /** 非 null 即处于本机直连模式（即使已经因错误停止，也保留快照供 Web 恢复）。 */
    private volatile NativeVoiceSession nativeSession;
    /** 仅 Debug 构建的自动化测试开关：忽略真实麦克风帧，由 debugInjectAudio 注入 16 kHz PCM。 */
    private volatile boolean syntheticInput = false;

    private final NativeVoiceSession.Callback nativeCallback = new NativeVoiceSession.Callback() {
        @Override
        public void onState(String state) {
            JSObject data = new JSObject();
            data.put("state", state);
            notifyListeners("callState", data);
        }

        @Override
        public void onCaption(String userText, String assistantText) {
            JSObject data = new JSObject();
            data.put("userText", userText == null ? "" : userText);
            data.put("assistantText", assistantText == null ? "" : assistantText);
            notifyListeners("caption", data);
        }

        @Override
        public void onError(final String message, final boolean fatal) {
            JSObject data = new JSObject();
            data.put("message", message == null ? "语音服务异常" : message);
            data.put("fatal", fatal);
            notifyListeners("callError", data);
            if (fatal) mainHandler.post(VoiceCallPlugin.this::cleanupAfterNativeFatal);
        }
    };

    @Override
    public void load() {
        ensureEngine();
    }

    private void ensureEngine() {
        synchronized (engineLock) {
            if (engine == null) {
                engine = new VoiceAudioEngine(getContext(), this);
            }
        }
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(permissionState());
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "microphonePermissionCallback");
            return;
        }
        if (getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
            return;
        }
        call.resolve(permissionState());
    }

    @PermissionCallback
    private void microphonePermissionCallback(PluginCall call) {
        // 通知权限只影响前台服务通知是否可见，不阻塞通话
        if (getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
            return;
        }
        call.resolve(permissionState());
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        call.resolve(permissionState());
    }

    // ---- 外部网关模式（桌面联调）----

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            call.reject("需要麦克风权限才能开始语音通话", "MICROPHONE_PERMISSION_DENIED");
            return;
        }
        ensureEngine();
        try {
            engine.start();
            VoiceCallService.start(getContext());
            call.resolve(currentState(true));
        } catch (RuntimeException error) {
            try {
                engine.stop();
            } catch (RuntimeException ignored) {
            }
            VoiceCallService.stop(getContext());
            call.reject("启动语音通话失败: " + error.getMessage(), "START_FAILED", error);
        }
    }

    // ---- 本机直连模式（内嵌网关编排）----

    @PluginMethod
    public void startEmbedded(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            call.reject("需要麦克风权限才能开始语音通话", "MICROPHONE_PERMISSION_DENIED");
            return;
        }
        ensureEngine();
        NativeVoiceSession previous = nativeSession;
        if (previous != null) {
            previous.stop();
            nativeSession = null;
        }
        try {
            if (engine.isRunning()) engine.stop();
            String apiKey = call.getString("apiKey", "");
            String voice = call.getString("voice", DeepSeekClient.DEFAULT_VOICE);
            boolean mock = Boolean.TRUE.equals(call.getBoolean("mock", false)) || apiKey == null || apiKey.trim().isEmpty();
            String baseUrl = call.getString("baseUrl", DeepSeekClient.DEFAULT_BASE_URL);
            NativeVoiceSession session = new NativeVoiceSession(
                engine,
                nativeCallback,
                apiKey == null ? "" : apiKey,
                voice,
                mock,
                baseUrl
            );
            // 在引擎开始采集前就设置 session，保证原生帧只进入 NativeVoiceSession，不再上报 WebView。
            nativeSession = session;
            engine.start();
            VoiceCallService.start(getContext());
            session.start();
            JSObject result = currentState(true);
            result.put("embedded", true);
            result.put("mock", session.isMock());
            result.put("state", session.getState());
            result.put("voice", session.getVoice());
            call.resolve(result);
            Log.i(TAG, "startEmbedded mock=" + session.isMock() + " voice=" + session.getVoice());
        } catch (RuntimeException error) {
            NativeVoiceSession session = nativeSession;
            nativeSession = null;
            if (session != null) session.stop();
            try {
                engine.stop();
            } catch (RuntimeException ignored) {
            }
            VoiceCallService.stop(getContext());
            call.reject("启动本机语音通话失败: " + error.getMessage(), "START_FAILED", error);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            ensureEngine();
            NativeVoiceSession session = nativeSession;
            nativeSession = null;
            if (session != null) session.stop();
            syntheticInput = false;
            engine.stop();
            VoiceCallService.stop(getContext());
            call.resolve(currentState(false));
        } catch (RuntimeException error) {
            call.reject("结束语音通话失败: " + error.getMessage(), "STOP_FAILED", error);
        }
    }

    @PluginMethod
    public void setCaptureEnabled(PluginCall call) {
        ensureEngine();
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        engine.setCaptureEnabled(enabled);
        call.resolve(currentState(engine.isRunning()));
    }

    @PluginMethod
    public void setMuted(PluginCall call) {
        ensureEngine();
        boolean muted = Boolean.TRUE.equals(call.getBoolean("muted", true));
        engine.setMuted(muted);
        call.resolve(currentState(engine.isRunning()));
    }

    @PluginMethod
    public void setSpeaker(PluginCall call) {
        ensureEngine();
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        engine.setSpeaker(enabled);
        call.resolve(currentState(engine.isRunning()));
    }

    @PluginMethod
    public void setVoice(PluginCall call) {
        ensureEngine();
        NativeVoiceSession session = nativeSession;
        String voice = call.getString("voice", "");
        boolean accepted = session != null && session.setVoice(voice);
        JSObject result = new JSObject();
        result.put("ok", accepted);
        result.put("voice", accepted ? session.getVoice() : voice);
        call.resolve(result);
    }

    @PluginMethod
    public void interrupt(PluginCall call) {
        ensureEngine();
        NativeVoiceSession session = nativeSession;
        if (session != null) session.interrupt();
        JSObject result = new JSObject();
        result.put("ok", true);
        call.resolve(result);
    }

    @PluginMethod
    public void getEmbeddedSnapshot(PluginCall call) {
        ensureEngine();
        NativeVoiceSession session = nativeSession;
        JSObject result = new JSObject();
        if (session == null) {
            result.put("active", false);
            result.put("state", "idle");
            result.put("userText", "");
            result.put("assistantText", "");
            result.put("fatalError", "");
            result.put("muted", engine.isMuted());
            result.put("speaker", engine.isSpeakerOn());
            result.put("output", engine.getOutputRoute());
            result.put("headset", engine.hasHeadset());
        } else {
            result.put("active", session.isActive());
            result.put("state", session.getState());
            result.put("userText", session.getUserText());
            result.put("assistantText", session.getAssistantText());
            result.put("fatalError", session.getFatalError());
            result.put("mock", session.isMock());
            result.put("voice", session.getVoice());
            result.put("muted", engine.isMuted());
            result.put("speaker", engine.isSpeakerOn());
            result.put("output", engine.getOutputRoute());
            result.put("headset", engine.hasHeadset());
        }
        call.resolve(result);
    }

    // ---- Debug 构建自动化测试：向原生 VAD 注入 16 kHz PCM（Release 构建拒绝）----

    private boolean isDebuggable() {
        try {
            return (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        } catch (RuntimeException error) {
            return false;
        }
    }

    @PluginMethod
    public void debugSetSyntheticInput(PluginCall call) {
        if (!isDebuggable()) {
            call.reject("仅调试构建可用", "DEBUG_ONLY");
            return;
        }
        syntheticInput = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        JSObject result = new JSObject();
        result.put("enabled", syntheticInput);
        call.resolve(result);
    }

    @PluginMethod
    public void debugInjectAudio(PluginCall call) {
        if (!isDebuggable()) {
            call.reject("仅调试构建可用", "DEBUG_ONLY");
            return;
        }
        NativeVoiceSession session = nativeSession;
        if (session == null || !session.isActive()) {
            call.reject("没有进行中的本机语音会话", "NOT_RUNNING");
            return;
        }
        String pcmBase64 = call.getString("pcm", "");
        if (pcmBase64 == null || pcmBase64.isEmpty()) {
            call.reject("缺少 pcm 数据", "BAD_AUDIO");
            return;
        }
        try {
            byte[] pcm = Base64.decode(pcmBase64, Base64.DEFAULT);
            int frames = 0;
            for (int offset = 0; offset < pcm.length; offset += 1280) {
                int end = Math.min(pcm.length, offset + 1280);
                session.onAudioFrame(Arrays.copyOfRange(pcm, offset, end));
                frames += 1;
            }
            JSObject result = new JSObject();
            result.put("bytes", pcm.length);
            result.put("frames", frames);
            call.resolve(result);
        } catch (IllegalArgumentException error) {
            call.reject("音频数据非法: " + error.getMessage(), "BAD_AUDIO", error);
        }
    }

    // ---- 外部网关模式播放/控制（本机直连模式由 NativeVoiceSession 在原生层调用引擎）----

    @PluginMethod
    public void play(PluginCall call) {
        ensureEngine();
        if (!engine.isRunning()) {
            call.reject("语音通话尚未开始", "NOT_RUNNING");
            return;
        }
        String pcm = call.getString("pcm");
        if (pcm == null || pcm.isEmpty()) {
            call.reject("缺少 pcm 数据", "BAD_AUDIO");
            return;
        }
        int sampleRate = call.getInt("sampleRate", 24000);
        try {
            byte[] bytes = Base64.decode(pcm, Base64.DEFAULT);
            engine.enqueuePlayback(bytes, sampleRate);
            JSObject result = new JSObject();
            result.put("queued", true);
            call.resolve(result);
        } catch (IllegalArgumentException error) {
            call.reject("音频数据非法: " + error.getMessage(), "BAD_AUDIO", error);
        }
    }

    @PluginMethod
    public void finishPlayback(PluginCall call) {
        ensureEngine();
        engine.finishPlayback(call.getString("token", ""));
        JSObject result = new JSObject();
        result.put("ok", true);
        call.resolve(result);
    }

    @PluginMethod
    public void stopPlayback(PluginCall call) {
        ensureEngine();
        engine.stopPlayback();
        JSObject result = new JSObject();
        result.put("ok", true);
        call.resolve(result);
    }

    @PluginMethod
    public void getState(PluginCall call) {
        ensureEngine();
        call.resolve(currentState(engine.isRunning()));
    }

    private JSObject permissionState() {
        JSObject result = new JSObject();
        result.put("microphone", getPermissionState("microphone").toString());
        result.put("notifications", getPermissionState("notifications").toString());
        return result;
    }

    private JSObject currentState(boolean running) {
        JSObject result = new JSObject();
        result.put("running", running);
        result.put("sampleRate", VoiceAudioEngine.CAPTURE_SAMPLE_RATE);
        result.put("channels", VoiceAudioEngine.CAPTURE_CHANNELS);
        result.put("muted", engine.isMuted());
        result.put("captureEnabled", engine.isCaptureEnabled());
        result.put("speaker", engine.isSpeakerOn());
        result.put("output", engine.getOutputRoute());
        result.put("headset", engine.hasHeadset());
        return result;
    }

    private void cleanupAfterNativeFatal() {
        NativeVoiceSession session = nativeSession;
        // 保留 session 引用与 fatalError，让 WebView 锁屏/挂起后恢复时能通过快照发现并结束通话。
        if (session != null) session.stop();
        try {
            ensureEngine();
            engine.stop();
        } catch (RuntimeException ignored) {
        }
        VoiceCallService.stop(getContext());
        Log.i(TAG, "native fatal cleanup");
    }

    // ---- VoiceAudioEngine.Listener ----

    @Override
    public void onAudioFrame(byte[] pcm, int sampleRate, int seq) {
        NativeVoiceSession session = nativeSession;
        if (session != null) {
            // 本机直连：原生闭环保留全部音频；不向 WebView 发高频 audioFrame 事件。
            if (!syntheticInput) session.onAudioFrame(pcm);
            return;
        }
        JSObject data = new JSObject();
        data.put("pcm", Base64.encodeToString(pcm, Base64.NO_WRAP));
        data.put("sampleRate", sampleRate);
        data.put("channels", VoiceAudioEngine.CAPTURE_CHANNELS);
        data.put("seq", seq);
        notifyListeners("audioFrame", data);
    }

    @Override
    public void onPlaybackDrained(String token) {
        NativeVoiceSession session = nativeSession;
        if (session != null) {
            session.onPlaybackDrained(token);
            return;
        }
        JSObject data = new JSObject();
        data.put("token", token);
        notifyListeners("playbackDrained", data);
    }

    @Override
    public void onRouteChange(String output, boolean speaker, boolean headset) {
        JSObject data = new JSObject();
        data.put("output", output);
        data.put("speaker", speaker);
        data.put("headset", headset);
        notifyListeners("routeChange", data);
    }

    @Override
    public void onInterruption(String reason) {
        NativeVoiceSession session = nativeSession;
        if (session != null) {
            session.onAudioInterruption(reason);
            return;
        }
        JSObject data = new JSObject();
        data.put("reason", reason);
        notifyListeners("audioInterruption", data);
    }

    @Override
    public void onError(String message) {
        NativeVoiceSession session = nativeSession;
        if (session != null) {
            session.onAudioError(message);
            return;
        }
        JSObject data = new JSObject();
        data.put("message", message);
        notifyListeners("error", data);
    }

    @Override
    protected void handleOnDestroy() {
        NativeVoiceSession session = nativeSession;
        nativeSession = null;
        if (session != null) session.stop();
        synchronized (engineLock) {
            if (engine != null) {
                engine.stop();
            }
        }
        VoiceCallService.stop(getContext());
        super.handleOnDestroy();
    }
}
