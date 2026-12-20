package com.dsdemo.shell.voice;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import java.util.Arrays;
import java.util.concurrent.LinkedBlockingQueue;

/**
 * 实时音频引擎：AudioRecord 采集 16kHz mono s16le，AudioTrack 播放 TTS PCM。
 * 不做任何网络/业务逻辑，只通过 Listener 把 PCM 帧/播放完成/路由变化交给 Capacitor 插件。
 */
public class VoiceAudioEngine {

    public interface Listener {
        void onAudioFrame(byte[] pcm, int sampleRate, int seq);

        void onPlaybackDrained(String token);

        void onRouteChange(String output, boolean speaker, boolean headset);

        void onInterruption(String reason);

        void onError(String message);
    }

    public static final int CAPTURE_SAMPLE_RATE = 16000;
    public static final int CAPTURE_CHANNELS = 1;
    private static final int CAPTURE_CHUNK_BYTES = 1280; // 40ms @ 16kHz mono s16le

    private final Context context;
    private final Listener listener;
    private final AudioManager audioManager;

    private final Object captureLock = new Object();
    private final Object playbackLock = new Object();
    private final Object routeLock = new Object();
    private final LinkedBlockingQueue<byte[]> playbackQueue = new LinkedBlockingQueue<>();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private AudioRecord audioRecord;
    private AudioTrack audioTrack;
    private int playbackSampleRate = 0;
    private Thread captureThread;
    private Thread playbackThread;

    private volatile boolean running = false;
    private volatile boolean captureEnabled = true;
    private volatile boolean muted = false;
    private volatile boolean speakerOn = true;
    /** 用户在本通电话中手动选择过扬声器/耳机；为 true 时不再因设备变化自动改道（否则蓝牙连接后自动走耳机）。 */
    private volatile boolean speakerPinned = false;
    private volatile boolean interrupted = false;
    private boolean finishRequested = false;
    private String finishToken = "";
    private long framesWritten = 0;
    private int captureSeq = 0;
    private boolean recordingStarted = false;

    private AudioFocusRequest focusRequest;
    private PowerManager.WakeLock wakeLock;
    private boolean deviceCallbackRegistered = false;

    private final AudioManager.OnAudioFocusChangeListener focusListener = this::handleFocusChange;

    private void handleFocusChange(int focusChange) {
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            interrupted = true;
            listener.onInterruption(focusChange == AudioManager.AUDIOFOCUS_LOSS ? "focusLost" : "focusLostTransient");
        }
    }

    private final AudioDeviceCallback deviceCallback = new AudioDeviceCallback() {
        @Override
        public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
            rerouteAndNotify();
        }

        @Override
        public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
            rerouteAndNotify();
        }
    };

    public VoiceAudioEngine(Context context, Listener listener) {
        this.context = context.getApplicationContext();
        this.listener = listener;
        this.audioManager = (AudioManager) this.context.getSystemService(Context.AUDIO_SERVICE);
    }

    public boolean isRunning() {
        return running;
    }

    public boolean isMuted() {
        return muted;
    }

    public boolean isCaptureEnabled() {
        return captureEnabled;
    }

    public boolean isSpeakerOn() {
        return speakerOn;
    }

    public String getOutputRoute() {
        return computeRoute();
    }

    public boolean hasHeadset() {
        return findHeadsetDevice() != null;
    }

    public synchronized void start() {
        if (running) return;
        try {
            audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
            if (!requestAudioFocus()) {
                audioManager.setMode(AudioManager.MODE_NORMAL);
                throw new IllegalStateException("音频焦点被其他应用占用");
            }
            acquireWakeLock();
            running = true;
            captureEnabled = true;
            muted = false;
            interrupted = false;
            // 有可用的通话耳机（蓝牙 SCO/LE、有线或 USB）时默认走耳机，避免插着耳机却外放；
            // 没有耳机才默认扬声器。用户点右侧圆钮可手动切到扬声器。
            speakerPinned = false;
            speakerOn = !hasCommunicationHeadset();
            captureSeq = 0;
            playbackQueue.clear();
            framesWritten = 0;

            if (!deviceCallbackRegistered) {
                audioManager.registerAudioDeviceCallback(deviceCallback, mainHandler);
                deviceCallbackRegistered = true;
            }
            applyRoute();
            emitRoute();

            captureThread = new Thread(this::captureLoop, "ds-voice-capture");
            captureThread.start();
            playbackThread = new Thread(this::playbackLoop, "ds-voice-playback");
            playbackThread.start();
            // 某些机型在音频设备就绪前设置通信路由会失败，稍后再应用一次
            mainHandler.postDelayed(() -> {
                synchronized (routeLock) {
                    if (running) applyRoute();
                }
                emitRoute();
            }, 400);
        } catch (RuntimeException error) {
            try {
                stop();
            } catch (RuntimeException ignored) {
            }
            throw error;
        }
    }

    public synchronized void stop() {
        boolean wasRunning = running;
        running = false;
        synchronized (captureLock) {
            captureLock.notifyAll();
        }
        synchronized (playbackLock) {
            playbackQueue.clear();
            finishRequested = false;
            finishToken = "";
            releaseTrackLocked();
            playbackLock.notifyAll();
        }
        joinQuietly(captureThread);
        joinQuietly(playbackThread);
        captureThread = null;
        playbackThread = null;

        synchronized (captureLock) {
            releaseRecordLocked();
        }
        if (deviceCallbackRegistered) {
            try {
                audioManager.unregisterAudioDeviceCallback(deviceCallback);
            } catch (RuntimeException ignored) {
            }
            deviceCallbackRegistered = false;
        }
        abandonAudioFocus();
        if (wakeLock != null) {
            try {
                wakeLock.release();
            } catch (RuntimeException ignored) {
            }
            wakeLock = null;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                audioManager.clearCommunicationDevice();
            }
            audioManager.setSpeakerphoneOn(false);
            audioManager.setMode(AudioManager.MODE_NORMAL);
        } catch (RuntimeException ignored) {
        }
        if (wasRunning) {
            captureEnabled = false;
        }
    }

    public void setCaptureEnabled(boolean enabled) {
        synchronized (captureLock) {
            captureEnabled = enabled;
            captureLock.notifyAll();
        }
    }

    public void setMuted(boolean value) {
        synchronized (captureLock) {
            muted = value;
            captureLock.notifyAll();
        }
    }

    public void setSpeaker(boolean enabled) {
        synchronized (routeLock) {
            speakerOn = enabled;
            speakerPinned = true;
            applyRoute();
        }
        emitRoute();
    }

    public void enqueuePlayback(byte[] pcm, int sampleRate) {
        if (pcm == null || pcm.length < 2) return;
        if (sampleRate < 8000 || sampleRate > 96000) {
            throw new IllegalArgumentException("不支持的采样率: " + sampleRate);
        }
        int aligned = pcm.length - (pcm.length % 2);
        byte[] copy = Arrays.copyOf(pcm, aligned);
        synchronized (playbackLock) {
            if (!running) return;
            if (audioTrack == null || playbackSampleRate != sampleRate) {
                releaseTrackLocked();
                playbackQueue.clear();
                createTrackLocked(sampleRate);
            }
            finishRequested = false;
            finishToken = "";
            playbackQueue.offer(copy);
            playbackLock.notifyAll();
        }
    }

    /** 前端收到 tts_end 后调用；等队列写空且播放头追上后回调 onPlaybackDrained(token)。 */
    public void finishPlayback(String token) {
        boolean drainedImmediately = false;
        synchronized (playbackLock) {
            if (!running || audioTrack == null) {
                finishRequested = false;
                finishToken = "";
                drainedImmediately = true;
            } else {
                finishRequested = true;
                finishToken = token == null ? "" : token;
                playbackLock.notifyAll();
            }
        }
        if (drainedImmediately) notifyDrained(token == null ? "" : token);
    }

    public void stopPlayback() {
        synchronized (playbackLock) {
            playbackQueue.clear();
            finishRequested = false;
            finishToken = "";
            releaseTrackLocked();
            playbackLock.notifyAll();
        }
    }

    private AudioRecord createAudioRecord() {
        int minBuffer = AudioRecord.getMinBufferSize(
            CAPTURE_SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        );
        if (minBuffer <= 0) minBuffer = CAPTURE_CHUNK_BYTES * 4;
        // 半双工下播放阶段麦克风完全关闭，不需要通话 AEC；VOICE_RECOGNITION 的
        // 增益和语音增强更适合 ASR（VOICE_COMMUNICATION 在部分机型上增益过低）。
        AudioRecord record = new AudioRecord(
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            CAPTURE_SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            Math.max(minBuffer, CAPTURE_CHUNK_BYTES * 4)
        );
        if (record.getState() != AudioRecord.STATE_INITIALIZED) {
            record.release();
            throw new IllegalStateException("麦克风初始化失败");
        }
        return record;
    }

    private void captureLoop() {
        byte[] buffer = new byte[CAPTURE_CHUNK_BYTES];
        try {
            while (running) {
                AudioRecord record;
                synchronized (captureLock) {
                    // 半双工/静音时完全释放麦克风；恢复时重建 AudioRecord。
                    // 实测部分机型对 stop() 后复用同一 AudioRecord 会一直读到静音，必须重建。
                    while (running && (!captureEnabled || muted || interrupted)) {
                        releaseRecordLocked();
                        captureLock.wait(100);
                    }
                    if (!running) break;
                    if (audioRecord == null) {
                        audioRecord = createAudioRecord();
                        audioRecord.startRecording();
                        if (audioRecord.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                            releaseRecordLocked();
                            throw new IllegalStateException("麦克风启动失败");
                        }
                    }
                    record = audioRecord;
                }
                int read = record.read(buffer, 0, buffer.length);
                if (read <= 0) {
                    if (read < 0) {
                        Thread.sleep(20);
                    }
                    continue;
                }
                boolean stillAllowed;
                synchronized (captureLock) {
                    stillAllowed = captureEnabled && !muted && !interrupted;
                }
                if (!stillAllowed) continue;
                int bytes = read - (read % 2);
                if (bytes < 2) continue;
                byte[] frame = Arrays.copyOf(buffer, bytes);
                listener.onAudioFrame(frame, CAPTURE_SAMPLE_RATE, captureSeq++);
            }
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException error) {
            if (running) listener.onError("音频采集失败: " + error.getMessage());
        } finally {
            synchronized (captureLock) {
                releaseRecordLocked();
            }
        }
    }

    private void releaseRecordLocked() {
        if (audioRecord != null) {
            try {
                audioRecord.stop();
            } catch (RuntimeException ignored) {
            }
            try {
                audioRecord.release();
            } catch (RuntimeException ignored) {
            }
            audioRecord = null;
        }
    }

    private void createTrackLocked(int sampleRate) {
        int minBuffer = AudioTrack.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        );
        int hundredMs = (sampleRate / 10) * 2;
        int bufferSize = Math.max(Math.max(minBuffer, hundredMs), 4096);
        AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build();
        AudioFormat format = new AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(sampleRate)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build();
        AudioTrack track = new AudioTrack.Builder()
            .setAudioAttributes(attributes)
            .setAudioFormat(format)
            .setBufferSizeInBytes(bufferSize)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build();
        if (track.getState() != AudioTrack.STATE_INITIALIZED) {
            track.release();
            throw new IllegalStateException("音频播放初始化失败");
        }
        track.play();
        audioTrack = track;
        playbackSampleRate = sampleRate;
        framesWritten = 0;
    }

    private void releaseTrackLocked() {
        if (audioTrack != null) {
            try {
                audioTrack.pause();
                audioTrack.flush();
            } catch (RuntimeException ignored) {
            }
            try {
                audioTrack.stop();
            } catch (RuntimeException ignored) {
            }
            try {
                audioTrack.release();
            } catch (RuntimeException ignored) {
            }
            audioTrack = null;
        }
        playbackSampleRate = 0;
        framesWritten = 0;
    }

    private void playbackLoop() {
        try {
            while (running) {
                byte[] chunk;
                synchronized (playbackLock) {
                    while (running && interrupted) {
                        playbackLock.wait(50);
                    }
                    if (!running) break;
                    chunk = playbackQueue.poll();
                    if (chunk == null) {
                        if (finishRequested && audioTrack != null && !interrupted) {
                            long written = framesWritten;
                            while (running && !interrupted && written > 0 && audioTrack != null) {
                                if (audioTrack.getPlaybackHeadPosition() >= written) break;
                                playbackLock.wait(20);
                            }
                            if (running && finishRequested && !interrupted) {
                                String token = finishToken;
                                finishRequested = false;
                                finishToken = "";
                                releaseTrackLocked();
                                notifyDrained(token);
                            } else if (!running) {
                                break;
                            }
                        }
                        if (!finishRequested) playbackLock.wait(50);
                        continue;
                    }
                }
                synchronized (playbackLock) {
                    if (audioTrack == null || interrupted || !running) continue;
                    int offset = 0;
                    int writtenBytes = 0;
                    while (offset < chunk.length) {
                        int written = audioTrack.write(chunk, offset, chunk.length - offset, AudioTrack.WRITE_BLOCKING);
                        if (written <= 0) break;
                        offset += written;
                        writtenBytes += written;
                    }
                    framesWritten += (writtenBytes - (writtenBytes % 2)) / 2;
                }
            }
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException error) {
            if (running) listener.onError("音频播放失败: " + error.getMessage());
        }
    }

    private void notifyDrained(String token) {
        mainHandler.post(() -> listener.onPlaybackDrained(token == null ? "" : token));
    }

    private void rerouteAndNotify() {
        synchronized (routeLock) {
            if (running) {
                // 通话中途才连上耳机时也自动切到耳机；用户手动选择过路线时不干预。
                if (!speakerPinned && speakerOn && hasCommunicationHeadset()) {
                    speakerOn = false;
                }
                applyRoute();
            }
        }
        emitRoute();
    }

    private void applyRoute() {
        if (audioManager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            AudioDeviceInfo target;
            if (speakerOn) {
                target = findCommunicationDevice(new int[] { AudioDeviceInfo.TYPE_BUILTIN_SPEAKER });
            } else {
                target =
                    findCommunicationDevice(
                        new int[] {
                            AudioDeviceInfo.TYPE_WIRED_HEADSET,
                            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
                            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
                            AudioDeviceInfo.TYPE_BLE_HEADSET,
                            AudioDeviceInfo.TYPE_USB_HEADSET,
                        }
                    );
                if (target == null) {
                    target = findCommunicationDevice(new int[] { AudioDeviceInfo.TYPE_BUILTIN_EARPIECE });
                }
            }
            if (target != null) {
                boolean applied = audioManager.setCommunicationDevice(target);
                if (!applied) {
                    audioManager.setSpeakerphoneOn(speakerOn);
                }
            }
            return;
        }
        if (speakerOn) {
            try {
                audioManager.setBluetoothScoOn(false);
                audioManager.stopBluetoothSco();
            } catch (RuntimeException ignored) {
            }
            audioManager.setSpeakerphoneOn(true);
        } else {
            AudioDeviceInfo headset = findHeadsetDevice();
            if (headset != null && headset.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
                try {
                    audioManager.startBluetoothSco();
                    audioManager.setBluetoothScoOn(true);
                } catch (RuntimeException ignored) {
                }
            } else {
                audioManager.setSpeakerphoneOn(false);
            }
        }
    }

    private AudioDeviceInfo findOutputDevice(int type) {
        for (AudioDeviceInfo device : audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            if (device.getType() == type) return device;
        }
        return null;
    }

    /** API 31+ 明确要求通信设备必须来自 getAvailableCommunicationDevices()。 */
    private AudioDeviceInfo findCommunicationDevice(int[] types) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            for (AudioDeviceInfo device : audioManager.getAvailableCommunicationDevices()) {
                for (int type : types) {
                    if (device.getType() == type) return device;
                }
            }
        }
        for (int type : types) {
            AudioDeviceInfo device = findOutputDevice(type);
            if (device != null) return device;
        }
        return null;
    }

    /** 是否存在可走通话路由的耳机（优先用于默认路由判断）。 */
    private boolean hasCommunicationHeadset() {
        return findCommunicationDevice(new int[] {
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_USB_HEADSET,
        }) != null;
    }

    private AudioDeviceInfo findHeadsetDevice() {
        int[] types = new int[] {
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_USB_HEADSET,
        };
        for (int type : types) {
            AudioDeviceInfo device = findOutputDevice(type);
            if (device != null) return device;
        }
        return null;
    }

    private String computeRoute() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            AudioDeviceInfo device = audioManager.getCommunicationDevice();
            if (device != null) {
                switch (device.getType()) {
                    case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER:
                        return "speaker";
                    case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE:
                        return "earpiece";
                    case AudioDeviceInfo.TYPE_WIRED_HEADSET:
                    case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
                        return "headset";
                    case AudioDeviceInfo.TYPE_USB_HEADSET:
                        return "usb";
                    case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
                    case AudioDeviceInfo.TYPE_BLE_HEADSET:
                    case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
                    case AudioDeviceInfo.TYPE_BLE_SPEAKER:
                        return "bluetooth";
                    default:
                        break;
                }
            }
        }
        if (hasHeadset()) return "headset";
        return speakerOn ? "speaker" : "earpiece";
    }

    private void emitRoute() {
        String route = computeRoute();
        boolean headset = hasHeadset();
        mainHandler.post(() -> listener.onRouteChange(route, speakerOn, headset));
    }

    private boolean requestAudioFocus() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AudioAttributes attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                .setAudioAttributes(attributes)
                .setAcceptsDelayedFocusGain(false)
                .setOnAudioFocusChangeListener(focusListener, mainHandler)
                .build();
            return audioManager.requestAudioFocus(focusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }
        return (
            audioManager.requestAudioFocus(focusListener, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE) ==
            AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        );
    }

    private void abandonAudioFocus() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (focusRequest != null) audioManager.abandonAudioFocusRequest(focusRequest);
                focusRequest = null;
            } else {
                audioManager.abandonAudioFocus(focusListener);
            }
        } catch (RuntimeException ignored) {
        }
    }

    private void acquireWakeLock() {
        PowerManager powerManager = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        if (powerManager == null) return;
        wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ds:voice-call");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire(2 * 60 * 60 * 1000L);
    }

    private static void joinQuietly(Thread thread) {
        if (thread == null) return;
        try {
            thread.join(600);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
    }
}
