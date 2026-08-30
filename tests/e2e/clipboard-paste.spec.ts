import { expect, test, type Page, type Route } from '@playwright/test'
import JSZip from 'jszip'

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z0iUAAAAASUVORK5CYII='
const PNG_BASE64_ALT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const LATEX = String.raw`P(E_1 + E_2 + \cdots + E_N) = \sum_{n=1}^{N} P(E_n) - \sum_{n=1}^{N-1} \sum_{m=n+1}^{N} P(E_n E_m) + \cdots + (-1)^{N-1} P(E_1 E_2 \cdots E_N)`

function field(body: string, name: string): string {
  const expression = new RegExp(`name="${name}"\\r?\\n\\r?\\n([^\\r\\n]+)`)
  return expression.exec(body)?.[1] ?? ''
}

function apiResponse(body: string) {
  const candidate = { latexBody: LATEX, equationNumber: '(2.18)', trailingPunctuation: '.', isComplete: true, uncertainTokens: [], modelAlias: 'AWS-GPT-5.6-Sol', latencyMs: 21 }
  const unicode = 'P(E_1 + E_2 + ⋯ + E_N) = ∑_(n=1)^N P(E_n) - ∑_(n=1)^(N-1) ∑_(m=n+1)^N P(E_n E_m) + ⋯ + (-1)^(N-1) P(E_1 E_2 ⋯ E_N).'
  return {
    recognitionJobId: field(body, 'recognitionJobId'), imageAssetId: field(body, 'imageAssetId'),
    imageSha256: field(body, 'imageSha256'), requestId: field(body, 'requestId'), status: 'ready', recognitionMode: field(body, 'mode') || 'accurate',
    promptVersion: 'test-v1.3', preprocessingVersion: 'whole-image-original-v1.0.0',
    final: { latexBody: LATEX, equationNumber: '(2.18)', trailingPunctuation: '.', latexDisplay: `${LATEX}. \\tag{2.18}`, unicodeMath: unicode, mathml: '<math><mrow><mo>∑</mo></mrow></math>', omml: `<m:oMath><m:r><m:t>${unicode} (2.18)</m:t></m:r></m:oMath>`, editedByUser: false },
    result: { latexBody: LATEX, equationNumber: '(2.18)', trailingPunctuation: '.', warnings: [] },
    models: { primary: 'AWS-GPT-5.6-Sol', secondary: 'AWS-Claude-Opus-5', judge: 'AWS-GPT-5.6-Terra' },
    consensus: { status: 'agreed', primaryModel: 'AWS-GPT-5.6-Sol', secondaryModel: 'AWS-Claude-Opus-5', judgeModel: null, primaryResult: candidate, secondaryResult: { ...candidate, modelAlias: 'AWS-Claude-Opus-5', latencyMs: 24 }, differences: [], adjudicationReason: null, unresolvedUncertainties: [], visualVerification: 'not_run' },
    warnings: [], timing: { primaryMs: 21, secondaryMs: 24, judgeMs: 0, totalMs: 26 }, cacheHit: false,
  }
}

async function fulfillRecognition(route: Route, delay = 0) {
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
  const body = route.request().postData() || ''
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(apiResponse(body)) })
}

async function openImageWorkspace(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: '图片工作台' }).first().click()
  await expect(page.getByTestId('image-workspace')).toBeVisible()
}

async function configureApi(page: Page) {
  await page.getByTestId('open-api-settings').click()
  await page.getByLabel('并行智算云 API Key').fill('sk-e2e-mock-only')
  await page.getByTestId('test-paratera-connection').click()
  await expect(page.getByTestId('api-connection-status')).toContainText('API 连接成功')
  await page.getByRole('button', { name: '确认并使用' }).click()
}

async function pastePng(page: Page, name = 'clipboard-formula.png', base64 = PNG_BASE64) {
  return page.evaluate(({ base64, name }) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
    const file = new File([bytes], name, { type: 'image/png' })
    const transfer = new DataTransfer(); transfer.items.add(file)
    const event = new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }, { base64, name })
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/provider/paratera/test', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify({ ok: true, model: 'AWS-GPT-5.6-Sol', message: 'PARATERA_CONNECTION_OK' }) }))
  await page.route('**/api/formulas/recognize', (route) => fulfillRecognition(route))
  await openImageWorkspace(page)
  await configureApi(page)
})

test('API 设置完成连接测试且刷新后 Key 不再存在', async ({ page }) => {
  await page.reload()
  await page.getByTestId('open-api-settings').click()
  await expect(page.getByTestId('api-connection-status')).toContainText('尚未配置')
  await expect(page.getByLabel('并行智算云 API Key')).toHaveValue('')
  await expect(page.locator('.api-key-label code')).toHaveCount(0)
})

test('未配置 Key 时图片保留在队列，确认后自动识别', async ({ page }) => {
  await page.reload()
  await page.getByRole('button', { name: '图片工作台' }).first().click()
  await pastePng(page)
  await expect(page.getByTestId('image-task')).toHaveAttribute('data-status', 'waiting_config')
  await expect(page.getByTestId('api-settings-modal')).toBeVisible()
  await page.getByLabel('并行智算云 API Key').fill('sk-e2e-mock-only')
  await page.getByTestId('test-paratera-connection').click()
  await page.getByRole('button', { name: '确认并使用' }).click()
  await expect(page.getByTestId('image-task')).toHaveAttribute('data-status', 'ready')
})

test('识别请求只向 EqWord 后端发送 BYOK Header', async ({ page }) => {
  const requestPromise = page.waitForRequest('**/api/formulas/recognize')
  await pastePng(page)
  const request = await requestPromise
  expect(request.headers()['x-paratera-api-key']).toBe('sk-e2e-mock-only')
  expect(request.url()).not.toContain('sk-e2e-mock-only')
})

test('清除 API Key 后内存配置为空且已生成公式仍保留', async ({ page }) => {
  await pastePng(page)
  await expect(page.getByRole('textbox', { name: '快速编辑 LaTeX' })).toHaveValue(LATEX)
  await page.getByTestId('open-api-settings').click()
  await expect(page.locator('.api-key-label code')).toContainText('••••••')
  await page.getByRole('button', { name: '清除 Key' }).click()
  await expect(page.getByTestId('api-connection-status')).toContainText('尚未配置')
  await expect(page.locator('.api-key-label code')).toHaveCount(0)
  await page.getByRole('button', { name: '关闭 API 设置' }).click()
  await expect(page.getByRole('textbox', { name: '快速编辑 LaTeX' })).toHaveValue(LATEX)
})

test('图片粘贴后立即出现整图预览、一个任务且没有区域框', async ({ page }) => {
  expect(await pastePng(page)).toBe(true)
  await expect(page.getByTestId('active-image-preview')).toHaveAttribute('src', /^blob:/)
  await expect(page.getByTestId('image-task')).toHaveCount(1)
  await expect(page.locator('.formula-box')).toHaveCount(0)
  await expect(page.getByText('当前图片作为一条完整公式识别')).toBeVisible()
})

test('识别阶段来自当前真实任务', async ({ page }) => {
  await page.unroute('**/api/formulas/recognize')
  await page.route('**/api/formulas/recognize', (route) => fulfillRecognition(route, 350))
  await pastePng(page)
  await expect(page.getByTestId('recognition-stage')).toContainText(/正在上传图片|正在调用第二识别模型/)
  await expect(page.getByTestId('image-task')).toHaveAttribute('data-status', 'ready')
})

test('连续粘贴三张图生成三个独立公式任务', async ({ page }) => {
  await pastePng(page, 'first.png', PNG_BASE64)
  await page.waitForTimeout(30)
  await pastePng(page, 'second.png', PNG_BASE64_ALT)
  await page.getByTestId('file-picker').setInputFiles('tests/fixtures/formulas/inclusion-exclusion-2-18.png')
  await expect(page.getByTestId('image-task')).toHaveCount(3)
  await expect(page.getByTestId('image-task').filter({ hasText: '公式 001' })).toBeVisible()
  await expect(page.getByTestId('image-task').filter({ hasText: '公式 003' })).toBeVisible()
})

test('新图片会立即清空旧结果，旧请求晚返回也不能覆盖当前结果', async ({ page }) => {
  let calls = 0
  await page.unroute('**/api/formulas/recognize')
  await page.route('**/api/formulas/recognize', async (route) => { calls += 1; await fulfillRecognition(route, calls === 1 ? 700 : 20) })
  await pastePng(page, 'old.png', PNG_BASE64)
  await page.waitForTimeout(40)
  await pastePng(page, 'current.png', PNG_BASE64_ALT)
  await expect(page.getByTestId('recognition-stage')).toBeVisible()
  await expect(page.getByText('两个独立模型识别结果一致')).toBeVisible()
  await page.waitForTimeout(800)
  await expect(page.getByText('公式 002').first()).toBeVisible()
  await expect(page.getByRole('textbox', { name: '快速编辑 LaTeX' })).toHaveValue(LATEX)
})

test('API 失败显示真实错误且不显示演示公式', async ({ page }) => {
  await page.unroute('**/api/formulas/recognize')
  await page.route('**/api/formulas/recognize', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'PARATERA_BASE_URL_NOT_CONFIGURED', message: '服务端尚未配置并行智算云 API 地址', retryable: false } }) }))
  await pastePng(page)
  await expect(page.getByTestId('recognition-error')).toContainText('PARATERA_BASE_URL_NOT_CONFIGURED')
  await expect(page.getByTestId('recognition-error')).toContainText('服务端尚未配置并行智算云 API 地址')
  await expect(page.locator('body')).not.toContainText('mgh')
})

test('LaTeX 编辑器中的粘贴不被全局图片监听阻断', async ({ page }) => {
  await pastePng(page)
  const editor = page.getByRole('textbox', { name: '快速编辑 LaTeX' })
  await editor.focus()
  const prevented = await editor.evaluate((element) => {
    const transfer = new DataTransfer(); transfer.setData('text/plain', String.raw`\frac{x}{y}`)
    const event = new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }); element.dispatchEvent(event); return event.defaultPrevented
  })
  expect(prevented).toBe(false)
  await expect(page.getByTestId('image-task')).toHaveCount(1)
})

test('容斥公式回归结果完整、无虚假概率，并保留编号', async ({ page }) => {
  await page.getByTestId('file-picker').setInputFiles('tests/fixtures/formulas/inclusion-exclusion-2-18.png')
  const editor = page.getByRole('textbox', { name: '快速编辑 LaTeX' })
  await expect(editor).toHaveValue(/\\sum/)
  await expect(editor).toHaveValue(/n=1/)
  await expect(editor).toHaveValue(/m=n\+1/)
  await expect(editor).toHaveValue(/\(-1\)\^\{N-1\}/)
  await expect(editor).toHaveValue(/E_1 E_2 \\cdots E_N/)
  await expect(page.getByTestId('recognition-result')).toContainText('(2.18)')
  await expect(page.locator('body')).not.toContainText('53%')
  await expect(page.locator('body')).not.toContainText('47%')
  await expect(page.locator('body')).not.toContainText('mgh')
})

test('Word 下载使用当前 finalFormulaResult 并生成原生 OMML', async ({ page }) => {
  await page.getByTestId('file-picker').setInputFiles('tests/fixtures/formulas/inclusion-exclusion-2-18.png')
  await expect(page.getByRole('textbox', { name: '快速编辑 LaTeX' })).toHaveValue(LATEX)
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载 Word' }).click()
  const download = await downloadPromise
  const path = await download.path(); expect(path).toBeTruthy()
  const zip = await JSZip.loadAsync(await import('node:fs/promises').then((fs) => fs.readFile(path!)))
  const documentXml = await zip.file('word/document.xml')!.async('text')
  expect(documentXml).toContain('<m:oMath>')
  expect(documentXml).toContain('∑')
  expect(documentXml).toContain('2.18')
})

test('模型候选页只显示真实接口返回的模型和结果', async ({ page }) => {
  await pastePng(page)
  await page.getByRole('button', { name: '差异与候选' }).click()
  await expect(page.getByTestId('recognition-result').getByText('AWS-GPT-5.6-Sol')).toBeVisible()
  await expect(page.getByTestId('recognition-result').getByText('AWS-Claude-Opus-5')).toBeVisible()
  await expect(page.getByText('与模型 A 一致')).toBeVisible()
})

test('重复图片不会重复创建任务', async ({ page }) => {
  await pastePng(page)
  await pastePng(page)
  await expect(page.getByTestId('image-task')).toHaveCount(1)
  await expect(page.getByText('图片已经在任务队列中')).toBeVisible()
})
