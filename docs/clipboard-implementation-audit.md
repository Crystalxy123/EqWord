# EqWord v1.1 剪贴板实现审查

## v1.0 现状记录

| 项目 | v1.0 现状 | v1.1 处理 |
|---|---|---|
| 图片上传入口 | 隐藏文件选择器、画布拖拽、`window` paste | 保留三个入口并统一调用 `enqueueFiles` |
| 统一 File 入口 | `loadFile(file)`，只支持单文件且会覆盖 | `enqueueFiles(File[], { source })`，支持追加队列 |
| MIME 类型 | input 声明 PNG/JPEG/WebP/TIFF，只检查 `image/*` | 实际校验 PNG/JPEG/WebP；TIFF/HEIC/HEIF 明确报不支持 |
| 单文件大小限制 | 无 | 20 MB |
| 单次批量限制 | 无；实际上只读第一张 | 10 张 |
| 队列总量限制 | 无队列 | 50 张 |
| Toast | `App` 内 `showToast()` 与 `.toast` | 复用，不新建 clipboard-only 提示系统 |
| 图片任务模型 | 只有 `sourceUrl/sourceName/processing` 状态 | `ImageUploadTask`：File、URL、来源、状态、hash、时间、错误 |
| 预览方式 | `URL.createObjectURL(file)` | 继续使用对象 URL，不重编码原图 |
| 测试配置 | 无 Vitest/Jest/Playwright | Vitest + jsdom；Playwright Chromium |
| 公式编辑器 | KaTeX 预览 + React 受控 textarea | 保留；新增 `data-paste-scope="text"` 焦点标记 |

项目当前没有真实 API client、后台任务队列或 OCR Job client；v1.0 的“上传/识别”是前端状态模拟。因此本次没有声称服务端验证已落地，也没有重写不存在的后端模块。统一入口保留了 `source` 元数据，后续真实 API 接入时可直接放入任务 metadata JSON。

## 统一上传管线

实现位置：`src/App.tsx` 的 `ImageWorkspace.enqueueFiles()`。

```text
文件选择器 / 拖拽 / paste / 读取剪贴板按钮
                ↓
    enqueueFiles(File[], { source })
                ↓
批量数量 → MIME/大小 → SHA-256 去重 → 对象 URL → 解码验证
                ↓
       ImageUploadTask[] 追加队列
                ↓
    queued → uploading → processing → ready/error
```

`source` 取值为 `picker | drop | clipboard`，保存在每个 `ImageUploadTask` 中并展示在队列卡片。文件选择器、拖拽和剪贴板没有各自独立的上传实现。

## Clipboard Event

- 实现位置：`src/App.tsx` 的 `ImageWorkspace` paste effect。
- 解析工具：`src/clipboard.ts` 的 `extractClipboardImages()`。
- 页面范围：只有图片工作台组件挂载时注册在 `window`，卸载时通过 `registerPasteListener()` 清理。
- 提取顺序：`clipboardData.items` 中的 file/image → `clipboardData.files` → HTML 中的 `data:image/...`。
- HTML 中只有 `http/https` 图片时不下载，提示用户使用“复制图像”。
- 只有确实提取到图片时才调用 `event.preventDefault()`。

## 编辑器焦点排除

`isEditablePasteTarget()` 会检查目标及其祖先：

- `input`
- `textarea`
- 启用的 `[contenteditable]`
- `[role="textbox"]`
- `.monaco-editor`
- `.CodeMirror`
- `.cm-editor`
- `[data-paste-scope="text"]`
- `[data-formula-editor]`

因此普通文字粘贴、LaTeX、UnicodeMath、代码编辑器和可视化公式编辑区不会被全局图片粘贴接管。

## 客户端与服务端边界

客户端已经实现 MIME、大小、数量、对象 URL 预览、浏览器解码和短时间内容哈希去重。原始 File/Blob 直接保存在任务模型中，未经过 Canvas。

本仓库没有后端服务，以下 PRD 要求仍需真实服务实现并测试：文件魔数、实际解码格式、最大像素/宽高、解压缩炸弹、恶意图片、OCR 输入上限、派生 PNG、原始资产保留策略和持久化 metadata。

