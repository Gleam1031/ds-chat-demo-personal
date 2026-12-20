package com.dsdemo.shell.voice;

import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import com.dsdemo.shell.voice.DeepSeekClient.TurnHandle;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 内嵌在 Android 进程里的语音会话编排：
 * AudioRecord 帧 → 原生 VAD → DeepSeek ASR → 流式 LLM → 流式 TTS → AudioTrack 播放。
 *
 * 全部状态机、计时与网络都在原生线程/Hander 上运行，不依赖 WebView 定时器；
 * Web UI 只接收 callState / caption / callError 事件并显示。
 */
public final class NativeVoiceSession {

    private static final String TAG = "DSVoiceNative";

    public interface Callback {
        void onState(String state);

        void onCaption(String userText, String assistantText);

        void onError(String message, boolean fatal);
    }

    private static final String SYSTEM_PROMPT =
        "你是一个中文语音助手。回答要口语化、简洁，适合直接朗读；不要使用 Markdown 标记、列表编号或代码块。";
    private static final int MAX_HISTORY = 24;

    private static final String[] MOCK_UTTERANCES = new String[] {
        "你好，请用一句话介绍一下你自己。",
        "今天天气怎么样？",
        "帮我讲一个关于星星的短故事。",
        "一加一等于几？",
        "你可以做什么？",
    };

    private final VoiceAudioEngine engine;
    private final Callback callback;
    private final DeepSeekClient client;
    private final boolean mock;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "ds-voice-native");
        thread.setDaemon(true);
        return thread;
    });

    private final Object vadLock = new Object();
    private final Object turnLock = new Object();
    private final Object captionLock = new Object();
    private final Object historyLock = new Object();
    private final VoiceVad vad = new VoiceVad();
    private final List<DeepSeekClient.Message> history = new ArrayList<>();

    private final AtomicBoolean active = new AtomicBoolean(false);
    private volatile String state = "idle";
    private volatile String currentUser = "";
    private volatile String currentAssistant = "";
    private volatile String fatalError = "";
    private volatile String voice;
    private volatile TurnHandle currentTurn;
    private volatile String activeTurnId;
    private int interruptSeq = 0;
    private int turnCounter = 0;
    private int mockTurnIndex = 0;
    private boolean captionPostPending = false;

    public NativeVoiceSession(
        VoiceAudioEngine engine,
        Callback callback,
        String apiKey,
        String voice,
        boolean mock,
        String baseUrl
    ) {
        this.engine = engine;
        this.callback = callback;
        String key = apiKey == null ? "" : apiKey.trim();
        this.mock = mock || key.isEmpty();
        this.client = this.mock ? null : new DeepSeekClient(key, baseUrl, DeepSeekClient.DEFAULT_MODEL);
        this.voice = normalizeVoice(voice);
    }

    public boolean isActive() {
        return active.get();
    }

    public boolean isMock() {
        return mock;
    }

    public String getState() {
        return state;
    }

    public String getUserText() {
        return currentUser;
    }

    public String getAssistantText() {
        return currentAssistant;
    }

    public String getFatalError() {
        return fatalError;
    }

    public String getVoice() {
        return voice;
    }

    public boolean setVoice(String nextVoice) {
        String normalized = normalizeVoiceOrNull(nextVoice);
        if (normalized == null) return false;
        voice = normalized;
        Log.i(TAG, "voice=" + normalized);
        return true;
    }

    public void start() {
        if (!active.compareAndSet(false, true)) return;
        fatalError = "";
        state = "listening";
        synchronized (vadLock) {
            vad.reset();
        }
        engine.setCaptureEnabled(true);
        emitState("listening");
        Log.i(TAG, "native session started mock=" + mock + " voice=" + voice);
    }

    /** 由插件从采集线程转发；每帧 40 ms / 640 samples。 */
    public void onAudioFrame(byte[] pcm) {
        if (!active.get() || pcm == null || pcm.length < 2) return;
        if (currentTurn != null) return;
        VoiceVad.Result result;
        synchronized (vadLock) {
            if (!active.get() || currentTurn != null) return;
            result = vad.feed(pcm);
        }
        if (result.ended && result.speech != null && result.speech.length >= 2) {
            startTurn(result.speech);
        }
    }

    private void startTurn(byte[] speech) {
        final String turnId;
        final TurnHandle handle = new TurnHandle();
        synchronized (turnLock) {
            if (!active.get() || currentTurn != null) return;
            turnCounter += 1;
            turnId = "native-" + turnCounter;
            currentTurn = handle;
            activeTurnId = turnId;
            interruptSeq += 1;
        }
        engine.setCaptureEnabled(false);
        synchronized (vadLock) {
            vad.reset();
        }
        synchronized (captionLock) {
            currentUser = "";
            currentAssistant = "";
        }
        emitCaption();
        emitState("thinking");
        Log.i(TAG, "turn " + turnId + " speechBytes=" + speech.length);
        try {
            worker.execute(() -> runTurn(turnId, handle, speech));
        } catch (RejectedExecutionException error) {
            failTurn(handle, "语音会话已结束");
        }
    }

    private void runTurn(String turnId, TurnHandle handle, byte[] speech) {
        try {
            String userText;
            if (mock) {
                userText = MOCK_UTTERANCES[mockTurnIndex % MOCK_UTTERANCES.length];
                mockTurnIndex += 1;
                sleepCancellable(handle, 320);
                if (!isCurrent(handle)) return;
            } else {
                userText = client.transcribe(handle, speech);
                if (!isCurrent(handle)) return;
            }
            if (userText == null) userText = "";
            userText = userText.trim();
            if (userText.isEmpty()) {
                failTurn(handle, "没有听清，请再说一次");
                return;
            }
            synchronized (captionLock) {
                currentUser = userText;
            }
            emitCaption();
            Log.i(TAG, "asr ok chars=" + userText.length());

            final StringBuilder reply = new StringBuilder();
            if (mock) {
                String mocked = mockReply(userText);
                for (int i = 0; i < mocked.length(); i += 1) {
                    if (!isCurrent(handle)) return;
                    reply.append(mocked.charAt(i));
                    updateAssistant(reply.toString());
                    sleepCancellable(handle, 22);
                }
            } else {
                List<DeepSeekClient.Message> messages = buildMessages(userText);
                client.streamChat(handle, messages, delta -> {
                    if (!isCurrent(handle)) return;
                    reply.append(delta);
                    updateAssistant(reply.toString());
                });
            }
            if (!isCurrent(handle)) return;
            String replyText = reply.toString().trim();
            if (replyText.isEmpty()) {
                failTurn(handle, "模型没有返回内容");
                return;
            }
            Log.i(TAG, "llm ok chars=" + replyText.length());

            boolean[] speakingStarted = new boolean[] { false };
            if (mock) {
                streamMockTts(handle, replyText, speakingStarted);
            } else {
                client.streamSpeech(handle, replyText, voice, pcm -> {
                    if (!isCurrent(handle)) return;
                    if (!speakingStarted[0]) {
                        speakingStarted[0] = true;
                        emitState("speaking");
                    }
                    engine.enqueuePlayback(pcm, 24000);
                });
            }
            if (!isCurrent(handle)) return;
            appendHistory(userText, replyText);
            engine.finishPlayback(turnId);
            Log.i(TAG, "turn " + turnId + " tts queued, waiting playback drain");
        } catch (IOException error) {
            if (handle.isCancelled() || !isCurrent(handle)) return;
            failTurn(handle, friendlyError(error));
        } catch (RuntimeException error) {
            if (handle.isCancelled() || !isCurrent(handle)) return;
            String message = error.getMessage() == null ? "未知错误" : error.getMessage();
            failTurn(handle, "语音通话发生错误：" + message);
        }
    }

    private List<DeepSeekClient.Message> buildMessages(String userText) {
        List<DeepSeekClient.Message> messages = new ArrayList<>();
        messages.add(new DeepSeekClient.Message("system", SYSTEM_PROMPT));
        synchronized (historyLock) {
            messages.addAll(history);
        }
        messages.add(new DeepSeekClient.Message("user", userText));
        return messages;
    }

    private void appendHistory(String userText, String replyText) {
        synchronized (historyLock) {
            history.add(new DeepSeekClient.Message("user", userText));
            history.add(new DeepSeekClient.Message("assistant", replyText));
            while (history.size() > MAX_HISTORY) history.remove(0);
        }
    }

    private void updateAssistant(String fullText) {
        synchronized (captionLock) {
            currentAssistant = fullText;
        }
        emitCaption();
    }

    private void emitCaption() {
        synchronized (captionLock) {
            if (captionPostPending) return;
            captionPostPending = true;
        }
        mainHandler.post(() -> {
            final String userText;
            final String assistantText;
            synchronized (captionLock) {
                captionPostPending = false;
                userText = currentUser;
                assistantText = currentAssistant;
            }
            if (active.get()) callback.onCaption(userText, assistantText);
        });
    }

    private void emitState(final String nextState) {
        state = nextState;
        mainHandler.post(() -> {
            if (active.get() && nextState.equals(state)) callback.onState(nextState);
        });
    }

    private void emitError(final String message, final boolean fatal) {
        mainHandler.post(() -> {
            if (fatal || active.get()) callback.onError(message, fatal);
        });
    }

    private boolean isCurrent(TurnHandle handle) {
        return active.get() && currentTurn == handle;
    }

    private void sleepCancellable(TurnHandle handle, long millis) throws IOException {
        long end = System.currentTimeMillis() + millis;
        while (System.currentTimeMillis() < end) {
            handle.check();
            long remaining = end - System.currentTimeMillis();
            try {
                Thread.sleep(Math.max(1, Math.min(20, remaining)));
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                throw new IOException("语音请求已取消", error);
            }
        }
        handle.check();
    }

    private void failTurn(TurnHandle handle, String message) {
        if (!isCurrent(handle)) return;
        synchronized (turnLock) {
            if (currentTurn == handle) {
                currentTurn = null;
                activeTurnId = null;
                interruptSeq += 1;
            }
        }
        if (handle != null) handle.cancel();
        engine.stopPlayback();
        synchronized (vadLock) {
            vad.reset();
        }
        if (!active.get()) return;
        engine.setCaptureEnabled(true);
        emitState("listening");
        emitError(message, false);
        Log.w(TAG, "turn failed: " + message);
    }

    /** Web：思考/回答阶段点击左侧打断。 */
    public void interrupt() {
        final TurnHandle handle;
        final String turnId;
        final int seq;
        synchronized (turnLock) {
            if (currentTurn == null) return;
            handle = currentTurn;
            turnId = activeTurnId;
            currentTurn = null;
            activeTurnId = null;
            interruptSeq += 1;
            seq = interruptSeq;
        }
        if (handle != null) handle.cancel();
        engine.stopPlayback();
        synchronized (vadLock) {
            vad.reset();
        }
        if (!active.get()) return;
        engine.setCaptureEnabled(true);
        emitState("interrupted");
        Log.i(TAG, "interrupt " + turnId);
        mainHandler.postDelayed(() -> {
            if (!active.get()) return;
            synchronized (turnLock) {
                if (seq != interruptSeq || currentTurn != null) return;
            }
            if ("interrupted".equals(state)) emitState("listening");
        }, 450);
    }

    public void onPlaybackDrained(String token) {
        if (!active.get()) return;
        synchronized (turnLock) {
            if (activeTurnId == null || token == null || !activeTurnId.equals(token)) return;
            currentTurn = null;
            activeTurnId = null;
            interruptSeq += 1;
        }
        synchronized (vadLock) {
            vad.reset();
        }
        if (!active.get()) return;
        emitState("listening");
        engine.setCaptureEnabled(true);
        Log.i(TAG, "playback drained " + token);
    }

    public void onAudioInterruption(String reason) {
        String suffix = reason == null || reason.isEmpty() ? "interruption" : reason;
        failFatal("系统音频被占用（" + suffix + "），通话已结束");
    }

    public void onAudioError(String message) {
        String suffix = message == null || message.isEmpty() ? "未知错误" : message;
        failFatal("原生音频错误：" + suffix);
    }

    private void failFatal(final String message) {
        if (!active.compareAndSet(true, false)) return;
        TurnHandle handle;
        synchronized (turnLock) {
            handle = currentTurn;
            currentTurn = null;
            activeTurnId = null;
            interruptSeq += 1;
        }
        if (handle != null) handle.cancel();
        engine.setCaptureEnabled(false);
        engine.stopPlayback();
        synchronized (vadLock) {
            vad.reset();
        }
        fatalError = message;
        state = "idle";
        worker.shutdownNow();
        Log.w(TAG, "fatal: " + message);
        mainHandler.post(() -> callback.onError(message, true));
    }

    public void stop() {
        active.set(false);
        TurnHandle handle;
        synchronized (turnLock) {
            handle = currentTurn;
            currentTurn = null;
            activeTurnId = null;
            interruptSeq += 1;
        }
        if (handle != null) handle.cancel();
        mainHandler.removeCallbacksAndMessages(null);
        synchronized (vadLock) {
            vad.reset();
        }
        worker.shutdownNow();
        state = "idle";
    }

    private static String normalizeVoice(String value) {
        String normalized = normalizeVoiceOrNull(value);
        return normalized == null ? DeepSeekClient.DEFAULT_VOICE : normalized;
    }

    private static String normalizeVoiceOrNull(String value) {
        if ("stella".equals(value) || "tide".equals(value)) return value;
        return null;
    }

    private static String friendlyError(IOException error) {
        String message = error.getMessage();
        if (message == null || message.trim().isEmpty()) return "语音服务网络异常，请稍后重试";
        return message;
    }

    // ---- 原生 mock 兜底：与 gateway providers/mock.js 的演示台词和提示音一致 ----

    private static String mockReply(String text) {
        if (text.matches(".*(你好|介绍).*")) {
            return "你好，我是 DeepSeek 语音助手。我可以听你说话、思考并回答，再把回答读给你听。";
        }
        if (text.matches(".*天气.*")) {
            return "我现在还不能联网查询天气，不过可以陪你聊聊今天想做的事。";
        }
        if (text.matches(".*(星星|故事).*")) {
            return "在很远的地方有一颗小星星，它每天晚上都会数一数地球上亮起的灯。有一天，它发现有一盏灯一直为它亮着。那是有人在等它回家。";
        }
        if (text.matches(".*(一加一|1\\+1).*")) return "一加一等于二。";
        return "我听到了：" + text + "。当前语音通话链路工作正常。";
    }

    private void streamMockTts(TurnHandle handle, String text, boolean[] speakingStarted) throws IOException {
        int sampleRate = 24000;
        int durationMs = Math.min(5000, Math.max(900, 500 + text.length() * 55));
        int totalSamples = (int) Math.floor((sampleRate * durationMs) / 1000.0);
        double[] notes = new double[] { 392.0, 523.25, 659.25, 523.25 };
        int chunkSamples = sampleRate / 10;
        for (int start = 0; start < totalSamples; start += chunkSamples) {
            handle.check();
            int count = Math.min(chunkSamples, totalSamples - start);
            byte[] buffer = new byte[count * 2];
            for (int i = 0; i < count; i += 1) {
                int index = start + i;
                double t = index / (double) sampleRate;
                double note = notes[(int) Math.floor(t * 2) % notes.length];
                double envelope = Math.min(
                    1.0,
                    Math.min(
                        (index % (sampleRate * 0.5)) / (sampleRate * 0.02),
                        (totalSamples - index) / (sampleRate * 0.05)
                    )
                );
                double sample = Math.sin(2 * Math.PI * note * t) * 0.22 * Math.max(0.0, envelope);
                int value = (int) Math.round(sample * 32767.0);
                buffer[i * 2] = (byte) (value & 0xff);
                buffer[i * 2 + 1] = (byte) ((value >> 8) & 0xff);
            }
            if (!isCurrent(handle)) return;
            if (!speakingStarted[0]) {
                speakingStarted[0] = true;
                emitState("speaking");
            }
            engine.enqueuePlayback(buffer, sampleRate);
            sleepCancellable(handle, 12);
        }
    }
}
