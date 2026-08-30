// @vitest-environment node
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FormulaModelConfig } from '../../config/formula-models'
import { responseMatchesTask } from '../../src/formula/client'
import { compareFormulaTranscriptions, formulaStructureKey, normalizeLatexNonSemantic } from '../../src/formula/normalize'
import { buildFinalFormulaResult } from '../../src/formula/outputs'
import type { ModelFormulaCandidate } from '../../src/formula/types'
import { ConfigurableFormulaVisionAdapter, type AdjudicationInput, type FormulaVisionModelAdapter, type ModelCallInput, type VisualVerificationInput } from './adapters'
import { FormulaRecognitionError } from './errors'
import { parseTranscriptionJson, parseWithOneRepair, stripJsonCodeFence } from './model-json'
import { clearFormulaRecognitionCache, FormulaRecognitionService, type RecognitionRequest } from './service'

const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z0iUAAAAASUVORK5CYII=', 'base64'))
const PNG_ALT = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'))
const BASE = String.raw`P(E_1 + E_2 + \cdots + E_N) = \sum_{n=1}^{N} P(E_n) - \sum_{n=1}^{N-1} \sum_{m=n+1}^{N} P(E_n E_m) + \cdots + (-1)^{N-1} P(E_1 E_2 \cdots E_N)`

function candidate(modelAlias: string, latexBody = BASE, uncertainTokens: ModelFormulaCandidate['uncertainTokens'] = []): ModelFormulaCandidate {
  return { modelAlias, latexBody, equationNumber: '(2.18)', trailingPunctuation: '.', isComplete: true, uncertainTokens, latencyMs: 11 }
}

class FakeAdapter implements FormulaVisionModelAdapter {
  recognizeCalls: ModelCallInput[] = []
  adjudicateCalls: AdjudicationInput[] = []
  constructor(
    private readonly primary = candidate('AWS-GPT-5.6-Sol'),
    private readonly secondary = candidate('AWS-Claude-Opus-5'),
    private readonly adjudicated = candidate('AWS-GPT-5.6-Terra'),
  ) {}
  async supportsVision(): Promise<boolean> { return true }
  async recognize(input: ModelCallInput): Promise<ModelFormulaCandidate> {
    this.recognizeCalls.push(input)
    return input.model.alias.includes('Claude') ? { ...this.secondary, modelAlias: input.model.alias } : { ...this.primary, modelAlias: input.model.alias }
  }
  async adjudicate(input: AdjudicationInput) {
    this.adjudicateCalls.push(input)
    return { ...this.adjudicated, modelAlias: input.model.alias, resolvedDifferences: [{ candidateA: 'v', candidateB: String.raw`\nu`, selected: 'v', reason: '原图字形为拉丁字母' }], unresolvedUncertainties: this.adjudicated.uncertainTokens, reason: '依据原图逐字符裁决' }
  }
  async verify(input: VisualVerificationInput) { return { ...input.finalCandidate, matches: true, reason: '原图与渲染图一致', modelAlias: input.model.alias, latencyMs: 9 } }
}

function request(image = PNG, overrides: Partial<RecognitionRequest> = {}): RecognitionRequest {
  return {
    image, mimeType: 'image/png', mode: 'accurate', preserveEquationNumber: true, apiKey: 'sk-test-only',
    imageAssetId: 'img-1', imageSha256: createHash('sha256').update(image).digest('hex'),
    recognitionJobId: 'job-1', requestId: 'req-1', ...overrides,
  }
}

const gatewayModel: FormulaModelConfig = {
  alias: 'test-model', providerFamily: 'gpt', actualModelId: 'configured-model-id', endpointType: 'openai_chat_completions',
  supportsImage: true, supportsStructuredOutput: false, enabled: true, timeoutMs: 5, maxOutputTokens: 1000,
}

beforeEach(() => {
  clearFormulaRecognitionCache()
  delete process.env.FORMULA_API_PROTOCOL
})

describe('单公式数据模型与比较', () => {
  it('单张图片只产生一个最终公式对象且没有 regions', async () => {
    const result = await new FormulaRecognitionService(new FakeAdapter()).recognize(request())
    expect(result.final.latexBody).toContain(String.raw`\sum`)
    expect('regions' in result).toBe(false)
  })

  it('响应不返回 bounding boxes', async () => {
    const result = await new FormulaRecognitionService(new FakeAdapter()).recognize(request())
    expect(JSON.stringify(result)).not.toMatch(/bbox|bounding|formula_boxes/)
  })

  it('主模型和第二模型一致时不触发裁决', async () => {
    const adapter = new FakeAdapter()
    const result = await new FormulaRecognitionService(adapter).recognize(request())
    expect(result.consensus.status).toBe('agreed')
    expect(adapter.adjudicateCalls).toHaveLength(0)
  })

  it('两模型仅有空格差异仍视为一致', () => {
    expect(compareFormulaTranscriptions(candidate('a', 'x + y'), candidate('b', 'x+y')).equivalent).toBe(true)
  })

  it('非语义规范化保留真实符号差异', () => {
    expect(normalizeLatexNonSemantic('v')).not.toBe(normalizeLatexNonSemantic(String.raw`\nu`))
    expect(normalizeLatexNonSemantic('x')).not.toBe(normalizeLatexNonSemantic(String.raw`\times`))
  })

  it('第二层 MathML 结构键可用于排版等价比较', () => {
    expect(formulaStructureKey(String.raw`x + y`)).toContain('<math')
    expect(formulaStructureKey('v')).not.toBe(formulaStructureKey(String.raw`\nu`))
  })

  it('两模型真实符号差异会被报告', () => {
    const compared = compareFormulaTranscriptions(candidate('a', 'P(A + B)'), candidate('b', String.raw`P(A \cup B)`))
    expect(compared.equivalent).toBe(false)
    expect(compared.differences.length).toBeGreaterThan(0)
  })

  it('分歧触发裁决模型且裁决收到原图和两个完整候选', async () => {
    const adapter = new FakeAdapter(candidate('a', 'v'), candidate('b', String.raw`\nu`), candidate('j', 'v'))
    const result = await new FormulaRecognitionService(adapter).recognize(request())
    expect(result.consensus.status).toBe('adjudicated')
    expect(adapter.adjudicateCalls[0].image).toEqual(PNG)
    expect(adapter.adjudicateCalls[0].candidateA.latexBody).toBe('v')
    expect(adapter.adjudicateCalls[0].candidateB.latexBody).toBe(String.raw`\nu`)
  })

  it('裁决后仍不确定时返回 unresolved', async () => {
    const uncertainty = [{ observed: 'v', alternatives: [String.raw`\nu`], reason: '字形模糊' }]
    const adapter = new FakeAdapter(candidate('a', 'v'), candidate('b', String.raw`\nu`), candidate('j', 'v', uncertainty))
    const result = await new FormulaRecognitionService(adapter).recognize(request())
    expect(result.consensus.status).toBe('unresolved')
    expect(result.consensus.unresolvedUncertainties).toEqual(uncertainty)
  })
})

describe('模型 JSON 防御性解析', () => {
  const valid = JSON.stringify({ latex_body: 'x+y', equation_number: null, trailing_punctuation: null, is_complete: true, uncertain_tokens: [] })

  it('清理 JSON code fence', () => {
    expect(stripJsonCodeFence(`\`\`\`json\n${valid}\n\`\`\``)).toBe(valid)
    expect(parseTranscriptionJson(`\`\`\`json\n${valid}\n\`\`\``).latexBody).toBe('x+y')
  })

  it('JSON repair 一次成功', async () => {
    const repair = vi.fn().mockResolvedValue(valid)
    expect((await parseWithOneRepair('{bad', parseTranscriptionJson, repair)).latexBody).toBe('x+y')
    expect(repair).toHaveBeenCalledTimes(1)
  })

  it('JSON repair 失败后返回 FORMULA_JSON_INVALID', async () => {
    await expect(parseWithOneRepair('{bad', parseTranscriptionJson, async () => '{still bad')).rejects.toMatchObject({ code: 'FORMULA_JSON_INVALID' })
  })
})

describe('模型网络错误与能力检查', () => {
  it('API 超时最多重试两次并返回 MODEL_TIMEOUT', async () => {
    const fetcher = vi.fn((_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    })) as unknown as typeof fetch
    const adapter = new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://configured.invalid/v1' }, fetcher)
    await expect(adapter.recognize({ image: PNG, mimeType: 'image/png', model: { ...gatewayModel, timeoutMs: 1 }, systemPrompt: 'prompt', requestId: 'r', apiKey: 'sk-test-only' })).rejects.toMatchObject({ code: 'PARATERA_TIMEOUT' })
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('API 429 有限重试后返回 MODEL_RATE_LIMITED', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{}', { status: 429 })) as unknown as typeof fetch
    const adapter = new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://configured.invalid/v1' }, fetcher)
    await expect(adapter.recognize({ image: PNG, mimeType: 'image/png', model: gatewayModel, systemPrompt: 'prompt', requestId: 'r', apiKey: 'sk-test-only' })).rejects.toMatchObject({ code: 'PARATERA_RATE_LIMITED' })
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('API 5xx 有限重试后返回 MODEL_SERVER_ERROR', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{}', { status: 503 })) as unknown as typeof fetch
    const adapter = new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://configured.invalid/v1' }, fetcher)
    await expect(adapter.recognize({ image: PNG, mimeType: 'image/png', model: gatewayModel, systemPrompt: 'prompt', requestId: 'r', apiKey: 'sk-test-only' })).rejects.toMatchObject({ code: 'PARATERA_SERVER_ERROR' })
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('模型不支持图片时立即失败且不发请求', async () => {
    const fetcher = vi.fn() as unknown as typeof fetch
    const adapter = new ConfigurableFormulaVisionAdapter({ PARATERA_API_BASE_URL: 'https://configured.invalid/v1' }, fetcher)
    await expect(adapter.recognize({ image: PNG, mimeType: 'image/png', model: { ...gatewayModel, supportsImage: false }, systemPrompt: 'prompt', requestId: 'r', apiKey: 'sk-test-only' })).rejects.toMatchObject({ code: 'PARATERA_MODEL_NO_VISION' })
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('任务身份、缓存与统一输出', () => {
  it('新任务会忽略身份不匹配的旧响应', async () => {
    const response = await new FormulaRecognitionService(new FakeAdapter()).recognize(request())
    expect(responseMatchesTask(response, { imageAssetId: 'img-new', imageSha256: response.imageSha256, recognitionJobId: 'job-new', requestId: 'req-new' })).toBe(false)
  })

  it('相同文件名概念下不同图片内容不会共用缓存', async () => {
    const adapter = new FakeAdapter()
    const service = new FormulaRecognitionService(adapter)
    await service.recognize(request(PNG))
    const second = await service.recognize(request(PNG_ALT, { imageAssetId: 'img-2', recognitionJobId: 'job-2', requestId: 'req-2' }))
    expect(second.cacheHit).toBe(false)
    expect(adapter.recognizeCalls).toHaveLength(4)
  })

  it('相同图片 hash 与路由配置命中缓存但刷新任务身份', async () => {
    const adapter = new FakeAdapter()
    const service = new FormulaRecognitionService(adapter)
    await service.recognize(request())
    const second = await service.recognize(request(PNG, { imageAssetId: 'img-2', recognitionJobId: 'job-2', requestId: 'req-2' }))
    expect(second.cacheHit).toBe(true)
    expect(second.imageAssetId).toBe('img-2')
    expect(adapter.recognizeCalls).toHaveLength(2)
  })

  it('用户编辑 LaTeX 后重建预览、UnicodeMath、MathML 与 OMML', () => {
    const original = buildFinalFormulaResult('x+y', '(1)', null)
    const edited = buildFinalFormulaResult(String.raw`\sum_{i=1}^{n} x_i`, original.equationNumber, '.', true)
    expect(edited.editedByUser).toBe(true)
    expect(edited.latexDisplay).toContain(String.raw`\sum`)
    expect(edited.unicodeMath).toContain('∑')
    expect(edited.mathml).toContain('<math')
    expect(edited.omml).toContain('<m:oMath')
  })

  it('API Base URL 未配置时返回真实错误且不返回演示公式', async () => {
    await expect(new FormulaRecognitionService().recognize(request(PNG, { mode: 'fast' }))).rejects.toMatchObject({ code: 'PARATERA_BASE_URL_NOT_CONFIGURED' })
    try { await new FormulaRecognitionService().recognize(request(PNG, { mode: 'fast' })) } catch (error) {
      expect(String((error as FormulaRecognitionError).message)).not.toContain('mgh')
    }
  })

  it('图片哈希不匹配时在调用模型前拒绝', async () => {
    const adapter = new FakeAdapter()
    await expect(new FormulaRecognitionService(adapter).recognize(request(PNG, { imageSha256: 'wrong' }))).rejects.toMatchObject({ code: 'IMAGE_INVALID' })
    expect(adapter.recognizeCalls).toHaveLength(0)
  })
})
