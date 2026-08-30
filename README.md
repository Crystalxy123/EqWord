# EqWord Web v1.3

EqWord 将一张公式图片作为一条完整公式处理，并通过网页内存中的用户 API Key 调用并行智算云视觉模型。生产工作台不做区域检测或 bounding box 切分，也不会在失败时返回演示公式。

## 本地启动

需要 Node.js 20+ 与 npm 10+。

```bash
npm install
cp .env.example .env.local
# .env.local 中的服务端 API Base URL 已按官方网关格式配置
npm run dev
```

打开 `http://localhost:5173/`，点击右上角“API 设置”，粘贴 Key、选择模型并测试连接。Key 只存在于当前 React 页面内存：不会写入 `.env`、localStorage、sessionStorage、Cookie、IndexedDB、数据库、日志或 URL，刷新后清除。

## 服务端配置

唯一必需的 provider 环境变量是：

```dotenv
PARATERA_API_BASE_URL=
```

该值只允许由服务端运维配置，前端不能提交或覆盖。本项目是 React/Vite 前端加 Vite 服务端中间件；根目录 `.env.local` 由 `vite.config.ts` 显式载入后，仅注入服务端中间件。当前网关配置为 `https://llmapi.paratera.com/v1`。

EqWord 会把 Base URL 规范化为恰好一个 `/v1`，移除误填的尾部 `/chat/completions`，再向 `{规范化后的 Base URL}/chat/completions` 发送 OpenAI-compatible 请求。文档页面不能作为 API Base URL。

不要把真实 API Key 写入 `.env.local`。浏览器只把当前内存 Key 通过 `X-Paratera-Api-Key` 交给 EqWord 后端；后端立即转换为 `Authorization: Bearer <key>` 并转发。相关接口响应均为 `Cache-Control: no-store`。

## 识别流程

- `fast`：当前主模型调用一次。
- `accurate`（默认）：主模型与第二模型并行；非语义规范化后有真实差异时，最多调用一次裁决模型。
- `custom`：使用用户选择的主模型、第二模型和裁决模型，仍遵守最多三次调用上限。

默认模型组合是 `AWS-GPT-5.6-Sol`、`AWS-Claude-Opus-5`、`AWS-GPT-5.6-Terra`，仅为初始路由，不代表准确率或视觉能力结论。连接测试只验证文本调用；只有当前会话真实图片请求成功后，页面才记录相应模型的视觉调用成功状态。

每个任务绑定 `requestId`、`imageAssetId`、SHA-256 和 `recognitionJobId`。新图片会立即成为当前任务，身份不匹配的旧响应不会覆盖它。未配置 Key 时图片仍进入队列，确认设置后自动续跑。

右侧可视化、LaTeX、UnicodeMath、MathML、OMML、复制和 Word 下载全部来自 `finalFormulaResult`。人工编辑 LaTeX 后会重新生成其余输出；Word 下载包含原生 `<m:oMath>` 公式节点。

## 后端接口

- `GET /api/provider/paratera/config`：返回 `provider`、`baseUrlConfigured` 和可选 `providerHost`，不返回 API Key。
- `POST /api/provider/paratera/test`：测试 Key 与选定模型，Header 为 `X-Paratera-Api-Key`。
- `POST /api/formulas/recognize`：整图公式识别，multipart 字段包含 `image`、`mode`、三个模型和四重任务身份。
- `POST /api/v1/formulas/recognize`：为 v1.2 客户端保留的兼容别名，同样要求 BYOK Header。

模型名称必须来自 [config/formula-models.ts](config/formula-models.ts) 中的 13 项 allowlist。

## 图片与剪贴板

- 支持 PNG、JPEG、WebP；单文件最大 20 MB。
- 文件选择、拖拽和 `Command+V` 共用同一队列入口。
- 一次最多添加 10 张，队列最多 50 张；每张图片是一条独立公式任务。
- 原始 File/Blob 不经 Canvas 重编码或降质，Data URL 保持原 MIME。
- 10 秒内的相同内容基于 SHA-256 去重。
- 只读取剪贴板图片，不自动抓取远程图片 URL。

## 测试

```bash
npm test
npm run test:e2e
npm run build
```

当前回归结果：67 项 Vitest、14 项 Chromium Playwright 和生产构建均通过，包含 Base URL 缺失、尾斜杠、`/v1` 与 endpoint 去重、配置自检和 Key 安全测试。E2E 仅使用 mock API Key 和 mock provider；容斥公式夹具位于 [`tests/fixtures/formulas/inclusion-exclusion-2-18.png`](tests/fixtures/formulas/inclusion-exclusion-2-18.png)。

实现与限制详见 [`docs/v1.3-development-report.md`](docs/v1.3-development-report.md)。
