# DS Demo —— DeepSeek 原生壳 App（Capacitor）

> ## ⬇️ 最新稳定版下载：[**DS-Demo-v1.0.9.apk**](https://github.com/Gleam1031/ds-chat-demo-personal/releases/download/v1.0.9/DS-Demo-v1.0.9.apk)
> 6.21 MB · Android 7.0+（minSdk 24）· versionCode 109 —— 新增**语音通话**、**微信式附件面板**（拍摄 / 相册 / 语音通话 / 文件）
>
> 🧪 **1.0.10 前瞻内测**：[DS-Demo-v1.0.10-preview.apk](https://github.com/Gleam1031/ds-chat-demo-personal/releases/tag/v1.0.10-preview)（硅基流动提供商、朗读变调；尝鲜用，追求稳定请用上面那版）
>
> 覆盖安装即可升级，聊天记录 / API Key / 个性化设置都会保留。

## 直接下载安装

| 版本 | 说明 | 下载 |
| --- | --- | --- |
| **v1.0.9**（最新 · 标准版） | 新增**语音通话**（半双工，Android 已内嵌原生引擎**直连 DeepSeek、无需网关**；实时字幕、可打断、扬声器/听筒切换、耳机自动走耳机路由）、**微信式附件面板**（拍摄 / 相册 / 语音通话 / 文件，新增相册）与常驻发送键；设置页布局整理 | [**DS-Demo-v1.0.9.apk**](https://github.com/Gleam1031/ds-chat-demo-personal/releases/download/v1.0.9/DS-Demo-v1.0.9.apk) |
| v1.0.10（🧪 前瞻内测） | 在 v1.0.9 基础上预览 **1.0.10** 新功能：**硅基流动（SiliconFlow）模型提供商**（控制台里配置 Key 并换模型）、**朗读变调**（±6 半音）；内部版本号仍为 109 | [DS-Demo-v1.0.10-preview.apk](https://github.com/Gleam1031/ds-chat-demo-personal/releases/download/v1.0.10-preview/DS-Demo-v1.0.10-preview.apk) |
| v1.0.8 | 修复**超长上下文卡顿**：消息列表窗口化（开头 + 最近 64 轮常驻，向上滚动分块展开）、去掉 `.frame` 上的 `:has()` 与自定义属性（打字 110–160ms → 0–1ms）；思考链默认折叠、单击任意位置折叠（长按复制不误触） | [DS-Demo-v1.0.8.apk](https://github.com/Gleam1031/ds-chat-demo-personal/releases/download/v1.0.8/DS-Demo-v1.0.8.apk) |
| v1.0.7 | **仪表盘**（Token 总用量 / 上下文占比 / 本会话金额）、**上下文压缩键**（把早期轮次压成摘要，可撤销）、**代码优化补丁**（会话列表窗口化、避免强制重排、修复顶栏遮挡与启动灰屏）、思政模式 | [DS-Demo-v1.0.7.apk](https://github.com/Gleam1031/ds-chat-demo-personal/releases/download/v1.0.7/DS-Demo-v1.0.7.apk) |
| v1.0.6 | 新增「UI 美化」页（壁纸 + 透明聊天框，总开关直接放在通用设置行）、「系统提示词」可折叠（保存后自动收起） | [DS-Demo-v1.0.6.apk](https://github.com/Gleam1031/ds-chat-demo-personal/releases/download/v1.0.6/DS-Demo-v1.0.6.apk) |
| v1.0.5 | 毛玻璃输入框与用户气泡（浅色白玻璃／深色黑玻璃）、个性新增玻璃开关与不透明度滑条、修复手机端回车不能换行 | [DS-Demo-v1.0.5.apk](https://github.com/Gleam1031/ds-chat-demo-personal/releases/download/v1.0.5/DS-Demo-v1.0.5.apk) |
| v1.0.4 | 背景壁纸（主页／启动／会话，图片与无声视频、可调强度）、自动朗读开关 | [DS-Demo-v1.0.4.apk](https://github.com/Gleam1031/ds-chat-demo-personal/releases/download/v1.0.4/DS-Demo-v1.0.4.apk) |
| v1.0.2 | 拍照上传、附件查看器修复、相机图标修正、个性化入口 | [DS-Demo-v1.0.2.apk](https://github.com/Gleam1031/ds-chat-demo-personal/releases/download/v1.0.2/DS-Demo-v1.0.2.apk) |
| v1.0.1 | 新增聊天记录搜索、对话置顶、附件查看器修复 | [DS-Demo-v1.0.1.apk](https://github.com/Gleam1031/ds-chat-demo-personal/releases/download/v1.0.1/DS-Demo-v1.0.1.apk) |
| v1.0.0 | 首个公开版本（含首次启动引导页） | [DS-Demo-v1.0.0.apk](https://github.com/Gleam1031/ds-chat-demo-personal/releases/download/v1.0.0/DS-Demo-v1.0.0.apk) |

装好后首次打开会引导你填入**自己的 DeepSeek API Key**（按量计费，与 App 作者无关）。全部版本见 [Releases](https://github.com/Gleam1031/ds-chat-demo-personal/releases)。

> 本应用为非官方打包，不隶属于 DeepSeek，也未获其背书。

## 密钥安全

**本仓库与本 App 都不包含任何 API Key。** 你的 Key 只存在自己手机的本地存储里（WebView `localStorage`，键名 `chat-demo:api-key`），只在你发消息时发给 `api.deepseek.com`，不经过 GitHub、不打包进 APK。

公开仓库下载量里有相当一部分来自自动化抓取（镜像站、数据集爬虫、安全扫描器），它们搬走的是 APK 文件本身，读不到任何人的 Key。真正会导致 Key 泄漏的只有：把 Key 写进代码再提交、截图/聊天里露出、手机被他人使用。

三道防线：

1. **GitHub 端**：本仓库已开启 Secret Scanning + Push Protection，可拦截 GitHub token、AWS、OpenAI/Anthropic、Stripe 等常见格式。**但要注意：DeepSeek 自家的 key 格式属于 `isPublic=false` 的模式，公开仓库默认不扫描**（只在私有仓库 + GitHub Advanced Security 下生效），所以真正的防线是下面第 2 条；
2. **本地端**：提交前跑 `npm run scan:secrets`，命中即报错并打码输出；
3. **习惯端**：App 内导出的历史对话**不包含 API Key**，可以放心备份或分享。

如果怀疑 Key 外泄：到 [DeepSeek 开放平台](https://platform.deepseek.com/api_keys) 查看用量，异常就立即吊销重发。

把 DeepSeek 官方开源前端 [`deepseek-ai/chat-demo`](https://github.com/deepseek-ai/chat-demo)（MIT）的静态构建产物，封装成 Android / iOS 原生壳应用。

- **技术栈**：Capacitor 8.6.2（不使用 Cordova）
- **不修改 chat-demo 源码**：chat-demo 本身就是可静态托管的单页应用，这里只消费它的 `dist/`
- **离线可打开界面**：`capacitor.config.json` 中未配置 `server.url`，界面从 App 本地加载；只有 API 调用需要联网

## 目录结构

本壳项目与 chat-demo 源码是**同级独立目录**，互不侵入：

```
deepseek-app/
├── chat-demo/              # 官方源码（仅用于构建 dist，未做任何修改）
│   └── dist/               # pnpm build 产物
└── deepseek-shell/         # ← 本交付物：原生壳项目
    ├── dist/               # 从 chat-demo/dist 复制来的静态站点（webDir）+ 壳层注入文件
    ├── scripts/            # 壳层增强脚本（关于页注入、许可清单生成）
    │   ├── apply-shell-ui.mjs      # 把「关于」入口注入 dist（幂等）
    │   ├── gen-notices.mjs         # 生成 THIRD_PARTY_NOTICES.txt
    │   ├── bundled-packages.json   # rspack 实测的"被打进产物的包"清单
    │   └── ui/shell-about.{js,css} # 「关于」按钮与面板
    ├── THIRD_PARTY_NOTICES.txt     # 随发布包分发的第三方许可声明（含 BOM）
    ├── capacitor.config.json
    ├── package.json
    ├── android/            # Android 工程（Gradle wrapper 已就位）
    ├── ios/                # iOS 工程（Capacitor 8，Swift Package Manager，无需 CocoaPods）
    └── docs/               # 渲染预览截图
```

## 已验证

| 项目 | 结果 |
| --- | --- |
| `dist/index.html` 存在 | ✅ 414 B；整站 153 个文件 / 4.19 MB |
| 复制后产物一致 | ✅ 逐字节一致（4,395,125 B） |
| `webDir` 为 `dist` | ✅ |
| 未配置 `server.url` | ✅ 全工程无 `server` 字段 |
| `npx cap add android` / `ios` / `cap sync` | ✅ 全部成功 |
| chat-demo 源码未被改动 | ✅ `git status` 干净（`dist/` 本就在 `.gitignore`） |
| 界面在 390×844 手机视口渲染 | ✅ 无横向溢出（见下方预览） |
| API 跨域放行 WebView 来源 | ✅ `https://localhost`（Android）与 `capacitor://localhost`（iOS）预检均返回 200 且回显该 Origin |
| 「关于」入口（真机 720×1608） | ✅ 主页右上角 ⋮；进入会话页后自动让位到「新对话」左侧（`right:10px` → `right:62px`） |
| 许可声明随包分发（真机） | ✅ APK 内 `assets/public/LICENSE` + `assets/public/THIRD_PARTY_NOTICES.txt`（208 KB / 95 个第三方包），关于页可滚动阅读全文 |
| 改名后的共存（真机） | ✅ 显示名 **DS Demo**、包名 `com.dsdemo.shell`；与旧包 `com.deepseek.shell` 并存，旧包 `firstInstallTime` 未变（未被覆盖） |
| 导入历史对话（真机） | ✅ 设置 → 数据管理 → 上传，实测导入 DeepSeek 导出的官方 ZIP（`export_format_version: 3`）；会话、附件与消息分支字段均完整落地，界面正常渲染 |
| 首启引导页（真机） | ✅ 无 Key 的新装用户首启进入引导页；已有 Key 则自动跳过 |
| 引导页外链（真机） | ✅ 点击后前台切换为 `com.vivo.browser/.BrowserActivity`，走**系统浏览器**打开官网，App 界面不被顶掉 |

手机视口渲染预览（390×844，由本地静态服务 + 无头浏览器实测）：

| 首次启动：填 API Key | 聊天主界面 |
| --- | --- |
| ![设置](docs/preview-390x844-settings.png) | ![聊天](docs/preview-390x844-chat.png) |

真机实拍（**已裁掉系统状态栏与底部导航栏**，不含时间/电量/通知图标等手机信息）：

| 主页右上角 ⋮ 入口 | 点开后的「关于 / 开源许可」 |
| --- | --- |

首次启动引导页（真机，裁掉系统栏，同一页的上/下两屏）：

| 上半：为什么需要 Key + 官网三步 | 下半：粘贴保存 / 稍后再说 |
| --- | --- |


## 首次启动引导页

没有 API Key 的人打开 App 会一脸茫然（不知道 Key 是什么、去哪申请、拿到往哪填）。所以首次启动会显示一屏引导：

1. 一句话解释 API Key 是什么、按量计费；
2. **官网三步操作**：注册/登录 → 创建 API Key（提醒"只显示一次，先复制"）→ 充值；
3. 一个「去 DeepSeek 官网申请 API Key」按钮（**系统浏览器**打开官方页面）；
4. 一个输入框 + 「保存并开始聊天」，保存后直接进聊天，不用自己去找设置；
5. 「稍后再说」则落回 chat-demo 自带设置页（那里也有输入框），不会卡死。

仅当**本地没有 Key 且未点过跳过**时出现；已有 Key 的用户不会被打扰。


## 本地增强（聊天记录搜索 / 置顶 / 附件省略提示）

这三项改了 chat-demo 源码，统一记录在 `patches/0001-chat-demo-customizations.patch`，用 `node scripts/apply-chat-demo-patches.mjs` 幂等应用。

**① 聊天记录搜索**
侧边栏「开启新对话」上方新增「搜索聊天记录」（同尺寸的次要按钮）。点开是搜索弹窗：按**标题和消息正文**匹配，结果带命中片段，点一条直接跳转到该会话。数据直接读本机 IndexedDB，不上传任何内容。

**② 对话置顶**
- 桌面端：会话右侧「更多」菜单 → 「置顶 / 取消置顶」；
- 触屏：**长按会话标题** 450ms 弹出同一个菜单（移动端原本只有当前会话显示「更多」按钮，长按补齐了入口）；
- 置顶的会话排在最前的「置顶」分组，标题右侧显示图钉；置顶状态存 `localStorage['chat-demo:pinned-sessions']`。

**③ 附件超出上限的提示**
一次请求最多能引用 20 个 document 块（含历史附件，服务端限制）。超出时现在会：
- 只发送最新的 20 个，较早的替换为文字占位，**整轮对话不再失败**；
- 同时弹出一条 toast：`已省略 N 个较早的附件：单次请求最多引用 20 个文档`，避免用户误以为模型漏读附件。

**④ 附件查看（修复"点开附件回不来"）**
chat-demo 用 `blob:` URL 打开附件，而 Capacitor 的 WebView 既不能把 `blob:` 交给系统应用，又会把它就地加载——结果 App 界面被文件内容替换，只能杀掉重进。现在由壳层 `scripts/ui/shell-file-viewer.js` 拦截：
- 图片 → 应用内全屏查看，点图片 / 右上角 ✕ 即可返回；
- 其他类型 → 显示文件信息与「返回聊天」，不再丢界面。


**⑤ 个性化**

设置 → 通用设置 → 最下方「UI 美化」之下的「个性化」，点击进入子页面（弹窗内，可「返回」）：

- **系统提示词**：宽度固定整行，**高度随内容自适应**（一行起，写多少行长多高）。留空时框内显示灰色默认提示词「该助手为DeepSeek，由深度求索公司创造。」；输入后文字跟随主题色，并作为每次请求的 `system` 字段发送。**边框跟随主题黑/白**（浅色=黑 42%、深色=白 42%），深色模式下也清晰可辨。
- **系统提示词可折叠**：标题左侧有箭头，点整行即可展开/收起。**已保存过提示词时默认收起**，收起后右侧显示一行摘要（超出省略号截断），不占版面；点「保存修改设置」后也会自动收起。没有提示词时（含「恢复默认设置」后）默认展开，方便直接开始写。
- **思考强度**：5 档滑杆（最低 / 较低 / 标准 / 较高 / 最高），轨道为 `#6699FF → #B899FF` 横向渐变、24px 粗（滑块 20px 嵌在轨道内）；映射到 `thinking.budget_tokens` = 1024 / 2048 / 4096 / 6144 / 8192，仅在开启「深度思考」时生效。
- **恢复默认设置 / 保存修改设置**：两个等宽按钮并排（左：次要描边，右：主色）。面板内改动先落草稿，**点「保存修改设置」才写入并生效**；未保存就返回则丢弃。「恢复默认设置」会立即恢复并保存（提示已恢复）。
- 壁纸与「透明聊天框」已独立到上面的「UI 美化」页（见 ⑦ / ⑨），不在本页。

> 修复记录：滑杆原先在手机上拖不动，根因是 `viewport.ts` 里防止整页滚动的全局 `touchmove` 对滑杆做了 `preventDefault`；现在对 `input[type=range]` 放行。


**⑦ UI 美化：壁纸 + 透明聊天框**

设置 → 通用设置 → 「个性化」上方的 **「UI 美化」**。**总开关直接放在这一行上**（就是原来的「壁纸」总开关，不用进子页面），**关掉后壁纸与透明聊天框一起停用**；点文字或箭头进入子页面，里面只有四个子项、没有总开关：

| 子项 | 说明 |
|---|---|
| 主页背景 | 仅 PNG/JPG，**只出现在主页**（新建对话欢迎页），叠在会话背景之上 |
| 启动背景 | 图片 / 无声循环视频，App 启动时覆盖全屏，约 1.4s 后淡出 |
| 会话背景 | 图片 / 无声循环视频，会话页使用；主页也会先铺它 |
| 透明聊天框 | 输入框与用户气泡的毛玻璃（见 ⑨），带「玻璃不透明度」滑条 |

每张背景有**独立开关**与**独立「背景强度」**（0% 接近原生、100% 最清楚），改动立即生效。

- **会话页不显示主页背景**；主页 = 会话背景（在下）+ 主页背景（在上），两层都在正文之下；
- 每张背景都有「背景强度」滑杆（0–100，步长 5）；调到 0% 该层不渲染，等于回到原生观感；
- 视频一律 `muted`（按需求不播音轨）、`loop` 循环、`playsInline`；
- 背景文件存独立 IndexedDB（`chat-demo-wallpapers`），视频几十 MB 也不会撑爆 localStorage；开关 / 强度 / 元数据存 `chat-demo:wallpapers`；
- 背景功能**默认关闭**；关闭时子页面只显示一行提示（「总开关已关闭，可在上一层通用设置里打开」），四个子项全部隐藏（壁纸与透明聊天框一起停用）；
- 三张背景的顺序为 **主页背景 → 启动背景 → 会话背景**，第四项是**透明聊天框**；
- 三条「背景强度」滑轨为 #E4E7ED → #326FD9 横向渐变；
- 背景改动**立即生效**，不受「保存修改设置」影响（与文字类设置分开）。



**⑥ 拍摄 / 相册 / 文件上传**
输入框右下角「+」展开微信式附件面板（四宫格：拍摄 / 相册 / 语音通话 / 文件）：

- **拍摄**：隐藏 input 带 `capture="environment"`，点击直接唤起系统相机；拍完确认后照片走与普通图片附件相同的上传/预览链路。
- **相册**：隐藏 input 为 `accept="image/*" multiple`，打开系统照片选择器，可多选图片后走同一上传/预览链路。
- **文件**：原「上传文件」的通用文件选择（`accept={ACCEPT}`，多选），现已收进同一面板。
- 面板从输入栏下方展开、铺满宽度；点「+」会先收起键盘，点击输入框/面板外/再次点「+」或选择任一项后收起。右侧依次为语音输入、「+」与发送（生成中为停止）；发送键始终显示，空输入时为禁用外观。
- 卡片样式参考图：图标和文字都在圆角卡片内（图标 20px，卡片约 80×66px @360 宽），留白更大；浅色面板 `#ffffff` / 卡片 `#f5f5f5` / 黑字，深色面板 `#0f0f0f` / 卡片 `#3c3c3c` / 浅字。展开/收起是 260ms 的 `transform`/`opacity` 动画（面板固定贴底滑入、输入栏同步平移上移，不逐帧改布局），卡片按压有缩放反馈。


- Android 侧**无需**声明 `CAMERA` 权限：Capacitor 在 App 未声明该权限时直接走 `ACTION_IMAGE_CAPTURE`，由相机 App 处理拍照；
- 相册走系统 Photo Picker（Android 13+）或系统图片选择器，不需要存储权限；
- 桌面浏览器上 `capture` 会被忽略，退化为"仅选择图片"的文件选择框。

**⑧ 自动朗读开关 + 默认音色**

- 右上角新增**自动朗读**开关（喇叭图标），位置跟随顶栏：主页在「关于」左侧，会话页在「加号」左侧；
- 开启后，**每次回复正常结束**会调用一次 TTS 朗读该轮回答（中断/报错不读），音色用设置里的「朗读音色」；
- 开关状态存 `chat-demo:auto-read`，默认关闭；壳层按钮通过 `dsh:auto-read` 事件通知应用，应用侧在 `settings.ts` 监听；
- **默认音色改为「暗潮（男声）」**（未设置过的用户；显式选过海星的保留），下拉列表按「上男下女」排列：暗潮 → 海星。
- **语音通话跟随这里的「朗读音色」**：开始/重连通话时发送当前设置，通话中切换设置会实时同步（`set_voice`，下一轮 TTS 生效）；不再由网关固定一个音色。网关的 `TTS_VOICE` 只作为没有传音色时的回退。

**⑨ 毛玻璃：聊天输入框与用户气泡（「UI 美化 → 透明聊天框」）**

- 聊天输入框（主页大框、会话页输入区）与**用户消息气泡**都改成半透明毛玻璃：`backdrop-filter: blur(22px) saturate(1.6)` + 半透明底 + 斜向高光 + 1px 描边 + 顶部 1px 内高光。开壁纸时背景会从玻璃后面透出来并被糊开；不开壁纸时是一张带描边与内高光的半透明卡片，同样有质感。
- **开关与透明度在「UI 美化」页的第四个子开关「透明聊天框」**（前面的三项是主页/启动/会话背景）：
  - 关掉「UI 美化」总开关 → 壁纸与透明聊天框一起停用，输入框与气泡立刻回落到原来的实心色块（浅色白底 / 深色深灰底、蓝气泡），不重载页面；
  - 单独关掉「透明聊天框」→ 只把毛玻璃退回实心，壁纸不受影响；
  - 「玻璃不透明度」滑条 0–100（步长 5，默认 100）：**0% = 完全透明**（底色、描边、高光、模糊全部归零，只剩文字，壁纸原样露出）；**100% = 常规的半透明玻璃**——整条滑条只在"全透明 → 半透明"之间调，**不会**变成实心色块；
  - 拖动即时生效；设置存 `chat-demo:glass` = `{ on, opacity }`（旧版的 `transparency` 字段读回时自动兼容），重启后保留；这两个值**不在**「恢复默认设置」的范围内（和壁纸一样属于立即生效项）。
- **玻璃颜色跟随主题黑白**：浅色主题 = 白玻璃（白底 55% + 黑 10% 描边），深色主题 = 黑玻璃（近黑底 55% + 白 13% 描边），边框与内高光一起翻转。
- 颜色不写死在组件里，统一定义在 `theme.css` 的 `body` / `body[data-ds-dark-theme]` 两组变量（`--dsh-glass-rgb`、`--dsh-glass-bubble-rgb`、`--dsh-glass-blur`、`--dsh-glass-stroke`、`--dsh-glass-edge`、`--dsh-glass-sheen` 系数），改一处全站生效；透明度只改 `html` 上的 `--dsh-glass-opacity`（= 不透明度/100 × 0.55）。
- 消息**编辑态**（气泡上的铅笔按钮）的输入框也是玻璃，和气泡保持一致。
- 真机实测：开/关模糊滚动帧间隔无差异（p50 16.7ms、p90 18.2ms，60fps），不影响流畅度。

**⑩ 修复：手机端回车不能换行**

以前回车键同时也是发送键，手机上根本没法打换行。现在**手机端回车（含软键盘上的发送键）只换行**，发送统一走右下角按钮；桌面端仍是 Enter 发送、Shift+Enter 换行。输入框会跟着行数自动长高。

## 语音通话（v1.0.9 起，Android 可独立通话）

v1.0.9 新增半双工语音通话：输入栏右下角「+」→「语音通话」→ 微信式底部操作表（语音通话 / 设置通话 / 取消）；通话页参考微信（头像块 + 名称、三点状态、麦克风 / 红色挂断 / 扬声器三个大圆钮，思考/回答时左侧圆钮变为打断），中间保留当前一轮字幕。**Android 已把原 `server/voice-gateway` 的编排逻辑内嵌到原生层**：采集 → 原生 VAD 判停 → DeepSeek 官方 ASR → 流式 LLM → 流式 TTS → AudioTrack 播放、12 轮会话上下文都在 Java 原生线程闭环；ASR/LLM/TTS 仍走 DeepSeek 云端，直接复用 App 内已保存的 API key（不硬编码、不落盘到原生层），**不需要电脑、Node.js 或本地 WebSocket 网关**。WebView 只接收状态/字幕事件，锁屏时不依赖 WebView 定时器；音色继续跟随自动朗读设置。支持静音、扬声器/听筒、手动打断、前台服务/锁屏；连接蓝牙通话耳机（HFP/SCO）或有线耳机时**默认走耳机而不是扬声器**（用户手动点右侧圆钮后才切扬声器）；Android 没有 API key 时自动使用原生 mock 兜底。iOS 仍走外部网关（AVAudioEngine + CallKit 代码尚未在 Xcode 编译/真机验证）。

输入栏「+」现在按微信样式在下方展开整宽附件面板：四宫格卡片为「拍摄 / 相册 / 语音通话 / 文件」（新增相册选图），卡片配色与比例按参考图（浅色 `#f5f5f5` 卡片 / 白底 / 黑字，深色 `#3c3c3c` 卡片 / `#0f0f0f` 底 / 浅字），展开/收起带 260ms 的 `transform`/`opacity` 动画（不逐帧改布局）。右侧始终保留语音输入、「+」与发送（生成中为停止）三个按钮：空输入时发送键呈禁用外观，有文字/附件可发送时高亮，生成中变为停止键（布局参考：左侧保留「深度思考 / 智能搜索」）。

- 协议与原生插件契约：[docs/VOICE-CALL-PROTOCOL.md](docs/VOICE-CALL-PROTOCOL.md)
- 实施计划、真机测试结果与已知限制：[docs/VOICE-CALL.md](docs/VOICE-CALL.md)
- **Android 本机直连（默认）**：打开「+」→「语音通话」，无需启动任何电脑服务或 `adb reverse`；确保 App 设置里已填入 DeepSeek API key。`设置通话` 页的「本机直连」使用内置引擎；没有 key 或调试开关 `dsh.voice.native.mock.v1=1` 时走原生 mock（演示台词 + 提示音）。默认声音仍跟随设置里的自动朗读音色。
- **外部网关（桌面调试，仍保留）**：在 `设置通话` 切到「外部网关」，启动 `server/voice-gateway` 并执行 `adb reverse tcp:8787 tcp:8787`；App 内默认地址 `ws://127.0.0.1:8787/ws/voice-chat`，也可填局域网/公网 `wss://`。当前为开发阶段放开了 clear-text/mixed-content，生产必须改 `wss://` 并移除放行配置。

```bash
cd server/voice-gateway
node src/server.js        # 仅外部网关调试需要；自动读取 .env，未配置时默认 mock ASR/LLM/TTS
```

- 外部网关会自动加载 `server/voice-gateway/.env`（Node ≥ 20.12）。真实 DeepSeek 配置：填入 `DEEPSEEK_API_KEY`，并把 `LLM_PROVIDER` / `ASR_PROVIDER` / `TTS_PROVIDER` 都设为 `deepseek`（ASR/TTS 与 LLM 复用同一个 key；音色跟随 App 设置里的「朗读音色」，网关 `TTS_VOICE` 仅作未传音色时的回退，默认 `tide`）；也可改用 `openai` provider 接 OpenAI 兼容语音服务。模板见 `server/voice-gateway/.env.example`。

## 填入 API Key

首次启动会先显示上面的**引导页**：照着三步去官网拿 Key，回来粘贴进输入框即可；点「稍后再说」则会落到官方 demo 自带的「设置」面板，那里同样有输入框。

- Key 通过官方 demo 自己的设置页保存在本机 WebView 存储（localStorage），**不经过本壳项目的任何代码**，也不会打包进 APK/IPA
- 之后可随时从左上角菜单 → 设置重新修改
- Key 请从 <https://platform.deepseek.com/api_keys> 获取

## 构建 Android

前提：安装 **JDK 17+（建议 21）** 与 **Android Studio**。工程使用 AGP 8.13.0 / Gradle 8.14.3，`compileSdk`/`targetSdk` = 36、`minSdk` = 24，缺什么 SDK 平台 Android Studio 会提示下载。

```bash
npx cap open android        # 打开 Android Studio，然后 Build > Build APK(s)
```

命令行直接出调试包（无需打开 Studio）：

```bash
cd android
gradlew.bat assembleDebug        # macOS/Linux 用 ./gradlew assembleDebug
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

装到设备：`adb install -r app-debug.apk`。

一条命令的可重复构建（会重新构建 chat-demo、注入壳层 UI、同步并打 APK，同时复制到 `../DS-Demo-v<versionName>.apk`）：

```bash
node scripts/build-android.mjs
# 只重建 Web / dist：node scripts/build-web.mjs
```

> 本机环境说明（2026-11-16 已配置完成）：JDK 21（`C:\Android\jdk-21`，Microsoft OpenJDK 21.0.13）与 Android SDK（`C:\Android\Sdk`，platform-tools 37.0.1 / build-tools 36.0.0 / platform android-36）已安装并持久化到用户环境变量。`gradlew.bat assembleDebug` 已实测通过，产物 `app-debug.apk` 5.89 MB（`com.deepseek.shell`，minSdk 24 / targetSdk 36）。Android Studio 未安装，仅命令行构建可用。

## 构建 iOS

**必须在 macOS + Xcode 上进行**（Windows 只能生成工程，无法编译 iOS）。

```bash
npx cap open ios            # 打开 Xcode
```

在 Xcode 中选好 Team（Signing & Capabilities）、连接真机或模拟器后 Run / Archive。Capacitor 8 通过 Swift Package Manager 拉取依赖，**不需要 CocoaPods**。

## 改了 web 产物之后

```bash
npm run sync                # = npx cap sync：把 dist/ 重新拷进两个平台并更新插件
```

只改 `dist/` 内容时也可以 `npx cap copy`。

## 重新生成 dist（如需更新到新版前端）

要求 **Node.js ≥ 22.12** 与 pnpm：

```bash
cd chat-demo
pnpm install
pnpm build
```

**Windows 注意**：chat-demo 的 `build` 脚本写的是 `rm -rf dist && NODE_ENV=production rspack ...`，这是 POSIX 写法，在 `cmd.exe` 下会报 `'NODE_ENV' 不是内部或外部命令`。三种解法任选：

1. 用 Git Bash 执行 `pnpm build`（本次即如此）；
2. 或者等价地直接跑底层命令（不修改源码）：
   ```powershell
   Remove-Item dist -Recurse -Force
   $env:NODE_ENV="production"
   npx rspack build -c rspack.config.ts
   ```

构建完成后把 `chat-demo/dist/` 整个复制覆盖 `deepseek-shell/dist/`，**然后必须重新跑一次壳层增强**（否则「关于」入口会丢）：

```bash
node scripts/gen-notices.mjs      # 重新生成许可清单（依赖变化时尤其需要）
node scripts/apply-shell-ui.mjs   # 重新注入「关于」入口
npx cap sync
```

## 「关于」页与开源许可

> 「关于」入口（右上角 ⋮）**只在主页/欢迎页显示**；进入会话页会自动隐藏，离开页面时若面板开着也会一并收起。判定依据是 DOM 里是否存在 welcome-* 容器（会话页渲染的是 SessionView，没有它），每 800ms 随 `place()` 一起同步。

主页右上角有一个**竖三点 ⋮** 入口，点开是「关于 / About」面板，内含应用信息与完整许可全文。

实现方式（**不修改 chat-demo 源码**）：在 `dist/` 上做壳层注入——`dist/shell-about.js` 把按钮挂在 `body` 上（不动 React 渲染的顶栏），样式复用 chat-demo 自己的主题变量，所以明/暗主题自动协调。

- **位置自适应**：主页右上角本来是空的，按钮贴右（`right:10px`）；进入会话页后右上角有「新对话」按钮，按钮会**自动让位到它左侧**（`right:62px`），不会重叠
- **层级 940**：高于正文、低于 chat-demo 自己的弹窗（1000+），所以设置弹窗打开时会自然盖住它
- 触屏上不会出现 `:hover` 粘住的灰底（hover 样式包在 `@media (hover: hover)` 里）

许可清单 `THIRD_PARTY_NOTICES.txt` 由 `scripts/gen-notices.mjs` 按 `scripts/bundled-packages.json` 生成，而这份清单来自构建期 **rspack 模块统计实测**（真正被打进产物的 95 个第三方包），不是靠 package.json 猜的。生成后会写入两处：

- `dist/THIRD_PARTY_NOTICES.txt` —— App 内「关于」页读取
- `THIRD_PARTY_NOTICES.txt` —— 独立文件，**随发布包一起分发**（带 BOM，Windows 记事本/Excel 打开不乱码）

`bundled-packages.json` 可在依赖变化后重新生成（会读 ../chat-demo 的 rspack 配置做一次统计构建，但不改其源码/产物）：

```bash
node scripts/gen-bundled-packages.mjs   # ← 重新统计"实际打包的包"
node scripts/gen-notices.mjs            # ← 再生成许可清单
node scripts/apply-shell-ui.mjs         # ← 重新注入关于页（清单文本已换）
npx cap sync
```

> 注：少数 `micromark-*` 包发布时本身就没带 LICENSE 文件，清单中会标注其 `license` 字段与上游仓库地址。

## 原生侧改动说明

为让 demo 自带的**语音输入**在原生 WebView 里可用，仅在壳工程的原生配置中补了麦克风权限（**没有改动 chat-demo 源码**）：

- `android/app/src/main/AndroidManifest.xml`：`RECORD_AUDIO`、`MODIFY_AUDIO_SETTINGS`（Capacitor 会在 WebView 请求录音时自动弹运行时授权）
- `ios/App/App/Info.plist`：`NSMicrophoneUsageDescription`

## 命名与商标

| 项 | 值 |
| --- | --- |
| 应用显示名 | **DS Demo** |
| Android `applicationId` / iOS Bundle ID | `com.dsdemo.shell` |
| 包内 WebView 来源 | `https://localhost`（Android）/ `capacitor://localhost`（iOS） |

代码是 MIT 许可，但 **MIT 不授予商标使用权**，所以本项目的命名刻意避开品牌名：

- App 名、包名、桌面图标均不含 `DeepSeek`
- `DeepSeek` 在本项目文档与关于页中**仅用于说明来源**（"基于 DeepSeek 开源项目 chat-demo 封装"）
- 关于页与许可清单均明确声明**非官方、与 DeepSeek 无关联**

> 若你自行 fork 分发：请保留上述归属与免责声明，并继续避免把 `DeepSeek` 用在仓库名/应用名等品牌位。本 README 不构成法律意见。

> 包名从早先的 `com.deepseek.shell` 改成了 `com.dsdemo.shell`，因此它是一个**独立的应用**：与旧包可同时安装，互不影响数据。

## 已知限制

1. **聊天记录只存在本机**：demo 用 IndexedDB / localStorage 保存在 WebView 里，卸载 App 即清空。重要对话请用设置页的「导出所有历史对话」备份（支持导出/导入 ZIP）。
2. **API Key 明文存于本机存储**：与官方 demo 行为一致，适合个人设备；多人共用设备请勿保存长期 Key。
3. **必须联网**：界面可离线打开，但对话、朗读（DeepSeek TTS）、附件上传都要访问 `https://api.deepseek.com`。
4. **朗读依赖网络 TTS**：不是系统语音合成，离线不可用。
5. 若后续给 `capacitor.config.json` 添加了 `server.url`，App 会改为从远程加载、失去本地壳的意义 —— 本项目刻意不配置它。
