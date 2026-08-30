import type { FormulaErrorCode } from '../../src/formula/types.ts'

export class FormulaRecognitionError extends Error {
  constructor(
    public readonly code: FormulaErrorCode,
    message: string,
    public readonly retryable = false,
    public readonly cause?: unknown,
  ) {
    super(message)
    this.name = 'FormulaRecognitionError'
  }
}

export function mapHttpStatusToFormulaError(status: number, message: string): FormulaRecognitionError {
  const normalized = message.toLowerCase()
  if (status === 401) return new FormulaRecognitionError('PARATERA_AUTH_FAILED', 'API Key 无效或已失效', false)
  if (status === 403) return new FormulaRecognitionError('PARATERA_PERMISSION_DENIED', '当前 API Key 无权调用该模型', false)
  if (status === 404) return new FormulaRecognitionError('PARATERA_MODEL_NOT_FOUND', '模型名称不存在，请检查模型选择', false)
  if (status === 429 && /quota|balance|credit|余额|额度/.test(normalized)) return new FormulaRecognitionError('PARATERA_QUOTA_EXHAUSTED', '账户余额或调用额度不足', false)
  if (status === 429) return new FormulaRecognitionError('PARATERA_RATE_LIMITED', '调用频率过高或余额不足，请稍后重试', true)
  if (status >= 500) return new FormulaRecognitionError('PARATERA_SERVER_ERROR', '并行智算云服务暂时不可用，请稍后重试', true)
  if (status === 400 && /vision|image|multimodal|图片|视觉/.test(normalized)) return new FormulaRecognitionError('PARATERA_MODEL_NO_VISION', '该模型当前无法处理公式图片，请更换视觉模型', false)
  return new FormulaRecognitionError('PARATERA_SERVER_ERROR', `并行智算云请求失败（HTTP ${status}）`, false)
}
