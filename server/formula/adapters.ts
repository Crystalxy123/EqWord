import type { FormulaModelConfig } from '../../config/formula-models.ts'
import type { FormulaTranscription, ModelFormulaCandidate } from '../../src/formula/types.ts'
import { createHash } from 'node:crypto'
import { recordFormulaModelCall } from './audit.ts'
import { FormulaRecognitionError, mapHttpStatusToFormulaError } from './errors.ts'
import { parseAdjudicationJson, parseTranscriptionJson, parseWithOneRepair, type AdjudicationResult } from './model-json.ts'

const USER_PROMPT = 'Transcribe this complete mathematical formula exactly.'
export const PARATERA_BASE_URL_MISSING_MESSAGE = '服务端尚未配置并行智算云 API 地址。\n请在后端环境变量中设置 PARATERA_API_BASE_URL 并重启服务。'

export type ModelCallInput = {
  image: Uint8Array
  mimeType: string
  additionalImages?: Array<{ image: Uint8Array; mimeType: string }>
  model: FormulaModelConfig
  systemPrompt: string
  requestId: string
  apiKey: string
  promptVersion?: string
}

export type AdjudicationInput = ModelCallInput & {
  candidateA: ModelFormulaCandidate
  candidateB: ModelFormulaCandidate
}

export type VisualVerificationInput = ModelCallInput & { finalCandidate: ModelFormulaCandidate }
export type VisualVerificationResult = FormulaTranscription & { matches: boolean; reason: string; modelAlias: string; latencyMs: number }

export interface FormulaVisionModelAdapter {
  recognize(input: ModelCallInput): Promise<ModelFormulaCandidate>
  adjudicate(input: AdjudicationInput): Promise<AdjudicationResult & { modelAlias: string; latencyMs: number }>
  verify(input: VisualVerificationInput): Promise<VisualVerificationResult>
  supportsVision(modelAlias: string): Promise<boolean>
}

type JsonRecord = Record<string, unknown>
type StructuredKind = 'transcription' | 'adjudication' | 'verification'

const TOKEN_SCHEMA = { type: 'object', additionalProperties: false, required: ['observed', 'alternatives', 'reason'], properties: { observed: { type: 'string' }, alternatives: { type: 'array', items: { type: 'string' } }, reason: { type: 'string' } } }
const TRANSCRIPTION_PROPERTIES = { latex_body: { type: 'string' }, equation_number: { type: ['string', 'null'] }, trailing_punctuation: { type: ['string', 'null'] }, is_complete: { type: 'boolean' } }

function structuredSchema(kind: StructuredKind): JsonRecord {
  if (kind === 'adjudication') return { type: 'object', additionalProperties: false, required: [...Object.keys(TRANSCRIPTION_PROPERTIES), 'resolved_differences', 'unresolved_uncertainties'], properties: { ...TRANSCRIPTION_PROPERTIES, resolved_differences: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['candidate_a', 'candidate_b', 'selected', 'reason'], properties: { candidate_a: { type: 'string' }, candidate_b: { type: 'string' }, selected: { type: 'string' }, reason: { type: 'string' } } } }, unresolved_uncertainties: { type: 'array', items: TOKEN_SCHEMA } } }
  if (kind === 'verification') return { type: 'object', additionalProperties: false, required: ['matches', ...Object.keys(TRANSCRIPTION_PROPERTIES), 'reason', 'unresolved_uncertainties'], properties: { matches: { type: 'boolean' }, ...TRANSCRIPTION_PROPERTIES, reason: { type: 'string' }, unresolved_uncertainties: { type: 'array', items: TOKEN_SCHEMA } } }
  return { type: 'object', additionalProperties: false, required: [...Object.keys(TRANSCRIPTION_PROPERTIES), 'uncertain_tokens'], properties: { ...TRANSCRIPTION_PROPERTIES, uncertain_tokens: { type: 'array', items: TOKEN_SCHEMA } } }
}

function imageDataUrl(image: Uint8Array, mimeType: string): string {
  return `data:${mimeType};base64,${Buffer.from(image).toString('base64')}`
}

export function normalizeParateraApiBaseUrl(value: string | undefined): string | null {
  const raw = value?.trim()
  if (!raw) return null

  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('invalid provider URL')
    if (url.hostname === 'ai.paratera.com' && url.pathname.startsWith('/document/')) throw new Error('documentation URL is not an API URL')

    let pathname = url.pathname.replace(/\/+$/, '')
    pathname = pathname.replace(/(?:\/chat\/completions)+$/i, '')
    pathname = pathname.replace(/\/+$/, '')
    pathname = pathname.replace(/(?:\/v1)+$/i, '/v1')
    if (!/\/v1$/i.test(pathname)) pathname = `${pathname}/v1`
    url.pathname = pathname
    url.search = ''
    url.hash = ''
    return url.toString().replace(/\/+$/, '')
  } catch {
    throw new FormulaRecognitionError('PARATERA_BASE_URL_NOT_CONFIGURED', PARATERA_BASE_URL_MISSING_MESSAGE)
  }
}

export function parateraConfigStatus(env: NodeJS.ProcessEnv): { provider: 'paratera'; baseUrlConfigured: boolean; providerHost?: string } {
  try {
    const baseUrl = normalizeParateraApiBaseUrl(env.PARATERA_API_BASE_URL)
    if (!baseUrl) return { provider: 'paratera', baseUrlConfigured: false }
    return { provider: 'paratera', baseUrlConfigured: true, providerHost: new URL(baseUrl).host }
  } catch {
    return { provider: 'paratera', baseUrlConfigured: false }
  }
}

export function parateraStartupMessage(env: NodeJS.ProcessEnv): string {
  return `[Paratera] API Base URL configured: ${parateraConfigStatus(env).baseUrlConfigured}`
}

export function parateraChatCompletionsUrl(env: NodeJS.ProcessEnv): string {
  const baseUrl = normalizeParateraApiBaseUrl(env.PARATERA_API_BASE_URL)
  if (!baseUrl) throw new FormulaRecognitionError('PARATERA_BASE_URL_NOT_CONFIGURED', PARATERA_BASE_URL_MISSING_MESSAGE)
  return `${baseUrl}/chat/completions`
}

function extractText(payload: unknown, endpointType: FormulaModelConfig['endpointType']): string {
  const record = payload as JsonRecord
  if (endpointType === 'openai_responses') {
    if (typeof record.output_text === 'string') return record.output_text
    const output = Array.isArray(record.output) ? record.output : []
    const texts = output.flatMap((item) => {
      const content = (item as JsonRecord)?.content
      return Array.isArray(content) ? content.map((part) => (part as JsonRecord)?.text).filter((text): text is string => typeof text === 'string') : []
    })
    return texts.join('\n')
  }
  if (endpointType === 'openai_chat_completions' || endpointType === 'unified_gateway') {
    const choices = Array.isArray(record.choices) ? record.choices : []
    const content = ((choices[0] as JsonRecord)?.message as JsonRecord)?.content
    if (typeof content === 'string') return content
    if (Array.isArray(content)) {
      const joined = content.map((part) => {
      const record = part as JsonRecord
      return typeof record.text === 'string' ? record.text : typeof record.content === 'string' ? record.content : ''
      }).filter(Boolean).join('\n')
      if (joined) return joined
    }
    throw new FormulaRecognitionError('PARATERA_RESPONSE_INVALID', '模型响应结构异常，请重试或更换模型')
  }
  if (endpointType === 'anthropic_messages') {
    const content = Array.isArray(record.content) ? record.content : []
    return content.map((part) => (part as JsonRecord)?.text).filter((text): text is string => typeof text === 'string').join('\n')
  }
  if (endpointType === 'bedrock_converse') {
    const output = record.output as JsonRecord
    const message = output?.message as JsonRecord
    const content = Array.isArray(message?.content) ? message.content : []
    return content.map((part) => (part as JsonRecord)?.text).filter((text): text is string => typeof text === 'string').join('\n')
  }
  throw new FormulaRecognitionError('MODEL_NOT_CONFIGURED', `接口类型 ${endpointType} 尚未配置响应解析`)
}

function openAiContent(text: string, image?: string): JsonRecord[] {
  const content: JsonRecord[] = []
  if (image) content.push({ type: 'image_url', image_url: { url: image } })
  content.push({ type: 'text', text })
  return content
}

function buildRequestBody(input: ModelCallInput, userPrompt: string, includeImage: boolean, kind: StructuredKind): JsonRecord {
  const { model } = input
  const images = includeImage ? [{ image: input.image, mimeType: input.mimeType }, ...(input.additionalImages ?? [])] : []
  if (model.endpointType === 'openai_responses') {
    const content: JsonRecord[] = [{ type: 'input_text', text: userPrompt }]
    images.forEach((item) => content.push({ type: 'input_image', image_url: imageDataUrl(item.image, item.mimeType) }))
    return { model: model.actualModelId, instructions: input.systemPrompt, input: [{ role: 'user', content }], max_output_tokens: model.maxOutputTokens, ...(model.supportsStructuredOutput ? { text: { format: { type: 'json_schema', name: `formula_${kind}`, strict: true, schema: structuredSchema(kind) } } } : {}) }
  }
  if (model.endpointType === 'openai_chat_completions' || model.endpointType === 'unified_gateway') {
    const content: JsonRecord[] = []
    images.forEach((item) => content.push({ type: 'image_url', image_url: { url: imageDataUrl(item.image, item.mimeType) } }))
    content.push(...openAiContent(userPrompt))
    return { model: model.actualModelId, messages: [{ role: 'system', content: input.systemPrompt }, { role: 'user', content }], temperature: 0, stream: false, max_tokens: model.maxOutputTokens, ...(model.supportsStructuredOutput ? { response_format: { type: 'json_schema', json_schema: { name: `formula_${kind}`, strict: true, schema: structuredSchema(kind) } } } : {}) }
  }
  if (model.endpointType === 'anthropic_messages') {
    const content: JsonRecord[] = []
    images.forEach((item) => content.push({ type: 'image', source: { type: 'base64', media_type: item.mimeType, data: Buffer.from(item.image).toString('base64') } }))
    content.push({ type: 'text', text: userPrompt })
    return { model: model.actualModelId, system: input.systemPrompt, messages: [{ role: 'user', content }], max_tokens: model.maxOutputTokens }
  }
  if (model.endpointType === 'bedrock_converse') {
    const content: JsonRecord[] = []
    images.forEach((item) => content.push({ image: { format: item.mimeType.split('/')[1].replace('svg+xml', 'svg'), source: { bytes: Buffer.from(item.image).toString('base64') } } }))
    content.push({ text: userPrompt })
    return { modelId: model.actualModelId, system: [{ text: input.systemPrompt }], messages: [{ role: 'user', content }], inferenceConfig: { maxTokens: model.maxOutputTokens } }
  }
  throw new FormulaRecognitionError('MODEL_NOT_CONFIGURED', `模型 ${model.alias} 尚未配置 endpointType`)
}

function shouldRetry(error: unknown): boolean {
  return error instanceof FormulaRecognitionError && error.retryable
}

export class ConfigurableFormulaVisionAdapter implements FormulaVisionModelAdapter {
  constructor(private readonly env: NodeJS.ProcessEnv = process.env, private readonly fetcher: typeof fetch = fetch) {}

  async supportsVision(): Promise<boolean> {
    return true
  }

  private async call(input: ModelCallInput, userPrompt: string, includeImage = true, kind: StructuredKind = 'transcription'): Promise<string> {
    if (!input.apiKey?.trim()) throw new FormulaRecognitionError('PARATERA_KEY_MISSING', '请先配置并行智算云 API Key')
    if (!input.model.supportsImage && includeImage) throw new FormulaRecognitionError('PARATERA_MODEL_NO_VISION', `模型 ${input.model.alias} 当前无法处理图片`)
    const url = parateraChatCompletionsUrl(this.env)
    let lastError: unknown
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const startedAt = performance.now()
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), input.model.timeoutMs)
      try {
        const response = await this.fetcher(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Request-Id': input.requestId, Authorization: `Bearer ${input.apiKey}` },
          body: JSON.stringify(buildRequestBody(input, userPrompt, includeImage, kind)),
          signal: controller.signal,
        })
        if (!response.ok) {
          let providerMessage = ''
          try {
            const body = await response.json() as JsonRecord
            const providerError = body.error as JsonRecord | string | undefined
            providerMessage = typeof providerError === 'string' ? providerError : typeof providerError?.message === 'string' ? providerError.message : ''
          } catch { /* Non-JSON provider errors are classified by status only. */ }
          throw mapHttpStatusToFormulaError(response.status, providerMessage)
        }
        const payload = await response.json() as JsonRecord
        const text = extractText(payload, input.model.endpointType)
        if (!text.trim()) throw new FormulaRecognitionError('PARATERA_EMPTY_RESULT', `模型 ${input.model.alias} 返回空结果`)
        const usage = payload.usage as JsonRecord | undefined
        const tokenUsage = typeof usage?.total_tokens === 'number' ? usage.total_tokens : typeof usage?.input_tokens === 'number' && typeof usage?.output_tokens === 'number' ? usage.input_tokens + usage.output_tokens : null
        recordFormulaModelCall({ at: new Date().toISOString(), modelAlias: input.model.alias, actualModelId: input.model.actualModelId, promptVersion: input.promptVersion ?? 'unversioned', imageSha256: createHash('sha256').update(input.image).digest('hex'), requestId: input.requestId, latencyMs: Math.round(performance.now() - startedAt), tokenUsage, apiStatus: response.status, parseStatus: 'response_parsed', errorType: null })
        return text
      } catch (error) {
        lastError = error instanceof Error && error.name === 'AbortError'
          ? new FormulaRecognitionError('PARATERA_TIMEOUT', '模型响应超时，可重试或切换快速模式', true, error)
          : error
        recordFormulaModelCall({ at: new Date().toISOString(), modelAlias: input.model.alias, actualModelId: input.model.actualModelId, promptVersion: input.promptVersion ?? 'unversioned', imageSha256: createHash('sha256').update(input.image).digest('hex'), requestId: input.requestId, latencyMs: Math.round(performance.now() - startedAt), tokenUsage: null, apiStatus: lastError instanceof FormulaRecognitionError && lastError.code === 'PARATERA_RATE_LIMITED' ? 429 : null, parseStatus: 'request_failed', errorType: lastError instanceof FormulaRecognitionError ? lastError.code : 'UNKNOWN' })
        if (attempt === 2 || !shouldRetry(lastError)) throw lastError
        await new Promise((resolve) => setTimeout(resolve, 200 * 2 ** attempt))
      } finally {
        clearTimeout(timeout)
      }
    }
    throw lastError
  }

  async testConnection(input: { apiKey: string; model: FormulaModelConfig; requestId: string }): Promise<string> {
    if (!input.apiKey.trim()) throw new FormulaRecognitionError('PARATERA_KEY_MISSING', '请先配置并行智算云 API Key')
    const url = parateraChatCompletionsUrl(this.env)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), Math.min(input.model.timeoutMs, 30_000))
    try {
      const response = await this.fetcher(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Request-Id': input.requestId, Authorization: `Bearer ${input.apiKey}` },
        body: JSON.stringify({
          model: input.model.actualModelId,
          messages: [{ role: 'user', content: '只返回字符串 PARATERA_CONNECTION_OK' }],
          temperature: 0,
          stream: false,
          max_tokens: 32,
        }),
        signal: controller.signal,
      })
      if (!response.ok) {
        let providerMessage = ''
        try {
          const body = await response.json() as JsonRecord
          const providerError = body.error as JsonRecord | string | undefined
          providerMessage = typeof providerError === 'string' ? providerError : typeof providerError?.message === 'string' ? providerError.message : ''
        } catch { /* Status is sufficient for a safe user-facing error. */ }
        throw mapHttpStatusToFormulaError(response.status, providerMessage)
      }
      const content = extractText(await response.json(), 'openai_chat_completions').trim()
      if (content !== 'PARATERA_CONNECTION_OK') throw new FormulaRecognitionError('PARATERA_RESPONSE_INVALID', '连接测试响应内容不符合预期')
      return content
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw new FormulaRecognitionError('PARATERA_TIMEOUT', '模型响应超时，可重试或切换快速模式', true)
      throw error
    } finally {
      clearTimeout(timeout)
    }
  }

  async recognize(input: ModelCallInput): Promise<ModelFormulaCandidate> {
    const startedAt = performance.now()
    const raw = await this.call(input, USER_PROMPT, true, 'transcription')
    const result = await parseWithOneRepair(raw, parseTranscriptionJson, (invalid) => this.call(input, `Repair only the JSON syntax of the following response. Do not re-read or re-transcribe the image. Preserve every formula character exactly. Return JSON only.\n\n${invalid}`, false))
    return { ...result, modelAlias: input.model.alias, latencyMs: Math.round(performance.now() - startedAt) }
  }

  async adjudicate(input: AdjudicationInput): Promise<AdjudicationResult & { modelAlias: string; latencyMs: number }> {
    const startedAt = performance.now()
    const userPrompt = `Candidate A:\n${JSON.stringify(input.candidateA)}\n\nCandidate B:\n${JSON.stringify(input.candidateB)}\n\nThe original image is attached. Adjudicate from visible evidence and return JSON only.`
    const raw = await this.call(input, userPrompt, true, 'adjudication')
    const result = await parseWithOneRepair(raw, parseAdjudicationJson, (invalid) => this.call(input, `Repair only the JSON syntax of the following adjudication response. Do not change its mathematical content. Return JSON only.\n\n${invalid}`, false, 'adjudication'))
    return { ...result, modelAlias: input.model.alias, latencyMs: Math.round(performance.now() - startedAt) }
  }

  async verify(input: VisualVerificationInput): Promise<VisualVerificationResult> {
    const startedAt = performance.now()
    const userPrompt = `Image 1 is the original formula. Image 2 is the clean rendering of this current transcription:\n${JSON.stringify(input.finalCandidate)}\nCompare them exactly and return JSON only.`
    const parse = (raw: string): Omit<VisualVerificationResult, 'modelAlias' | 'latencyMs'> => {
      const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
      let value: Record<string, unknown>
      try { value = JSON.parse(cleaned) as Record<string, unknown> } catch (error) { throw new FormulaRecognitionError('MODEL_INVALID_JSON', '视觉回检未返回有效 JSON', false, error) }
      if (typeof value.matches !== 'boolean' || typeof value.latex_body !== 'string' || typeof value.is_complete !== 'boolean' || typeof value.reason !== 'string') throw new FormulaRecognitionError('MODEL_INVALID_JSON', '视觉回检 JSON 字段无效')
      const uncertainties = Array.isArray(value.unresolved_uncertainties) ? value.unresolved_uncertainties : []
      return {
        matches: value.matches, latexBody: value.latex_body, equationNumber: typeof value.equation_number === 'string' ? value.equation_number : null,
        trailingPunctuation: typeof value.trailing_punctuation === 'string' ? value.trailing_punctuation : null, isComplete: value.is_complete,
        reason: value.reason, uncertainTokens: uncertainties as FormulaTranscription['uncertainTokens'],
      }
    }
    const raw = await this.call(input, userPrompt, true, 'verification')
    const result = await parseWithOneRepair(raw, parse, (invalid) => this.call(input, `Repair only the JSON syntax of this verification response. Do not change mathematical content. Return JSON only.\n\n${invalid}`, false, 'verification'))
    return { ...result, modelAlias: input.model.alias, latencyMs: Math.round(performance.now() - startedAt) }
  }
}
