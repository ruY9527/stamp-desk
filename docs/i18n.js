/* StampDesk 官网：中/英双语字典与切换引擎（零依赖，挂载到 window.StampDeskI18n） */
(function (global) {
  'use strict';

  var LANG_KEY = 'stampdesk-lang';

  var I18N_DICT = {
    zh: {
      'meta.title': 'StampDesk — 本地离线 · 专业级 PDF 签章工作台',
      'meta.description': 'StampDesk 是一款 100% 本地离线的 PDF 自动盖章桌面应用，支持国标毫米级公章、骑缝章、关键字智能定位、批量自动化与 P12 数字签名。Windows 与 macOS 免费下载。',

      'nav.features': '核心功能',
      'nav.showcase': '界面体验',
      'nav.workflow': '使用流程',
      'nav.download': '下载安装',
      'nav.faq': '常见问题',
      'nav.downloadNow': '立即下载',
      'nav.langToEn': 'EN',
      'nav.langToZh': '中文',
      'nav.themeToDark': '切换到暗色模式',
      'nav.themeToLight': '切换到亮色模式',
      'nav.github': 'GitHub 仓库',
      'nav.menu': '打开导航菜单',

      'hero.badgeFormat': 'v{version} · MIT 开源免费',
      'hero.badgeFallback': 'v1.8.0 · MIT 开源免费',
      'hero.title': '本地离线 · 专业级 PDF 签章工作台',
      'hero.subtitle': '100% 本地离线不上传文档，集国标毫米级公章与印泥做旧仿真、骑缝章、CSV 变量合并批量盖章、双文档并排对比、涂黑脱敏、P12 数字签名、批量验签与加密备份于一体。',
      'hero.ctaDownload': '免费下载',
      'hero.ctaDemo': '在线交互体验',
      'hero.ctaSource': 'GitHub 源码',
      'hero.trust1': '100% 本地离线 · 零文件上传',
      'hero.trust2': 'MIT 开源免费',
      'hero.trust3': 'Windows & macOS 原生支持',
      'hero.trust4': '国标毫米级精准尺寸',
      'hero.os.win': '免费下载 Windows 版',
      'hero.os.macArm': '免费下载 macOS 版（Apple 芯片）',
      'hero.os.macIntel': '免费下载 macOS 版（Intel）',
      'hero.os.generic': '免费下载 StampDesk',
      'hero.osDetected': '已为你识别平台：{os}',

      'showcase.title': '看得见的体验，摸得到的细节',
      'showcase.subtitle': '无需安装即可在浏览器里体验盖章逻辑，也可以查看真实客户端界面截图。',
      'showcase.tab.demo': '交互模拟工作台',
      'showcase.tab.gallery': '实机截图画廊',

      'demo.mode.single': '单页盖章',
      'demo.mode.binding': '骑缝章预览',
      'demo.mode.keyword': '关键字自动定位',
      'demo.mode.watermark': '防伪水印',
      'demo.readoutFormat': '{size} mm · X: {x}mm Y: {y}mm',
      'demo.panel.title': '印章预设',
      'demo.panel.params': '实时参数',
      'demo.stamp.1': '国标企业公章',
      'demo.stamp.2': '财务 / 合同专用章',
      'demo.stamp.3': '发票专用章',
      'demo.stamp.4': '手写签名',
      'demo.opacity': '透明度',
      'demo.rotation': '旋转角度',
      'demo.size': '物理尺寸',
      'demo.reset': '恢复国标预设',
      'demo.hint.single': '在右侧合同页面点击落章，或拖动印章微调位置；靠近中线时会出现吸附参考线。',
      'demo.hint.binding': '骑缝章跨页切片预览：拖动右侧印章可调整纵向位置，均分覆盖第 2–5 页。',
      'demo.hint.keyword': '已自动识别签章关键词「甲方（盖章）：」，印章将吸附到对应签署区。',
      'demo.hint.watermark': '斜向平铺半透明防伪水印，防止文档被复制挪用。',
      'demo.keyword.tag': '已定位关键词',
      'demo.binding.tag': '跳过首尾页 · 均分第 2–5 页',
      'demo.watermark.text': '内部审阅 · 仅供签约使用',
      'demo.canvas.docTitle': '技术咨询与服务合同',
      'demo.canvas.docNo': '合同编号：SD-2026-00128',
      'demo.canvas.party': '甲方（盖章）：',
      'demo.canvas.partyB': '乙方（盖章）：',
      'demo.canvas.date': '签署日期：',
      'demo.canvas.line1': '第一条 服务内容：乙方向甲方提供技术咨询、系统集成与运维支持服务，具体内容见附件一。',
      'demo.canvas.line2': '第二条 服务期限：本合同有效期自签署之日起十二个月，期满后双方可协商续签。',
      'demo.canvas.line3': '第三条 费用与结算：甲方应于每自然月结束后十个工作日内支付当月服务费用。',
      'demo.canvas.line4': '第四条 保密义务：双方对在履约过程中知悉的商业秘密与技术资料负有保密义务。',
      'demo.canvas.footer': '本合同一式两份，甲乙双方各执一份，具有同等法律效力。',

      'gallery.hint': '以下为真实客户端截图预留槽位，将同名截图放入指定目录即可自动展示。',
      'gallery.resolution': '推荐分辨率 1600 × 1000',
      'gallery.path': '放置路径',
      'gallery.backToDemo': '返回交互模拟工作台',
      'gallery.placementHint': '把截图放到该路径后刷新页面即可自动展示，点击图片可放大预览。',
      'gallery.slot.1.title': '主工作台与可视化盖章',
      'gallery.slot.1.desc': '三栏式布局、拖拽落章、毫米级坐标与对齐参考线，亮色 / 暗色双主题。',
      'gallery.slot.2.title': '实拍印章抠图与电子章生成器',
      'gallery.slot.2.desc': '红章 / 蓝章智能去白底，圆章 / 椭圆章 / 方章一键生成与做旧纹理。',
      'gallery.slot.3.title': '批量处理模板与热文件夹监控',
      'gallery.slot.3.desc': '多文件批量导入、独立模板绑定、并发控制与 Watch Folder 无人值守。',
      'gallery.slot.4.title': '防篡改扁平化导出与 P12 签名',
      'gallery.slot.4.desc': '高 DPI 栅格化扁平导出，叠加 PKCS#12 数字证书签名与完整性保护。',
      'gallery.lightbox.prev': '上一张',
      'gallery.lightbox.next': '下一张',
      'gallery.lightbox.close': '关闭预览',

      'features.title': '为真实办公场景而生的二十项能力',
      'features.subtitle': '从精准签章到无人值守自动化，StampDesk 覆盖合同、财务、法务日常处理的每一个环节。',
      'features.core.title': '精准签章与智能定位',
      'features.core.desc': '以 PDF 物理坐标为准，把每一次落章都放在毫米级准确的位置。',
      'features.core.i1': '物理毫米尺寸精准控制（42 / 40 / 38 / 20mm 国标预设，误差 < 0.2mm）',
      'features.core.i2': '增强骑缝章：全部页 / 跳过首页 / 跳过首尾页 / 自定义区间，支持透明度与拖拽定位',
      'features.core.i3': '智能定位规则：末页 / 倒数第 N 页 / 奇偶页，支持关键字与正则自动定位',
      'features.core.i4': '高级画布编辑：自由旋转、透明度、对齐参考线、Undo / Redo 与全套快捷键',
      'features.core.i5': '页面预处理：删页 / 旋转 90° / 上下调序 / 合并追加 PDF，已放印章随页序自动迁移；图片可直接转 PDF 盖章',
      'features.studio.title': '内置印章工作室',
      'features.studio.desc': '不需要 Photoshop，拍照、抠图、制章、签名都在应用内完成。',
      'features.studio.i1': '实拍印章智能抠图去白底（红章 / 蓝章 / 通用阈值），手机拍照秒变高清透明章',
      'features.studio.i2': '内置电子印章生成器：圆章 / 椭圆章 / 方章，附仿真做旧纹理',
      'features.studio.i3': '扩展签章类型：手写电子签名板、动态日期章、斜向平铺文字水印',
      'features.studio.i4': '印章库分类管理：重命名、标签过滤、搜索、本地数据导入导出',
      'features.studio.i5': '递增编号章与模板原地更新：流水号按份数自动递增，模板微调后可一键更新原模板',
      'features.batch.title': '批量与无人值守自动化',
      'features.batch.desc': '把重复的盖章工作交给机器，一次配置，长期自动出件。',
      'features.batch.i1': '多文件与文件夹递归批量导入，单文件独立绑定模板或默认模板自动关联',
      'features.batch.i2': '灵活输出策略：自定义目录、命名模板、重名覆盖 / 重命名冲突处理',
      'features.batch.i3': '批量任务控制：并发控制、随时中止、失败一键重试、导出 CSV 处理报告',
      'features.batch.i4': 'Watch Folder 热文件夹监控：监听目录，新落入 PDF 自动套用模板盖章',
      'features.batch.i5': '多热文件夹规则 + 系统托盘常驻：多条规则独立启停，关闭窗口后继续后台监控',
      'features.security.title': '合规安全与专业导出',
      'features.security.desc': '文档不离本机，导出结果既专业又难以被篡改剥离。',
      'features.security.i1': '100% 本地离线运行，合同文档与印章资产永不离开本机',
      'features.security.i2': '防篡改扁平化导出：高 DPI 栅格化合并图层，防止印章在第三方编辑器中被选中剥离',
      'features.security.i3': 'PKCS#12（.p12 / .pfx）数字证书签名与文档完整性保护',
      'features.security.i4': '缩略图侧边栏导航、页码直达、适应宽 / 高缩放与明暗双主题',
      'features.security.i5': '本地签章台账：单文件 / 批量 / 热文件夹全程留痕，可按来源与时间检索并导出 CSV（含源文件 SHA-256）',

      'workflow.title': '三步完成一次专业签章',
      'workflow.subtitle': '从准备印章到批量出件，流程清晰，无需学习成本。',
      'workflow.step1.tag': 'STEP 01',
      'workflow.step1.title': '准备印章',
      'workflow.step1.desc': '导入透明 PNG、对实拍公章一键去白底，或使用内置生成器快速制作。',
      'workflow.step2.tag': 'STEP 02',
      'workflow.step2.title': '设定规则',
      'workflow.step2.desc': '拖拽落章并套用国标毫米尺寸，按需配置骑缝章与关键字锚点，存为模板。',
      'workflow.step3.tag': 'STEP 03',
      'workflow.step3.title': '批量出件',
      'workflow.step3.desc': '一键批量盖章或开启热文件夹自动处理，按需勾选防篡改扁平化或 P12 签名导出。',

      'download.title': '下载 StampDesk',
      'download.subtitle': '选择与你的设备匹配的版本。所有版本均来自 GitHub Releases，可核验 SHA256 校验值。',
      'download.win.title': 'Windows (x64)',
      'download.win.desc': '绿色便携版 · Windows 10 / 11 (64-bit)',
      'download.macArm.title': 'macOS (Apple Silicon)',
      'download.macArm.desc': 'macOS 10.15+ · M1 / M2 / M3 / M4',
      'download.macIntel.title': 'macOS (Intel)',
      'download.macIntel.desc': 'macOS 10.15+ · Intel 处理器',
      'download.button': '下载安装包',
      'download.checksum': 'SHA256SUMS.txt 校验文件',
      'download.status.loading': '正在获取最新版本…',
      'download.status.ready': '最新版本：{tag} · 发布于 {date}',
      'download.status.fallback': '暂未获取到 Release 信息，前往 Releases 页面获取最新构建。',
      'download.size': '{size} MB',
      'download.source.title': '开发者：从源码构建',
      'download.source.desc': '需要 Node.js 20 及以上环境。展开下方命令，点击即可一键复制。',
      'download.copy': '复制',
      'download.copied': '已复制',

      'faq.title': '常见问题',
      'faq.subtitle': '关于隐私、精度、macOS 打开方式与签名导出的高频疑问。',
      'faq.q1': '文档和公章会上传到云端吗？',
      'faq.a1': '不会。所有 PDF 渲染、图像处理与数字签名均在本机离线完成， StampDesk 没有任何云端上传通道，你的合同与印章资产始终留在本地。',
      'faq.q2': '打印出来的印章尺寸准确吗？',
      'faq.a2': '准确。软件基于 PDF 物理坐标「1 inch = 72 pt = 25.4 mm」换算，内置 42 / 40 / 38 / 20mm 国标预设，A4 实测误差小于 0.2mm。',
      'faq.q3': 'macOS 打开时提示「已损坏」或「无法验证开发者」怎么办？',
      'faq.a3Html': '开源项目暂未购买 Apple 付费公证签名。在终端执行 <code>xattr -cr /Applications/StampDesk.app</code> 后即可正常打开，右侧按钮可一键复制该命令。',
      'faq.q4': '支持哪些证书与导出防篡改方式？',
      'faq.a4': '支持高 DPI 扁平化栅格导出，防止印章在第三方编辑器中被单独选中剥离；同时支持标准 .p12 / .pfx（PKCS#12）数字证书签名与文档完整性保护。',

      'footer.desc': 'StampDesk 是一款本地离线、开源免费的 PDF 自动盖章桌面应用，让专业签章变得简单、精准、安全。',
      'footer.links': '快捷链接',
      'footer.github': 'GitHub 仓库',
      'footer.releases': 'Releases',
      'footer.issues': 'Issues 反馈',
      'footer.contribute': '贡献指南',
      'footer.copyright': '© 2026 StampDesk · Open Source under MIT License'
    },

    en: {
      'meta.title': 'StampDesk — Offline-First. Precision PDF Stamping Desk.',
      'meta.description': 'StampDesk is an offline-first desktop app for automated PDF stamping: national-standard seal sizes, cross-page binding seals, keyword-based auto placement, batch automation and P12 digital signatures. Free for Windows and macOS.',

      'nav.features': 'Features',
      'nav.showcase': 'Experience',
      'nav.workflow': 'How it works',
      'nav.download': 'Download',
      'nav.faq': 'FAQ',
      'nav.downloadNow': 'Download now',
      'nav.langToEn': 'EN',
      'nav.langToZh': '中文',
      'nav.themeToDark': 'Switch to dark mode',
      'nav.themeToLight': 'Switch to light mode',
      'nav.github': 'GitHub repository',
      'nav.menu': 'Open navigation menu',

      'hero.badgeFormat': 'v{version} · MIT Open Source',
      'hero.badgeFallback': 'v1.8.0 · MIT Open Source',
      'hero.title': 'Offline-First. Precision PDF Stamping Desk.',
      'hero.subtitle': 'Your documents never leave your machine. Millimetre-accurate seals & aged ink filters, cross-page binding, CSV mail-merge batch stamping, side-by-side PDF diff, redaction, P12 digital signatures, batch verification and encrypted backups.',
      'hero.ctaDownload': 'Download for free',
      'hero.ctaDemo': 'Try the live demo',
      'hero.ctaSource': 'View on GitHub',
      'hero.trust1': '100% offline · zero uploads',
      'hero.trust2': 'Free and MIT licensed',
      'hero.trust3': 'Native Windows & macOS builds',
      'hero.trust4': 'National-standard mm precision',
      'hero.os.win': 'Download for Windows',
      'hero.os.macArm': 'Download for macOS (Apple Silicon)',
      'hero.os.macIntel': 'Download for macOS (Intel)',
      'hero.os.generic': 'Download StampDesk',
      'hero.osDetected': 'Detected platform: {os}',

      'showcase.title': 'See every detail before you install',
      'showcase.subtitle': 'Experience the stamping logic right in your browser, or browse screenshots of the real desktop client.',
      'showcase.tab.demo': 'Interactive workspace',
      'showcase.tab.gallery': 'Screenshot gallery',

      'demo.mode.single': 'Single-page stamp',
      'demo.mode.binding': 'Cross-page binding seal',
      'demo.mode.keyword': 'Keyword auto-locate',
      'demo.mode.watermark': 'Security watermark',
      'demo.readoutFormat': '{size} mm · X: {x}mm Y: {y}mm',
      'demo.panel.title': 'Seal presets',
      'demo.panel.params': 'Live parameters',
      'demo.stamp.1': 'National-standard company seal',
      'demo.stamp.2': 'Finance / contract seal',
      'demo.stamp.3': 'Invoice seal',
      'demo.stamp.4': 'Handwritten signature',
      'demo.opacity': 'Opacity',
      'demo.rotation': 'Rotation',
      'demo.size': 'Physical size',
      'demo.reset': 'Restore standard preset',
      'demo.hint.single': 'Click anywhere on the contract to place the seal, or drag it to fine-tune. Alignment guides appear near the centre line.',
      'demo.hint.binding': 'Cross-page binding seal preview: drag the seal on the right to adjust its vertical position, spread evenly across pages 2–5.',
      'demo.hint.keyword': 'Signature keyword “甲方（盖章）:” detected. The seal snaps automatically to the matching signature area.',
      'demo.hint.watermark': 'Diagonally tiled, semi-transparent security watermark to discourage document reuse.',
      'demo.keyword.tag': 'Keyword located',
      'demo.binding.tag': 'Skip first & last page · spread across pages 2–5',
      'demo.watermark.text': 'INTERNAL REVIEW · SIGNATURE USE ONLY',
      'demo.canvas.docTitle': 'Technical Consulting & Service Agreement',
      'demo.canvas.docNo': 'Contract No.: SD-2026-00128',
      'demo.canvas.party': 'Party A (seal):',
      'demo.canvas.partyB': 'Party B (seal):',
      'demo.canvas.date': 'Date of signing:',
      'demo.canvas.line1': 'Article 1 — Services: Party B provides consulting, system integration and maintenance services as detailed in Appendix I.',
      'demo.canvas.line2': 'Article 2 — Term: This agreement remains valid for twelve months from signing and may be renewed by mutual consent.',
      'demo.canvas.line3': 'Article 3 — Fees: Party A shall settle the monthly service fee within ten business days after each calendar month.',
      'demo.canvas.line4': 'Article 4 — Confidentiality: Both parties shall protect commercial secrets and technical materials disclosed during performance.',
      'demo.canvas.footer': 'This agreement is made in two copies, one for each party, both equally valid.',

      'gallery.hint': 'Slots reserved for real client screenshots. Drop same-named images into the target folder and they appear automatically.',
      'gallery.resolution': 'Recommended resolution 1600 × 1000',
      'gallery.path': 'Place at',
      'gallery.backToDemo': 'Back to interactive workspace',
      'gallery.placementHint': 'Place a screenshot at this path and refresh to see it here. Click any image to enlarge.',
      'gallery.slot.1.title': 'Main workspace & visual stamping',
      'gallery.slot.1.desc': 'Three-pane layout, drag-to-place, millimetre coordinates and alignment guides, in light and dark themes.',
      'gallery.slot.2.title': 'Stamp studio & seal generator',
      'gallery.slot.2.desc': 'Smart background removal for red / blue seals, plus round, oval and square seal generation with aged textures.',
      'gallery.slot.3.title': 'Batch templates & watch folder',
      'gallery.slot.3.desc': 'Multi-file batch import, per-file templates, concurrency control and unattended Watch Folder automation.',
      'gallery.slot.4.title': 'Tamper-proof export & P12 signing',
      'gallery.slot.4.desc': 'High-DPI flattened export plus PKCS#12 digital certificate signing and document integrity protection.',
      'gallery.lightbox.prev': 'Previous',
      'gallery.lightbox.next': 'Next',
      'gallery.lightbox.close': 'Close preview',

      'features.title': 'Twenty capabilities built for real office work',
      'features.subtitle': 'From precision stamping to unattended automation, StampDesk covers every step in contract, finance and legal workflows.',
      'features.core.title': 'Core stamping & smart placement',
      'features.core.desc': 'PDF physical coordinates put every seal exactly where millimetres say it belongs.',
      'features.core.i1': 'Physical mm sizing (42 / 40 / 38 / 20mm national-standard presets, < 0.2mm error)',
      'features.core.i2': 'Enhanced binding seals: all / skip first / skip first & last / custom ranges, with opacity and drag positioning',
      'features.core.i3': 'Smart placement rules: last page, Nth from last, odd / even, plus keyword and regex auto-locate',
      'features.core.i4': 'Advanced canvas editing: free rotation, opacity, alignment guides, Undo / Redo and full keyboard shortcuts',
      'features.core.i5': 'Page prep: delete, rotate 90°, reorder, append / merge PDFs — placed seals follow the new page order; images convert straight to PDF',
      'features.studio.title': 'Built-in stamp studio',
      'features.studio.desc': 'No Photoshop needed — capture, cut out, create and sign entirely inside the app.',
      'features.studio.i1': 'Smart background removal (red / blue / universal thresholds): phone photos become crisp transparent seals',
      'features.studio.i2': 'Built-in seal generator: round / oval / square with realistic aged textures',
      'features.studio.i3': 'Extended stamp types: handwritten signature pad, dynamic date stamp, diagonal text watermark',
      'features.studio.i4': 'Seal library management: rename, tag filtering, search, local data import / export',
      'features.studio.i5': 'Serial-number stamps and in-place template updates: numbers auto-increment per copy, tweak a layout and update the template',
      'features.batch.title': 'Batch & unattended automation',
      'features.batch.desc': 'Hand repetitive stamping to the machine — configure once, output automatically.',
      'features.batch.i1': 'Recursive multi-file and folder import, per-file template binding or automatic default templates',
      'features.batch.i2': 'Flexible output: custom directories, naming templates, overwrite / rename conflict handling',
      'features.batch.i3': 'Task control: concurrency limits, abort at any time, one-click retry and CSV processing reports',
      'features.batch.i4': 'Watch Folder Automation: monitor a directory and auto-stamp every new PDF that lands there',
      'features.batch.i5': 'Multiple watch-folder rules plus a system tray: enable rules independently and keep watching after the window closes',
      'features.security.title': 'PDF pro & security',
      'features.security.desc': 'Documents stay local, and exports are professional and hard to tamper with.',
      'features.security.i1': 'Fully offline: contracts and seal assets never leave your computer',
      'features.security.i2': 'Anti-tamper flattened export: high-DPI rasterised layers stop seals being selected and stripped',
      'features.security.i3': 'PKCS#12 (.p12 / .pfx) digital certificate signing and document integrity protection',
      'features.security.i4': 'Thumbnail navigation, direct page jumps, fit-width / fit-height zoom and light / dark themes',
      'features.security.i5': 'Local audit ledger: every single, batch and watch-folder job is logged, searchable by source and time, exportable to CSV with source SHA-256',

      'workflow.title': 'Three steps to a professional seal',
      'workflow.subtitle': 'From preparing a seal to batch output — clear, zero learning curve.',
      'workflow.step1.tag': 'STEP 01',
      'workflow.step1.title': 'Prepare the seal',
      'workflow.step1.desc': 'Import a transparent PNG, remove the background from a photo, or create one with the built-in generator.',
      'workflow.step2.tag': 'STEP 02',
      'workflow.step2.title': 'Set the rules',
      'workflow.step2.desc': 'Drag to place, apply national-standard mm sizing, configure binding seals and keyword anchors, then save as a template.',
      'workflow.step3.tag': 'STEP 03',
      'workflow.step3.title': 'Output in batch',
      'workflow.step3.desc': 'Run batch stamping or enable Watch Folder, then export with flattened anti-tamper or P12 signing as needed.',

      'download.title': 'Download StampDesk',
      'download.subtitle': 'Pick the build for your device. Every installer comes from GitHub Releases with a verifiable SHA256 checksum.',
      'download.win.title': 'Windows (x64)',
      'download.win.desc': 'Portable build · Windows 10 / 11 (64-bit)',
      'download.macArm.title': 'macOS (Apple Silicon)',
      'download.macArm.desc': 'macOS 10.15+ · M1 / M2 / M3 / M4',
      'download.macIntel.title': 'macOS (Intel)',
      'download.macIntel.desc': 'macOS 10.15+ · Intel processors',
      'download.button': 'Download installer',
      'download.checksum': 'SHA256SUMS.txt checksum file',
      'download.status.loading': 'Fetching the latest release…',
      'download.status.ready': 'Latest: {tag} · published {date}',
      'download.status.fallback': 'Could not load release details. Head to the Releases page for the latest build.',
      'download.size': '{size} MB',
      'download.source.title': 'Developers: build from source',
      'download.source.desc': 'Requires Node.js 20 or newer. Expand the commands below and click to copy in one go.',
      'download.copy': 'Copy',
      'download.copied': 'Copied',

      'faq.title': 'Frequently asked questions',
      'faq.subtitle': 'Privacy, precision, opening on macOS, and signed exports.',
      'faq.q1': 'Are my documents and seals uploaded to the cloud?',
      'faq.a1': 'No. All PDF rendering, image processing and digital signing happen locally, offline. StampDesk has no cloud upload channel — your contracts and seal assets always stay on your machine.',
      'faq.q2': 'Will printed seals be accurately sized?',
      'faq.a2': 'Yes. Sizing derives from PDF physical coordinates (1 inch = 72 pt = 25.4 mm), with 42 / 40 / 38 / 20mm national-standard presets and under 0.2mm deviation on A4.',
      'faq.q3': 'macOS says the app is “damaged” or “cannot be verified”?',
      'faq.a3Html': 'As an open-source project we have not purchased Apple notarisation. Run <code>xattr -cr /Applications/StampDesk.app</code> in Terminal and it will open normally — the button on the right copies the command for you.',
      'faq.q4': 'Which certificates and anti-tamper export options are supported?',
      'faq.a4': 'High-DPI flattened raster export prevents individual seals from being selected and stripped in third-party editors. Standard .p12 / .pfx (PKCS#12) certificates are supported for signing and integrity protection.',

      'footer.desc': 'StampDesk is an offline-first, free and open-source desktop app for automated PDF stamping — professional seals made simple, precise and secure.',
      'footer.links': 'Quick links',
      'footer.github': 'GitHub repository',
      'footer.releases': 'Releases',
      'footer.issues': 'Report an issue',
      'footer.contribute': 'Contributing',
      'footer.copyright': '© 2026 StampDesk · Open Source under MIT License'
    }
  };

  var currentLang = detect();
  var listeners = [];

  function detect() {
    try {
      var saved = global.localStorage.getItem(LANG_KEY);
      if (saved === 'zh' || saved === 'en') return saved;
    } catch (e) { /* localStorage 不可用时忽略 */ }
    var nav = (global.navigator && global.navigator.language) || '';
    return nav.toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en';
  }

  function t(key, vars) {
    var dict = I18N_DICT[currentLang] || I18N_DICT.zh;
    var value = dict[key];
    if (value === undefined) value = I18N_DICT.zh[key];
    if (value === undefined) value = key;
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        value = value.split('{' + k + '}').join(String(vars[k]));
      });
    }
    return value;
  }

  function apply() {
    var doc = global.document;
    doc.documentElement.setAttribute('lang', currentLang === 'zh' ? 'zh-CN' : 'en');
    doc.title = t('meta.title');

    var meta = doc.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute('content', t('meta.description'));

    var nodes = doc.querySelectorAll('[data-i18n]');
    Array.prototype.forEach.call(nodes, function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    nodes = doc.querySelectorAll('[data-i18n-html]');
    Array.prototype.forEach.call(nodes, function (el) {
      el.innerHTML = t(el.getAttribute('data-i18n-html'));
    });
    nodes = doc.querySelectorAll('[data-i18n-aria]');
    Array.prototype.forEach.call(nodes, function (el) {
      el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
    });
    nodes = doc.querySelectorAll('[data-i18n-title]');
    Array.prototype.forEach.call(nodes, function (el) {
      el.setAttribute('title', t(el.getAttribute('data-i18n-title')));
    });

    // 语言按钮展示的是「切换目标语言」，而非当前语言
    var langBtn = doc.getElementById('lang-toggle');
    if (langBtn) {
      langBtn.textContent = currentLang === 'zh' ? t('nav.langToEn') : t('nav.langToZh');
      langBtn.setAttribute('aria-label', currentLang === 'zh' ? 'Switch to English' : '切换到简体中文');
    }
  }

  function setLang(lang, options) {
    if (lang !== 'zh' && lang !== 'en') return currentLang;
    var changed = lang !== currentLang;
    currentLang = lang;
    try {
      global.localStorage.setItem(LANG_KEY, lang);
    } catch (e) { /* 隐私模式下忽略 */ }
    apply();
    if (changed) listeners.forEach(function (cb) { try { cb(lang); } catch (e) {} });
    return currentLang;
  }

  function toggle() {
    return setLang(currentLang === 'zh' ? 'en' : 'zh');
  }

  function onChange(cb) {
    if (typeof cb === 'function') listeners.push(cb);
  }

  global.StampDeskI18n = {
    I18N_DICT: I18N_DICT,
    getLang: function () { return currentLang; },
    setLang: setLang,
    toggle: toggle,
    t: t,
    apply: apply,
    onChange: onChange
  };
})(window);
