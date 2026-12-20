# DS Demo 项目情况与基础架构报告

> 生成时间：2026-12-07　适用版本：v1.0.7（versionCode 107）
> 依据：`chat-demo/src` 实际源码（`services/api/*`、`services/chat/*`、`settings.ts`）与壳工程配置，非推测。

---

## 一、项目是什么、现在什么状态

**定位**：DeepSeek 官方开源前端 [chat-demo](https://github.com/deepseek-ai/chat-demo)（MIT）的 Capacitor 原生壳，打包成 Android APK。
**出网方式**：客户端**直连** `https://api.deepseek.com`，无任何中转、代理或自有后端；用户的 API Key 只存在本机。
**包名/名称**：`com.dsdemo.shell` / DS Demo。

### 版本脉络

| 版本 | 时间 | 主题 |
|---|---|---|
| v1.0.0 | 2026-11-21 | 首版：壳 + 首启引导 + 关于页 |
| v1.0.1 | 2026-11-24 | 聊天记录搜索、会话置顶、附件查看器 |
| v1.0.2 | 2026-11-24 | 拍照上传、相机图标 |
| v1.0.3 | 2026-11-24 | 个性化（系统提示词 + 思考强度） |
| v1.0.4 | 2026-11-26 | 背景壁纸、自动朗读 |
| v1.0.5 | 2026-11-27 | 毛玻璃气泡框、玻璃不透明度、手机端换行 |
| v1.0.6 | 2026-11-30 | UI 美化页、系统提示词可折叠 |
| v1.0.7 | 2026-12-02 | 内容审核档位（standard / strict），**本地未推送** |

### 当前状态

- 公开渠道：GitHub Releases 到 **v1.0.6**；`main` 远端停在 `3f99743`。
- 本地：HEAD 含 v1.0.7 提交，`main` 领先 origin **2 个提交**（v1.0.7 + `.gitattributes`），**未推送、未建 Release**（用户明确要求暂不发布）。

---

## 二、基础架构

### 2.1 分层

```
┌─────────────────────────────────────────────────────────────┐
│ Android 容器（Capacitor 8.6.2）                              │
│  MainActivity → WebView（https://localhost，加载 dist/）      │
│  └── 系统能力：相机（拍照上传）、返回键、状态栏、安装/升级      │
├─────────────────────────────────────────────────────────────┤
│ 壳层注入（deepseek-shell/scripts/ui/shell-*.{js,css}）        │
│  onboarding（首启引导）· about（关于/许可）· file-viewer       │
│  auto-read（自动朗读开关）                                     │
│  → 挂在 App 的 .frame 里，纯 DOM 注入，不进 React 树           │
├─────────────────────────────────────────────────────────────┤
│ chat-demo SPA（React 18 + rspack + zustand + idb）            │
│  components/（会话、消息、输入、设置、侧栏、壁纸）              │
│  services/                                                    │
│    ├─ api/       client · sse · parseEvent · speech · types   │
│    ├─ chat/      store（状态与流式）· reply（协议/上下文）· db  │
│    ├─ settings.ts（本机设置，localStorage）                    │
│    └─ wallpapers.ts（壁纸元数据 + IndexedDB blob）             │
├─────────────────────────────────────────────────────────────┤
│ 本地持久化                                                     │
│  localStorage：设置（API Key、主题、提示词、思考档位…）          │
│  IndexedDB `chat-demo`：会话、摘要、附件原件（Blob）            │
│  IndexedDB `chat-demo-wallpapers`：壁纸原件（图片/视频 Blob）   │
├─────────────────────────────────────────────────────────────┤
│ 云端：https://api.deepseek.com（Anthropic 兼容 Messages API）  │
│  /models · /anthropic/v1/messages · /anthropic/v1/files       │
│  /v1/tools/asr · /v1/tools/tts                                │
└─────────────────────────────────────────────────────────────┘
```

### 2.2 双仓与"不改上游"原则

```
chat-demo/        上游源码。所有定制改动都通过补丁记录，不直接依赖工作区改动
deepseek-shell/   壳工程：dist（webDir）、Android 工程、壳层脚本、补丁、文档
  patches/0001-chat-demo-customizations.patch   ← 唯一的上游改动入口（208.3 KB，51 文件 +4535/−219）
  scripts/ui/shell-*.js|css                     ← 壳层注入
  scripts/apply-shell-ui.mjs                    ← 注入 + 生成第三方许可清单
```

构建链：

```
rspack build (chat-demo) → dist/ → 拷到 deepseek-shell/dist
  → apply-shell-ui.mjs（注入壳层 UI、生成 THIRD_PARTY_NOTICES）
  → npx cap sync（dist → android/app/src/main/assets/public）
  → gradlew assembleDebug → app-debug.apk
```

**API 地址是构建期注入的**：`createConfig({ apiOrigin })` → 默认 `https://api.deepseek.com`，注入为全局常量 `__API_ORIGIN__`（`src/env.d.ts` 声明）。测试构建把它换成 `http://127.0.0.1:8799` 即可打一个指向 mock 的包。

### 2.3 数据存储

| 位置 | 名称 | 内容 |
|---|---|---|
| localStorage | `chat-demo:api-key` | 用户 API Key |
| | `chat-demo:locale` / `theme-preference` / `location` | 语言、主题、位置（用于 latest_reminder） |
| | `chat-demo:thinking` / `search` | 深度思考、智能搜索开关 |
| | `chat-demo:thinking-level` | 思考强度挡位 0–4（默认 2） |
| | `chat-demo:system-prompt` | 自定义系统提示词（空则用内置） |
| | `chat-demo:tts-voice` / `auto-read` | 朗读音色（自动朗读与语音通话共用）、自动朗读开关 |
| | `chat-demo:content-guard` | 内容审核档位 `standard` / `strict`（v1.0.7） |
| | `chat-demo:glass` | 透明聊天框 + 玻璃不透明度 |
| | `chat-demo:sider-collapsed` | 侧栏折叠 |
| | `chat-demo:wallpapers` | 壁纸开关/强度/元数据（文件本体不在这里） |
| IndexedDB | `chat-demo`（v11） | `sessions`、`sessionSummaries`、`files`、`sessionsStaging`、`filesStaging` |
| IndexedDB | `chat-demo-wallpapers`（v1） | `wallpapers`：key = `launch`/`home`/`chat`，value = `{ blob }` |
| 服务端 | Files API `file_id` | 附件上传一次后长期复用，会话里只存 id |

### 2.4 消息列表窗口化

`chat-demo/src/components/messages/MessageList.tsx`（经 `patches/0001`）只渲染「开头保留区 + 最近窗口 + 折叠提示」：

| 常量 | 默认值 | 含义 |
|---|---|---|
| `WINDOW_HEAD_ROUNDS` | 2 | 始终渲染的会话开头轮数 |
| `WINDOW_RECENT_ROUNDS` | 64 | 默认渲染的最近轮数 |
| `WINDOW_STEP_ROUNDS` | 32 | 向上滚动到折叠边界时每次再展开的轮数 |

一轮 = 一条用户提问 + 它的回答（按用户消息下标切分，只数用户消息）。中间历史以一条 `.windowGap` 提示占位，不进入消息 DOM；用户向上滚动、折叠提示顶边进入「视口上方 400px ~ 视口下方 160px」的带时自动展开一段，并用 `scrollHeight` 增量补回 `scrollTop` 保持阅读位置。展开状态按 `session.id` 隔离，切换会话即回到默认窗口；最后一段展开完（`tailStart <= headEnd`）后折叠提示消失，列表与开头合并。

**窗口化只影响 UI**：`session.messages` 不改，`getVisibleMessages(session)` 仍供 store 的发送 / 重新生成 / 编辑 / 续写 / 重试 / 压缩上下文使用，控制台统计也从完整路径计算，所以请求上下文始终是完整历史。

### 2.5 思考链折叠（v1.0.8）

`chat-demo/src/components/messages/ReplyArea.tsx`（经 `patches/0001`）：

- 历史消息（`streaming === false`）挂载时**默认折叠**；正在生成的这一条默认展开（`useState(streaming)`）。
- 消息 key 带 `session.id`（`${session.id}:${message.id}`）：历史导入的消息 id 是 `1、2…`，不同会话会撞 key，带上会话 id 才能保证切换会话时消息组件重新挂载、思考链回到折叠状态。
- **单击思考链任意位置**（标题或内容）切换折叠；以下情况不触发：
  - 长按 ≥ 450ms 抬起（`LONG_PRESS_MS`）、按下后移动超过 10px（拖选/滚动）、`pointercancel`、`contextmenu`（长按复制/全选菜单）、按下时已有文字选区；
  - 点击链接、按钮（代码块复制、mermaid 切换）、输入框、搜索行等交互元素（`INTERACTIVE_SELECTOR`；搜索行与「查看全部」自身 `stopPropagation`）。

### 2.6 语音通话（Android 已内嵌原生引擎，v1.0.9）

Android 默认链路（本机直连，不依赖电脑）：**原生采集 → 原生 VAD → DeepSeek 官方 ASR → 流式 LLM → 流式 TTS → 原生 AudioTrack 播放**，状态/字幕再同步给 Web UI。

```
Android App（默认本机直连）
  VoiceCallPlugin + VoiceAudioEngine + VoiceCallService（麦克风 FGS）
        │ byte[] 采集帧 / AudioTrack
        ▼
  NativeVoiceSession（原生线程 + Handler，完全脱离 WebView 定时器）
    ├─ VoiceVad（Java：20ms 帧 RMS / 预录 / 静音判停）
    ├─ DeepSeekClient（HTTPS：/v1/tools/asr → /chat/completions SSE → /v1/tools/tts pcm）
    └─ 当前轮字幕 + 最近 24 条消息上下文（仅内存，挂断释放）
        │ 只上报 callState / caption / callError（+ 低频 routeChange）
        ▼
Web 层 shell-voice-call.js：通话 UI、静音/扬声器/打断按钮、音色跟随；不参与采集/播放编排
  · API key 从 App 设置读取后传给原生，仅会话内存；voice 取自动朗读设置（stella/tide）
  · 无 key 或调试开关时原生 mock 兜底；getEmbeddedSnapshot() 用于锁屏/WebView 重载后同步

外部网关调试模式（可选，保留）：Web 状态机/WebSocket → server/voice-gateway（Node+ws）
  · 服务端 VAD + mock/DeepSeek/OpenAI 兼容 providers；iOS 目前仍走此模式
```

- 原「+ → 语音通话」操作表、微信式通话页、三个圆钮、音色跟随、静音、扬声器/蓝牙耳机/耳机/听筒、手动打断、半双工与前台服务/锁屏交互保持不变；`设置通话` 页新增「本机直连 / 外部网关」切换，Android 默认本机直连。
- 音频路由：启动时优先可用通话耳机（蓝牙 SCO/LE、有线、USB），没有通话耳机才默认扬声器；用户手动点右侧圆钮选扬声器后本次通话不再自动改道；通话中耳机连接/断开由 `AudioDeviceCallback` 重新路由。右侧圆钮按实际路由显示扬声器/蓝牙/耳机/听筒图标。
- 本机直连：VAD 判停后原生关闭采集（半双工）；ASR/LLM/TTS 失败为可恢复错误并回 listening；思考/回答时左侧圆钮调 `interrupt()`，原生取消 HTTP、停止 AudioTrack、450 ms 后回 listening；TTS 流完成后等 AudioTrack 排空再恢复采集。原生细节与真机结果见 [VOICE-CALL.md](./VOICE-CALL.md) 3.2、5.3。
- 外部网关调试：上行 16 kHz mono s16le、40 ms/帧 base64；下行 24 kHz mono s16le；`asr_final`/`interrupt`/`tts_end`、`playbackDrained{token}` 与 `start.voice`/`set_voice` 协议不变。网关 `.env` 真实 DeepSeek/OpenAI 兼容配置仍可用。
- 文本聊天不受影响：变更只在 voice 原生包、壳层 voice UI 与其资源注入；未改 chat-demo 源码/patch 或上游构建。
- 详细契约：[VOICE-CALL-PROTOCOL.md](./VOICE-CALL-PROTOCOL.md)；实施/测试记录：[VOICE-CALL.md](./VOICE-CALL.md)。

---

## 三、端口

这里要区分两种"端口"：**网络端口**（TCP）和**接口端点**（endpoint）。

### 3.1 网络端口

**生产 APK 不监听任何端口**，也不开放局域网服务；文本聊天的唯一出站是 `api.deepseek.com:443`（HTTPS）。语音通话（未发版）额外可选连接自建语音网关（开发默认 `ws://127.0.0.1:8787/ws/voice-chat`，生产应为 `wss://`）。

| 端口 | 谁在用 | 用途 | 是否随 APK 发布 |
|---|---|---|---|
| **443** | 应用 → 云端 | HTTPS 全部接口 | 是（文本聊天唯一出站） |
| **8787** | 语音网关（`server/voice-gateway`） | `/ws/voice-chat` 语音通话（开发/自建服务端） | 否（需单独部署） |
| 8090 | `rspack serve`（开发） | Web 开发服务器 | 否 |
| 8799 | 本地 mock 服务 | 联调/自动化测试时替代云端 API | 否（临时脚本） |
| 8099 | 本地静态服务 | 无头浏览器里跑 `dist` | 否（临时脚本） |
| 9222 | headless Chrome | DevTools 协议（自动化测试） | 否 |
| 9223 | `adb forward` | 真机 WebView 调试（`localabstract:webview_devtools_remote_<pid>`） | 否 |

### 3.2 云端接口端点（共 6 个）

根地址：`API_ORIGIN = https://api.deepseek.com`

| # | 方法与路径 | 鉴权 | 用途 | 请求 | 响应 |
|---|---|---|---|---|---|
| 1 | `GET /models` | `Authorization: Bearer <key>` | 校验 Key 是否有效（不计费） | 无 body | 模型列表 / 非 2xx 报错 |
| 2 | `POST /anthropic/v1/messages` | `x-api-key: <key>`（也接受 Bearer） | **聊天主接口**，SSE 流式 | JSON，见第四节 | `text/event-stream`，见第五节 |
| 3 | `POST /anthropic/v1/files` | `x-api-key` + `anthropic-beta: files-api-2025-04-14` | 上传附件，换取 `file_id` | `multipart/form-data`：`purpose` + `file` | `FileObject { id, size_bytes, mime_type, filename, created_at }` |
| 4 | `DELETE /anthropic/v1/files/{file_id}` | 同上 | 删除服务端附件 | — | 204/2xx |
| 5 | `POST /v1/tools/asr` | `Authorization: Bearer` | 语音识别（语音输入） | `multipart/form-data`：`file`（WAV 单声道16bit 或 Ogg Opus；≤120s、≤8MiB） | JSON `{ text }` 全文 |
| 6 | `POST /v1/tools/tts` | `Authorization: Bearer` | 语音合成（朗读） | JSON `{ text, voice_id, format:'pcm', filter_markdown:true }` | **裸 PCM 字节流**（24kHz / 单声道 / 16-bit LE），首帧即 200 |

**附件的 `purpose` 规则**（`FilePurpose`）：

- PDF / Word / PPT → `rich_layout_recognition`（服务端做版面解析）
- 纯文本、代码、表格、电子书 → `user_data`
- 图片 → **不传 purpose 字段**（但请求必须带 `anthropic-beta: files-api-2025-04-14`）

`messages` 请求里只要出现 `image` 或 `document` 块，客户端会自动附带该 beta 头（`hasFile()` 判定）。

---

## 四、云端大模型的**输入流**（请求）

`POST /anthropic/v1/messages`，请求头：

```
x-api-key: <用户 Key>
Content-Type: application/json
Accept: text/event-stream
anthropic-beta: files-api-2025-04-14     ← 仅当消息里含 image/document 块
```

请求体（客户端固定 `stream: true`）：

```jsonc
{
  "model": "deepseek-flash",          // 默认；类型上还有 deepseek-v4-pro
  "system": "…",                      // 自定义提示词，留空则用内置 SYSTEM_PROMPT
  "messages": [ … ],                  // 见 4.2
  "thinking": {                       // 深度思考开关 + 档位
    "type": "enabled",                // 或 disabled
    "budget_tokens": 4096             // 1024/2048/4096/6144/8192（默认 4096）
  },
  "tools": [                          // 服务端工具声明
    { "type": "deepseek_read_url",   "name": "deepseek_read_url" },   // 始终声明
    { "type": "deepseek_web_search", "name": "deepseek_web_search" }  // 仅「智能搜索」开启时
  ],
  "safety_check": { "level": "low" }, // v1.0.7：standard→low（平台默认），strict→high（最高强度）
  "title": { "enabled": true },       // 仅自动起标题的那一次请求才有
  "stream": true
}
```

### 4.1 字段说明

| 字段 | 取值 | 说明 |
|---|---|---|
| `model` | `deepseek-flash`（现用）/ `deepseek-v4-pro` | 客户端常量 `MODEL`，flash 同时支持深度思考与图片输入 |
| `system` | 文本 | 用户自定义优先；留空用内置："该助手为DeepSeek，由深度求索公司创造。" |
| `thinking` | `enabled` + budget / `disabled` | 服务端接受 `budget_tokens`（实测 200），是否精细控制由服务端决定 |
| `tools` | 0–2 个服务端工具 | `deepseek_read_url` 恒开；`deepseek_web_search` 受开关控制（含边想边搜） |
| `safety_check` | `low` / `high` | v1.0.7 内容审核档位映射；`low` 与不传等价 |
| `title` | `{enabled:true}` | 首轮自动写标题；同一响应里通过 `message_delta.title` 返回 |

### 4.2 `messages` 的角色与内容块

会话被转换成「提问 + 有回答的回复」成对轮次，末尾接本轮提问：

| role | content 形态 |
|---|---|
| `latest_reminder` | 纯文本。五段式：`日期,星期,城市,Web,语言`（如「2026年12月7日,星期日,上海市,Web,简体中文」），只在分支首次或内容变化时插入 |
| `user` | 纯文本，或块数组：`{type:'text'}`、`{type:'image'|'document', source:{type:'file', file_id}}`（引用 Files API 上传的附件） |
| `assistant` | 块数组：`text`、`thinking`（带 `signature`）、`server_tool_use`（只回传 `read_link`）、`web_search_tool_result`（不带历史）、`web_fetch_tool_result`（成功时保留 `signature` 供服务端解密网页上下文） |

**上下文裁剪规则**（`reply.ts`）：

1. 失败/无回答的轮次不进上下文；空提问（无文字且无 `file_id`）整轮跳过；
2. **单次请求最多 20 个 `document` 块**，更早的替换为文字「[附件已省略：单次请求最多引用 20 个文档]」并 toast 提示；
3. 续写时末尾追加一条 assistant（prefill）；若其正文与思考都为空，则丢弃以避免服务端拒绝空 prefill。

**附件补传**：服务端报 `file_id` 失效时，客户端最多重传重发 2 次（退避 1s/2s/4s）。

---

## 五、云端大模型的**输出流**（SSE 响应）

响应类型 `text/event-stream`；SSE 的 `event:` 名与 JSON 里的 `type` 一致；**以 `message_stop` 结束，不发 `[DONE]`**。

### 5.1 典型事件序列

```
event: message_start            { message: { id, model, usage } }
event: content_block_start      { index:0, content_block:{ type:'thinking', thinking:'' } }
event: content_block_delta      { index:0, delta:{ type:'thinking_delta', thinking:'…' } }
event: content_block_delta      { index:0, delta:{ type:'signature_delta', signature:'…' } }
event: content_block_stop       { index:0 }
event: content_block_start      { index:1, content_block:{ type:'text', text:'' } }
event: content_block_delta      { index:1, delta:{ type:'text_delta', text:'…' } }
event: content_block_delta      { index:1, delta:{ type:'citations_delta', citation:{…} } }
event: content_block_stop       { index:1 }
event: message_delta            { delta:{ stop_reason:'end_turn', title? }, usage:{…} }
event: message_stop
```

联网时中间会插入 `server_tool_use`（`search` / `open_page` / `find_in_page` / `read_link` 动作）、`web_search_tool_result`、`web_fetch_tool_result` 三种块，`content_block_start` 即携带完整内容（不再靠 delta 拼）。
`ping` 与保活注释帧被客户端忽略。

### 5.2 事件与字段

| 事件 | 字段 | 客户端处理 |
|---|---|---|
| `message_start` | `message.id`（无 `msg_` 前缀的 UUID，等于响应头 `x-ds-request-id`）、`message.model`、`message.usage` | 建立本条回复 |
| `content_block_start` | `index`、`content_block`：`text` / `thinking` / `server_tool_use` / `web_search_tool_result` / `web_fetch_tool_result` / `tool_use` | 新建块并映射服务端 index |
| `content_block_delta` | `index`、`delta`：`text_delta` / `thinking_delta` / `signature_delta` / `citations_delta` / `input_json_delta` | 追加正文、思考、签名、引用；`input_json_delta` 用于客户端工具参数 |
| `content_block_stop` | `index` | 收尾该块（思考块记录结束时间，用于「用时 N 秒」） |
| `message_delta` | `delta.stop_reason`、`delta.stop_details?`、`delta.title?`、`usage` | 判定结束原因；取标题；累计 token |
| `message_stop` | — | 正常结束，客户端停止读取 |
| `ping` | — | 忽略 |

**`stop_reason`**：`end_turn`（正常）、`max_tokens`（达上限，可续写）、`tool_use`（需客户端处理工具）、`refusal`（被拒；此时带 `stop_details`）。

**`usage` 字段**：

```jsonc
{
  "input_tokens": 0,                    // 未命中缓存的输入
  "cache_creation_input_tokens": 0,
  "cache_read_input_tokens": 0,
  "output_tokens": 0,                   // message_start 为 0，message_delta 为全轮累计
  "server_tool_use": { "web_search_requests": 0, "tool_search": 0 }  // 仅有搜索结果时出现
}
```

### 5.3 错误与异常

| 情况 | 客户端表现 |
|---|---|
| 非 2xx | 解析 `{ error: { message, type?, code? } }`，抛出 `http` 错误 |
| 流中 `error` 帧（含无事件名的错误 data） | 抛 `stream` 错误（如等待生成超时） |
| 响应不是 `text/event-stream` | 抛 `protocol` 错误 |
| 读到 EOF 仍没 `message_stop` | 抛 `interrupted`（不猜断流原因，保持空消息） |
| 用户主动停止 | `AbortController` 中止，回复标记 `stopped` |
| `stop_reason = refusal` | **内容审核=strict** 时，`thinking`/`text` 块全部丢弃（界面只显示被拒）；=standard 时保留已输出内容 |

### 5.4 与内容审核档位的联动（v1.0.7）

- 请求侧：`safety_check.level` = `low`（standard）/ `high`（strict）；
- 响应侧：`strict` 且 `stop_reason === 'refusal'` → 该轮所有 `thinking` 与 `text` 块 **不落入消息记录**；
- 目的：`standard` 适合"引用网暴证据做整理"这类场景，避免客户端把平台判定直接当违规。

---

## 六、语音链路的输入输出

| 方向 | 接口 | 输入 | 输出 |
|---|---|---|---|
| 语音输入 | `POST /v1/tools/asr` | 录音 Blob（WAV 单声道 16-bit / Ogg Opus，≤120s、≤8MiB），字段名 `file` | JSON `{ text }` |
| 朗读 | `POST /v1/tools/tts` | `{ text, voice_id: 'stella'|'tide', format:'pcm', filter_markdown:true }` | 裸 PCM 流（24kHz / 单声道 / 16-bit LE），客户端用 `AudioContext` 边收边播 |

TTS 服务端会过滤代码块、表格、引用标记与长公式；同一消息再次点击即停止（`toggleReadAloud`）。
自动朗读（v1.0.4）在回复 `status === 'done'` 且未被中断时自动触发一次。

实时语音通话（未发版）不走上表接口，而是经自建网关闭环：`/ws/voice-chat` 上行 16 kHz PCM、下行 24 kHz TTS PCM，详见 [VOICE-CALL-PROTOCOL.md](./VOICE-CALL-PROTOCOL.md)。

---

## 七、值得注意的工程约束

| # | 约束 |
|---|---|
| 1 | **debug 签名**：可覆盖升级（`firstInstallTime` 不变、数据保留），但不可上架 |
| 2 | `thinking.budget_tokens` 服务端接受但**是否精细生效由服务端决定**，UI 只承诺"档位" |
| 3 | 附件受 **20 个 document 块**上限，超出会被替换为提示文字 |
| 4 | 壁纸/玻璃是纯 CSS（`html[data-wallpaper]` / `html[data-glass]`），新增页面若引入不透明大块会"截断"壁纸 |
| 5 | 补丁必须保持 **LF 行尾**（仓库已加 `.gitattributes`），否则 Windows 下 `git apply` 会整片失败 |
| 7 | 无自有后端：所有 Key 校验、限流、计费都由 `api.deepseek.com` 侧承担 |
| 8 | **样式重算成本**：`.frame` 是整棵 UI 的挂载点，长会话有 1.5 万+ 元素。锚在 `.frame` 上的 `:has()` 选择器、以及写在 `.frame` 上的 CSS 自定义属性，都会让整棵子树重算样式——实测每次按键 +110~160ms、弹键盘 +899ms。壳层因此改用「class + `dsh:drawer` 事件」，视口尺寸改用内联 `height/top`。新增壳层样式时**不要**在 `.frame` 上写自定义属性，也不要用 `:has()` 锚它 |
| 9 | **消息列表窗口化**：默认只渲染会话开头 2 轮 + 最近 64 轮，向上滚动按 32 轮/块展开。请求上下文、控制台统计、压缩上下文始终从完整 `getVisibleMessages(session)` 计算，**不要**从渲染后的消息切片推上下文 |
| 10 | **语音通话**：采集/播放全程走原生插件，Web 只做 UI/状态机/WS；语音通话本体与全屏 UI 为壳层注入 `shell-voice-call.*`；输入栏「+」附件面板（拍摄/相册/语音通话/文件）通过 `patches/0001` 改 `ChatInput.tsx` / `ChatInput.module.css` / `icons.tsx` / i18n。半双工时 `asr_final` 后立即关闭采集、`tts_end`+原生 `playbackDrained{token}` 后才恢复。开发构建为 `ws://` 放开了 Android cleartext/WebView mixed-content 与 iOS ATS，**生产必须改 `wss://` 并移除**；iOS 尚未编译验证 |
