package com.dsdemo.shell.voice;

import android.Manifest;
import android.content.Context;
import android.util.Base64;
import com.getcapacitor.JSObject;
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
 *  - 采集：AudioRecord 16kHz mono s16le，40ms 一帧，base64 事件 audioFrame 交给 Web
 *  - 播放：AudioTrack 流式播放 Web 下发的 TTS PCM 块，tts_end 后等播放完成再回调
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

    private VoiceAudioEngine engine;
    private final Object engineLock = new Object();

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

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            ensureEngine();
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

    // ---- VoiceAudioEngine.Listener ----

    @Override
    public void onAudioFrame(String base64Pcm, int sampleRate, int seq) {
        JSObject data = new JSObject();
        data.put("pcm", base64Pcm);
        data.put("sampleRate", sampleRate);
        data.put("channels", VoiceAudioEngine.CAPTURE_CHANNELS);
        data.put("seq", seq);
        notifyListeners("audioFrame", data);
    }

    @Override
    public void onPlaybackDrained(String token) {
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
        JSObject data = new JSObject();
        data.put("reason", reason);
        notifyListeners("audioInterruption", data);
    }

    @Override
    public void onError(String message) {
        JSObject data = new JSObject();
        data.put("message", message);
        notifyListeners("error", data);
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (engineLock) {
            if (engine != null) {
                engine.stop();
            }
        }
        VoiceCallService.stop(getContext());
        super.handleOnDestroy();
    }
}
