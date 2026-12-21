# StampDesk - PDF自动盖章桌面应用

基于 Electron + React + TypeScript 开发的 PDF 自动盖章桌面工具，支持可视化拖拽盖章、动态印章、批量处理、模板管理、轻量文档预处理、热文件夹自动监控与签章台账追溯。

当前版本：**v1.5.0**

## 功能特性

### 核心功能
- **PDF 导入与预览** — 支持拖拽或点击导入 PDF 文件，基于 pdf.js 高清渲染
- **可视化盖章** — 选中印章后点击 PDF 页面即可放置，支持拖拽移动、缩放、旋转
- **印章管理** — 印章库持久化存储，支持 PNG/JPG 格式，自动保留原始图片质量；内置印章生成器、抠图与手写签名采集
- **模板系统** — 保存当前盖章配置为模板，支持重命名、删除、设为默认模板
- **批量处理** — 批量导入多个 PDF 文件，每个文件可关联不同模板，一键批量盖章
- **骑缝章** — 支持跨页骑缝章配置
- **水印** — 支持文字/图片水印及透明度、角度、平铺设置
- **PDF 导出** — 将盖章后的 PDF 导出保存，印章以原始分辨率嵌入

### 体验打磨、模板协同与企业自动化深化（v1.5.0）
- **全量国际化（i18n）键集合校验** — 扩展 `zh-CN` / `en-US` 双语字典覆盖工具栏、标签栏、PIN 锁与 PDF 解密弹窗，并通过单元测试强制校验键集合完全对齐
- **多标签草稿会话恢复 + 批量 PIN 守卫** — 草稿快照支持保存/恢复多标签页布局（兼容旧版单文件草稿）；批量处理启动前自动校验引用印章是否已解锁
- **单模板独立分享包（`.sdtemplate.json`）** — 支持完整导出或脱敏导出（仅导出布局/规则，不含公章原图与 PIN 哈希）
- **页码章纯函数与属性栏快捷预设** — 属性栏新增透明度（`100% / 85% / 70%`）与旋转（`0° / -15° / 15°`）快捷预设；`src/core/pageNumberStamp.ts` 支持 `{page}` / `{total}` 格式化与对齐定位
- **CLI 企业批处理与环境变量签名** — 新增 `--input-dir` / `--output-dir` 批处理、`--rules` 路由规则、`--serial-start` 编号起始覆盖及 `--cert` + `--password-env` 数字签名（拒绝明文 `--password`）
- **PDF 导出安全策略契约** — `src/core/pdfSecurity.ts` 统一声明零依赖引擎能力并校验导出安全选项

### 企业级安全与多文档协同（v1.4.0）
- **印章使用权限 PIN 锁** — 支持为敏感公章设置 4~8 位数字 PIN 码（加盐多轮 SHA-256 哈希本地存储，不保存明文），使用前按会话解锁，防公用电脑误用
- **受保护 PDF 密码解密打开** — `pdf.js` 捕获密码异常后弹出解密输入框，口令仅存当前内存会话，不落盘、不写日志
- **多标签页多文档并行工作台** — 支持同时打开多份 PDF 并独立维护各文档的印章布局、骑缝章、水印与撤销历史；外部文件打开直接新建/激活对应标签页
- **跨文档复制印章布局** — 标签栏内置「复制本页 / 整篇 / 粘贴」，快速在多份文档间复刻落章布局
- **命令行无头接口（CLI Mode）** — 支持 `StampDesk --cli --input a.pdf --template tpl_1 --output out.pdf [--flatten] [--dpi 200] [--json]`，复用无头渲染器并自动写入台账（来源标记 `cli`）
- **客户端多语言（i18n）** — 工具栏一键切换简体中文 / English，实时生效并持久化到应用偏好设置

### 专业签章与全链路自动化（v1.3.0）
- **正片叠底真实印泥融合** — 普通章与骑缝章均支持 `BlendMode.Multiply`（预览与 PDF 导出一致），红章压在黑字上清晰透字，还原纸质盖章质感
- **多选对齐分布与位置锁定** — 支持 `Shift+点击`、空白框选与 `Ctrl/Cmd+A` 多选印章，一键左/中/右/顶/中/底对齐、水平/垂直等距分布、成组方向键微调，以及锁定位置防误拖/误删
- **自由文字批注章** — 支持多行中文批注、常用短语一键填充、变量（`{YYYY}`/`{MM}`/`{DD}`/`{fileName}`）、字体/边框/底色，画布双击可原地二次编辑
- **防伪溯源二维码章** — 纯 JS 零依赖 QR Code 编码器，支持 `{fileName}`/`{date}`/`{serial}`/`{sha256_16}`/`{pageCount}` 动态变量，与本地签章台账哈希联动
- **批量文件名路由与抽样预检** — 支持按关键字/通配符/正则规则自动为混合文档分配模板；执行前支持单份抽样可视化预检（相对页码、关键字命中告警、动态编号预览）
- **热文件夹无头全能力升级** — 按需懒加载隐藏无头渲染器，打通热文件夹的动态章跨日重绘、关键字定位与扁平化导出，新增文件名包含/排除过滤、子目录监控、异常文件 `failed/` 隔离与聚合桌面通知
- **PDF 拆分提取与扁平化压缩** — 缩略图多选提取页面直接盖章或另存、逐页拆分到文件夹；扁平化提供轻量传输/标准清晰/高清打印三档预设与实时体积预估
- **自签名证书与签章核验闭环** — 内置纯 JS 自签名 `.p12` 证书生成器；新增「签章与台账一键核验器」，支持 PKCS#7 数字签名 ByteRange 完整性校验及输出文件 `outputSha256` 台账溯源
- **桌面工作流生态集成** — 最近打开列表、未导出草稿 2 秒自动保存与崩溃恢复、`.pdf` 系统文件关联与单实例打开、开机静默启动到托盘、应用内检查更新

### 效率闭环（v1.2.0）
- **防篡改扁平化导出** — 批量处理时把已盖章页面按指定 DPI 重新栅格化，印章与内容融为一体，无法再被单独摘除
- **P12 数字签名** — 支持选择 `.p12/.pfx` 证书为输出 PDF 附加数字签名（纯 JS 实现，零原生依赖），可现场校验证书信息
- **动态日期章** — 印章文字支持动态日期，导出/批量时按当天日期实时重绘（多种日期格式、自定义前缀与 `{YYYY}` 等变量）
- **递增编号章** — 支持流水编号（前缀 + 补零 + 位宽），批量处理时按份数自动递增，并可自动推进起始号
- **模板原地更新** — 模板可视化二次编辑：微调布局后可直接「更新原模板」或「另存为新模板」

### 轻量文档预处理（v1.2.0）
- **页面管理** — 缩略图悬停即可上移/下移/旋转 90°/删除页面，已放置印章会随页序自动迁移，删除页面时其印章一并移除
- **合并追加** — 把其它 PDF 文件追加到当前文档末尾后继续盖章
- **图片转 PDF** — 直接把单张/多张图片（PNG/JPG/WebP/BMP）转为 PDF 盖章：多图按 A4 逐页排版（横图自动横向、统一页边距），单图可选「A4 适配」或「原始尺寸」
- **全图片拖入** — 直接把图片拖入窗口即可转 PDF 并进入盖章流程

### 后台自动化（v1.2.0）
- **多热文件夹规则** — 可配置多条监控规则（监控目录 / 输出目录 / 模板 / 文件名模板 / 冲突策略 / 处理完归档），独立启用停用，支持旧版单条配置自动迁移
- **系统托盘常驻** — 关闭窗口可驻留托盘继续监控，托盘菜单支持显示主窗口、查看运行中规则、一键暂停/恢复全部监控、彻底退出

### 安全与追溯（v1.2.0）
- **本地签章台账** — 单文件、批量、热文件夹三类盖章行为全部落盘为 JSON Lines 台账，记录源文件 SHA-256、印章、模板、扁平化/签名/水印标记与结果状态
- **台账检索与导出** — 支持按关键字、来源、时间范围筛选，一键导出带 UTF-8 BOM 的 CSV（Excel 直接打开不乱码），支持清空
- **台账自动归档** — 台账超过 5000 条时自动按月份归档，保留最近 2500 条，避免文件无限膨胀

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

## 快捷键

| 快捷键 | 功能 |
|--------|------|
| `Ctrl/Cmd + Z` | 撤销 |
| `Ctrl/Cmd + Shift + Z` / `Ctrl/Cmd + Y` | 重做 |
| `Ctrl/Cmd + C` | 复制选中印章 |
| `Ctrl/Cmd + V` | 粘贴印章 |
| `Delete` / `Backspace` | 删除选中印章 |
| `方向键` | 微调选中印章位置（`Shift` 加速 10 倍） |

> 焦点位于输入框、文本域、下拉框或可编辑区域时，快捷键不会被拦截。


## 技术栈

| 层级 | 技术 |
|------|------|
| 框架 | Electron 33 |
| 前端 | React 18 + TypeScript |
| 构建 | Vite 6 + vite-plugin-electron |
| 状态管理 | Zustand |
| PDF 预览 | pdf.js |
| PDF 编辑 | pdf-lib |
| 数字签名 | @signpdf/* + node-forge |
| UI | TailwindCSS |
| 拖拽/缩放 | react-rnd |
| 图标 | lucide-react |
| 测试 | Vitest |
| 打包 | electron-builder |

> 架构约束：全链路零原生编译依赖（不使用 `sharp` / `canvas`），图片格式转换统一走 Electron `nativeImage`，数字签名使用纯 JS 实现，保证 `npm install` 无需本地编译工具链。

## 项目结构

```
src/
├── core/           # 纯逻辑层（零依赖，主进程 / 渲染进程 / 单测共用）
│   ├── pdfMath.ts        # 坐标与尺寸换算
│   ├── pageRules.ts      # 页面规则求值（all / last / odd / even / range / exact）
│   ├── batchOutput.ts    # 批量输出文件名模板与冲突策略
│   ├── dynamicStamp.ts   # 动态日期章 / 递增编号章文本解析
│   ├── pageOrder.ts      # 页序变换与印章迁移
│   ├── auditExport.ts    # 台账筛选与 CSV 导出
│   └── watchRules.ts     # 热文件夹规则校验与旧配置迁移
├── main/           # Electron 主进程
│   ├── index.ts          # 应用生命周期、窗口与托盘管理
│   ├── window.ts         # 主窗口创建
│   ├── tray.ts           # 系统托盘菜单
│   ├── prefs.ts          # 偏好设置内存缓存（供 close 事件同步判断）
│   ├── ipc/registerHandlers.ts   # 全部 IPC 通道注册
│   └── services/
│       ├── pdfService.ts       # 盖章、扁平化、合并、图片转 PDF
│       ├── signatureService.ts # P12 数字签名与证书校验
│       ├── storageService.ts   # 印章库 / 模板 / 规则 / 偏好持久化
│       ├── watchService.ts     # 多规则热文件夹监控引擎
│       ├── auditService.ts     # 签章台账落盘、查询与归档
│       └── logService.ts       # 运行日志
├── preload/        # Preload 脚本（contextBridge API 桥接）
├── renderer/       # 渲染进程 (React 应用)
│   └── src/
│       ├── components/   # UI 组件（工具栏 / 预览 / 印章面板 / 批量面板 / 台账等）
│       ├── hooks/        # 快捷键、主题
│       ├── stores/       # Zustand 状态管理
│       └── utils/        # 渲染、坐标、栅格化、页面操作等工具
└── types/          # 全局类型定义与 IPC 通道枚举

tests/              # Vitest 单元测试（纯逻辑层）
```

## 开发环境

```bash
# 安装依赖
npm install

# 启动开发环境
npm run dev

# 类型检查
npm run typecheck

# 单元测试
npm test

# 渲染进程构建
npx vite build
```

### 单元测试覆盖范围

`tests/` 目录下的 Vitest 用例覆盖全部纯逻辑层，无需 Electron 环境即可运行：

| 测试文件 | 覆盖内容 |
|----------|----------|
| `pdfMath` / `coordinate` / `size` | 坐标换算、页面尺寸与缩放比例 |
| `pageRules` / `crossPage` | 页面规则求值、骑缝章跨页切分 |
| `namePattern` | 批量输出文件名模板 |
| `dynamicStamp` | 日期格式、固定日期、变量替换、编号补零与递增 |
| `pageOrder` | 页序变换、印章迁移、骑缝范围钳制、旋转归一化 |
| `auditExport` | 台账校验、多条件筛选、CSV 转义与 BOM |
| `watchRules` / `watchFilter` | 规则默认值补全、旧配置迁移、目录冲突校验、临时文件与通配符过滤 |
| `alignMath` / `qrTemplate` | 多选对齐分布、零依赖 QR 编码、动态文字/二维码变量替换 |
| `batchRouter` / `pdfSplit` | 批量文件名自动路由、页码提取拆分、扁平化体积预估 |
| `verifyStatus` / `semver` | 签章核验综合等级判定、语义版本号比较 |
| `bugfixRegression` | 历史缺陷回归 |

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
