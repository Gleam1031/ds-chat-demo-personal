package com.dsdemo.shell.voice;

import java.io.ByteArrayOutputStream;
import org.junit.Assert;
import org.junit.Test;

public class VoiceVadTest {

    private static byte[] silence(int ms) {
        return new byte[(16000 / 1000) * ms * 2];
    }

    private static byte[] tone(int ms, double amplitude) {
        int samples = (16000 / 1000) * ms;
        byte[] pcm = new byte[samples * 2];
        for (int i = 0; i < samples; i += 1) {
            // 440 Hz @ 16 kHz，按 20 ms 帧独立相位不影响帧边界能量的测试。
            double value = Math.sin((2 * Math.PI * 440 * i) / 16000.0) * amplitude;
            int sample = (int) Math.round(value * 32767.0);
            pcm[i * 2] = (byte) (sample & 0xff);
            pcm[i * 2 + 1] = (byte) ((sample >> 8) & 0xff);
        }
        return pcm;
    }

    private static byte[] concat(byte[]... parts) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte[] part : parts) out.write(part, 0, part.length);
        return out.toByteArray();
    }

    @Test
    public void detectsSpeechAndEndsAfterSilenceWithPreroll() {
        VoiceVad vad = new VoiceVad(0.018, 500, 200, 5000, 300, 16000);
        Assert.assertFalse(vad.feed(silence(100)).started);
        Assert.assertFalse(vad.isSpeaking());

        VoiceVad.Result started = vad.feed(tone(300, 0.3));
        Assert.assertTrue(started.started);
        Assert.assertFalse(started.ended);
        Assert.assertTrue(vad.isSpeaking());

        VoiceVad.Result partial = vad.feed(silence(250));
        Assert.assertFalse(partial.ended);

        VoiceVad.Result ended = vad.feed(silence(500));
        Assert.assertTrue(ended.ended);
        Assert.assertNotNull(ended.speech);
        // 预录静音 300ms + 有声 300ms + 尾部静音 750ms（拼接 chunk 边界可能多 20ms 帧）≈ 1080~1100ms。
        Assert.assertTrue("speech bytes=" + ended.speech.length, ended.speech.length >= 24000 && ended.speech.length <= 40000);
        Assert.assertFalse(vad.isSpeaking());
    }

    @Test
    public void ignoresShortClicksAndResetsForNextUtterance() {
        VoiceVad vad = new VoiceVad(0.018, 500, 200, 5000, 300, 16000);
        VoiceVad.Result result = vad.feed(concat(tone(80, 0.3), silence(700)));
        Assert.assertTrue(result.discarded);
        Assert.assertFalse(result.ended);
        Assert.assertNull(result.speech);
        Assert.assertFalse(vad.isSpeaking());

        VoiceVad.Result next = vad.feed(concat(tone(300, 0.3), silence(600)));
        Assert.assertTrue(next.started);
        Assert.assertTrue(next.ended);
        Assert.assertNotNull(next.speech);
    }
}
