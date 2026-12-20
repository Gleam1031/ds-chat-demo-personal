package com.dsdemo.shell.voice;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;

/**
 * 能量 VAD（16 kHz mono s16le），与 server/voice-gateway/src/vad.js 的行为一致。
 *
 * 每个 PCM 块切成 20 ms 帧计算 RMS；连续有声开始一句，连续静音超过 silenceMs
 * 判定一句结束。说话开始前保留 prerollMs 音频，避免吞掉首字。
 */
public final class VoiceVad {

    public static final class Result {
        public boolean started;
        public boolean ended;
        public boolean discarded;
        /** 仅在 ended 时有值：包含预录、本句和尾部静音的 PCM。 */
        public byte[] speech;
    }

    private final int sampleRate;
    private final double threshold;
    private final int silenceLimitMs;
    private final int minSpeechMs;
    private final int maxSpeechMs;
    private final int prerollMs;
    private final int frameBytes;

    private boolean speaking;
    private final ArrayList<byte[]> chunks = new ArrayList<>();
    private final ArrayDeque<byte[]> preroll = new ArrayDeque<>();
    private int prerollBytes;
    private int speechMs;
    private int silenceMs;
    private int elapsedMs;

    public VoiceVad() {
        this(0.018, 800, 250, 15000, 300, 16000);
    }

    public VoiceVad(
        double threshold,
        int silenceLimitMs,
        int minSpeechMs,
        int maxSpeechMs,
        int prerollMs,
        int sampleRate
    ) {
        this.sampleRate = sampleRate > 0 ? sampleRate : 16000;
        this.threshold = threshold;
        this.silenceLimitMs = silenceLimitMs;
        this.minSpeechMs = minSpeechMs;
        this.maxSpeechMs = maxSpeechMs;
        this.prerollMs = prerollMs;
        this.frameBytes = Math.max(2, (int) Math.floor(this.sampleRate * 0.02) * 2);
    }

    public void reset() {
        speaking = false;
        chunks.clear();
        preroll.clear();
        prerollBytes = 0;
        speechMs = 0;
        silenceMs = 0;
        elapsedMs = 0;
    }

    public boolean isSpeaking() {
        return speaking;
    }

    public int speechElapsedMs() {
        return elapsedMs;
    }

    public Result feed(byte[] pcm) {
        Result result = new Result();
        if (pcm == null || pcm.length == 0) return result;

        int offset = 0;
        while (offset < pcm.length) {
            int end = Math.min(pcm.length, offset + frameBytes);
            int frameLength = end - offset;
            int frameMs = (int) Math.round(((frameLength / 2.0) / sampleRate) * 1000.0);
            if (frameMs <= 0) {
                offset = end;
                continue;
            }

            double rms = rmsOf(pcm, offset, frameLength);
            boolean voiced = rms >= threshold;
            byte[] copy = Arrays.copyOfRange(pcm, offset, end);
            offset = end;

            if (!speaking) {
                if (voiced) {
                    result.started = true;
                    speaking = true;
                    chunks.clear();
                    chunks.addAll(preroll);
                    preroll.clear();
                    prerollBytes = 0;
                    speechMs = frameMs;
                    silenceMs = 0;
                    elapsedMs = frameMs;
                    chunks.add(copy);
                } else {
                    preroll.addLast(copy);
                    prerollBytes += copy.length;
                    int maxPrerollBytes = (int) Math.floor((prerollMs / 1000.0) * sampleRate * 2);
                    while (prerollBytes > maxPrerollBytes && !preroll.isEmpty()) {
                        byte[] removed = preroll.removeFirst();
                        prerollBytes -= removed.length;
                    }
                }
                continue;
            }

            chunks.add(copy);
            elapsedMs += frameMs;
            if (voiced) {
                speechMs += frameMs;
                silenceMs = 0;
            } else {
                silenceMs += frameMs;
            }

            boolean tooLong = elapsedMs >= maxSpeechMs;
            boolean silenceEnded = silenceMs >= silenceLimitMs;
            if (silenceEnded || tooLong) {
                if (speechMs >= minSpeechMs) {
                    result.ended = true;
                    result.speech = concatChunks();
                } else {
                    result.discarded = true;
                }
                reset();
            }
        }
        return result;
    }

    private byte[] concatChunks() {
        int total = 0;
        for (byte[] chunk : chunks) total += chunk.length;
        byte[] speech = new byte[total];
        int offset = 0;
        for (byte[] chunk : chunks) {
            System.arraycopy(chunk, 0, speech, offset, chunk.length);
            offset += chunk.length;
        }
        return speech;
    }

    public static double rmsOf(byte[] pcm, int offset, int length) {
        int samples = length / 2;
        if (samples <= 0) return 0;
        double sum = 0;
        for (int i = 0; i < samples; i += 1) {
            int index = offset + i * 2;
            short value = (short) ((pcm[index] & 0xff) | (pcm[index + 1] << 8));
            double normalized = value / 32768.0;
            sum += normalized * normalized;
        }
        return Math.sqrt(sum / samples);
    }
}
