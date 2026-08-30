import type { RecognitionMode } from '../src/formula/types.ts'

export type FormulaEndpointType =
  | 'openai_responses'
  | 'openai_chat_completions'
  | 'anthropic_messages'
  | 'bedrock_converse'
  | 'unified_gateway'
  | 'unconfigured'

export type FormulaModelConfig = {
  alias: string
  providerFamily: 'gpt' | 'claude'
  actualModelId: string
  endpointType: FormulaEndpointType
  supportsImage: boolean
  supportsStructuredOutput: boolean
  enabled: boolean
  timeoutMs: number
  maxOutputTokens: number
  reasoningSetting?: string
}

export const MODEL_ALIASES = [
  'AWS-GPT-5.4', 'AWS-GPT-5.5', 'AWS-GPT-5.6-Luna', 'AWS-GPT-5.6-Sol', 'AWS-GPT-5.6-Terra',
  'AWS-Claude-Fable-5', 'AWS-Claude-Haiku-4.5', 'AWS-Claude-Opus-4.6', 'AWS-Claude-Opus-4.7',
  'AWS-Claude-Opus-4.8', 'AWS-Claude-Opus-5', 'AWS-Claude-Sonnet-4.6', 'AWS-Claude-Sonnet-5',
] as const

function envKeyForAlias(alias: string): string {
  return alias.toUpperCase().replace(/[^A-Z0-9]+/g, '_')
}

function booleanFromEnv(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback
  return value.toLowerCase() === 'true'
}

export function createFormulaModelRegistry(env: NodeJS.ProcessEnv = process.env): FormulaModelConfig[] {
  return MODEL_ALIASES.map((alias) => {
    const key = envKeyForAlias(alias)
    return {
      alias,
      providerFamily: alias.includes('Claude') ? 'claude' : 'gpt',
      actualModelId: alias,
      endpointType: 'openai_chat_completions',
      supportsImage: booleanFromEnv(env[`FORMULA_SUPPORTS_IMAGE_${key}`], true),
      supportsStructuredOutput: booleanFromEnv(env[`FORMULA_STRUCTURED_OUTPUT_${key}`], false),
      enabled: booleanFromEnv(env[`FORMULA_MODEL_ENABLED_${key}`], true),
      timeoutMs: Number(env[`FORMULA_TIMEOUT_MS_${key}`] ?? env.FORMULA_MODEL_TIMEOUT_MS ?? 120_000),
      maxOutputTokens: Number(env[`FORMULA_MAX_OUTPUT_TOKENS_${key}`] ?? 4096),
      reasoningSetting: env[`FORMULA_REASONING_${key}`],
    }
  })
}

export type FormulaRoutingConfig = {
  mode: RecognitionMode
  fastModel: string
  primaryModel: string
  secondaryModel: string
  judgeModel: string
  ultraVerifyModel: string
}

export function getFormulaRoutingConfig(env: NodeJS.ProcessEnv = process.env): FormulaRoutingConfig {
  return {
    mode: (env.FORMULA_RECOGNITION_MODE ?? 'accurate') as RecognitionMode,
    fastModel: env.FORMULA_FAST_MODEL ?? 'AWS-GPT-5.6-Sol',
    primaryModel: env.FORMULA_PRIMARY_MODEL ?? 'AWS-GPT-5.6-Sol',
    secondaryModel: env.FORMULA_SECONDARY_MODEL ?? 'AWS-Claude-Opus-5',
    judgeModel: env.FORMULA_JUDGE_MODEL ?? 'AWS-GPT-5.6-Terra',
    ultraVerifyModel: env.FORMULA_ULTRA_VERIFY_MODEL ?? 'AWS-Claude-Opus-4.8',
  }
}

export function getFormulaModel(alias: string, env: NodeJS.ProcessEnv = process.env): FormulaModelConfig | undefined {
  return createFormulaModelRegistry(env).find((model) => model.alias === alias && model.enabled)
}

export const FORMULA_MODEL_ALIASES = [...MODEL_ALIASES]
