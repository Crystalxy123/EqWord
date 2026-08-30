import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { FORMULA_MODEL_ALIASES, getFormulaModel, getFormulaRoutingConfig } from '../../config/formula-models.ts'
import { buildFinalFormulaResult } from '../../src/formula/outputs.ts'
import { compareFormulaTranscriptions } from '../../src/formula/normalize.ts'
import type { FormulaConsensus, FormulaRecognitionResponse, ModelFormulaCandidate, RecognitionMode, RecognitionStage } from '../../src/formula/types.ts'
import { ConfigurableFormulaVisionAdapter, type FormulaVisionModelAdapter } from './adapters.ts'
import { FormulaRecognitionError } from './errors.ts'

export const FORMULA_PROMPT_VERSION = 'formula-transcription-v1.3.0'
export const FORMULA_PREPROCESSING_VERSION = 'whole-image-original-v1.0.0'

export type RecognitionRequest = {
  image: Uint8Array
  mimeType: string
  mode: RecognitionMode
  preserveEquationNumber: boolean
  apiKey: string
  primaryModel?: string
  secondaryModel?: string
  judgeModel?: string
  preferredModel?: string
  forceRefresh?: boolean
  imageAssetId: string
  imageSha256: string
  recognitionJobId: string
  requestId: string
  onStage?: (stage: RecognitionStage) => void
}

type CacheValue = Omit<FormulaRecognitionResponse, 'recognitionJobId' | 'imageAssetId' | 'requestId' | 'cacheHit'>

const responseCache = new Map<string, CacheValue>()

function promptPath(name: string): string {
  return fileURLToPath(new URL(`../../prompts/${name}`, import.meta.url))
}

async function loadPrompts(): Promise<{ transcription: string; adjudication: string; verification: string }> {
  const [transcription, adjudication, verification] = await Promise.all([
    readFile(promptPath('formula-transcription-system.txt'), 'utf8'),
    readFile(promptPath('formula-adjudication-system.txt'), 'utf8'),
    readFile(promptPath('formula-visual-verification-system.txt'), 'utf8'),
  ])
  return { transcription, adjudication, verification }
}

function escapeSvg(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function renderCandidateSvg(candidate: ModelFormulaCandidate): Uint8Array {
  const label = `${candidate.latexBody}${candidate.trailingPunctuation ?? ''}${candidate.equationNumber ? ` ${candidate.equationNumber}` : ''}`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="420"><rect width="100%" height="100%" fill="white"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="black" font-family="STIX Two Math, Times New Roman, serif" font-size="34">${escapeSvg(label)}</text></svg>`
  return new TextEncoder().encode(svg)
}

function assertImage(input: RecognitionRequest): void {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(input.mimeType)) throw new FormulaRecognitionError('IMAGE_INVALID', '仅支持 PNG、JPEG 和 WebP 图片')
  if (input.image.byteLength === 0) throw new FormulaRecognitionError('IMAGE_DECODE_FAILED', '图片内容为空或无法解码')
  if (input.image.byteLength > 20 * 1024 * 1024) throw new FormulaRecognitionError('IMAGE_TOO_LARGE', '图片超过 20 MB 限制')
  const signatures: Record<string, boolean> = {
    'image/png': input.image[0] === 0x89 && input.image[1] === 0x50 && input.image[2] === 0x4e && input.image[3] === 0x47,
    'image/jpeg': input.image[0] === 0xff && input.image[1] === 0xd8,
    'image/webp': Buffer.from(input.image.subarray(0, 4)).toString('ascii') === 'RIFF' && Buffer.from(input.image.subarray(8, 12)).toString('ascii') === 'WEBP',
  }
  if (!signatures[input.mimeType]) throw new FormulaRecognitionError('IMAGE_DECODE_FAILED', '图片内容与声明格式不一致')
  const actualHash = createHash('sha256').update(input.image).digest('hex')
  if (actualHash !== input.imageSha256) throw new FormulaRecognitionError('IMAGE_INVALID', '图片内容哈希与任务标识不一致')
}

function modelOrError(alias: string) {
  if (!FORMULA_MODEL_ALIASES.some((model) => model === alias)) throw new FormulaRecognitionError('PARATERA_MODEL_NOT_ALLOWED', '该模型不在 EqWord 允许列表中')
  const model = getFormulaModel(alias)
  if (!model) throw new FormulaRecognitionError('PARATERA_MODEL_NOT_FOUND', '模型名称不存在，请检查模型选择')
  if (!model.supportsImage) throw new FormulaRecognitionError('PARATERA_MODEL_NO_VISION', '该模型当前无法处理公式图片，请更换视觉模型')
  return model
}

function cacheKey(input: RecognitionRequest, aliases: string[]): string {
  return createHash('sha256').update([
    input.imageSha256, input.mode, ...aliases, FORMULA_PROMPT_VERSION, FORMULA_PREPROCESSING_VERSION,
  ].join('|')).digest('hex')
}

function currentIdentity(input: RecognitionRequest, cached: CacheValue, cacheHit: boolean): FormulaRecognitionResponse {
  return { ...structuredClone(cached), recognitionJobId: input.recognitionJobId, imageAssetId: input.imageAssetId, requestId: input.requestId, cacheHit }
}

function candidateWarnings(candidate: ModelFormulaCandidate): string[] {
  const warnings: string[] = []
  if (!candidate.isComplete) warnings.push('图片中的公式可能不完整')
  if (candidate.uncertainTokens.length) warnings.push(`仍有 ${candidate.uncertainTokens.length} 个未解决字符`)
  return warnings
}

export class FormulaRecognitionService {
  constructor(private readonly adapter: FormulaVisionModelAdapter = new ConfigurableFormulaVisionAdapter()) {}

  async recognize(input: RecognitionRequest): Promise<FormulaRecognitionResponse> {
    const startedAt = performance.now()
    input.onStage?.('validating_image')
    assertImage(input)
    if (!input.apiKey?.trim()) throw new FormulaRecognitionError('PARATERA_KEY_MISSING', '请先配置并行智算云 API Key')
    const routing = getFormulaRoutingConfig()
    const aliases = input.mode === 'fast'
      ? [input.primaryModel || input.preferredModel || routing.fastModel]
      : [input.primaryModel || input.preferredModel || routing.primaryModel, input.secondaryModel || routing.secondaryModel, input.judgeModel || routing.judgeModel]
    const key = cacheKey(input, aliases)
    if (!input.forceRefresh) {
      const cached = responseCache.get(key)
      if (cached) return currentIdentity(input, cached, true)
    }

    const prompts = await loadPrompts()
    const primaryModel = modelOrError(aliases[0])
    input.onStage?.('calling_primary_model')

    if (input.mode === 'fast') {
      const primary = await this.adapter.recognize({ image: input.image, mimeType: input.mimeType, model: primaryModel, systemPrompt: prompts.transcription, promptVersion: FORMULA_PROMPT_VERSION, requestId: input.requestId, apiKey: input.apiKey })
      input.onStage?.('generating_word_formula')
      const final = buildFinalFormulaResult(primary.latexBody, input.preserveEquationNumber ? primary.equationNumber : null, primary.trailingPunctuation)
      const consensus: FormulaConsensus = {
        status: 'single_model', primaryModel: primary.modelAlias, secondaryModel: null, judgeModel: null,
        primaryResult: primary, secondaryResult: null, differences: [], adjudicationReason: null,
        unresolvedUncertainties: primary.uncertainTokens, visualVerification: 'not_run',
      }
      const value: CacheValue = {
        imageSha256: input.imageSha256, status: 'ready', recognitionMode: input.mode,
        promptVersion: FORMULA_PROMPT_VERSION, preprocessingVersion: FORMULA_PREPROCESSING_VERSION,
        final, result: { latexBody: final.latexBody, equationNumber: final.equationNumber, trailingPunctuation: final.trailingPunctuation, warnings: candidateWarnings(primary) },
        models: { primary: primaryModel.alias, secondary: null, judge: null }, consensus, warnings: candidateWarnings(primary),
        timing: { primaryMs: primary.latencyMs, secondaryMs: 0, judgeMs: 0, totalMs: Math.round(performance.now() - startedAt) },
      }
      responseCache.set(key, value)
      input.onStage?.('ready')
      return currentIdentity(input, value, false)
    }

    const secondaryModel = modelOrError(aliases[1])
    input.onStage?.('calling_secondary_model')
    const [primary, secondary] = await Promise.all([
      this.adapter.recognize({ image: input.image, mimeType: input.mimeType, model: primaryModel, systemPrompt: prompts.transcription, promptVersion: FORMULA_PROMPT_VERSION, requestId: `${input.requestId}:primary`, apiKey: input.apiKey }),
      this.adapter.recognize({ image: input.image, mimeType: input.mimeType, model: secondaryModel, systemPrompt: prompts.transcription, promptVersion: FORMULA_PROMPT_VERSION, requestId: `${input.requestId}:secondary`, apiKey: input.apiKey }),
    ])
    input.onStage?.('comparing_results')
    const comparison = compareFormulaTranscriptions(primary, secondary)
    let selected: ModelFormulaCandidate = primary
    let judgeModel: string | null = null
    let judgeMs = 0
    let status: FormulaConsensus['status'] = 'agreed'
    let differences = comparison.differences
    let adjudicationReason: string | null = null
    let unresolved = [...primary.uncertainTokens, ...secondary.uncertainTokens]

    if (!comparison.equivalent) {
      input.onStage?.('adjudicating_differences')
      const judge = modelOrError(aliases[2])
      const adjudicated = await this.adapter.adjudicate({
        image: input.image, mimeType: input.mimeType, model: judge, systemPrompt: prompts.adjudication,
        requestId: `${input.requestId}:judge`, promptVersion: FORMULA_PROMPT_VERSION, candidateA: primary, candidateB: secondary, apiKey: input.apiKey,
      })
      selected = { ...adjudicated, modelAlias: adjudicated.modelAlias, latencyMs: adjudicated.latencyMs, uncertainTokens: adjudicated.unresolvedUncertainties }
      judgeModel = adjudicated.modelAlias
      judgeMs = adjudicated.latencyMs
      differences = adjudicated.resolvedDifferences.length ? adjudicated.resolvedDifferences : differences
      adjudicationReason = adjudicated.reason
      unresolved = adjudicated.unresolvedUncertainties
      status = unresolved.length ? 'unresolved' : 'adjudicated'
    }

    const visualVerification: FormulaConsensus['visualVerification'] = 'not_run'
    const warnings = candidateWarnings(selected)
    input.onStage?.('generating_word_formula')
    const final = buildFinalFormulaResult(selected.latexBody, input.preserveEquationNumber ? selected.equationNumber : null, selected.trailingPunctuation)
    const consensus: FormulaConsensus = {
      status, primaryModel: primary.modelAlias, secondaryModel: secondary.modelAlias, judgeModel,
      primaryResult: primary, secondaryResult: secondary, differences, adjudicationReason,
      unresolvedUncertainties: unresolved, visualVerification,
    }
    const value: CacheValue = {
      imageSha256: input.imageSha256, status: 'ready', recognitionMode: input.mode,
      promptVersion: FORMULA_PROMPT_VERSION, preprocessingVersion: FORMULA_PREPROCESSING_VERSION,
      final, result: { latexBody: final.latexBody, equationNumber: final.equationNumber, trailingPunctuation: final.trailingPunctuation, warnings },
      models: { primary: primaryModel.alias, secondary: secondaryModel.alias, judge: aliases[2] }, consensus, warnings,
      timing: { primaryMs: primary.latencyMs, secondaryMs: secondary.latencyMs, judgeMs, totalMs: Math.round(performance.now() - startedAt) },
    }
    responseCache.set(key, value)
    input.onStage?.('ready')
    return currentIdentity(input, value, false)
  }
}

export function clearFormulaRecognitionCache(): void {
  responseCache.clear()
}
