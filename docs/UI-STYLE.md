# DS Demo UI 设计风格规范

> 读者：接手本项目的 AI / 开发者。**只看这一份**就应该能让新写的 UI 与现有界面看不出差别。
> 基线：v1.0.5（毛玻璃气泡框 / 背景壁纸 / 个性化）。
> 场景：Android WebView，CSS 视口约 360×724（350–430 宽区间都要成立）；浅色 + 深色双主题；用户可叠加壁纸与毛玻璃。

---

## 0. 一句话风格

**克制的浅色工具类界面**：品牌蓝只做点缀、图标全部线条化、卡片大圆角、留白优先；
**深色模式是等权重设计，不是反色**；**开启壁纸后界面让位**——surface 变透明或毛玻璃，内容永远第一。

判断标准：把界面截成图，去掉颜色只剩灰度时，层级仍要清楚；关掉壁纸和打开壁纸，两种状态都要"像成品"。

---

## 1. 硬性规则（违反即为错，先看这 10 条）

| # | 规则 |
|---|---|
| R1 | **图标只能线条（stroke）**，不用实心色块；`stroke-width` 1.45–1.6，`linecap/linejoin: round`，同一屏必须一致 |
| R2 | 颜色一律走 `var(--dsw-alias-*)` / `var(--dsw-specific-*)`；除滑轨渐变、玻璃高光这类"图形"外不要硬编码 hex |
| R3 | 可点区域 ≥ **44×44**；顶栏图标按钮 44×44、圆角 50%；只有侧栏折叠这类行内小按钮允许 34×34 |
| R4 | 文字层级只用 4 个语义色：`label-primary`（正文/标题）→ `label-secondary`（次要）→ `label-tertiary`（辅助说明）→ `label-quaternary`（禁用/轨道底色） |
| R5 | **深色模式必须单独验证**。需要可见边框时用 `color-mix(in srgb, var(--dsw-alias-label-primary) 16%~42%, transparent)`；不要用 `--dsw-alias-border-l2-darkmode-thin`（0.06 太淡，深色下发灰看不清） |
| R6 | 壁纸开启时这些 surface 必须放行：`body`、`.frame`、聊天 `.header`、`.inputContainer`。新加大块底色会**把壁纸切断**（历史 bug，见 §12） |
| R7 | 浮层层级只能取 §8 表里的值，不要自创 z-index |
| R8 | 手写 CSS 必须同步补 `*.module.css.d.ts`（本项目手维护类型） |
| R9 | 新增文案必须 zh/en 两套 i18n key 同时加，缺一边即视为未完成 |
| R10 | 面板内容超过一屏时，**面板自己**做滚动容器（`flex: 1 1 0; min-height: 0; overflow-y: auto`），不要靠外层 |

---

## 2. 色板与语义色

颜色全部来自 chat-demo 设计 token（`src/app/theme.css`），本项目只消费、不新增调色板。

| 变量 | 浅色 | 深色 | 用途 |
|---|---|---|---|
| `--dsw-alias-bg-base` | `rgb(255,255,255)` | `rgb(15,17,21)` | 页面底色 |
| `--dsw-alias-bg-layer-2` | 近白灰 | `rgb(33,33,35)` | 次级面板 |
| `--dsw-alias-bg-layer-3` | 白 | `rgb(48,49,54)` | 菜单/浮层 |
| `--dsw-alias-label-primary` | 近黑 | `rgb(249,250,251)` | 正文、图标 |
| `--dsw-alias-label-secondary` | 中灰 | `rgb(207,211,214)` | 次要文本 |
| `--dsw-alias-label-tertiary` | 浅灰 | `rgb(173,178,184)` | 说明、占位 |
| `--dsw-alias-label-quaternary` | 极浅灰 | 深灰 | 关闭态轨道、禁用 |
| `--dsw-alias-brand-primary` | `rgb(57,100,254)` | `rgb(86,134,254)` | 品牌蓝、开关开启、选中 |
| `--dsw-alias-brand-text` | 品牌蓝 | `rgb(103,158,254)` | 文本态品牌色（如数值高亮） |
| `--dsw-alias-interactive-bg-hover` | 8% 黑 | 8% 白 | hover / active 底 |
| `--dsw-alias-toast-bg` | `rgb(67,69,74)` | `rgb(67,69,74)` | Toast 底（深色气泡） |
| `--dsw-alias-state-error-primary` | 红 | 红 | 错误 |

**用法约定**

- 品牌蓝只出现在：主按钮、开关开启、选中态、进度/数值强调。**不要**用来做普通图标色。
- 顶栏图标（汉堡 / 关于 / 自动朗读 / 加号）全部 `label-primary`，**同色**，不区分功能。
- 分隔线：`1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 16%, transparent)`。
- 卡片阴影克制：`0 4px 10px rgba(0,0,0,.02), 0 2px 4px rgba(0,0,0,.04)`。

---

## 3. 字体与排版

| 项 | 值 |
|---|---|
| 字体族 | `system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, ...`（`--dsw-font-family`） |
| 正文 | 14px / 22px |
| 字号 token | `--dsw-font-s-strong-14`（行标签、标题）、`xs-13`（辅助）、`markdown-*`（富文本） |
| 面板标题 | 16px semibold（`个性化` / `设置`） |
| 说明文字 | 12–13px，`label-tertiary` |
| 数字/单位 | 与文字同字号；`100%`、`4096` 用半角；中英混排不额外加空格 |

**语气**：动词短语（`更换` / `清除` / `保存修改设置` / `恢复默认设置`）；不用感叹号、不用表情；错误提示写"发生了什么 + 怎么处理"。

**命名一致性**（踩过）：设置项统一叫「**\*背景**」而不是「\*壁纸」；滑杆叫「**背景强度**」，不叫"透明度"。

---

## 4. 间距 / 圆角 / 尺寸

| 项 | 值 |
|---|---|
| 面板内边距 | 24px（左右），底部 8–16px |
| 顶栏高度 | 60px（`MobileHeader` / `SessionView.header` / 搜索面板一致） |
| 设置行高 | min-height 60px；列表项 52px |
| 圆角 | 卡片 12 · 弹窗 **24** · 关于面板 16（底部 sheet：`16px 16px 0 0`）· 附件查看器 16–20 · 按钮 **药丸**（`4096px`）· 图标按钮 `50%` |
| 控件高度 | xl 44 · l 40 · m 36 · s 32（`--ds-control-height-*`） |
| 行间距 | 组内 12px；组间 20–24px + 1px 分隔线 |

---

## 5. 组件规范

### 5.1 SettingCell（设置行）

左：标签（14 strong）+ 可选副标题（12 tertiary）；右：状态文本 / `Select` / `Switch` / 箭头。
整行可点；右侧控件自身也是独立可点区域。行间用 §2 的分隔线，**不要**给每行加卡片描边。

### 5.2 Switch

```
44 × 26，border-radius 13，圆点 20px
关：--dsw-alias-label-quaternary
开：--dsw-alias-brand-primary
过渡：background 0.18s ease
禁用：opacity .45
role="switch" + aria-checked
```

### 5.3 Select

高 32–36、`border-radius: 10px`、底色 `interactive-bg-hover`（或 layer-2）、右侧 14px chevron；展开项按 `brand-text` 高亮当前值。

### 5.4 Slider（三种，别混用）

| 用途 | 轨道高 | 轨道圆角 | 渐变 | 滑块 |
|---|---|---|---|---|
| 思考强度（5 档） | **24px** | 12px | `#6699FF → #B899FF` | 20px 白，`margin-top:2px` |
| 背景强度 / 玻璃不透明度 | **8px** | 4px | `#E4E7ED → #326FD9` | 16px 白，`margin-top:-4px` |

```css
.slider { appearance: none; height: 40px; background: transparent; touch-action: pan-y; }
.slider::-webkit-slider-runnable-track { height: 8px; border-radius: 4px;
  background: linear-gradient(90deg, #e4e7ed 0%, #326fd9 100%); }
.slider::-webkit-slider-thumb { appearance: none; width: 16px; height: 16px;
  margin-top: -4px; border: 0; border-radius: 50%; background: #fff;
  box-shadow: 0 1px 3px rgba(0,0,0,.25); }
```

**必须**：`touch-action: pan-y`，并且在 `preventPageScroll` 里对 `input[type="range"], [data-touch-drag]` 放行 —— 否则真机上滑杆**拖不动**（历史 bug）。

### 5.5 Button

```
药丸：border-radius 4096px；min-width 72；padding 0 14px；14px/22px；weight 500
尺寸：l=40 / m=36 / s=32（xl=44）
primary：brand 填充 + 白字
outlined：透明底 + 1px border-l2
dangerOutlined：红描边红字
focus-visible：0 0 0 2px brand
过渡：background-color / opacity 0.2s cubic-bezier(.4,0,.2,1)
```

### 5.6 IconButton

`44×44`（顶栏）/ `36×36`（消息工具行）/ 均 `border-radius: 50%`、透明底；
`hover/active` 用 `interactive-bg-hover`；**无边框、无阴影**。

### 5.7 Toast

顶部悬浮（`top: calc(40px + safe-area)`，不是底部），`border-radius: 12px`，`padding: 12px 18px`，14px/22px，深色气泡底 `toast-bg` + 浅字，`z-index: 2000`，`pointer-events: none`，进入动画 0.2s。

### 5.8 Modal / 弹窗

```
遮罩：rgba(0,0,0,.36)（深色 .6）+ backdrop-filter: blur(2px)，z-index 1000
内容：width 380、max-width calc(100vw - 32px)、padding 22px 24px、border-radius 24px
```

### 5.9 消息气泡 / 输入框（玻璃，v1.0.5）

- 关闭美化时：实心 `--dsw-specific-bubble`（用户气泡）/ `--dsw-specific-input-major`（输入框）。
- 开启时：见 §6 的玻璃公式；**编辑态与气泡必须同材质**，避免"点铅笔后突然变实心"。
- 输入框 `border-radius: 24px`，左右 16px 外边距；发送按钮为 36 圆 + brand。

### 5.10 图标

`viewBox="0 0 16 16"` 或 `20 20`；内边距约 1.5；`fill="none"` + `stroke="currentColor"`；
尺寸用 16（行内）/ 20（顶栏）。**禁止**为了"看起来大"改成实心填充（见 §12）。

---

## 6. 毛玻璃（Glass）系统

**状态入口**（纯 CSS 生效，不参与 React 渲染）：

```
html[data-glass='on' | 'off']
--dsh-glass-opacity : 0 … 0.55   （UI 0–100 线性映射，0 时玻璃完全隐形）
```

**token（theme.css）**

| 变量 | 浅色 | 深色 |
|---|---|---|
| `--dsh-glass-rgb` | `255 255 255`（白玻璃） | `24 25 30`（黑玻璃） |
| `--dsh-glass-bubble-rgb` | `240 245 255` | `31 35 44` |
| `--dsh-glass-blur` | 22px | 22px |
| `--dsh-glass-sheen` | 0.9 | 0.13 |
| `--dsh-glass-stroke-rgb` | `20 30 55` | `255 255 255` |
| `--dsh-glass-stroke-alpha` | 0.1 | 0.13 |
| `--dsh-glass-edge` | 0.92 | 0.18 |

**公式**（底色 / 描边 / 高光 / 模糊全部乘同一个 alpha，才能"整体淡出"）

```css
background-color: rgb(var(--dsh-glass-rgb) / var(--dsh-glass-opacity, .55));
border: 1px solid rgb(var(--dsh-glass-stroke-rgb)
  / calc(var(--dsh-glass-opacity, .55) * var(--dsh-glass-stroke-alpha)));
background-image: linear-gradient(158deg,
  rgb(255 255 255 / calc(var(--dsh-glass-opacity,.55) * var(--dsh-glass-sheen))), transparent 42%);
backdrop-filter:
  blur(calc(var(--dsh-glass-blur) * min(1, var(--dsh-glass-opacity,.55) * 1.8)))
  saturate(calc(1 + .6 * var(--dsh-glass-opacity,.55)));
box-shadow: inset 0 1px 0 rgb(255 255 255 / calc(var(--dsh-glass-opacity,.55) * var(--dsh-glass-edge)));
```

**约束**：玻璃只用于"卡片/气泡"这一层 —— 不要把玻璃叠玻璃、不要在玻璃上加不透明底色；alpha=0 时模糊必须是恒等变换（否则 0% 时壁纸也被糊）。

---

## 7. 壁纸模式对 UI 的约束

| 层 | 定位 | z-index |
|---|---|---|
| 会话背景（全局） | `fixed; inset:0; object-fit:cover` | −2 |
| 主页背景（仅主页，叠在会话背景上） | 同上 | −1 |
| 启动背景 | 全屏覆盖 + 淡出 | 3000 |

壁纸开启（`html[data-wallpaper='on']`）时**必须**透明的 surface：

```css
html[data-wallpaper='on'] body,
html[data-wallpaper='on'] .frame,
html[data-wallpaper='on'] .header,          /* 聊天顶栏 */
html[data-wallpaper='on'] .inputContainer {  /* 输入区（原本有一条渐变白板！） */
  background: none;
}
```

新增页面结构时自检：**背景是否被某块不透明 surface 切断**。

---

## 8. 层级表（z-index）

| 层 | z-index |
|---|---|
| 壁纸（会话 / 主页） | −2 / −1 |
| 壳层按钮（关于、自动朗读） | **700** |
| 抽屉遮罩 / 抽屉 | **799 / 800** |
| App 弹窗 overlay | **1000** |
| 引导页 | **1100** |
| 附件查看器 | **2000** |
| Toast | **2000** |
| 关于面板 | 998 / 999 |

**铁律**：壳层注入的浮层必须 `append` 到 `div[class*="frame-"]` 里，**不能挂 body**。
`.frame` 是 `position: fixed` → 自成层叠上下文；挂 body 时根层级的 z-index 恒压过整个 frame，抽屉再高也盖不住按钮（踩过 3 次）。
抽屉打开需要隐藏壳层按钮时，用 `:has()` 即时生效，不要用轮询：

```css
div[class*='frame-']:has([class*='drawer']) :is(.dsh-about-btn, .dsh-auto-read-btn) {
  display: none !important;
}
```

---

## 9. 动效

| 场景 | 值 |
|---|---|
| 通用过渡 | `0.2s cubic-bezier(.4,0,.2,1)`（`--ds-transition-duration` / `--ds-ease-in-out`） |
| 开关 / 图标底色 | `0.15–0.18s ease` |
| 启动图淡出 | 约 1.4s 后卸载 |
| 弹窗/Toast 进入 | 0.2s，透明度 + 轻微位移 |
| 拖拽 / 滑杆 / 玻璃不透明度 | **即时**，不加过渡 |

**禁止**：弹簧回弹、超过 0.3s 的界面动画、随滚动触发的视差。

---

## 10. 新写一个 UI 的标准流程

1. **选位置**：先确认它属于「壳层注入」还是「上游定制」。壳层（关于/引导/查看器/朗读）写在 `deepseek-shell/scripts/ui/shell-*.{js,css}`；影响聊天本身的写进 chat-demo 并导出补丁。
2. **配色**：只用 §2 的语义 token；需要新语义先在 theme.css 里加变量（明暗两套）。
3. **排版**：套 §3/§4 的字号、行高、圆角、内边距。
4. **状态**：默认 / hover / active / disabled / 深色 / 壁纸开启 / 玻璃开启 —— **7 个状态都要有交代**。
5. **自检**：过一遍 §11 清单，再截图（浅色 + 深色 + 开壁纸）确认。

---

## 11. 提交前自检清单

- [ ] 浅色 + 深色各截图一次，边框在深色下仍然可见
- [ ] 开壁纸时新 surface 是否透明 / 是否遵循玻璃公式
- [ ] 图标是否全部线条、粗细一致、无实心块
- [ ] 触控目标 ≥44×44
- [ ] 滑杆在真机上可拖动（`touch-action: pan-y` + `preventPageScroll` 放行）
- [ ] 壳层浮层是否挂在 `.frame` 内、层级是否与 §8 一致
- [ ] 抽屉/弹窗打开时是否被正确遮挡
- [ ] zh/en 两套 i18n key 齐全
- [ ] `*.module.css.d.ts` 已补
- [ ] 内容超屏时面板可滚动
- [ ] 文案语气与命名与既有项一致（「\*背景」「背景强度」）

---

## 12. 反例档案（真实踩坑，禁止重犯）

| 反例 | 后果 | 正确做法 |
|---|---|---|
| 相机图标改实心撑大 | 与相邻线条图标不搭，被批"视觉太拉" | 保持线条，只放大尺寸 |
| 系统提示词框做 1/3 宽 | 文字被截断、提示重复 | 整行 100% 宽 + 高度自适应 |
| 深色模式用 `border-l2-darkmode-thin` | 边框发灰看不见 | `color-mix(label-primary 16–42%)` |
| `.inputContainer` 保留渐变白板 | 壁纸被一条白带截断 | 壁纸态 `background: none` |
| 壳层按钮挂 body + 调低 z-index | 永远压过抽屉，压住「收起边栏」 | 挂进 `.frame` + z 700 + `:has()` |
| 按「关于」实时位置排「自动朗读」 | 两按钮互相挤位、不同时显示 | 固定 `right: 62px` |
| 轮询隐藏壳层按钮 | 过渡期仍重叠 | `:has()` 或层级解决 |
| 启动背景等素材异步就绪 | 先出界面、后补启动图 | 挂载即显示 + 固定时长淡出 |
| 深色滑轨用浅灰渐变 | 轨道几乎看不见 | 轨道透明度随主题调，但保持在深色下可辨 |
