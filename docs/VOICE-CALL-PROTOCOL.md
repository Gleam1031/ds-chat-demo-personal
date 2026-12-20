# 语音通话接口契约（v0.1 · 半双工 MVP）

> 适用：DS Demo v1.0.8 之后的语音通话功能（`server/voice-gateway` + `scripts/ui/shell-voice-call.*` + 原生插件 `VoiceCall`）。
> 本文档是客户端、网关与原生插件之间的唯一契约；实现变化时请同步更新。

## 1. 端点与传输

| 项目 | 约定 |
|---|---|
| WebSocket 路径 | `/ws/voice-chat` |
| 服务端监听 | 默认 `0.0.0.0:8787`（`PORT` 可改） |
| HTTP 健康检查 | `GET /health`（不经 WebSocket；返回 provider/音频参数） |
| 消息格式 | 所有业务消息是 **UTF-8 JSON 文本帧**；PCM 以 base64 放在 JSON 字段中（WebSocket 二进制帧保留给后续优化） |
| 会话 | 客户端发送 `start` 时自带 `sessionId`（8–64 位 `[A-Za-z0-9_-]`）；同一通话重连复用同一 `sessionId` |
| 历史 | 服务端按 `sessionId` 保存最近 12 轮对话（30 分钟无活动清理），用于断线重连后的上下文续接 |
| 鉴权 | MVP 未做鉴权；生产必须在升级阶段校验 token / 网络策略，并使用 `wss://` |

## 2. 音频格式

| 方向 | 格式 | 采样率 | 声道 | 帧大小 |
|---|---|---|---|---|
| 上行（客户端 → 网关） | PCM signed 16-bit little-endian，base64 | 16000 Hz | 1 | 推荐 40 ms = 640 samples = 1280 bytes；网关接受任意偶数长度块，按 20 ms 帧做 VAD |
| 下行（网关 → 客户端） | PCM signed 16-bit little-endian，base64 | 24000 Hz | 1 | 推荐 100 ms = 2400 samples = 4800 bytes（mock/openai 适配器均按此切块） |
| 上行发送时机 | 半双工：仅在 `listening`（以及打断后的短暂 `interrupted`）发送；`asr_final` 后客户端立即调用原生关闭采集 |
| 下行播放时机 | `tts_audio_chunk` 按 `seq` 顺序交给原生 `AudioTrack`/`AVAudioPlayerNode`；`tts_end` 后调用原生 `finishPlayback` |

> 协议要求 TTS 采样率固定 24000 Hz；Android 引擎支持 8k–96k，iOS 引擎当前只接受 24000 Hz。

## 3. 消息列表

### 3.1 客户端 → 网关

| `type` | 方向 | 字段 | 说明 |
|---|---|---|---|
| `start` | C→S | `sessionId`（可选，客户端生成）, `audioFormat`（`pcm_s16le`）, `sampleRate`（16000）, `channels`（1）, `voice`（可选，`stella` / `tide`） | 每个 WebSocket 连接的第一条消息；`voice` 取自 App 自动朗读设置，只有 DeepSeek TTS 使用，忽略其他值并回退到网关 `TTS_VOICE` |
| `set_voice` | C→S | `voice`（`stella` / `tide`） | 通话中切换自动朗读音色时发送；网关下一轮 TTS 生效（不支持时忽略） |
| `audio_chunk` | C→S | `seq`（可选，递增整数）, `pcm`（base64） | 一帧上行 PCM；服务端在 `thinking/speaking` 期间丢弃 |
| `interrupt` | C→S | —（可带 `turnId`，当前忽略） | 手动打断：中止当前 LLM/TTS，清空服务端 VAD；客户端同时停止原生播放并回到聆听 |
| `end` | C→S | — | 结束通话；服务端回 `end` 后关闭连接 |

### 3.2 网关 → 客户端

| `type` | 方向 | 字段 | 说明 |
|---|---|---|---|
| `start` | S→C | `sessionId`, `audioFormat`, `sampleRate`, `channels`, `ttsSampleRate`, `ttsFormat`, `ttsChannels`, `ttsVoice`, `providers{asr,llm,tts}` | 对 `start` 的确认；`ttsVoice` 是本次连接实际使用的音色（DeepSeek 为 `stella`/`tide`，其他 provider 为其默认值）；客户端收到后才视为连接就绪 |
| `asr_partial` | S→C | `turnId`（当前为 `pending-<sessionId>`）, `text` | 聆听中的实时字幕；当前仅 mock ASR 产生；`text` 为空表示清空未完成字幕（短噪声被 VAD 丢弃） |
| `asr_final` | S→C | `turnId`, `text` | 服务端 VAD 判停且 ASR 完成。客户端进入 `thinking`、关闭采集、开始新一轮字幕 |
| `llm_delta` | S→C | `turnId`, `delta` | LLM 增量文本，累积为助手字幕 |
| `tts_audio_chunk` | S→C | `turnId`, `seq`, `sampleRate`(24000), `channels`(1), `format`(`pcm_s16le`), `pcm`(base64) | TTS 音频块，客户端按序交给原生播放 |
| `tts_end` | S→C | `turnId`, `reason`（可选：`interrupted`） | 本轮 TTS 全部下发完；客户端等原生播放队列耗尽后再回到 `listening` |
| `error` | S→C | `code`, `message`, `recoverable` | 非致命错误；客户端显示提示并尝试回到聆听 |
| `end` | S→C | — | 对客户端 `end` 的确认，随后服务端关闭连接 |

### 3.3 `turnId` 与 `pending` 字幕

- 每轮结束时网关生成 `turnId = "<sessionId>:<n>"`。
- 聆听阶段的 `asr_partial` 使用 `pending-<sessionId>`，因为它发生在分配 `turnId` 之前；客户端不得用 `turnId` 过滤 partial 字幕。
- 客户端只接受与当前 `turnId` 匹配的 `llm_delta` / `tts_audio_chunk` / `tts_end`，避免打断后的迟到消息污染下一轮。

### 3.4 错误码

| `code` | 含义 | 可恢复 |
|---|---|---|
| `BAD_JSON` | 文本帧不是合法 JSON | 是 |
| `NOT_STARTED` | 未先发 `start` | 是 |
| `ALREADY_STARTED` | 同一连接重复 `start` | 是 |
| `BAD_AUDIO` | base64 非法 / 空音频 | 是 |
| `NO_SPEECH` | VAD 判停但 ASR 返回空文本 | 是 |
| `EMPTY_REPLY` | LLM 返回空内容 | 是 |
| `PIPELINE_ERROR` | ASR/LLM/TTS 适配器异常（含网络错误） | 是（客户端可继续监听） |
| `UNKNOWN_TYPE` | 未知消息类型 | 是 |

## 4. 时序与状态机

客户端状态：`idle` → `listening` → `thinking` → `speaking` → `listening`；预留 `interrupted`（手动打断后的 450 ms 提示态，期间仍允许采集）；另有 UI 专用 `connecting` / `reconnecting`。

```
idle
  │ startCall: requestPermissions → native.start 之前先握手
  ▼
connecting ── WS start ack + native.start ──▶ listening
                                                │ 原生 audioFrame → audio_chunk
                                                │ 服务端 VAD + ASR
                                                ▼
                                           asr_final → thinking（关闭采集）
                                                │ llm_delta
                                                │ 首个 tts_audio_chunk
                                                ▼
                                           speaking（原生播放，采集保持关闭）
                                                │ tts_end + 原生 playbackDrained
                                                ▼
                                           listening（重新打开采集）
任何 thinking/speaking 状态收到 interrupt / 用户点打断：
  sendControl(interrupt) → native.stopPlayback → interrupted(450ms) → listening
```

**双工约束**：服务端在 `thinking/speaking`（`activeTurnId` 非空）期间丢弃所有 `audio_chunk`；客户端在 `asr_final` 后立即 `setCaptureEnabled(false)`，在 `tts_end` 且原生 `playbackDrained` 后才恢复。**手动打断**是当前 barge-in 的预留入口（不做自动回声/人声检测打断）。

**服务端 VAD**（`src/vad.js`）：16 kHz 单声道按 20 ms 帧计算 RMS；`rms ≥ VAD_THRESHOLD` 开始，连续静音 `VAD_SILENCE_MS` 判停；保留 `VAD_PREROLL_MS` 前缀；`speech < VAD_MIN_SPEECH_MS` 的噪声丢弃；最长 `VAD_MAX_SPEECH_MS` 强制判停。

## 5. 消息示例

```json
// C→S
{"type":"start","sessionId":"8a07abfcef9664ef24fddf1d","audioFormat":"pcm_s16le","sampleRate":16000,"channels":1,"voice":"stella"}
{"type":"set_voice","voice":"tide"}
{"type":"audio_chunk","seq":12,"pcm":"<base64 1280 bytes>"}
{"type":"interrupt"}
{"type":"end"}

// S→C
{"type":"start","sessionId":"8a07abfcef9664ef24fddf1d","audioFormat":"pcm_s16le","sampleRate":16000,"channels":1,"ttsSampleRate":24000,"ttsFormat":"pcm_s16le","ttsChannels":1,"ttsVoice":"stella","providers":{"asr":"deepseek","llm":"deepseek","tts":"deepseek"}}
{"type":"asr_partial","turnId":"pending-8a07abfcef9664ef24fddf1d","text":"你好，请用一句"}
{"type":"asr_final","turnId":"8a07abfcef9664ef24fddf1d:1","text":"你好，请用一句话介绍一下你自己。"}
{"type":"llm_delta","turnId":"8a07abfcef9664ef24fddf1d:1","delta":"你好，"}
{"type":"tts_audio_chunk","turnId":"8a07abfcef9664ef24fddf1d:1","seq":0,"sampleRate":24000,"channels":1,"format":"pcm_s16le","pcm":"<base64>"}
{"type":"tts_end","turnId":"8a07abfcef9664ef24fddf1d:1"}
{"type":"tts_end","turnId":"8a07abfcef9664ef24fddf1d:1","reason":"interrupted"}
{"type":"error","code":"NO_SPEECH","message":"没有听清，请再说一次","recoverable":true}
```

## 6. 重连语义

- 连接意外关闭时客户端：进入 `reconnecting` → 关闭采集与播放 → 500/1000/2000/4000/8000 ms 退避重连（最多 6 次）→ 用同一 `sessionId` 发送 `start`（并带上当前自动朗读音色 `voice`）。
- 成功重连后服务端保留最近对话历史；当前未完成的一轮不保留（客户端丢弃当前轮的部分字幕）并回到 `listening`。
- 内存历史 30 分钟过期；服务端重启后丢失。
- 限制：锁屏时 Android WebView 的 `setTimeout` 会被节流，重连退避和 UI 定时器可能延迟；WebSocket 与原生事件本身是事件驱动的，正常通话收发不受影响（见已知限制）。

## 7. 原生插件契约（Capacitor 插件名 `VoiceCall`）

Web 层通过 `window.Capacitor.Plugins.VoiceCall` 调用；Android 在 `MainActivity.registerPlugin` 注册，iOS 在 `SceneDelegate` 的 `capacitorViewDidAppear` 后 `bridge.registerPluginInstance` 注册。

### 7.1 方法

| 方法 | 参数 | 返回 | 说明 |
|---|---|---|---|
| `requestPermissions()` | — | `{microphone:"granted"|"denied"|"prompt", notifications:"granted"|...}` | Android 请求 `RECORD_AUDIO` 与 `POST_NOTIFICATIONS`；iOS 请求录音权限 |
| `checkPermissions()` | — | 同上 | 查询当前权限 |
| `start()` | — | 状态对象（见下） | 启动原生音频引擎 + Android 前台服务 / iOS CallKit；请求音频焦点、设置默认扬声器 |
| `stop()` | — | 状态对象 | 停止采集/播放、结束前台服务/CallKit、释放麦克风与音频会话 |
| `setCaptureEnabled({enabled})` | boolean | 状态对象 | 半双工开关；Android 关闭时会 `AudioRecord.stop()+release()`，恢复时重建 |
| `setMuted({muted})` | boolean | 状态对象 | 静音（停止采集）；不影响 WebSocket 连接 |
| `setSpeaker({enabled})` | boolean | 状态对象 | 扬声器/听筒（有耳机时切到扬声器会强制外放） |
| `play({pcm, sampleRate})` | base64 PCM、24000 | `{queued:true}` | 追加一块 TTS PCM 到原生播放队列 |
| `finishPlayback({token})` | string | `{ok:true}` | 标记本轮下发结束；原生排空后发 `playbackDrained`，携带同一 `token` 供前端对齐 `turnId` |
| `stopPlayback()` | — | `{ok:true}` | 立即清空并停止播放（打断/重连/结束） |
| `getState()` | — | 状态对象 | 调试与 UI 同步（外部网关模式音频引擎状态同样可用） |
| `startEmbedded({apiKey, voice, mock, baseUrl?})` | API key（从 App 设置读取）、`voice`=`stella`/`tide`、`mock` boolean | `{running, embedded:true, mock, state, voice, ...状态对象}` | **仅 Android 内嵌引擎**：启动原生音频引擎 + `NativeVoiceSession` + 麦克风前台服务；`apiKey` 为空或 `mock=true` 时走原生 mock。apiKey 只在内存使用、不落盘/不打印 |
| `setVoice({voice})` | `stella`/`tide` | `{ok, voice}` | 本机直连通话中切换下一轮 TTS 音色（来自 App 自动朗读设置） |
| `interrupt()` | — | `{ok:true}` | 本机直连手动打断：取消当前 HTTP、停止 AudioTrack、复位 VAD、450 ms 后回 listening |
| `getEmbeddedSnapshot()` | — | `{active, state, userText, assistantText, fatalError, mock, voice, muted, speaker, output, headset}` | 原生最终状态/字幕快照；锁屏恢复或 WebView 重载时用于兜底同步 |
| `debugSetSyntheticInput({enabled})` | boolean | `{enabled}` | 仅 Debug 构建：忽略真实麦克风帧，准备注入自动化测试 PCM；Release 拒绝（`DEBUG_ONLY`） |
| `debugInjectAudio({pcm})` | 16 kHz mono s16le base64 PCM | `{bytes, frames}` | 仅 Debug 构建：把 PCM 按 40 ms 帧送入 `NativeVoiceSession` 的同一个 VAD；用于确定性 CI/真机回归，Release 拒绝 |

状态对象：

```json
{
  "running": true,
  "sampleRate": 16000,
  "channels": 1,
  "muted": false,
  "captureEnabled": true,
  "speaker": true,
  "output": "speaker",
  "headset": false
}
```

`output` 取值：`speaker` / `earpiece` / `headset` / `bluetooth` / `usb`。

### 7.2 事件（`addListener`）

| 事件 | 数据 | 说明 |
|---|---|---|
| `audioFrame` | `{pcm, sampleRate:16000, channels:1, seq}` | 原生采集的一帧 PCM（40 ms）；Web 仅在 listening/interrupted 且未静音时转发 |
| `routeChange` | `{output, speaker, headset}` | 音频路由变化（耳机/蓝牙插拔、扬声器切换） |
| `playbackDrained` | `{token}` | 原生播放队列真正排空（Android 等 AudioTrack 播放头追上写入帧数；iOS 等所有 buffer `.dataPlayedBack`） |
| `audioInterruption` | `{reason}` | 音频焦点丢失（Android）/ 系统打断（iOS）；Web 结束通话并显示原因 |
| `error` | `{message}` | 外部网关模式：原生音频引擎失败；Web 结束通话 |
| `callState` | `{state}` | **本机直连**：`thinking` / `speaking` / `interrupted` / `listening` 等状态变化（原生主线程推送） |
| `caption` | `{userText, assistantText}` | **本机直连**：当前一轮完整字幕快照（ASR 完成更新 user，LLM 增量流式更新 assistant；原生主线程合并推送） |
| `callError` | `{message, fatal}` | **本机直连**：`fatal=false` 为 ASR/LLM/TTS 单轮失败（回 listening）；`fatal=true` 为原生音频错误/焦点丢失，原生立即停引擎与前台服务，Web 收到后结束通话并显示原因 |

> `playbackDrained` 必须按 `token` 匹配当前 `turnId`；打断后旧 token 的事件会被忽略。  
> **本机直连模式**下，引擎帧直接交给 `NativeVoiceSession`，不会向 WebView 发送 `audioFrame`、`playbackDrained`、`error`、`audioInterruption`（错误转为 `callError`）；`routeChange` 仍会发送。WebView 只接收低频状态/字幕并显示。

## 8. 服务端配置与适配器（外部网关与桌面调试）

> 本章仅描述可选的 `server/voice-gateway` 外部网关进程。Android 默认的「本机直连」不运行该进程，也不读取 `.env`；它使用 App 已保存的 `chat-demo:api-key` 直连 DeepSeek 官方 HTTPS API（见 7.1 的 `startEmbedded` 与 `docs/VOICE-CALL.md` 3.2/5.3）。

默认 `mock/mock/mock` 无需任何密钥即可跑通全链路：服务端 VAD → mock ASR（内置演示文本）→ mock LLM（按句流式输出）→ mock TTS（24 kHz 提示音）。网关自动读取 `server/voice-gateway/.env`（Node ≥ 20.12；外部环境变量优先）。

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `8787` | 监听端口 |
| `LLM_PROVIDER` | 有 `DEEPSEEK_API_KEY` 时 `deepseek`，否则 `mock` | `deepseek` 使用 `{DEEPSEEK_BASE_URL}/chat/completions` 流式接口（OpenAI 兼容） |
| `DEEPSEEK_API_KEY` / `DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL` | — / `https://api.deepseek.com` / `deepseek-chat` | DeepSeek LLM；`ASR_PROVIDER=deepseek` / `TTS_PROVIDER=deepseek` 时也复用该 key 与 base URL |
| `ASR_PROVIDER` | `mock` | `deepseek` 使用官方 `POST {DEEPSEEK_BASE_URL}/v1/tools/asr`（multipart WAV）；`openai` 使用 `POST {ASR_BASE_URL}/audio/transcriptions` |
| `ASR_API_KEY` / `ASR_BASE_URL` / `ASR_MODEL` / `ASR_LANGUAGE` | — / OpenAI / `whisper-1` / `zh` | 只用于 `openai` 兼容服务；DeepSeek ASR 自动复用 `DEEPSEEK_API_KEY`/`DEEPSEEK_BASE_URL`。真实 ASR 只在判停后返回 `asr_final`，不产生 partial |
| `TTS_PROVIDER` | `mock` | `deepseek` 使用官方 `POST {DEEPSEEK_BASE_URL}/v1/tools/tts`（24 kHz PCM）；`openai` 使用 `POST {TTS_BASE_URL}/audio/speech`（`response_format:"pcm"`） |
| `TTS_API_KEY` / `TTS_BASE_URL` / `TTS_MODEL` | — / OpenAI / `gpt-4o-mini-tts` | 只用于 `openai` 兼容服务；DeepSeek TTS 自动复用 `DEEPSEEK_API_KEY`/`DEEPSEEK_BASE_URL` |
| `TTS_VOICE` | `tide`（deepseek）/ `alloy`（openai） | 网关回退音色；App 的 `start.voice`（自动朗读设置）优先，通话中可由 `set_voice` 切换。DeepSeek 只接受 `stella` / `tide` |
| `VAD_THRESHOLD` / `VAD_SILENCE_MS` / `VAD_MIN_SPEECH_MS` / `VAD_MAX_SPEECH_MS` / `VAD_PREROLL_MS` | `0.018` / `800` / `250` / `15000` / `300` | 服务端 VAD 参数 |
| `MOCK_ASR_TEXT` | 空 | 覆盖 mock ASR 文本（联调固定台词） |
| `VAD_DEBUG` | 未设置 | 设为 `1` 时每秒打印收到的 RMS/帧数（仅调试） |

启动：

```bash
cd server/voice-gateway
node src/server.js
```

Android 真机默认地址 `ws://127.0.0.1:8787/ws/voice-chat`，通过 `adb reverse tcp:8787 tcp:8787` 映射到电脑；局域网/公网应使用 `wss://`（当前 Android 壳为开发阶段放开了 cleartext 与 WebView mixed-content）。

## 9. 后续演进（未实现）

- 自动 barge-in：在 `speaking` 阶段保留低灵敏度 VAD/回声消除，检测到用户开口就发 `interrupt`。
- 句级流式 TTS：当前等 LLM 全文完成后才开始合成（延迟高于生产级语音 Agent）。
- 真实 ASR 的 partial 识别。
- 端到端鉴权、限流、TLS 终止、持久化会话。
- iOS 后台/锁屏的完整真机联调（需 macOS/Xcode；且需评估 `voip` 后台模式是否应改为仅 `audio`）。
