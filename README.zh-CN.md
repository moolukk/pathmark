<div align="center">
  <img src="./public/icons/icon-128.png" width="76" height="76" alt="PathMark Logo" />
  <h1>PathMark</h1>
  <p>
    <strong>面向产品走查与 AI Agent 调试的高信噪比 Chrome 录屏标注工具</strong>
  </p>
  <p>
    <a href="https://github.com/moolukk/pathmark/actions/workflows/ci.yml">
      <img src="https://github.com/moolukk/pathmark/actions/workflows/ci.yml/badge.svg" alt="CI" />
    </a>
    <a href="https://github.com/moolukk/pathmark/releases">
      <img src="https://img.shields.io/github/v/release/moolukk/pathmark?color=0f172a" alt="Release" />
    </a>
    <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-3b82f6" alt="Chrome Manifest V3" />
    <img src="https://img.shields.io/badge/TypeScript-Strict-2563eb" alt="TypeScript" />
    <a href="./LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-10b981" alt="MIT License" />
    </a>
  </p>
  <p>
    <a href="./README.md">English</a> · <strong>简体中文</strong>
  </p>
</div>

---

## 为什么做 PathMark

传统录屏视频信噪比极低——工程师或 AI Agent 往往要拖几分钟进度条，才能看清页面上某一个按钮错位或流程卡点。

**PathMark** 是一个 100% 纯本地运行的 Chrome Manifest V3 扩展（零后端、零埋点、数据不出本机）。录屏过程中随时按 **`Alt+A`** 即可冻帧画红框、打码、写备注，回车立刻恢复正常操作；录制结束一键导出 **结构化 Markdown 时间轴 + MP4 视频 + 高清红框截图**，直接喂给 Claude / Cursor / Codex / Antigravity 或贴入 GitHub / GitLab Issue。

<p align="center">
  <img src="./docs/screenshots/annotator.png" alt="PathMark 磨砂玻璃标注态" width="96%" />
</p>

<p align="center">
  <img src="./docs/screenshots/review.png" alt="PathMark 回放与导出工作台" width="96%" />
</p>

---

## 核心特性

- **录屏中随时一键冻帧标注（`Alt+A`）**：瞬间冻结当前画面（包括悬停菜单与瞬态动画），基于浏览器原生 Top Layer（`<dialog>.showModal()` 与 `popover="manual"`），稳定覆盖在 Radix、Shadcn 及原生 `<dialog>` 顶层弹窗之上。
- **同帧多框 + 独立备注 + 敏感信息打码**：支持在同一帧画面上画多个可拖动、可四角缩放的红框（`#1.1`、`#1.2`…），点击任意红框即可切换编辑该框独立备注；支持不可逆马赛克打码，避免泄露邮箱、密钥或客户数据。
- **自动提取目标 DOM 上下文**：框选提交时自动穿透遮罩，提取框内核心元素的紧凑 CSS Selector、标签、文案与 `role/type`，直接写入 `report.md`，帮助 AI Agent 瞬间定位源码。
- **暂停 / 继续 / 放弃重录**：随时暂停并自动扣除暂停时长，保证标注时间戳与视频画面 1:1 对齐；没录好可直接点击「放弃」清理临时分片、立即重录。
- **原生 MP4 + 点击波纹 + 可选麦克风**：优先使用 Chrome 原生 `video/mp4` 硬件编码（不支持时自动回退 WebM 并补全时长），录制期间显示轻量点击波纹，并支持开启麦克风边走查边解说。
- **高信噪比导出工作台**：支持点击时间轴跳转视频、在线修改备注、**单张截图一键复制到剪贴板（`Cmd+V` 直接粘贴）**，以及一键下载完整 ZIP 包。

---

## 安装方式

### 方式一：直接下载预构建包（无需安装 Node.js）

1. 前往 [**GitHub Releases**](https://github.com/moolukk/pathmark/releases) 下载最新的 `pathmark-v*-chrome.zip`。
2. 解压到本地任意文件夹。
3. 在 Chrome 地址栏打开 `chrome://extensions/`，开启右上角 **开发者模式**，点击 **加载已解压的扩展程序**，选择解压后的目录即可。

### 方式二：从源码构建

需要 Node.js `>= 20`。

```bash
git clone https://github.com/moolukk/pathmark.git
cd pathmark
npm install
npm run build
```

构建完成后在 `chrome://extensions/` 加载项目下的 `dist/` 目录即可。

---

## 快捷键说明

| 快捷键 | 功能 |
| :--- | :--- |
| `Alt+A`（Mac：`Option+A`） | 冻结当前画面进入框选标注态 |
| `Alt+Shift+A` | 浏览器全局快捷键兜底触发标注 |
| `Enter` | 保存当前标注并立即恢复正常页面操作 |
| `Shift+Enter` | 在备注框内换行 |
| `Esc` | 取消当前标注 |

---

## 开发与测试

```bash
# 类型检查与生产构建
npm run build

# 单元测试（Vitest）
npm run test:unit

# 真实 Chromium 端到端测试（覆盖 tabCapture、getDisplayMedia、多框打码与 ZIP 导出）
npm run test:e2e

# 打包发布用 ZIP（输出到 release/）
npm run pack
```

---

## 隐私与开源协议

- **100% 本地优先**：无后端服务器、无任何遥测上报，所有录屏与截图仅保存在浏览器本地 IndexedDB，导出或删除完全由你控制。
- 基于 [MIT License](./LICENSE) 开源。
