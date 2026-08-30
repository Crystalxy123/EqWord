import { FORMULA_MODEL_ALIASES, getFormulaModel } from '../../config/formula-models.ts'
import type { RecognitionMode } from '../../src/formula/types.ts'
import { ConfigurableFormulaVisionAdapter, parateraConfigStatus } from './adapters.ts'
import { FormulaRecognitionError } from './errors.ts'
import { FormulaRecognitionService } from './service.ts'

const MODES = new Set<RecognitionMode>(['fast', 'accurate', 'custom'])

function jsonNoStore(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers)
  headers.set('Cache-Control', 'no-store')
  return Response.json(body, { ...init, headers })
}

function textField(form: FormData, ...keys: string[]): string {
  for (const key of keys) {
    const value = form.get(key)
    if (typeof value === 'string' && value.trim()) return value
  }
  throw new FormulaRecognitionError('IMAGE_INVALID', `缺少字段 ${keys[0]}`)
}

function optionalTextField(form: FormData, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = form.get(key)
    if (typeof value === 'string' && value.trim()) return value
  }
  return undefined
}

function apiKeyFrom(request: Request): string {
  const apiKey = request.headers.get('x-paratera-api-key')?.trim() ?? ''
  if (!apiKey) throw new FormulaRecognitionError('PARATERA_KEY_MISSING', '请先配置并行智算云 API Key')
  return apiKey
}

function statusFor(error: FormulaRecognitionError): number {
  if (error.code.startsWith('IMAGE_') || error.code === 'PARATERA_MODEL_NOT_ALLOWED') return 422
  if (error.code === 'PARATERA_KEY_MISSING' || error.code === 'PARATERA_AUTH_FAILED') return 401
  if (error.code === 'PARATERA_PERMISSION_DENIED') return 403
  if (error.code === 'PARATERA_MODEL_NOT_FOUND') return 404
  if (error.code === 'PARATERA_RATE_LIMITED' || error.code === 'PARATERA_QUOTA_EXHAUSTED') return 429
  if (error.code === 'PARATERA_BASE_URL_NOT_CONFIGURED') return 503
  if (error.code === 'PARATERA_TIMEOUT') return 504
  return 502
}

function safeError(error: unknown): FormulaRecognitionError {
  return error instanceof FormulaRecognitionError
    ? error
    : new FormulaRecognitionError('PARATERA_SERVER_ERROR', '识别服务发生未知错误', false, error)
}

export async function handleFormulaRecognitionRequest(request: Request, service = new FormulaRecognitionService()): Promise<Response> {
  const requestIdFromHeader = request.headers.get('x-request-id') || undefined
  try {
    const apiKey = apiKeyFrom(request)
    const form = await request.formData()
    const image = form.get('image')
    if (!(image instanceof File)) throw new FormulaRecognitionError('IMAGE_INVALID', '缺少公式图片')
    const modeValue = String(form.get('mode') || 'accurate') as RecognitionMode
    if (!MODES.has(modeValue)) throw new FormulaRecognitionError('IMAGE_INVALID', '识别模式必须为 fast、accurate 或 custom')
    const result = await service.recognize({
      image: new Uint8Array(await image.arrayBuffer()),
      mimeType: image.type,
      mode: modeValue,
      apiKey,
      preserveEquationNumber: String(form.get('preserveEquationNumber') ?? form.get('preserve_equation_number') ?? 'true') !== 'false',
      primaryModel: optionalTextField(form, 'primaryModel', 'preferred_model'),
      secondaryModel: optionalTextField(form, 'secondaryModel'),
      judgeModel: optionalTextField(form, 'judgeModel'),
      forceRefresh: String(form.get('force_refresh') ?? 'false') === 'true',
      imageAssetId: textField(form, 'imageAssetId', 'image_asset_id'),
      imageSha256: textField(form, 'imageSha256', 'image_sha256'),
      recognitionJobId: textField(form, 'recognitionJobId', 'recognition_job_id'),
      requestId: textField(form, 'requestId', 'request_id'),
    })
    return jsonNoStore(result)
  } catch (error) {
    const recognized = safeError(error)
    return jsonNoStore({ error: { code: recognized.code, message: recognized.message, requestId: requestIdFromHeader, retryable: recognized.retryable } }, { status: statusFor(recognized) })
  }
}

export type ParateraConnectionTester = Pick<ConfigurableFormulaVisionAdapter, 'testConnection'>

export function handleParateraConfigStatusRequest(env: NodeJS.ProcessEnv = process.env): Response {
  return jsonNoStore(parateraConfigStatus(env))
}

export async function handleParateraConnectionTestRequest(
  request: Request,
  adapter: ParateraConnectionTester = new ConfigurableFormulaVisionAdapter(),
): Promise<Response> {
  try {
    const apiKey = apiKeyFrom(request)
    const body = await request.json() as { model?: unknown }
    if (typeof body.model !== 'string' || !FORMULA_MODEL_ALIASES.some((model) => model === body.model)) {
      throw new FormulaRecognitionError('PARATERA_MODEL_NOT_ALLOWED', '该模型不在 EqWord 允许列表中')
    }
    const model = getFormulaModel(body.model)
    if (!model) throw new FormulaRecognitionError('PARATERA_MODEL_NOT_FOUND', '模型名称不存在，请检查模型选择')
    const message = await adapter.testConnection({ apiKey, model, requestId: `connection_${crypto.randomUUID()}` })
    return jsonNoStore({ ok: true, model: body.model, message })
  } catch (error) {
    const recognized = safeError(error)
    return jsonNoStore({ ok: false, code: recognized.code, message: recognized.message }, { status: statusFor(recognized) })
  }
}
