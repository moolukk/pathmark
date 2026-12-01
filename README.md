# PathMark

面向**产品走查**与 **AI Agent 调试沟通**的高信噪比 Chrome 录屏标注工具（Manifest V3 + TypeScript + Vite，零后端，本地即装即用）。

---

## 核心特性

1. **录屏中随时一键「框选 + 标注」「打码」「暂停 / 放弃」**
   - 按 `Alt+A`（macOS 为 `Option+A`）或点击悬浮条按钮，立刻冻结当前画面进入标注态；基于原生 Top Layer（`<dialog>.showModal()` 与 `popover="manual"`），稳定覆盖 Radix / Shadcn / 原生 `<dialog>` 等顶层弹窗之上。
   - **同帧多框 + 敏感信息打码**：支持在同一张关键帧上绘制多个红框（可拖动平移、四角缩放、单独删除）以及不可逆马赛克模糊打码框。
   - **录制控制与交互反馈**：支持随时 **暂停 / 继续**（自动扣除暂停时长）与 **放弃重录**（不保存、不跳转导出台）；录屏期间自动显示鼠标点击波纹，并可选开启 **麦克风解说**。

2. **自动打时间戳与 AI 友好的结构化沉淀**
   - 每条标注自动记录：
     - 相对录屏开始的精确时间戳（`mm:ss`）
     - 当前页面 URL 与标题
     - **框内目标 DOM 元素摘要**（标签、紧凑 CSS Selector、文案与 role/type）
     - **全分辨率带红框 + 打码的关键帧截图**（自动剔除扩展悬浮条与输入弹窗干扰）
     - 红框像素坐标与视口相对比例
     - 用户文字备注

3. **录制结束一键导出高信噪比产物**
   - 自动打开回放与导出工作台，支持点击时间戳直接跳转到视频对应时刻、在线微调备注、以及 **单张截图一键复制到剪贴板（`Cmd+V` 直接粘贴给 AI 或飞书）**。
   - 录屏优先使用 Chrome 原生 **`MP4`（H.264）** 编码（不支持时自动回退 WebM 并补全时长元数据），一键下载结构化 **ZIP 压缩包**：

```text
pathmark-YYYYMMDD-HHmmss/
├── report.md               # 时间轴 + 卡点详情 + DOM 元素摘要，可直接喂给 AI Agent 或贴入 Issue
├── recording.mp4           # 完整走查录屏（优先原生 MP4，不支持时自动回退 recording.webm）
└── screenshots/
    ├── 01-00m12s.png      # 带 #1 红色矩形框选与打码标记的高清关键帧
    └── 02-00m38s.png
```

---

## 本地构建与加载到 Chrome

### 1. 环境准备

需要 Node.js `>= 20`。

```bash
npm install
npm run build
```

构建完成后会在项目根目录生成 `dist/` 目录。

### 2. 在 Chrome 中加载扩展

1. 打开 Chrome 地址栏输入 `chrome://extensions/` 并回车。
2. 打开右上角 **「开发者模式」**（Developer mode）。
3. 点击左上角 **「加载已解压的扩展程序」**（Load unpacked）。
4. 选择本项目下的 **`dist`** 目录即可完成安装。

---

## 使用流程

1. 打开待走查的 Web 应用页面，点击浏览器右上角 **PathMark** 图标：
   - **开始录制当前标签页**：基于 `chrome.tabCapture` + MV3 Offscreen Document，一键开始，无系统选择弹窗。
   - **录制屏幕 / 跨标签窗口**：基于 `getDisplayMedia`，适合跨标签页跳转或需要同时录制 DevTools 的场景。
2. 正常操作页面；发现卡点或问题时，按 **`Alt+A`**（macOS: `Option+A`）或点击右上角悬浮条 **「框选标注」**：
   - 鼠标拖拽画出红框；
   - 输入文字备注后按 **`Enter`** 保存并立即继续走查。
3. 走查完成后点击悬浮条 **「结束并导出」**，自动打开导出工作台：
   - 回放视频并点击时间轴跳转核对；
   - 点击 **「导出 ZIP 包」** 或 **「复制 Markdown」** 发给 AI Agent / 贴入 GitHub Issue。

---

## 开发与测试

```bash
# 类型检查与生产构建
npm run build

# 单元测试（格式工具 / Markdown 生成 / WebM Duration 修补 / IndexedDB / ZIP 导出）
npm run test:unit

# 端到端测试（在真实 Chromium 中加载 dist/ 走完录屏、Alt+A 框选、跨页跳转、导出 ZIP 全流程）
npm run test:e2e
```

---

## 极简架构说明

- `src/background/index.ts`：MV3 Service Worker，管理会话状态（持久化在 `chrome.storage.session`）、协调 Offscreen / Display Studio、执行 `captureVisibleTab` 与数据落盘。
- `src/recorder/engine.ts`：通用 `MediaRecorder` 引擎，按 1s 切片流式写入 IndexedDB，避免大视频内存与消息体体积限制。
- `src/offscreen/index.ts` & `src/studio/index.ts`：分别承接 `tabCapture` 与 `getDisplayMedia` 视频流采集。
- `src/content/`：基于 Shadow DOM 隔离的悬浮控制条（`hud.ts`）、冻帧框选标注遮罩（`annotator.ts`）与高 DPI 红框合成器（`compositor.ts`）。
- `src/review/index.ts`：回放校对与导出台，集成 `webm.ts` 时长修补、`markdown.ts` 报告生成与 `exporter.ts` ZIP 打包。
