import type { FormulaApiError, FormulaRecognitionResponse, RecognitionMode, RecognitionStage } from './types'
import { apiErrorMessage, type ParateraModel } from '../paratera'

export type RecognitionClientTaskIdentity = {
  imageAssetId: string
  imageSha256: string
  recognitionJobId: string
  requestId: string
}

export function responseMatchesTask(
  response: FormulaRecognitionResponse,
  task: RecognitionClientTaskIdentity,
): boolean {
  return response.imageAssetId === task.imageAssetId
    && response.imageSha256 === task.imageSha256
    && response.recognitionJobId === task.recognitionJobId
    && response.requestId === task.requestId
}

export async function recognizeFormulaFile(input: {
  file: File
  mode: RecognitionMode
  preserveEquationNumber: boolean
  preferredModel?: string
  apiKey: string
  primaryModel: ParateraModel
  secondaryModel: ParateraModel
  judgeModel: ParateraModel
  forceRefresh?: boolean
  imageAssetId: string
  imageSha256: string
  recognitionJobId: string
  requestId: string
  signal?: AbortSignal
  onStage?: (stage: RecognitionStage) => void
}): Promise<FormulaRecognitionResponse> {
  const form = new FormData()
  form.set('image', input.file)
  form.set('mode', input.mode)
  form.set('preserveEquationNumber', String(input.preserveEquationNumber))
  form.set('force_refresh', String(Boolean(input.forceRefresh)))
  form.set('imageAssetId', input.imageAssetId)
  form.set('imageSha256', input.imageSha256)
  form.set('recognitionJobId', input.recognitionJobId)
  form.set('requestId', input.requestId)
  form.set('primaryModel', input.primaryModel)
  form.set('secondaryModel', input.secondaryModel)
  form.set('judgeModel', input.judgeModel)

  input.onStage?.('uploading_image')
  const responsePromise = fetch('/api/formulas/recognize', {
    method: 'POST',
    headers: { 'X-Paratera-Api-Key': input.apiKey },
    body: form,
    signal: input.signal,
  })
  input.onStage?.(input.mode === 'fast' ? 'calling_primary_model' : 'calling_secondary_model')
  const response = await responsePromise
  const payload = await response.json() as FormulaRecognitionResponse | FormulaApiError
  if (!response.ok || 'error' in payload) {
    const apiError = 'error' in payload ? payload.error : { code: 'MODEL_SERVER_ERROR', message: '识别服务返回了无效响应', retryable: true }
    throw Object.assign(new Error(apiErrorMessage(apiError.code, apiError.message)), { code: apiError.code, retryable: apiError.retryable })
  }
  input.onStage?.('generating_word_formula')
  return payload
}
