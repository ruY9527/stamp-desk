# StampDesk - PDF自动盖章桌面应用

基于 Electron + React + TypeScript 开发的 PDF 自动盖章桌面工具，支持可视化拖拽盖章、批量处理、模板管理等功能。

## 功能特性

### 核心功能
- **PDF 导入与预览** — 支持拖拽或点击导入 PDF 文件，基于 pdf.js 高清渲染
- **可视化盖章** — 选中印章后点击 PDF 页面即可放置，支持拖拽移动、缩放、旋转
- **印章管理** — 印章库持久化存储，支持 PNG/JPG 格式，自动保留原始图片质量
- **模板系统** — 保存当前盖章配置为模板，支持重命名、删除、设为默认模板
- **批量处理** — 批量导入多个 PDF 文件，每个文件可关联不同模板，一键批量盖章
- **骑缝章** — 支持跨页骑缝章配置
- **PDF 导出** — 将盖章后的 PDF 导出保存，印章以原始分辨率嵌入

### 模板功能
- 保存当前页面印章布局为模板
- 模板详情查看（按页码分组展示印章位置）
- 设为默认模板（批量处理时自动关联）
- 模板重命名与删除
- 删除印章前检查模板引用关系

### 批量处理
- 支持选择多个 PDF 文件批量导入
- 每个文件可独立选择不同模板
- 有默认模板时自动关联
- 无模板时回退使用当前页面印章
- 处理完成后可直接打开输出文件
- 失败任务支持查看错误详情

## 技术栈

| 层级 | 技术 |
|------|------|
| 框架 | Electron 33 |
| 前端 | React 18 + TypeScript |
| 构建 | Vite 6 + vite-plugin-electron |
| 状态管理 | Zustand |
| PDF 预览 | pdf.js |
| PDF 编辑 | pdf-lib |
| UI | TailwindCSS |
| 拖拽/缩放 | react-rnd |
| 打包 | electron-builder |

## 项目结构

```
src/
├── main/           # Electron 主进程
│   └── index.ts    # IPC 处理、文件操作、PDF 编辑
├── preload/        # Preload 脚本
│   └── index.ts    # contextBridge API 桥接
├── renderer/       # 渲染进程 (React 应用)
│   └── src/
│       ├── components/   # UI 组件
│       │   ├── App.tsx           # 主组件
│       │   ├── Toolbar.tsx       # 工具栏
│       │   ├── PdfPreview.tsx    # PDF 预览
│       │   ├── StampPanel.tsx    # 印章面板
│       │   ├── StampOverlay.tsx  # 印章覆盖层
│       │   └── BatchPanel.tsx    # 批量处理面板
│       ├── stores/       # Zustand 状态管理
│       └── utils/        # 工具函数
└── types/          # 全局类型定义
```

## 开发环境

```bash
# 安装依赖
npm install

# 启动开发环境
npm run dev
```

## 打包构建

```bash
# 打包 Windows 版本
npm run build:win

# 打包 macOS 版本（arm64 + x64）
npm run build:mac

# 不指定平台，按默认目标打包
npm run electron:build
```

## 自动化构建与发版

项目内置两条 GitHub Actions 流水线，配置文件位于 `.github/workflows/`。

### 持续集成（CI）

- **触发**：向 `main` / `master` 分支 Push、针对这两个分支提交 Pull Request，或在 Actions 页面手动点击 `Run workflow`。
- 仅 `plan/**` 与 `*.md` 变更不会触发 CI，避免浪费构建额度。
- 检查内容：`npm ci` → `npm run typecheck` → `npx vite build`。同一分支上新的运行会取消尚未完成的旧运行。

### 正式发版（Tag 自动发布）

1. 确认代码已合并到 `main`，并将 `package.json` 中的 `version` 更新为目标版本（如 `1.0.1`）；
2. 提交版本号变更：
   ```bash
   git add package.json && git commit -m "chore: bump version to 1.0.1"
   git push origin main
   ```
3. 打 `v*` 标签并推送（标签去掉 `v` 后必须与 `package.json` 的 `version` 完全一致，否则流水线报错退出）：
   ```bash
   git tag v1.0.1
   git push origin v1.0.1
   ```
4. 流水线自动完成：前置校验 → Windows x64 / macOS arm64 / macOS x64 三平台并行打包 → 汇总产物并生成 `SHA256SUMS.txt` → 发布 GitHub Release。

标签名包含 `-alpha` / `-beta` / `-rc` 时（如 `v1.1.0-beta.1`）会自动识别为预发布版本。

### 手动测试单平台打包

在仓库 **Actions** 页面选择 `Release` 工作流，点击 **Run workflow**，按需选择：

- `platform`：选 `win` 或 `mac` 只构建对应平台，选 `all` 构建全部三个目标；
- `create_release`：保持默认 `false`，产物仅作为 Workflow Artifact 保留 14 天，不会创建 GitHub Release；只有确实需要发布时才勾选 `true`。

> 首次启用发版前，请在仓库 **Settings → Actions → General → Workflow permissions** 中确认已授予 `Read and write permissions`，否则发布步骤没有权限创建 Release。

## 系统要求

### Windows
- Windows 10 / 11 (64-bit, ARM64)
- Electron 33 内置 Chromium 引擎

### macOS
- macOS 10.15 (Catalina) 及以上
- 支持 Intel 和 Apple Silicon

## 许可证

MIT
