export type FormulaModelAuditEntry = {
  at: string
  modelAlias: string
  actualModelId: string
  promptVersion: string
  imageSha256: string
  requestId: string
  latencyMs: number
  tokenUsage: number | null
  apiStatus: number | null
  parseStatus: 'response_parsed' | 'request_failed'
  errorType: string | null
}

const entries: FormulaModelAuditEntry[] = []
const MAX_ENTRIES = 500

export function recordFormulaModelCall(entry: FormulaModelAuditEntry): void {
  entries.push(Object.freeze({ ...entry }))
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES)
}

export function getFormulaModelAuditEntries(): readonly FormulaModelAuditEntry[] {
  return entries.map((entry) => ({ ...entry }))
}

export function clearFormulaModelAuditEntries(): void {
  entries.length = 0
}
