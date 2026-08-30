import katex from 'katex'
import type { FinalFormulaResult } from './types.ts'
import { normalizeEquationNumber } from './normalize.ts'

function escapeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;')
}

export function latexToUnicodeMath(latex: string): string {
  return latex
    .replace(/\\cdots/g, '⋯')
    .replace(/\\ldots/g, '…')
    .replace(/\\sum/g, '∑')
    .replace(/\\prod/g, '∏')
    .replace(/\\int/g, '∫')
    .replace(/\\times/g, '×')
    .replace(/\\pm/g, '±')
    .replace(/\\sqrt\{([^{}]+)\}/g, '√($1)')
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)')
    .replace(/\\mathrm\{([^{}]+)\}/g, '$1')
    .replace(/\\begin\{aligned\}|\\end\{aligned\}/g, '')
    .replace(/\\quad/g, ' ')
    .replace(/\\,/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function buildFinalFormulaResult(
  latexBody: string,
  equationNumber: string | null,
  trailingPunctuation: string | null,
  editedByUser = false,
): FinalFormulaResult {
  const normalizedNumber = normalizeEquationNumber(equationNumber)
  const punctuation = trailingPunctuation && !latexBody.trimEnd().endsWith(trailingPunctuation)
    ? trailingPunctuation
    : ''
  const bodyWithPunctuation = `${latexBody.trim()}${punctuation}`
  const tag = normalizedNumber ? ` \\tag{${normalizedNumber.slice(1, -1)}}` : ''
  const latexDisplay = `${bodyWithPunctuation}${tag}`

  let mathml: string
  try {
    const rendered = katex.renderToString(latexDisplay, { displayMode: true, throwOnError: true, output: 'mathml', strict: false })
    mathml = rendered.match(/<math[\s\S]*<\/math>/)?.[0] ?? rendered
  } catch (error) {
    throw new Error(`LATEX_RENDER_FAILED: ${error instanceof Error ? error.message : 'Unknown KaTeX error'}`)
  }

  const unicodeMath = latexToUnicodeMath(bodyWithPunctuation)
  const equationSuffix = normalizedNumber ? ` ${normalizedNumber}` : ''
  const ommlText = escapeXml(`${unicodeMath}${equationSuffix}`)
  const omml = `<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>${ommlText}</m:t></m:r></m:oMath>`

  return {
    latexBody: latexBody.trim(), equationNumber: normalizedNumber,
    trailingPunctuation: trailingPunctuation ?? null, latexDisplay,
    unicodeMath, mathml, omml, editedByUser,
  }
}
