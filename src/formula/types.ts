export type RecognitionMode = 'fast' | 'accurate' | 'custom'

export type RecognitionStage =
  | 'waiting_api_config'
  | 'validating_image'
  | 'uploading_image'
  | 'calling_primary_model'
  | 'calling_secondary_model'
  | 'comparing_results'
  | 'adjudicating_differences'
  | 'visual_verification'
  | 'generating_word_formula'
  | 'ready'
  | 'failed'

export type FormulaErrorCode =
  | 'IMAGE_INVALID'
  | 'IMAGE_DECODE_FAILED'
  | 'IMAGE_TOO_LARGE'
  | 'MODEL_NOT_CONFIGURED'
  | 'MODEL_DOES_NOT_SUPPORT_VISION'
  | 'MODEL_AUTH_FAILED'
  | 'MODEL_RATE_LIMITED'
  | 'MODEL_TIMEOUT'
  | 'MODEL_SERVER_ERROR'
  | 'MODEL_INVALID_JSON'
  | 'MODEL_EMPTY_RESULT'
  | 'MODEL_RESULTS_DISAGREE'
  | 'LATEX_PARSE_FAILED'
  | 'LATEX_RENDER_FAILED'
  | 'OMML_CONVERSION_FAILED'
  | 'STALE_JOB_RESPONSE'
  | 'PARATERA_KEY_MISSING'
  | 'PARATERA_BASE_URL_NOT_CONFIGURED'
  | 'PARATERA_AUTH_FAILED'
  | 'PARATERA_PERMISSION_DENIED'
  | 'PARATERA_MODEL_NOT_FOUND'
  | 'PARATERA_MODEL_NOT_ALLOWED'
  | 'PARATERA_MODEL_NO_VISION'
  | 'PARATERA_RATE_LIMITED'
  | 'PARATERA_QUOTA_EXHAUSTED'
  | 'PARATERA_TIMEOUT'
  | 'PARATERA_SERVER_ERROR'
  | 'PARATERA_RESPONSE_INVALID'
  | 'PARATERA_EMPTY_RESULT'
  | 'FORMULA_JSON_INVALID'
  | 'FORMULA_LATEX_INVALID'
  | 'FORMULA_RENDER_FAILED'
  | 'STALE_REQUEST'

export type UncertainToken = {
  observed: string
  alternatives: string[]
  reason: string
}

export type FormulaTranscription = {
  latexBody: string
  equationNumber: string | null
  trailingPunctuation: string | null
  isComplete: boolean
  uncertainTokens: UncertainToken[]
}

export type ModelFormulaCandidate = FormulaTranscription & {
  modelAlias: string
  latencyMs: number
}

export type FormulaDifference = {
  candidateA: string
  candidateB: string
  selected?: string
  reason?: string
}

export type FinalFormulaResult = {
  latexBody: string
  equationNumber: string | null
  trailingPunctuation: string | null
  latexDisplay: string
  unicodeMath: string
  mathml: string
  omml: string
  editedByUser: boolean
}

export type FormulaConsensus = {
  status: 'agreed' | 'adjudicated' | 'unresolved' | 'single_model'
  primaryModel: string
  secondaryModel: string | null
  judgeModel: string | null
  primaryResult: ModelFormulaCandidate
  secondaryResult: ModelFormulaCandidate | null
  differences: FormulaDifference[]
  adjudicationReason: string | null
  unresolvedUncertainties: UncertainToken[]
  visualVerification: 'not_run' | 'passed' | 'failed'
}

export type FormulaRecognitionResponse = {
  recognitionJobId: string
  imageAssetId: string
  imageSha256: string
  requestId: string
  status: 'ready'
  recognitionMode: RecognitionMode
  promptVersion: string
  preprocessingVersion: string
  final: FinalFormulaResult
  result: {
    latexBody: string
    equationNumber: string | null
    trailingPunctuation: string | null
    warnings: string[]
  }
  models: {
    primary: string
    secondary: string | null
    judge: string | null
  }
  consensus: FormulaConsensus
  warnings: string[]
  timing: {
    primaryMs: number
    secondaryMs: number
    judgeMs: number
    totalMs: number
  }
  cacheHit: boolean
}

export type FormulaApiError = {
  error: {
    code: FormulaErrorCode
    message: string
    requestId?: string
    retryable: boolean
  }
}
