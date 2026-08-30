# 任务 5：并行智算云 Base URL 修复记录

## 结论

EqWord 使用 React/Vite 前端和 Vite 开发服务器中间件。实际模型请求由 `server/formula/adapters.ts` 发出；根目录 `.env.local` 由 `vite.config.ts` 显式加载并注入该服务端中间件。

服务端配置：

```dotenv
PARATERA_API_BASE_URL=https://llmapi.paratera.com/v1
```

API Key 不在环境文件中。网页仅在当前 React 内存中保存 Key，并通过 `X-Paratera-Api-Key` 发送给本地后端。

## URL 规则

服务端先移除尾斜杠和误填的 `/chat/completions`，保证 Base URL 只以一个 `/v1` 结尾，再追加一次 `/chat/completions`。最终请求地址为：

```text
https://llmapi.paratera.com/v1/chat/completions
```

`https://ai.paratera.com/document/llm/modalAbility/text` 是文档页面，会被拒绝作为 API Base URL。

## 自检与启动

- 配置接口：`GET /api/provider/paratera/config`
- 本地启动或重启：`npm run dev`
- 启动日志只显示配置布尔值，不显示地址或 Key。
- 当前项目没有 Docker Compose 文件。若以后容器化，应在 Compose 的后端 `environment` 中转发 `PARATERA_API_BASE_URL`，再运行 `docker compose up -d --force-recreate`。

## 外部请求说明

仅对 `https://llmapi.paratera.com/v1/models` 做了不带 API Key 的可达性检查，网关返回 401，确认该主机是需要鉴权的 API 入口。没有使用用户 API Key，也没有向 `/chat/completions` 发起真实模型或“测试连接”请求。
