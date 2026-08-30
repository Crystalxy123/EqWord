# Changelog

## Unreleased — Task 5 Base URL fix

### Fixed

- 根目录 `.env.local` 现在由 Vite 配置显式载入并注入实际执行模型请求的服务端中间件，修复 `PARATERA_API_BASE_URL` 已配置但后端读取不到的问题。
- Base URL 会规范化为单一 `/v1/chat/completions`，兼容尾斜杠并去除重复 `/v1` 或 `/chat/completions`。
- 缺失配置提示现在明确指出需设置后端环境变量并重启服务；文档页面会被拒绝作为 API 地址。

### Added

- `GET /api/provider/paratera/config` 服务端配置自检接口，仅返回配置状态与 provider host。
- 服务启动时仅记录 `[Paratera] API Base URL configured: true|false`。
- Base URL 规范化、配置自检和 API Key 不进入环境文件/日志的专项回归测试。

## v1.3.0 — 2026-08-30

### Added

- 右上角“API 设置”及并行智算云 BYOK 弹窗，支持掩码、粘贴、清除、模型选择、连接测试和状态指示。
- 仅 React 内存保存的 API Key 生命周期；刷新后清空，未配置时图片任务保留并在确认后自动续跑。
- `POST /api/provider/paratera/test` 与 `POST /api/formulas/recognize` 后端代理接口。
- 13 个精确模型名称 allowlist、快速/高精度/自定义路由，以及最多三次调用的分歧裁决。
- OpenAI-compatible Chat Completions 图片 Data URL 请求、content parts 响应兼容、120 秒超时和有限重试。
- v1.3 安全、错误分类、连接、Data URL、任务身份、整图与 Word OMML 专项回归。

### Changed

- 鉴权从服务端固定 `FORMULA_API_KEY` 改为浏览器 `X-Paratera-Api-Key` 到后端、后端 `Authorization: Bearer` 到 provider 的即时转发。
- provider 地址改为服务端唯一配置 `PARATERA_API_BASE_URL`，前端不能提交任意 Base URL。
- 生产识别模式改为 fast / accurate / custom，移除会超出三次调用上限的公开 ultra 流程。
- 转录和裁决 Prompt 更新到 v1.3 逐字符保真规范。

### Security

- API Key 不写入 localStorage、sessionStorage、Cookie、IndexedDB、数据库、文件、日志、URL 或响应。
- provider 相关响应统一 `Cache-Control: no-store`；错误响应不回显 Key 或完整 Base64。

## v1.2.0 — 2026-08-30

### Added

- 服务端 `POST /api/v1/formulas/recognize` multipart 接口和统一 `FormulaVisionModelAdapter`。
- 13 个用户网关模型别名注册表、fast/accurate/ultra 路由和环境变量覆盖。
- 双模型并行识别、非语义比较、按需第三模型裁决、一次视觉回检与一次纠正上限。
- 转录、裁决和视觉回检专用 prompt 文件，JSON code fence 清理与一次 repair。
- 图片哈希、任务四重身份匹配、完整缓存键和旧响应拦截。
- `finalFormulaResult` 单一数据源以及编辑后重建 UnicodeMath、MathML、OMML 和 Word 输出。
- 容斥公式 PNG 回归夹具、39 项 Vitest 测试和 10 项 Playwright 测试。
- 可独立运行的 13 模型 benchmark 脚本。

### Changed

- 图片工作台改为“一张图片 = 一条完整公式”，默认高精度模式。
- 删除图片上的区域框、区域编号、多区域切换和生产识别占位计时器。
- 删除生产工作台中的硬编码能量公式、虚假 v/nu 候选和概率百分比。
- API 失败直接显示可区分错误并保留原图，不再提供演示结果。

### Security

- 模型 Key 仅由服务端环境变量读取；前端、localStorage、响应和日志均不保存鉴权值或完整 base64 图片。

## v1.1.0 — 2026-08-30

### Added

- macOS 图片工作台全局 `paste` 事件支持，按 Clipboard Items → Files → HTML Data URL 的顺序提取图片。
- 文件选择器、拖拽与剪贴板统一的 `enqueueFiles(File[], { source })` 队列入口。
- 多图连续粘贴、来源元数据、即时对象 URL 预览和任务状态展示。
- 图片 MIME、20 MB 大小、单次 10 张、队列 50 张和浏览器解码校验。
- 基于图片内容哈希的 10 秒短窗口重复任务拦截。
- input、textarea、contenteditable、role=textbox、Monaco、CodeMirror 和公式编辑器焦点排除。
- 用户主动触发的“读取剪贴板”备用按钮及权限失败提示。
- Vitest 单元测试和 Chromium Playwright 端到端测试定义。
- Chrome、Safari 及 macOS 原生应用剪贴板来源手工验收表。

### Changed

- 图片工作台左侧空状态更新为“粘贴公式图片”，并增加图片任务队列。
- 版本号更新至 1.1.0。

### Security

- 不自动抓取剪贴板 HTML 中的远程图片 URL，避免 SSRF 和受认证图片泄露。
- 不在页面加载时读取或轮询剪贴板，不保存非图片剪贴板内容。
- 原始剪贴板 File/Blob 不经过 Canvas 重编码。
