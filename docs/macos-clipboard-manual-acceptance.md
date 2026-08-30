# EqWord v1.1 macOS 剪贴板手工验收表

> 自动化测试不能证明真实 macOS 原生应用向浏览器提供剪贴板图片的具体格式。以下项目发布前必须在目标机器上逐项手工执行并记录浏览器、应用和版本。

## 通用预期

1. 打开 EqWord 图片工作台，确保焦点不在文字或公式编辑器中。
2. 从指定来源复制一张公式图片。
3. 切回 EqWord，按 `⌘V`。
4. 确认 toast 显示“已从剪贴板添加 1 张图片”。
5. 确认图片立即出现在左侧队列且预览正确。
6. 确认状态依次进入上传、识别和完成；继续粘贴时队列追加。
7. 在 LaTeX textarea 中粘贴文本，确认未创建图片任务。

## 验收矩阵

| 来源 | 操作 | Chrome | Safari | 结果/备注 |
|---|---|---:|---:|---|
| Preview | 打开 PNG/JPEG，复制图像 | ☐ | ☐ | |
| Microsoft Word | 选中公式图片，`⌘C` | ☐ | ☐ | |
| Microsoft PowerPoint | 选中图片，`⌘C` | ☐ | ☐ | |
| PDF 阅读器 | 复制 PDF 中的公式图像 | ☐ | ☐ | 记录具体阅读器 |
| Safari 网页 | 右键“复制图像” | ☐ | ☐ | |
| Chrome 网页 | 右键“复制图像” | ☐ | ☐ | |
| Finder | 选中文件后 `⌘C` | ☐ | ☐ | 可能只提供文件引用；记录结果 |
| 系统截图 | `Control+Shift+Command+4` | ☐ | ☐ | |
| HTML 远程图片链接 | 复制只含远程 URL 的内容 | ☐ | ☐ | 应提示使用“复制图像”，不得抓取 URL |
| 纯文本 | 复制 LaTeX 文本后在编辑器粘贴 | ☐ | ☐ | 不得创建图片任务 |

## Chrome 验证步骤

1. 使用当前稳定版 Chrome 打开本地 EqWord。
2. 打开 DevTools 的 Network 面板并清空记录。
3. 从每个来源复制图片并按 `⌘V`。
4. 核对队列追加、blob 本地预览、来源为“剪贴板”和 toast。
5. 确认没有对剪贴板 HTML 中远程图片 URL 发起请求。
6. 连续粘贴相同图片两次，确认第二次提示重复且不创建第二个任务。

## Safari 验证步骤

1. 使用当前 macOS 自带 Safari 打开本地 EqWord。
2. 优先用标准 `⌘V` 完成所有来源测试；该路径不调用异步 Clipboard Read API。
3. 如果页面显示“读取剪贴板”按钮，点击后验证允许、拒绝两种权限结果。
4. 权限拒绝时应提示直接按 `Command+V`，页面后续粘贴仍可用。
5. 验证 LaTeX/UnicodeMath textarea 的文字粘贴未被接管。

## 尚未自动覆盖的来源

- Preview、Word、PowerPoint、Finder 和第三方 PDF 阅读器实际写入的 macOS pasteboard 类型。
- Safari 中异步 `navigator.clipboard.read()` 的版本差异和权限 UI。
- HEIC/HEIF/TIFF 服务端转换，因为当前仓库没有图片转换后端。
- Finder 复制文件时浏览器是否暴露为 `File`，不同 macOS/浏览器版本行为可能不同。
- 带认证会话、跨源 iframe 或企业策略限制下的剪贴板行为。

