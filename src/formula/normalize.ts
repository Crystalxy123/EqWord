import type { FormulaDifference, FormulaTranscription } from './types.ts'
import katex from 'katex'

export function normalizeEquationNumber(value: string | null): string | null {
  if (!value) return null
  const trimmed = value.trim()
  const unwrapped = trimmed.replace(/^\(/, '').replace(/\)$/, '')
  return unwrapped ? `(${unwrapped})` : null
}

export function normalizeLatexNonSemantic(latex: string): string {
  return latex
    .trim()
    .replace(/^\$\$|\$\$$/g, '')
    .replace(/^\\\[|\\\]$/g, '')
    .replace(/\\left\s*/g, '')
    .replace(/\\right\s*/g, '')
    .replace(/\s+/g, '')
}

function visibleTokens(latex: string): string[] {
  return normalizeLatexNonSemantic(latex).match(/\\[a-zA-Z]+|\\.|[A-Za-z0-9]+|[^{}]/g) ?? []
}

export function formulaStructureKey(latex: string): string | null {
  try {
    return katex.renderToString(latex, { displayMode: true, throwOnError: true, output: 'mathml', strict: false })
      .replace(/<annotation[\s\S]*?<\/annotation>/g, '')
      .replace(/\s(?:display|script)style="[^"]*"/g, '')
      .replace(/\s+/g, '')
  } catch {
    return null
  }
}

export function compareFormulaTranscriptions(
  candidateA: FormulaTranscription,
  candidateB: FormulaTranscription,
): { equivalent: boolean; differences: FormulaDifference[] } {
  const normalizedA = normalizeLatexNonSemantic(candidateA.latexBody)
  const normalizedB = normalizeLatexNonSemantic(candidateB.latexBody)
  const numberA = normalizeEquationNumber(candidateA.equationNumber)
  const numberB = normalizeEquationNumber(candidateB.equationNumber)
  const punctuationEqual = (candidateA.trailingPunctuation ?? '') === (candidateB.trailingPunctuation ?? '')
  const structureA = formulaStructureKey(candidateA.latexBody)
  const structureB = formulaStructureKey(candidateB.latexBody)

  if ((normalizedA === normalizedB || (structureA !== null && structureA === structureB)) && numberA === numberB && punctuationEqual) {
    return { equivalent: true, differences: [] }
  }

  const tokensA = visibleTokens(candidateA.latexBody)
  const tokensB = visibleTokens(candidateB.latexBody)
  const differences: FormulaDifference[] = []
  const length = Math.max(tokensA.length, tokensB.length)
  for (let index = 0; index < length; index += 1) {
    if (tokensA[index] !== tokensB[index]) {
      differences.push({ candidateA: tokensA[index] ?? '∅', candidateB: tokensB[index] ?? '∅' })
    }
  }
  if (numberA !== numberB) differences.push({ candidateA: numberA ?? '∅', candidateB: numberB ?? '∅' })
  if (!punctuationEqual) differences.push({ candidateA: candidateA.trailingPunctuation ?? '∅', candidateB: candidateB.trailingPunctuation ?? '∅' })
  return { equivalent: false, differences }
}
