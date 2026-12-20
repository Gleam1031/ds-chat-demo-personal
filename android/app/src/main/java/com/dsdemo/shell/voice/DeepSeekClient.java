package com.dsdemo.shell.voice;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Android 原生 DeepSeek 客户端：
 *  - ASR: POST /v1/tools/asr（multipart WAV 16 kHz）
 *  - LLM: POST /chat/completions（SSE 流式）
 *  - TTS: POST /v1/tools/tts（format=pcm，24 kHz mono s16le 流）
 *
 * API Key 只保存在本次通话的内存对象中，不落盘、不写日志。
 */
public final class DeepSeekClient {

    public static final String DEFAULT_BASE_URL = "https://api.deepseek.com";
    public static final String DEFAULT_MODEL = "deepseek-chat";
    public static final String DEFAULT_VOICE = "tide";

    public static final class Message {
        public final String role;
        public final String content;

        public Message(String role, String content) {
            this.role = role;
            this.content = content == null ? "" : content;
        }
    }

    public interface DeltaListener {
        void onDelta(String delta);
    }

    public interface PcmListener {
        void onPcm(byte[] pcm);
    }

    /** 一次通话轮次的取消句柄；打断/结束/失败时关闭当前 HTTP 连接与响应流。 */
    public static final class TurnHandle {
        private final AtomicBoolean cancelled = new AtomicBoolean(false);
        private final Object lock = new Object();
        private HttpURLConnection connection;
        private InputStream stream;

        public boolean isCancelled() {
            return cancelled.get();
        }

        void attach(HttpURLConnection conn) {
            boolean cancelNow = false;
            synchronized (lock) {
                if (cancelled.get()) {
                    cancelNow = true;
                } else {
                    connection = conn;
                }
            }
            if (cancelNow) disconnectQuietly(conn);
        }

        void attachStream(InputStream input) {
            boolean cancelNow = false;
            synchronized (lock) {
                if (cancelled.get()) {
                    cancelNow = true;
                } else {
                    stream = input;
                }
            }
            if (cancelNow) closeQuietly(input);
        }

        void detach(HttpURLConnection conn) {
            synchronized (lock) {
                if (connection == conn) {
                    connection = null;
                    stream = null;
                }
            }
        }

        public void cancel() {
            if (!cancelled.compareAndSet(false, true)) return;
            HttpURLConnection conn;
            InputStream input;
            synchronized (lock) {
                conn = connection;
                input = stream;
                connection = null;
                stream = null;
            }
            disconnectQuietly(conn);
            closeQuietly(input);
        }

        void check() throws IOException {
            if (cancelled.get()) throw new IOException("语音请求已取消");
        }
    }

    private final String apiKey;
    private final String baseUrl;
    private final String model;

    public DeepSeekClient(String apiKey, String baseUrl, String model) {
        this.apiKey = apiKey == null ? "" : apiKey.trim();
        String base = baseUrl == null || baseUrl.trim().isEmpty() ? DEFAULT_BASE_URL : baseUrl.trim();
        while (base.endsWith("/")) base = base.substring(0, base.length() - 1);
        this.baseUrl = base;
        this.model = model == null || model.trim().isEmpty() ? DEFAULT_MODEL : model.trim();
    }

    public String transcribe(TurnHandle handle, byte[] pcm16k) throws IOException {
        ensureApiKey();
        handle.check();
        if (pcm16k == null || pcm16k.length < 2) throw new IOException("录音太短");

        byte[] wav = wavFromPcm(pcm16k, 16000);
        String boundary = "----DSDemoVoice" + UUID.randomUUID().toString().replace("-", "");
        ByteArrayOutputStream body = new ByteArrayOutputStream(wav.length + 512);
        writeAscii(body, "--" + boundary + "\r\n");
        writeAscii(body, "Content-Disposition: form-data; name=\"file\"; filename=\"speech.wav\"\r\n");
        writeAscii(body, "Content-Type: audio/wav\r\n\r\n");
        body.write(wav);
        writeAscii(body, "\r\n--" + boundary + "--\r\n");

        HttpURLConnection conn = post(
            toolsUrl("asr"),
            handle,
            "multipart/form-data; boundary=" + boundary,
            "application/json",
            body.toByteArray(),
            90000
        );
        try {
            int code = conn.getResponseCode();
            handle.check();
            if (code < 200 || code >= 300) {
                throw new IOException("语音识别失败（HTTP " + code + "）" + errorSuffix(conn));
            }
            InputStream input = conn.getInputStream();
            handle.attachStream(input);
            byte[] response = readAllBytes(input, 1024 * 1024);
            JSONObject json = new JSONObject(new String(response, StandardCharsets.UTF_8));
            return json.optString("text", "").trim();
        } catch (JSONException error) {
            throw new IOException("语音识别响应格式错误", error);
        } finally {
            handle.detach(conn);
            conn.disconnect();
        }
    }

    public void streamChat(TurnHandle handle, List<Message> messages, DeltaListener listener) throws IOException {
        ensureApiKey();
        handle.check();
        JSONObject request = new JSONObject();
        try {
            request.put("model", model);
            request.put("stream", true);
            request.put("temperature", 0.7);
            request.put("max_tokens", 600);
            JSONArray array = new JSONArray();
            for (Message message : messages) {
                JSONObject item = new JSONObject();
                item.put("role", message.role);
                item.put("content", message.content);
                array.put(item);
            }
            request.put("messages", array);
        } catch (JSONException error) {
            throw new IOException("无法生成模型请求", error);
        }

        HttpURLConnection conn = post(
            baseUrl + "/chat/completions",
            handle,
            "application/json",
            "text/event-stream",
            request.toString().getBytes(StandardCharsets.UTF_8),
            90000
        );
        try {
            int code = conn.getResponseCode();
            handle.check();
            if (code < 200 || code >= 300) {
                throw new IOException("语言模型请求失败（HTTP " + code + "）" + errorSuffix(conn));
            }
            InputStream input = conn.getInputStream();
            handle.attachStream(input);
            BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8));
            String line;
            while ((line = reader.readLine()) != null) {
                handle.check();
                String trimmed = line.trim();
                if (!trimmed.startsWith("data:")) continue;
                String data = trimmed.substring(5).trim();
                if (data.isEmpty()) continue;
                if ("[DONE]".equals(data)) break;
                String delta = parseSseDelta(data);
                if (delta != null && !delta.isEmpty()) listener.onDelta(delta);
            }
        } catch (JSONException error) {
            throw new IOException("语言模型响应格式错误", error);
        } finally {
            handle.detach(conn);
            conn.disconnect();
        }
    }

    public void streamSpeech(TurnHandle handle, String text, String voice, PcmListener listener) throws IOException {
        ensureApiKey();
        handle.check();
        if (text == null || text.trim().isEmpty()) throw new IOException("朗读文本为空");
        String selectedVoice = "stella".equals(voice) || "tide".equals(voice) ? voice : DEFAULT_VOICE;
        JSONObject request = new JSONObject();
        try {
            request.put("text", text);
            request.put("voice_id", selectedVoice);
            request.put("format", "pcm");
            request.put("filter_markdown", true);
        } catch (JSONException error) {
            throw new IOException("无法生成语音合成请求", error);
        }

        HttpURLConnection conn = post(
            toolsUrl("tts"),
            handle,
            "application/json",
            "audio/pcm, application/octet-stream, */*",
            request.toString().getBytes(StandardCharsets.UTF_8),
            90000
        );
        try {
            int code = conn.getResponseCode();
            handle.check();
            if (code < 200 || code >= 300) {
                throw new IOException("语音合成失败（HTTP " + code + "）" + errorSuffix(conn));
            }
            InputStream input = conn.getInputStream();
            handle.attachStream(input);
            byte[] buffer = new byte[4800]; // 100 ms @ 24 kHz mono s16le
            int filled = 0;
            while (true) {
                handle.check();
                int read = input.read(buffer, filled, buffer.length - filled);
                if (read < 0) break;
                if (read == 0) continue;
                filled += read;
                if (filled == buffer.length) {
                    listener.onPcm(buffer);
                    buffer = new byte[4800];
                    filled = 0;
                }
            }
            if (filled > 0) {
                int aligned = filled - (filled % 2);
                if (aligned > 0) listener.onPcm(Arrays.copyOf(buffer, aligned));
            }
        } finally {
            handle.detach(conn);
            conn.disconnect();
        }
    }

    private String parseSseDelta(String data) throws JSONException {
        JSONObject payload = new JSONObject(data);
        JSONArray choices = payload.optJSONArray("choices");
        if (choices == null || choices.length() == 0) return null;
        JSONObject choice = choices.optJSONObject(0);
        if (choice == null) return null;
        JSONObject delta = choice.optJSONObject("delta");
        if (delta == null) return null;
        return delta.optString("content", "");
    }

    private HttpURLConnection post(
        String url,
        TurnHandle handle,
        String contentType,
        String accept,
        byte[] body,
        int readTimeoutMs
    ) throws IOException {
        handle.check();
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(readTimeoutMs);
            conn.setRequestMethod("POST");
            conn.setDoInput(true);
            conn.setDoOutput(true);
            conn.setUseCaches(false);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("Authorization", "Bearer " + apiKey);
            conn.setRequestProperty("Content-Type", contentType);
            conn.setRequestProperty("Accept", accept);
            conn.setRequestProperty("Accept-Encoding", "identity");
            conn.setRequestProperty("User-Agent", "DS-Demo-Native/1.0");
            conn.setFixedLengthStreamingMode(body.length);
            handle.attach(conn);
            OutputStream output = conn.getOutputStream();
            try {
                output.write(body);
                output.flush();
            } finally {
                closeQuietly(output);
            }
            return conn;
        } catch (IOException | RuntimeException error) {
            if (conn != null) {
                handle.detach(conn);
                disconnectQuietly(conn);
            }
            throw error;
        }
    }

    private void ensureApiKey() throws IOException {
        if (apiKey.isEmpty()) throw new IOException("缺少 DeepSeek API Key");
    }

    private String toolsUrl(String tool) {
        if (baseUrl.endsWith("/v1")) return baseUrl + "/tools/" + tool;
        return baseUrl + "/v1/tools/" + tool;
    }

    private String errorSuffix(HttpURLConnection conn) {
        InputStream errorStream = null;
        try {
            errorStream = conn.getErrorStream();
            if (errorStream == null) return "";
            byte[] bytes = readAllBytes(errorStream, 512);
            String body = new String(bytes, StandardCharsets.UTF_8).replaceAll("\\s+", " ").trim();
            return body.isEmpty() ? "" : "：" + body;
        } catch (IOException | RuntimeException ignored) {
            return "";
        } finally {
            closeQuietly(errorStream);
        }
    }

    private static byte[] readAllBytes(InputStream input, int maxBytes) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int total = 0;
        while (true) {
            int read = input.read(buffer);
            if (read < 0) break;
            if (read == 0) continue;
            int remaining = maxBytes - total;
            if (remaining <= 0) break;
            int take = Math.min(read, remaining);
            output.write(buffer, 0, take);
            total += take;
        }
        return output.toByteArray();
    }

    private static byte[] wavFromPcm(byte[] pcm, int sampleRate) {
        byte[] wav = new byte[44 + pcm.length];
        writeAscii(wav, 0, "RIFF");
        putIntLE(wav, 4, 36 + pcm.length);
        writeAscii(wav, 8, "WAVE");
        writeAscii(wav, 12, "fmt ");
        putIntLE(wav, 16, 16);
        putShortLE(wav, 20, 1);
        putShortLE(wav, 22, 1);
        putIntLE(wav, 24, sampleRate);
        putIntLE(wav, 28, sampleRate * 2);
        putShortLE(wav, 32, 2);
        putShortLE(wav, 34, 16);
        writeAscii(wav, 36, "data");
        putIntLE(wav, 40, pcm.length);
        System.arraycopy(pcm, 0, wav, 44, pcm.length);
        return wav;
    }

    private static void writeAscii(ByteArrayOutputStream output, String text) {
        byte[] bytes = text.getBytes(StandardCharsets.US_ASCII);
        output.write(bytes, 0, bytes.length);
    }

    private static void writeAscii(byte[] target, int offset, String text) {
        byte[] bytes = text.getBytes(StandardCharsets.US_ASCII);
        System.arraycopy(bytes, 0, target, offset, bytes.length);
    }

    private static void putIntLE(byte[] target, int offset, int value) {
        target[offset] = (byte) (value & 0xff);
        target[offset + 1] = (byte) ((value >> 8) & 0xff);
        target[offset + 2] = (byte) ((value >> 16) & 0xff);
        target[offset + 3] = (byte) ((value >> 24) & 0xff);
    }

    private static void putShortLE(byte[] target, int offset, int value) {
        target[offset] = (byte) (value & 0xff);
        target[offset + 1] = (byte) ((value >> 8) & 0xff);
    }

    private static void disconnectQuietly(HttpURLConnection conn) {
        if (conn == null) return;
        try {
            conn.disconnect();
        } catch (RuntimeException ignored) {
        }
    }

    private static void closeQuietly(Closeable closeable) {
        if (closeable == null) return;
        try {
            closeable.close();
        } catch (IOException | RuntimeException ignored) {
        }
    }
}
