// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getFormulaModel } from '../../config/formula-models'
import { clearFormulaModelAuditEntries, getFormulaModelAuditEntries } from './audit'
import { ConfigurableFormulaVisionAdapter, normalizeParateraApiBaseUrl, parateraChatCompletionsUrl, parateraStartupMessage } from './adapters'
import { handleFormulaRecognitionRequest, handleParateraConfigStatusRequest, handleParateraConnectionTestRequest } from './api'

const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z0iUAAAAASUVORK5CYII=', 'base64'))
const API_KEY = 'sk-test-only-never-real'
const MODEL = getFormulaModel('AWS-GPT-5.6-Sol')!
const TRANSCRIPTION = JSON.stringify({ latex_body: String.raw`\sum_{n=1}^{N}P(E_n)`, equation_number: '(2.18)', trailing_punctuation: '.', is_complete: true, uncertain_tokens: [] })

function providerResponse(content: unknown, status = 200): Response {
  return new Response(JSON.stringify(status === 200 ? { choices: [{ message: { content } }] } : { error: { message: content } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function callInput() {
  return { image: PNG, mimeType: 'image/png', model: MODEL, systemPrompt: 'formula prompt', requestId: 'req-test', apiKey: API_KEY }
}

beforeEach(() => clearFormulaModelAuditEntries())

describe('Paratera BYOK 安全代理', () => {
  it('缺少 Base URL 返回固定错误码', () => {
    expect(() => parateraChatCompletionsUrl({})).toThrow(expect.objectContaining({ code: 'PARATERA_BASE_URL_NOT_CONFIGURED' }))
    expect(() => parateraChatCompletionsUrl({})).toThrow('请在后端环境变量中设置 PARATERA_API_BASE_URL 并重启服务。')
  })

  it.each([
    ['https://provider.example', 'https://provider.example/v1'],
    ['https://provider.example/', 'https://provider.example/v1'],
    ['https://provider.example/v1', 'https://provider.example/v1'],
    ['https://provider.example/v1/', 'https://provider.example/v1'],
    ['https://provider.example/v1/v1', 'https://provider.example/v1'],
    ['https://provider.example/v1/chat/completions', 'https://provider.example/v1'],
    ['https://provider.example/chat/completions/', 'https://provider.example/v1'],
    ['https://provider.example/v1/chat/completions/chat/completions', 'https://provider.example/v1'],
  ])('规范化 Base URL：%s', (input, expected) => {
    expect(normalizeParateraApiBaseUrl(input)).toBe(expected)
    expect(parateraChatCompletionsUrl({ PARATERA_API_BASE_URL: input })).toBe(`${expected}/chat/completions`)
  })

  it('文档页面不会被误当成 API Base URL', () => {
    expect(() => parateraChatCompletionsUrl({ PARATERA_API_BASE_URL: 'https://ai.paratera.com/document/llm/modalAbility/text' })).toThrow(expect.objectContaining({ code: 'PARATERA_BASE_URL_NOT_CONFIGURED' }))
  })

  it('配置自检只返回布尔值与主机名，不泄漏 Key', async () => {
    const response = handleParateraConfigStatusRequest({ PARATERA_API_BASE_URL: 'https://llmapi.paratera.com/v1/', PARATERA_API_KEY: API_KEY })
    const text = await response.text()
    expect(JSON.parse(text)).toEqual({ provider: 'paratera', baseUrlConfigured: true, providerHost: 'llmapi.paratera.com' })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(text).not.toContain(API_KEY)
  })

  it('未配置自检为 false，启动日志只记录布尔值', async () => {
    expect(await handleParateraConfigStatusRequest({}).json()).toEqual({ provider: 'paratera', baseUrlConfigured: false })
    const env = { PARATERA_API_BASE_URL: 'https://llmapi.paratera.com/v1', PARATERA_API_KEY: API_KEY }
    expect(parateraStartupMessage(env)).toBe('[Paratera] API Base URL configured: true')
    expect(parateraStartupMessage(env)).not.toContain(API_KEY)
    expect(parateraStartupMessage(env)).not.toContain('llmapi.paratera.com')
  })

  it('浏览器 Header 被转换为 provider Bearer Header', async () => {
    const fetcher = vi.fn().mockResolvedValue(providerResponse(TRANSCRIPTION)) as unknown as typeof fetch
    await new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://provider.example/v1' }, fetcher).recognize(callInput())
    const init = fetcher.mock.calls[0][1] as RequestInit
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${API_KEY}`)
    expect((init.headers as Record<string, string>)['X-Paratera-Api-Key']).toBeUndefined()
  })

  it('原图以正确 MIME 的 Base64 Data URL 发送且图片位于文本前', async () => {
    const fetcher = vi.fn().mockResolvedValue(providerResponse(TRANSCRIPTION)) as unknown as typeof fetch
    await new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://provider.example/v1' }, fetcher).recognize(callInput())
    const body = JSON.parse(String((fetcher.mock.calls[0][1] as RequestInit).body))
    const content = body.messages[1].content
    expect(content[0].type).toBe('image_url')
    expect(content[0].image_url.url).toMatch(/^data:image\/png;base64,/)
    expect(content[1]).toEqual({ type: 'text', text: 'Transcribe this complete mathematical formula exactly.' })
    expect(body).toMatchObject({ model: 'AWS-GPT-5.6-Sol', temperature: 0, stream: false })
  })

  it('content parts 数组可读取', async () => {
    const fetcher = vi.fn().mockResolvedValue(providerResponse([{ type: 'text', text: TRANSCRIPTION }])) as unknown as typeof fetch
    const result = await new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://provider.example/v1' }, fetcher).recognize(callInput())
    expect(result.equationNumber).toBe('(2.18)')
  })

  it('choices 响应结构异常时返回 PARATERA_RESPONSE_INVALID', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch
    await expect(new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://provider.example/v1' }, fetcher).recognize(callInput())).rejects.toMatchObject({ code: 'PARATERA_RESPONSE_INVALID' })
  })

  it('空响应不回退公式并返回 PARATERA_EMPTY_RESULT', async () => {
    const fetcher = vi.fn().mockResolvedValue(providerResponse('')) as unknown as typeof fetch
    await expect(new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://provider.example/v1' }, fetcher).recognize(callInput())).rejects.toMatchObject({ code: 'PARATERA_EMPTY_RESULT' })
  })

  it('401 不重试并分类为认证失败', async () => {
    const fetcher = vi.fn().mockResolvedValue(providerResponse('invalid key', 401)) as unknown as typeof fetch
    await expect(new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://provider.example/v1' }, fetcher).recognize(callInput())).rejects.toMatchObject({ code: 'PARATERA_AUTH_FAILED' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('403 不重试并分类为权限不足', async () => {
    const fetcher = vi.fn().mockResolvedValue(providerResponse('permission denied', 403)) as unknown as typeof fetch
    await expect(new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://provider.example/v1' }, fetcher).recognize(callInput())).rejects.toMatchObject({ code: 'PARATERA_PERMISSION_DENIED' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('API Key 不进入审计日志', async () => {
    const fetcher = vi.fn().mockResolvedValue(providerResponse(TRANSCRIPTION)) as unknown as typeof fetch
    await new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://provider.example/v1' }, fetcher).recognize(callInput())
    expect(JSON.stringify(getFormulaModelAuditEntries())).not.toContain(API_KEY)
  })

  it('识别接口缺少 Key 时不调用模型并返回 no-store', async () => {
    const response = await handleFormulaRecognitionRequest(new Request('http://local/api/formulas/recognize', { method: 'POST', body: new FormData() }))
    expect(response.status).toBe(401)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toMatchObject({ error: { code: 'PARATERA_KEY_MISSING' } })
  })
})

describe('连接测试与 allowlist', () => {
  it('测试连接成功并且响应不包含 Key', async () => {
    const fetcher = vi.fn().mockResolvedValue(providerResponse('PARATERA_CONNECTION_OK')) as unknown as typeof fetch
    const adapter = new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://provider.example/v1' }, fetcher)
    const response = await handleParateraConnectionTestRequest(new Request('http://local/api/provider/paratera/test', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Paratera-Api-Key': API_KEY }, body: JSON.stringify({ model: 'AWS-GPT-5.6-Sol' }),
    }), adapter)
    const text = await response.text()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(text).toContain('PARATERA_CONNECTION_OK')
    expect(text).not.toContain(API_KEY)
  })

  it('测试连接 401 返回统一结构', async () => {
    const adapter = new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://provider.example/v1' }, vi.fn().mockResolvedValue(providerResponse('bad', 401)) as unknown as typeof fetch)
    const response = await handleParateraConnectionTestRequest(new Request('http://local/api/provider/paratera/test', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Paratera-Api-Key': API_KEY }, body: JSON.stringify({ model: 'AWS-GPT-5.6-Sol' }) }), adapter)
    expect(await response.json()).toEqual({ ok: false, code: 'PARATERA_AUTH_FAILED', message: 'API Key 无效或已失效' })
  })

  it('测试连接 403 返回统一结构', async () => {
    const adapter = new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://provider.example/v1' }, vi.fn().mockResolvedValue(providerResponse('bad', 403)) as unknown as typeof fetch)
    const response = await handleParateraConnectionTestRequest(new Request('http://local/api/provider/paratera/test', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Paratera-Api-Key': API_KEY }, body: JSON.stringify({ model: 'AWS-GPT-5.6-Sol' }) }), adapter)
    expect(await response.json()).toMatchObject({ ok: false, code: 'PARATERA_PERMISSION_DENIED' })
  })

  it('任意模型路径被 allowlist 拒绝且不调用 provider', async () => {
    const testConnection = vi.fn()
    const response = await handleParateraConnectionTestRequest(new Request('http://local/api/provider/paratera/test', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Paratera-Api-Key': API_KEY }, body: JSON.stringify({ model: 'https://attacker.example/model' }) }), { testConnection } as never)
    expect(await response.json()).toMatchObject({ ok: false, code: 'PARATERA_MODEL_NOT_ALLOWED' })
    expect(testConnection).not.toHaveBeenCalled()
  })
})

describe('前端 Key 生命周期静态守卫', () => {
  it('设置实现不使用 localStorage、sessionStorage、Cookie、IndexedDB 或 URL 参数', async () => {
    const sources = await Promise.all(['../../src/App.tsx', '../../src/components/ApiSettingsModal.tsx', '../../src/paratera.ts', '../../src/formula/client.ts'].map((path) => readFile(new URL(path, import.meta.url), 'utf8')))
    const joined = sources.join('\n')
    expect(joined).not.toMatch(/localStorage\s*[.(]|sessionStorage\s*[.(]|indexedDB\s*[.(]|document\.cookie|URLSearchParams/)
  })

  it('生产识别代码没有演示公式回退', async () => {
    const sources = await Promise.all(['./service.ts', './adapters.ts', './api.ts'].map((path) => readFile(new URL(path, import.meta.url), 'utf8')))
    expect(sources.join('\n')).not.toContain('mgh')
  })

  it('服务端环境文件不保存 API Key', async () => {
    const sources = await Promise.all(['../../.env.local', '../../.env.example'].map((path) => readFile(new URL(path, import.meta.url), 'utf8')))
    expect(sources.join('\n')).not.toMatch(/^\s*(?:PARATERA_)?API_KEY\s*=/m)
  })
})
