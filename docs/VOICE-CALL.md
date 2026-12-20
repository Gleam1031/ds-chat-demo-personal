# 语音通话功能：探查、实施计划与联调记录

> 日期：2026-12-16（2026-12-17 更新语音通话 UI；2026-12-18 接入 DeepSeek 官方语音）　设备：vivo V2444A（Android 15 / API 35，720×1608）　应用版本：v1.0.8（versionCode 108）
> 接口契约见 [VOICE-CALL-PROTOCOL.md](./VOICE-CALL-PROTOCOL.md)；壳工程总体架构见 [ARCHITECTURE.md](./ARCHITECTURE.md)。

| 入口操作表（输入栏「+」→ 语音通话） | 通话中：正在聆听 | 通话中：正在回答（字幕 + 原生播放） |
|---|---|---|
| ![语音通话入口操作表](./voice-call-sheet.png) | ![语音通话聆听中](./voice-call-listening.png) | ![语音通话回答中](./voice-call-speaking.png) |

| 输入栏（空输入：语音输入 + 「+」+ 发送） | 浅色主题：点开「+」 | 深色主题：点开「+」 |
|---|---|---|
| ![输入栏空输入](./voice-call-plus-empty.png) | ![浅色附件面板](./voice-call-plus-menu.png) | ![深色附件面板](./voice-call-plus-menu-dark.png) |

## 1. 探查结果（施工前）

| 项目 | 现状 |
|---|---|
| 前端 | `../chat-demo`（DeepSeek 官方 chat-demo，MIT，React 18 + rspack 2.0.2 + zustand + idb），**独立 git 仓库**；壳工程只通过 `patches/0001-chat-demo-customizations.patch` 改上游 |
| Web 产物 | `chat-demo` 用 `rspack build -c rspack.config.ts` 输出 `chat-demo/dist`，复制到 `deepseek-shell/dist`，再由 `scripts/apply-shell-ui.mjs` 注入 `scripts/ui/shell-*.{js,css}`；此前构建步骤是手工串起来的 |
| Capacitor | `@capacitor/core` / `android` / `ios` 8.6.2；`appId=com.dsdemo.shell`、`appName=DS Demo`、`webDir=dist` |
| Android | `minSdk 24`、`targetSdk 36`；`MainActivity` 原为空壳 `BridgeActivity`；Manifest 只有 `INTERNET` / `RECORD_AUDIO` / `MODIFY_AUDIO_SETTINGS`；无任何原生插件 |
| iOS | SPM 方式（`CapApp-SPM`），`AppDelegate` + `SceneDelegate`，`Info.plist` 仅有麦克风说明（用于已有语音输入）；无插件，无后台模式 |
| 服务端 | **不存在**任何服务端、后端或 `/ws/voice-chat`；chat-demo 原本直连 DeepSeek，语音输入/朗读也走 DeepSeek 远景接口；`ws` 依赖未安装 |
| 已有语音相关 UI | chat-demo 内有本地 WebView 录音（`getUserMedia`）与朗读（`<audio>`/AudioContext），但**不是实时 PCM 通话**，且不满足“不用录完整文件再返回 / 不用 `<audio>` 作为后台播放”的约束 |
| 构建工具 | JDK 21（`C:\Android\jdk-21`）、Android SDK（`C:\Android\Sdk`）、Node 24.22.1、Python 3.12；**本机无 macOS/Xcode，iOS 只能产出代码与配置，不能编译/真机验证** |

### 既有约束

- 壳层 UI 通过 `scripts/ui/` 注入，不进入 chat-demo 的 React 树；`.frame` 上不能写 `:has()` / CSS 自定义属性（长会话性能约束）。
- 不能破坏文本聊天：语音通话本体不改 chat-demo 源码；输入栏入口与布局通过 `patches/0001` 调整——点输入栏「+」在下方展开微信式四宫格附件面板（拍摄 / 相册 / 语音通话 / 文件）。右侧始终保留语音输入、「+」与发送（生成中为停止）按钮；空输入时发送键为禁用外观。
- 不直接手改 `dist/` 作为最终方案：新增 `scripts/build-web.mjs` / `scripts/build-android.mjs` 把“补丁 → rspack → 复制 → 注入 → cap copy → gradle → 复制 APK”串成可重复流程。

## 2. 实施计划与实际进度

| 阶段 | 计划 | 状态 |
|---|---|---|
| 1 | 探查仓库并输出实施计划（本节） | ✅ |
| 2 | 定义 `/ws/voice-chat` 协议与音频格式；无服务端则先做 mock 网关 | ✅ `docs/VOICE-CALL-PROTOCOL.md` + `server/voice-gateway`（VAD、mock ASR/LLM/TTS、DeepSeek 官方 LLM/ASR/TTS、OpenAI 兼容 ASR/TTS 适配器、测试） |
| 3 | 原生层：Android 权限/前台服务/实时 PCM 采集与播放/听筒扬声器/耳机路由；iOS 权限/后台模式/CallKit/AVAudioEngine | ✅ 代码与配置完成；Android 已编译真机验证，**iOS 未编译** |
| 4 | Web 层：状态机、WebSocket、断线重连、通话 UI、开始/结束/静音/扬声器/打断/字幕 | ✅ `scripts/ui/shell-voice-call.{js,css}` |
| 5 | 联调验收（权限、判停、TTS、扬声器、后台/锁屏、打断、重连） | ✅ Android 主体通过（见第 5 节）；iOS 待 macOS 编译与真机测试 |
| 6 | 可重复构建流程 | ✅ `node scripts/build-web.mjs` / `node scripts/build-android.mjs`；本机已验证构建成功 |
| 7 | 输入栏布局：微信式「+」附件面板（拍摄/相册/语音通话/文件），发送键始终显示 | ✅ 通过补丁修改 chat-demo 的 `ChatInput.tsx` / `ChatInput.module.css` / `icons.tsx` / i18n；真机验证面板、相册、拍摄、文件、语音通话入口与发送键 |

## 3. 最终实现

### 3.1 服务端 / mock 网关

目录 `server/voice-gateway/`（独立 `ws` 依赖，运行时 Node ≥ 20.12）：

```
src/server.js           HTTP /health + WebSocket /ws/voice-chat
src/session.js          单连接编排：VAD → ASR → LLM → TTS、打断、历史与 30 分钟清理
src/vad.js              16 kHz s16le 能量 VAD（20 ms 帧、RMS 阈值、静音判停、预录、最短/最长语音）
src/config.js           环境变量与音频常量
src/load-env.js         自动加载网关根目录 .env（外部环境变量优先）
src/providers/mock.js   内置演示台词 / 流式 mock LLM / 24 kHz 提示音 TTS
src/providers/deepseek-llm.js  DeepSeek（OpenAI 兼容）chat-completions SSE 流
src/providers/deepseek-audio.js  DeepSeek 官方 ASR（/v1/tools/asr）与 TTS（/v1/tools/tts，24 kHz PCM 流）
src/providers/openai-audio.js  OpenAI 兼容 ASR（multipart WAV）与 TTS（pcm 流）
src/providers/audio-shared.js  WAV 头与 TTS 响应流切块公共工具
src/providers/index.js  provider 选择（mock 永远可兜底）
test/vad.test.js        VAD 单测
test/gateway.test.js    WebSocket 全链路 + interrupt 集成测试
test/deepseek-audio.test.js  DeepSeek ASR/TTS 适配器请求与流式单测
```

- 默认 `ASR_PROVIDER=mock / LLM_PROVIDER=mock / TTS_PROVIDER=mock`，无需任何密钥即可跑通全链路（mock TTS 产出可听见的提示音，用于验证播放链路）。
- 网关会自动读取 `server/voice-gateway/.env`（Node ≥ 20.12）。真实 DeepSeek：填入 `DEEPSEEK_API_KEY`，并设置 `LLM_PROVIDER=deepseek`、`ASR_PROVIDER=deepseek`、`TTS_PROVIDER=deepseek`；ASR/TTS 自动复用 DeepSeek key 与 `DEEPSEEK_BASE_URL`，ASR 自动识别语种。TTS 音色由 App 的自动朗读设置传入（`stella` / `tide`）；网关 `TTS_VOICE` 只作为未传音色时的回退，默认 `tide`。OpenAI 兼容服务仍用 `openai` provider 单独配置。
- 半双工：一轮从 `asr_final` 到 `tts_end` 之间丢弃上行 PCM；支持客户端 `interrupt` 中止 LLM/TTS。
- 协议细节、错误码、重连语义见协议文档。

### 3.2 Android 原生层

新增：

- `android/app/src/main/java/com/dsdemo/shell/voice/VoiceCallPlugin.java`
  - Capacitor 插件 `VoiceCall`；权限（`RECORD_AUDIO`、`POST_NOTIFICATIONS`）；方法 `start/stop/setCaptureEnabled/setMuted/setSpeaker/play/finishPlayback/stopPlayback/getState/checkPermissions/requestPermissions`；事件 `audioFrame/routeChange/playbackDrained/audioInterruption/error`。
- `.../voice/VoiceAudioEngine.java`
  - 采集：`AudioRecord`（`VOICE_RECOGNITION`，16 kHz mono s16le，40 ms/帧，base64 事件）。半双工/静音时**释放** `AudioRecord`，恢复时**重建**（解决部分机型 `stop()` 后复用录音读到持续静音的问题）。
  - 播放：`AudioTrack`（`MODE_STREAM`、USAGE_VOICE_COMMUNICATION、SPEECH），队列+播放线程；`finishPlayback(token)` 等播放头追上写入帧数后发 `playbackDrained{token}`。
  - 路由：API 31+ 通过 `getAvailableCommunicationDevices()` + `setCommunicationDevice()` 切扬声器/听筒/有线/蓝牙/USB，旧系统回退 `setSpeakerphoneOn()` + 蓝牙 SCO；`AudioDeviceCallback` 监听耳机插拔并重发路由；启动后 400 ms 再应用一次（规避首帧路由尚未就绪）。
  - 音频焦点（`AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE`）与丢失通知；`PARTIAL_WAKE_LOCK`。
- `.../voice/VoiceCallService.java`
  - 麦克风类型前台服务（`foregroundServiceType="microphone"`），通知渠道 `ds_voice_call`，`foregroundId=7001`，低优先级、ongoing、category=call，点击返回 App。
- `MainActivity.java`：`onCreate` 里 `registerPlugin(VoiceCallPlugin.class)`；开发阶段放开 WebView mixed-content（见第 4 节）。
- `AndroidManifest.xml`：新增 `FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_MICROPHONE`、`POST_NOTIFICATIONS`、`WAKE_LOCK`，声明 `.voice.VoiceCallService`（`foregroundServiceType="microphone"`），`android:usesCleartextTraffic="true"`（开发用，见限制）。
- `android/app/build.gradle` 版本保持 `versionCode 108 / versionName "1.0.8"`（未发版）。

### 3.3 iOS 原生层

新增：

- `ios/App/App/VoiceCallPlugin.swift`：Capacitor 插件（`CAPPlugin & CAPBridgedPlugin`，JS 名 `VoiceCall`），麦克风权限、`AVAudioSession`、`AVAudioEngine`、`CXProvider/CXCallController`（CallKit 外呼/结束/回调）、方法/事件与 Android 对齐。
- `ios/App/App/VoiceAudioEngine.swift`：`AVAudioEngine` 采集（tap → `AVAudioConverter` → 16 kHz s16le → base64）与播放（`AVAudioPlayerNode` 调度 24 kHz Float32 buffer，`.dataPlayedBack` 回调计数，`finishPlayback(token)` 排空后发 `playbackDrained`）；路由/中断/媒体服务重置监听；扬声器切换用 `overrideOutputAudioPort`。
- `SceneDelegate.swift`：bridge 就绪（`capacitorViewDidAppear`）后手动 `bridge.registerPluginInstance(VoiceCallPlugin())`（因为插件源码在 App target，不在 `node_modules` 插件包中，`cap sync` 不会写进 `packageClassList`）。
- `App.xcodeproj/project.pbxproj`：把两个 Swift 文件加入 App target 的 Sources。
- `Info.plist`：更新 `NSMicrophoneUsageDescription`；新增 `UIBackgroundModes = [audio, voip]`、`NSLocalNetworkUsageDescription`、ATS 开发放行（`NSAllowsArbitraryLoads` / `NSAllowsLocalNetworking`）。

> iOS 代码尚未在 Xcode 中编译。已知待验证点见第 6 节。

### 3.4 Web 层

- `scripts/ui/shell-voice-call.js`（壳层 IIFE，无构建依赖）：
  - 入口：输入栏右下角「+」展开的附件面板中的「语音通话」。该按钮由 chat-demo 的 `ChatInput` 派发 `dsh:voice:open` 事件，壳层监听后弹出微信式底部操作表；不再有悬浮电话按钮。
  - 入口操作表：全屏遮罩（背景模糊）+ 底部白色操作表「语音通话 / 设置通话 / 取消」。点「取消」或遮罩空白处关闭；点「语音通话」直接开始通话；点「设置通话」进入网关设置页（顶部有返回与关闭按钮），保留网关地址配置和「开始通话」按钮。
  - 通话页（参考微信）：深绿色柔焦背景，上方白色圆角头像块 + “DeepSeek”，中间轻量字幕（只展示当前一轮，不再使用常驻卡片），下方「••• 正在聆听 / 正在思考 / 正在回答」状态，底部三个大圆钮：左（聆听时切换静音；思考/回答时变为打断）、中（红色挂断）、右（扬声器/听筒切换）。通话页没有顶栏。
  - 状态机：`idle / connecting / listening / thinking / speaking / interrupted / reconnecting`；半双工在 `asr_final` 关闭采集、`tts_end` + 原生 `playbackDrained` 后恢复；思考/回答时左侧圆钮变为方块图标（`aria-label=打断`），点击发送 `interrupt`、原生 `stopPlayback`、进入 450 ms `interrupted` 后回 `listening`。
  - WebSocket：连接/重连（最多 6 次，500 ms 起指数退避）、`start` 握手、PCM 上行、下行 TTS 推送原生有序队列、`turnId`/`token` 对齐、错误提示、原生事件绑定。
  - 音色跟随：每次连接/重连的 `start` 携带 `voice = localStorage['chat-demo:tts-voice']`（`stella` / `tide`，缺省 `tide`，与 chat-demo 的自动朗读设置共用）；通话中每 700 ms 检查一次设置，变化时发送 `set_voice`，网关下一轮 TTS 生效。挂断后停止检查。
  - 字幕用 DOM `textContent` 写入（不拼 HTML），流式文本用 rAF 合并更新。
- `scripts/ui/shell-voice-call.css`：入口操作表（含滑入动画）、设置页、通话页（背景/头像/三点状态/三个圆钮）、当前一轮字幕、安全区适配、低高度屏幕与 `prefers-reduced-motion` 适配。
- `scripts/apply-shell-ui.mjs`：把 `shell-voice-call.{css,js}` 加入注入清单（因此每次 `dist` 重建后都会自动注入，不手改 dist）。
- 输入栏「+」附件面板（通过 `patches/0001` 改 chat-demo 源码，`ChatInput.tsx` + `ChatInput.module.css`）：点「+」时先收起键盘，在输入栏下方展开整宽面板，四宫格卡片为「拍摄 / 相册 / 语音通话 / 文件」。图标和标签都在同一圆角卡片内，图案面积缩小（图标 20px，卡片约 80×66px @360 宽）以增大留白；配色按参考图：浅色面板 `#ffffff` / 卡片 `#f5f5f5` / 黑字，深色面板 `#0f0f0f` / 卡片 `#3c3c3c` / 浅字 `#f2f2f2`。
- 面板动画（性能版）：面板 `position: fixed` 贴合视口底部，展开/收起只动 `transform`/`opacity`（0.26s，`cubic-bezier(0.22,0.61,0.36,1)`），输入栏用同步 `translate3d` 上移；上移距离在打开时按「输入栏底边 + 面板高度 + 8px - 视口高度」计算（并监听 resize），**不逐帧改变布局高度**、**不写 `<html>` 属性**（避免长会话整棵 DOM 重算样式）。提示语保留在布局中，被固定面板遮挡，面板收起后自然露出（不再用全局属性隐藏）。卡片按压有缩放反馈，`prefers-reduced-motion` 下关闭动画。展开/收起时保留面板 DOM，`visibility` / `aria-hidden` / `tabIndex` 同步；点击面板外、输入框聚焦、再次点「+」或选择任一项时收起。
- 相册：新增隐藏 `<input type="file" accept="image/*" multiple>` 与 `albumInputRef`，选图后走原有 `acceptFiles` → 附件上传/预览链路；「拍摄」仍是 `capture="environment"` 的相机 input，「文件」仍是通用文件选择。相机与文件的 IconButton 从工具行移除（保留原隐藏 input、上传与附件逻辑）；右侧始终保留语音输入、「+」与发送（生成中切换为停止），空输入时发送键为禁用外观；新增 `IconAlbumOutline16`、`IconPlusCircleOutline16`、`IconPhoneOutline16` 与 i18n `album`（同时将 `takePhoto`/`uploadFile` 文案改为「拍摄」/「文件」）。
- 语音通话本体与全屏 UI 仍为壳层注入；文本聊天的输入、发送、附件、会话与设置逻辑未改。

### 3.5 可重复构建

```bash
# Web：应用 patches（幂等）→ rspack build → 复制到 shell/dist → 注入壳层资源
node scripts/build-web.mjs

# Android 一条命令：build-web → cap copy android → gradlew assembleDebug → 复制 APK
node scripts/build-android.mjs
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
#       ../DS-Demo-v1.0.8.apk（按 build.gradle 的 versionName 复制）
```

- 也新增 npm scripts：`build:web`、`build:android`、`gateway`（启动网关）、`gateway:test`。
- 之前的增量流程仍然可用：`node scripts/apply-shell-ui.mjs` → `node node_modules/@capacitor/cli/bin/capacitor copy android` → `gradlew.bat assembleDebug`。

## 4. 权限与后台配置

### Android

| 权限 | 用途 |
|---|---|
| `RECORD_AUDIO` | 原生 `AudioRecord` 采集（运行前请求） |
| `POST_NOTIFICATIONS` | 前台服务通知可见（Android 13+，不阻塞通话） |
| `FOREGROUND_SERVICE` / `FOREGROUND_SERVICE_MICROPHONE` | 麦克风前台服务（Android 14+ 必需） |
| `MODIFY_AUDIO_SETTINGS` | 路由/扬声器切换 |
| `WAKE_LOCK` | 锁屏时保持采集/播放（partial wake lock，2 小时上限） |

- 前台服务声明：`.voice.VoiceCallService`，`foregroundServiceType="microphone"`；服务在 `onStartCommand` 用 `startForeground(7001, notification, FOREGROUND_SERVICE_TYPE_MICROPHONE)`（API 29+）。
- 实测：`dumpsys activity services com.dsdemo.shell` 输出 `isForeground=true foregroundId=7001 types=0x00000080`，通知标题 `DS Demo 语音通话`、内容 `正在通话中，点击返回`。

### iOS

- `NSMicrophoneUsageDescription`（语音输入和语音通话）。
- `UIBackgroundModes`：`audio`、`voip`（按需求加入；`voip` 在 App Store 审核中通常需配合 PushKit，生产建议仅保留 `audio` 或实现 PushKit，见限制）。
- `NSLocalNetworkUsageDescription`（局域网网关）。
- `NSAppTransportSecurity`：`NSAllowsArbitraryLoads=true`、`NSAllowsLocalNetworking=true`（开发/局域网用 `ws://`；生产应删掉并改用 `wss://`）。
- `AVAudioSession`：`playAndRecord` + `voiceChat` + `.allowBluetooth` + `.defaultToSpeaker`；CallKit 激活时重新配置会话。
- 注意：`cap sync` 会重写 `ios/App/App/capacitor.config.json` 的 `packageClassList`；本项目**不依赖**它（SceneDelegate 运行时注册），所以不会被覆盖。

### 开发阶段的明文放行（重要）

- Android：`android:usesCleartextTraffic="true"` + `WebSettings.setMixedContentMode(MIXED_CONTENT_ALWAYS_ALLOW)`，用于从 `https://localhost` 页面连 `ws://` 网关。**生产应改用 `wss://` 并移除这两处。**
- iOS：ATS 放行见上。
- 真机默认网关 `ws://127.0.0.1:8787/ws/voice-chat`，配合 `adb reverse tcp:8787 tcp:8787` 使用；也可在「设置通话」页修改为局域网/公网 `wss://` 地址（保存在 `localStorage['dsh.voice.gateway.v1']`）。

## 5. 联调步骤与结果（Android 真机）

### 5.1 自动化测试

```bash
cd server/voice-gateway
node --test
```

结果：**8/8 通过**（VAD 判停/预录/短噪声忽略；WebSocket 全链路 start → audio → asr_partial/final → llm_delta → tts_audio_chunk → tts_end；interrupt 返回 `tts_end reason=interrupted`；DeepSeek ASR/TTS 适配器的请求体、multipart WAV、24 kHz PCM 分块与错误处理；DeepSeek TTS 语音参数的 `start`/`set_voice` 切换与非法值回退）。

### 5.2 真机步骤与观察

环境：vivo V2444A（Android 15/API 35），`adb reverse tcp:8787 tcp:8787`，网关 `node src/server.js`（默认 mock providers），App 通过 `node scripts/build-android.mjs` 构建后 `adb install -r`。

| 步骤 | 结果 |
|---|---|
| 入口操作表 | 点「+」→「语音通话」后 `data-view=sheet`，显示三行「语音通话 / 设置通话 / 取消」与模糊遮罩；点「设置通话」→ `setup`，点返回回到 `sheet`；取消或点遮罩空白处关闭（`overlay.hidden=true`）；点「语音通话」→ `call` |
| 操作表 → 设置通话 → 开始通话（撤销权限后重新授权） | 点「设置通话」可编辑网关并返回；点「语音通话」或设置页的「开始通话」后系统弹出「“DS Demo”请求使用麦克风」，点「使用应用时允许」后通话正常开始；`POST_NOTIFICATIONS` 随后也变为 granted；状态进入 `listening`，`getState()` 返回 `running:true, captureEnabled:true, speaker:true` |
| 原生采集与自动判停 | 网关持续收到 40 ms PCM 帧（调试日志约 25 帧/秒）；对着电脑播放的语音/测试音，服务端 VAD 输出 `speech-start` / `speech-end`，并完成 `asr_final → llm_delta → tts_audio_chunk → tts_end`；App 字幕显示 mock ASR 文本和流式回复 |
| DeepSeek 真实服务 | `.env` 自动加载后 `/health` 的 providers 为 `deepseek/deepseek/deepseek`。直接调用：TTS 生成 2.9 秒中文语音（24 kHz PCM），降采样到 16 kHz 后 ASR 还原文本与原文一致；LLM 返回“网关正常”。再通过 WebSocket 注入 TTS 生成的 3.4 秒中文语音（16 kHz PCM，VAD 判停）：网关返回 `asr_final`（文本一致）→ `llm_delta`（完整答复）→ `tts_audio_chunk` 共 299,520 字节 → `tts_end`。App 真机使用默认网关连上真实网关后进入 `listening`，结束后前台服务停止。真实调用产生少量 API 用量 |
| 音色跟随自动朗读设置 | 将 App 的 `chat-demo:tts-voice` 设为 `stella` 后发起通话，网关日志显示 `start ... voice=stella`；通话中改为 `tide`，约 1 秒后网关日志出现 `voice=tide`；挂断后连接关闭。单元测试覆盖 `start.voice`、`set_voice` 对 DeepSeek TTS 的传递以及非法音色回退 |
| 半双工时序（合成 PCM 注入经 Capacitor native bridge，仅在测试脚本中） | 观测到 `listening(0ms) → thinking(≈740ms) → speaking(≈990–2664ms) → listening(≈4200ms 播放排空后)`；助手字幕完整；native `playbackDrained{token}` 与 `turnId` 对齐 |
| TTS 播放 | mock TTS 约 20–29 个 100 ms 块；`speaking` 持续到音频排空才回 `listening`；原生 `AudioTrack` 走通信用途流式播放，不是 `<audio>` |
| 扬声器切换 | 点击右侧圆钮：`setSpeaker(false)` → `speaker:false`，圆钮 `data-off=true`、aria-label 变为「听筒」；再点恢复白色/扬声器；日志路由在 `bluetooth`（测试机当时连着蓝牙）与 `speaker` 间切换；新 UI 不显示路由/meta 文本，只保留图标状态 |
| 静音/取消静音 | 聆听时左侧圆钮显示麦克风；点击后 `muted:true`，`data-off=true` 显示斜杠；再点恢复 `muted:false`。思考/回答时该钮变为打断，不再提供静音（半双工采集已关闭） |
| 手动打断 | 在 `thinking` / `speaking` 时左侧圆钮变为方块（aria-label=打断）：客户端发送 `interrupt`、原生停止播放；UI `speaking → interrupted → listening`（约 450 ms），随后圆钮恢复麦克风与当前静音状态；网关日志 `turn=<id> interrupted` |
| 通话画面 | 360×724 视口下：头像块 94×94、名称 DeepSeek、状态「••• 正在聆听/思考/回答」、三个 64px 圆钮（麦克风 / 红色挂断 / 扬声器）正常渲染，通话页无顶栏；当前一轮用户/助手字幕居中显示（无字幕时留空），历史轮次不展示 |
| 字幕 | 字幕区域只显示当前一轮的 user + assistant；短句/流式文本在 thinking/speaking 期间实时更新并由中间区域展示。本轮 UI 状态用临时脚本化 WebSocket 网关发送 `asr_final` / `llm_delta` / `tts_audio_chunk` 触发验证（不写入仓库） |
| 断线重连 | 杀掉并重启网关：客户端自动重连，使用原 `sessionId` 重新 `start`，UI 回到 `listening`；服务端保留已完成对话历史（未完成轮丢弃） |
| 后台/锁屏（聆听） | 锁屏后 `mWakefulness=Asleep` 持续 6 秒；网关帧计数持续增长（如 5961 → 6965），WebSocket 不断、采集继续；`dumpsys` 显示前台服务 `isForeground=true`，通知存在 |
| 后台/锁屏（播放） | 在 `speaking` 时锁屏；1.7 秒后 `mWakefulness=Asleep`、`dumpsys audio` 的 `Playback active: true`、UI 仍为 `speaking`；等待后原生播放排空，UI 回到 `listening`（期间 WebView/网关保持事件收发） |
| 文本聊天不受影响 | 输入栏布局调整只移动了相机/文件/语音通话入口，并恢复始终显示的发送键（空输入为禁用外观、生成中为停止键）；原有隐藏 input、上传、草稿、发送与设置逻辑未改；真机打开 App 后欢迎页/输入框/设置正常渲染。为避免污染用户会话，语音联调期间未发送新的文本消息 |
| 「+」附件面板 | 空输入时右侧依次显示语音输入、「+」与禁用外观的发送键；点「+」后面板固定贴合视口底部（360×94 CSS px），输入栏上移 74px 后与面板保留 8px 间距，四项为「拍摄 / 相册 / 语音通话 / 文件」。点「文件」打开系统文档选择器（`com.android.documentsui/.picker.PickActivity`）；点「拍摄」打开系统相机（`com.android.camera/.CameraActivity`）；点「相册」打开系统照片选择器（`com.android.providers.media.module/...PhotoPickerGetContentActivity`，系统 UI 显示「照片 / 相册」）；点「语音通话」弹出通话操作表（语音通话 / 设置通话 / 取消）。各选择器返回后输入栏恢复 |
| 键盘/收起 | 键盘打开（WebView 高度 448 CSS px）时点「+」，键盘收起（`innerHeight` 回到 724）并在输入栏下方展开面板；输入栏上移量仍为 74px、面板仍为 360×94（说明偏移计算不依赖键盘高度）。提示语保留原位、被面板遮挡，面板收起后露出。点击/聚焦输入框会收起面板；点击消息区域（面板外）也会收起 |
| 面板外观/配色 | 手机上面板铺满屏幕宽度；卡片为 80×66 CSS px、图标 20px、图标与标签同在卡片内。实测样式：浅色面板 `rgb(255,255,255)`、卡片 `rgb(245,245,245)`、文字 `rgb(0,0,0)`；深色面板 `rgb(15,15,15)`、卡片 `rgb(60,60,60)`、文字 `rgb(242,242,242)`，与参考图取色一致 |
| 展开/收起动画 | 面板固定贴底，动画期间高度恒为 94 CSS px、输入栏根高度恒为 106px（不再逐帧改布局）。展开采样（约 35ms）：面板 top 724 → 692 → 667 → 651 → 638 → 633 → 631 → 630，输入栏底边 696 → 671 → 651 → 639 → 628 → 625 → 623 → 622；收起反向 630 → 662 → 687 → 703 → 713 → 719 → 722 → 724。首页 360px 宽 rAF：展开 29 帧平均 16.7ms / p95 16.7ms / 最大 16.7ms；收起 27 帧平均 16.7ms / p95 16.8ms / 最大 16.8ms |
| 发送键 | 始终显示在右侧末尾：空输入时为禁用外观，输入文字/添加附件后高亮，生成中切换为停止键；清空草稿后恢复禁用外观（按钮仍在） |

### 5.3 复现测试的方法

1. 启动网关：`cd server/voice-gateway && node src/server.js`（自动读取目录下 `.env`，Node ≥ 20.12；无密钥用 mock）。真实 DeepSeek：在 `.env` 中填写 `DEEPSEEK_API_KEY=`，令 `LLM_PROVIDER=deepseek`、`ASR_PROVIDER=deepseek`、`TTS_PROVIDER=deepseek`；ASR/TTS 复用同一个 key。TTS 音色由 App 的自动朗读设置传入，`TTS_VOICE` 只是回退默认（`tide`）。诊断可加 `VAD_DEBUG=1`。
2. `adb reverse tcp:8787 tcp:8787`；构建并安装 `node scripts/build-android.mjs` 产出的 APK。
3. 点输入栏右下角「+」→「语音通话」→ 弹出操作表；首次在「设置通话」填好网关地址后返回，点「语音通话」开始（也可在设置页直接点「开始通话」）→ 允许麦克风 → 对着手机说话，停顿约 0.8 秒自动发送。
4. 观察界面状态与网关日志；聆听时点左侧圆钮静音，思考/回答时点左侧圆钮打断，右侧圆钮切换扬声器/听筒，中间红色按钮结束。
5. 后台/锁屏测试：`adb shell input keyevent 26` 锁屏，另开终端观察网关日志的帧数与 `dumpsys audio` 的 `Playback active`；建议同时用 `adb logcat` 检查是否被厂商省电策略杀进程。

> 说明：上述测试中没有真实人工说话；自动判停通过电脑外放语音/测试音和测试用的 PCM 帧注入触发。合成的 PCM 注入走的是**原生事件桥 → Web 层 → WebSocket → 网关 → 原生 TTS 播放**的真实路径，只是替代了麦克风输入；真实麦克风采集也持续被网关接收（帧计数）。本轮新 UI 的通话状态另用临时脚本化 WebSocket 网关（未写入仓库）发送 `asr_final` / `llm_delta` / `tts_audio_chunk` 触发，未使用或改动用户的聊天会话。

## 6. 已知限制

1. **iOS 尚未编译与真机验证**。本机没有 macOS/Xcode；`VoiceAudioEngine.swift` / `VoiceCallPlugin.swift` 是照 Capacitor 8 与 iOS 15+ API 编写的，可能有编译细节需在 Xcode 修正。特别是 CallKit + AVAudioSession 激活时序、Swift 并发/生命周期、`cap sync` 后 `SceneDelegate` 注册是否生效，需要真机确认。
2. **iOS 后台/锁屏**：请求了 `audio` + `voip` 后台模式并做了 CallKit/AVAudioSession 桥接，但 WKWebView 后台网络/JS 是否持续、VoIP 模式是否满足 App Store，都未验证；生产建议评估 native WebSocket 或仅保留 `audio` + CallKit 的本地通话界面。`voip` 后台模式若无 PushKit 可能被审核拒绝。
3. **WebView 后台定时器节流**：Android 锁屏时 JS `setTimeout` 被明显节流（实测 CDP 注入循环卡住）。正常语音的采集帧、WebSocket 消息、原生播放完成事件是事件驱动的，不受影响；但**重连退避、450 ms 打断提示、rAF 字幕更新**等依赖定时器/渲染的代码可能延迟。断线重连在锁屏时有延迟甚至要等亮屏（重连逻辑仍会执行）。
4. **未做自动 barge-in**：半双工，播放时麦克风关闭；需要用户点思考/回答时左侧的打断圆钮。协议已预留 `interrupt`，客户端/服务端处理就绪；自动语音检测打断需要全双工 + 回声消除，未实现。
5. **真实 ASR/TTS 验证范围**：DeepSeek 官方 ASR/TTS 已用真实 key 做 API 冒烟和网关全链路验证（TTS 生成的 3.4 秒中文语音注入网关 → VAD → ASR → LLM → TTS；App 真机连接真实网关进入 `listening`），但尚未做真人对着手机说话的长时通话测试；OpenAI 兼容 audio provider 也仍未用真实服务验证。真实 ASR 只在完整音频后返回 `asr_final`，没有 partial；DeepSeek/OpenAI 兼容真实 TTS 都是 24 kHz PCM，其他采样率需要服务端重采样或扩展原生。
6. **TTS 延迟**：LLM 全文生成完才开始合成（句级流式 TTS 未做），mock 可接受，生产体验会偏慢。
7. **安全**：MVP 无鉴权、无 TLS 终止、无速率限制；Android 开发构建开启 cleartext + WebView mixed-content，iOS ATS 放行。生产必须改 `wss://`、加 token 校验、收敛 ATS/cleartext。
8. **服务端会话仅在内存**：服务端重启/30 分钟过期后重连不保留上下文；mock TTS 是提示音而非真实语音；mock ASR 是固定演示台词（不识别真实说话内容）。真实 STT 可接 DeepSeek 官方 `ASR_PROVIDER=deepseek` 或 OpenAI 兼容 `ASR_PROVIDER=openai`。
9. **Android 蓝牙路由**：测试机连接蓝牙时，初始 `setCommunicationDevice(speaker)` 时序可能短暂仍走蓝牙，已加 400 ms 重应用 + 路由变更回调；极端厂商 ROM 行为仍需验证。`VOICE_RECOGNITION` 在部分机型可能与系统通话音质/通路不同，当前以 ASR 可用性优先。
10. **Android 后台被厂商杀进程**：依赖麦克风 FGS + partial wake lock，但未处理电池优化白名单/自启动；vivo 等 ROM 在极端省电下仍可能终止。
11. **iOS 麦克风权限文案与本地网络提示**已配置；首启引导与设置页没有语音通话开关，入口只在输入栏「+」附件面板里（未请求新增设置项）。
12. **版本号未变**：仍为 1.0.8 / 108；是否升版与发布待用户决定。

## 7. 后续建议（优先级）

1. 找一台 Mac，用 Xcode 编译 iOS 目标，重点验证 Swift 编译、CallKit、AVAudioSession 路由、后台音频与锁屏续播；决定是否保留 `voip` 后台模式。
2. Android 真机上用人工说话做一次 10 轮以上回归，调 `VAD_THRESHOLD` / `VAD_SILENCE_MS`（当前阈值 0.018 对远场小音量略敏感，短噪声会用空 `asr_partial` 清字幕）。
3. 生产化：`wss://` + token、移除 cleartext/ATS 放行、原生后台 WebSocket 的备选方案、句级流式 TTS、自动打断。
4. 为 iOS 增加 Mac CI 编译检查；为 Web 层可尝试用 Capacitor 插件测试或 Android instrumentation 覆盖状态机。
