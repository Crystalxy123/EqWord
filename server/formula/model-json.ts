import type { FormulaDifference, FormulaTranscription, UncertainToken } from '../../src/formula/types.ts'
import { FormulaRecognitionError } from './errors.ts'

export type AdjudicationResult = FormulaTranscription & {
  resolvedDifferences: FormulaDifference[]
  unresolvedUncertainties: UncertainToken[]
  reason: string | null
}

export function stripJsonCodeFence(value: string): string {
  const trimmed = value.trim()
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
  return (match?.[1] ?? trimmed).trim()
}

function stringOrNull(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw new FormulaRecognitionError('FORMULA_JSON_INVALID', `${field} 必须是字符串或 null`)
  return value
}

function uncertainTokens(value: unknown, field = 'uncertain_tokens'): UncertainToken[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new FormulaRecognitionError('FORMULA_JSON_INVALID', `${field} 必须是数组`)
  return value.map((token) => {
    if (!token || typeof token !== 'object') throw new FormulaRecognitionError('FORMULA_JSON_INVALID', `${field} 含无效项目`)
    const record = token as Record<string, unknown>
    if (typeof record.observed !== 'string' || !Array.isArray(record.alternatives) || !record.alternatives.every((item) => typeof item === 'string') || typeof record.reason !== 'string') {
      throw new FormulaRecognitionError('FORMULA_JSON_INVALID', `${field} 项目结构无效`)
    }
    return { observed: record.observed, alternatives: record.alternatives as string[], reason: record.reason }
  })
}

function parseObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(stripJsonCodeFence(raw)) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('根节点不是对象')
    return parsed as Record<string, unknown>
  } catch (error) {
    throw new FormulaRecognitionError('FORMULA_JSON_INVALID', '模型未返回有效公式 JSON', false, error)
  }
}

export function parseTranscriptionJson(raw: string): FormulaTranscription {
  const parsed = parseObject(raw)
  if (typeof parsed.latex_body !== 'string' || parsed.latex_body.trim() === '') {
    throw new FormulaRecognitionError('PARATERA_EMPTY_RESULT', '模型没有返回公式 LaTeX')
  }
  if (typeof parsed.is_complete !== 'boolean') throw new FormulaRecognitionError('FORMULA_JSON_INVALID', 'is_complete 必须是布尔值')
  return {
    latexBody: parsed.latex_body.trim(),
    equationNumber: stringOrNull(parsed.equation_number, 'equation_number'),
    trailingPunctuation: stringOrNull(parsed.trailing_punctuation, 'trailing_punctuation'),
    isComplete: parsed.is_complete,
    uncertainTokens: uncertainTokens(parsed.uncertain_tokens),
  }
}

export function parseAdjudicationJson(raw: string): AdjudicationResult {
  const parsed = parseObject(raw)
  const base = parseTranscriptionJson(JSON.stringify({ ...parsed, is_complete: parsed.is_complete ?? true, uncertain_tokens: parsed.unresolved_uncertainties ?? [] }))
  const resolved = parsed.resolved_differences
  if (!Array.isArray(resolved)) throw new FormulaRecognitionError('FORMULA_JSON_INVALID', 'resolved_differences 必须是数组')
  const resolvedDifferences = resolved.map((difference) => {
    if (!difference || typeof difference !== 'object') throw new FormulaRecognitionError('FORMULA_JSON_INVALID', 'resolved_differences 含无效项目')
    const record = difference as Record<string, unknown>
    for (const key of ['candidate_a', 'candidate_b', 'selected', 'reason']) {
      if (typeof record[key] !== 'string') throw new FormulaRecognitionError('FORMULA_JSON_INVALID', `resolved_differences.${key} 必须是字符串`)
    }
    return { candidateA: record.candidate_a as string, candidateB: record.candidate_b as string, selected: record.selected as string, reason: record.reason as string }
  })
  return {
    ...base,
    resolvedDifferences,
    unresolvedUncertainties: uncertainTokens(parsed.unresolved_uncertainties, 'unresolved_uncertainties'),
    reason: resolvedDifferences.map((item) => item.reason).filter(Boolean).join('；') || null,
  }
}

export async function parseWithOneRepair<T>(raw: string, parser: (value: string) => T, repair: (value: string) => Promise<string>): Promise<T> {
  try {
    return parser(raw)
  } catch (error) {
    if (!(error instanceof FormulaRecognitionError) || !['FORMULA_JSON_INVALID', 'PARATERA_EMPTY_RESULT'].includes(error.code)) throw error
  }
  const repaired = await repair(raw)
  try {
    return parser(repaired)
  } catch (error) {
    throw new FormulaRecognitionError('FORMULA_JSON_INVALID', '模型 JSON 修复一次后仍无法解析', false, error)
  }
}
