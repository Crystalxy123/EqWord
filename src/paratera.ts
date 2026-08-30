import type { RecognitionMode } from './formula/types'

export const PARATERA_MODELS = [
  'AWS-GPT-5.4',
  'AWS-GPT-5.5',
  'AWS-GPT-5.6-Luna',
  'AWS-GPT-5.6-Sol',
  'AWS-GPT-5.6-Terra',
  'AWS-Claude-Fable-5',
  'AWS-Claude-Haiku-4.5',
  'AWS-Claude-Opus-4.6',
  'AWS-Claude-Opus-4.7',
  'AWS-Claude-Opus-4.8',
  'AWS-Claude-Opus-5',
  'AWS-Claude-Sonnet-4.6',
  'AWS-Claude-Sonnet-5',
] as const

export type ParateraModel = typeof PARATERA_MODELS[number]
export type ApiValidationStatus = 'unconfigured' | 'unverified' | 'validating' | 'validated' | 'failed'

export type ParateraApiConfig = {
  apiKey: string
  status: ApiValidationStatus
  mode: RecognitionMode
  primaryModel: ParateraModel
  secondaryModel: ParateraModel
  judgeModel: ParateraModel
  textConnectionModel: ParateraModel | null
  visionValidatedModels: ParateraModel[]
}

export const DEFAULT_PARATERA_CONFIG: ParateraApiConfig = {
  apiKey: '',
  status: 'unconfigured',
  mode: 'accurate',
  primaryModel: 'AWS-GPT-5.6-Sol',
  secondaryModel: 'AWS-Claude-Opus-5',
  judgeModel: 'AWS-GPT-5.6-Terra',
  textConnectionModel: null,
  visionValidatedModels: [],
}

export function maskApiKey(value: string): string {
  if (!value) return ''
  const prefix = value.slice(0, Math.min(3, value.length))
  const suffix = value.length > 4 ? value.slice(-4) : ''
  return `${prefix}-${'•'.repeat(6)}${suffix}`
}

export function apiErrorMessage(code: string, fallback: string): string {
  const messages: Record<string, string> = {
    PARATERA_KEY_MISSING: '请先配置并行智算云 API Key',
    PARATERA_BASE_URL_NOT_CONFIGURED: '服务端尚未配置并行智算云 API 地址。\n请在后端环境变量中设置 PARATERA_API_BASE_URL 并重启服务。',
    PARATERA_AUTH_FAILED: 'API Key 无效或已失效',
    PARATERA_PERMISSION_DENIED: '当前 API Key 无权调用该模型',
    PARATERA_MODEL_NOT_FOUND: '模型名称不存在，请检查模型选择',
    PARATERA_MODEL_NOT_ALLOWED: '该模型不在 EqWord 允许列表中',
    PARATERA_MODEL_NO_VISION: '该模型当前无法处理公式图片，请更换视觉模型',
    PARATERA_RATE_LIMITED: '调用频率过高或余额不足，请稍后重试',
    PARATERA_QUOTA_EXHAUSTED: '账户余额或调用额度不足',
    PARATERA_TIMEOUT: '模型响应超时，可重试或切换快速模式',
    PARATERA_SERVER_ERROR: '并行智算云服务暂时不可用，请稍后重试',
    PARATERA_RESPONSE_INVALID: '模型响应结构异常，请重试或更换模型',
    PARATERA_EMPTY_RESULT: '模型没有返回公式内容',
    FORMULA_JSON_INVALID: '模型返回的公式 JSON 无法解析',
    FORMULA_LATEX_INVALID: '识别结果不是有效 LaTeX',
    FORMULA_RENDER_FAILED: '识别结果无法生成公式预览',
    STALE_REQUEST: '已忽略不属于当前图片的旧响应',
  }
  return messages[code] ?? fallback
}

export async function testParateraConnection(apiKey: string, model: ParateraModel): Promise<{ ok: true; model: ParateraModel; message: string }> {
  const response = await fetch('/api/provider/paratera/test', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Paratera-Api-Key': apiKey,
    },
    body: JSON.stringify({ model }),
  })
  const payload = await response.json() as { ok: boolean; code?: string; message: string; model?: ParateraModel }
  if (!response.ok || !payload.ok) {
    const code = payload.code ?? 'PARATERA_SERVER_ERROR'
    throw Object.assign(new Error(apiErrorMessage(code, payload.message || 'API 连接失败')), { code })
  }
  return { ok: true, model: payload.model ?? model, message: payload.message }
}
