#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

type Sample = { image: string; latex: string; equationNumber?: string | null; category?: string; highRiskTokens?: string[] }
type Run = { model: string; sample: string; exact: number; charAccuracy: number; subscriptAccuracy: number; summationLimitAccuracy: number; equationNumberAccuracy: number; highRiskAccuracy: number; renderSuccess: number; latencyMs: number; cost: number | null; error: string | null }

const ALL_MODELS = ['AWS-GPT-5.4', 'AWS-GPT-5.5', 'AWS-GPT-5.6-Luna', 'AWS-GPT-5.6-Sol', 'AWS-GPT-5.6-Terra', 'AWS-Claude-Fable-5', 'AWS-Claude-Haiku-4.5', 'AWS-Claude-Opus-4.6', 'AWS-Claude-Opus-4.7', 'AWS-Claude-Opus-4.8', 'AWS-Claude-Opus-5', 'AWS-Claude-Sonnet-4.6', 'AWS-Claude-Sonnet-5']

function args() {
  const values = new Map<string, string>()
  for (let index = 2; index < process.argv.length; index += 2) values.set(process.argv[index], process.argv[index + 1])
  if (process.argv.includes('--help')) {
    console.log('Usage: npm run benchmark:models -- --models all|alias,alias --dataset manifest.json --limit 30 --mode fast --concurrency 2 --output benchmark-results')
    process.exit(0)
  }
  return {
    models: (values.get('--models') === 'all' ? ALL_MODELS : (values.get('--models') || '').split(',').filter(Boolean)),
    dataset: values.get('--dataset') || '', limit: Number(values.get('--limit') || 30),
    mode: values.get('--mode') || 'fast', concurrency: Math.max(1, Number(values.get('--concurrency') || 2)),
    output: values.get('--output') || 'benchmark-results',
  }
}

function normalize(value: string) { return value.trim().replace(/^\$\$|\$\$$/g, '').replace(/^\\\[|\\\]$/g, '').replace(/\\left|\\right/g, '').replace(/\s+/g, '') }
function levenshtein(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0]; row[0] = i
    for (let j = 1; j <= b.length; j += 1) { const old = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1)); previous = old }
  }
  return row[b.length]
}
function accuracy(actual: string, expected: string) { const size = Math.max(actual.length, expected.length, 1); return 1 - levenshtein(actual, expected) / size }
function tokens(value: string, pattern: RegExp) { return value.match(pattern)?.sort().join('|') || '' }
function average(values: number[]) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0 }
function percentile(values: number[], p: number) { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] || 0 }

async function recognize(model: string, sample: Sample, datasetDirectory: string, mode: string): Promise<Run> {
  const imagePath = resolve(datasetDirectory, sample.image)
  const bytes = await readFile(imagePath)
  const mimeType = imagePath.endsWith('.jpg') || imagePath.endsWith('.jpeg') ? 'image/jpeg' : imagePath.endsWith('.webp') ? 'image/webp' : 'image/png'
  const hash = createHash('sha256').update(bytes).digest('hex')
  const form = new FormData()
  form.set('image', new File([bytes], basename(imagePath), { type: mimeType }))
  form.set('mode', mode); form.set('primaryModel', model); form.set('secondaryModel', 'AWS-Claude-Opus-5'); form.set('judgeModel', 'AWS-GPT-5.6-Terra'); form.set('preserveEquationNumber', 'true'); form.set('force_refresh', 'true')
  form.set('imageAssetId', `bench_img_${randomUUID()}`); form.set('imageSha256', hash); form.set('recognitionJobId', `bench_job_${randomUUID()}`); form.set('requestId', `bench_req_${randomUUID()}`)
  const started = performance.now()
  try {
    const apiKey = process.env.PARATERA_BENCHMARK_API_KEY
    if (!apiKey) throw new Error('PARATERA_BENCHMARK_API_KEY is required and must not be committed or logged')
    const response = await fetch(process.env.FORMULA_BENCHMARK_API_URL || 'http://127.0.0.1:5173/api/formulas/recognize', { method: 'POST', headers: { 'X-Paratera-Api-Key': apiKey }, body: form })
    const body = await response.json() as any
    if (!response.ok || body.error) throw new Error(`${body.error?.code || response.status}: ${body.error?.message || 'request failed'}`)
    const actual = normalize(body.final.latexBody); const expected = normalize(sample.latex)
    const actualSubscripts = tokens(actual, /_[{]?[A-Za-z0-9=+\-]+[}]?/g); const expectedSubscripts = tokens(expected, /_[{]?[A-Za-z0-9=+\-]+[}]?/g)
    const actualSums = tokens(actual, /\\sum_[^{\s]*(?:\{[^}]+\})?\^[^{\s]*(?:\{[^}]+\})?/g); const expectedSums = tokens(expected, /\\sum_[^{\s]*(?:\{[^}]+\})?\^[^{\s]*(?:\{[^}]+\})?/g)
    const risk = sample.highRiskTokens || []
    return { model, sample: sample.image, exact: actual === expected ? 1 : 0, charAccuracy: accuracy(actual, expected), subscriptAccuracy: actualSubscripts === expectedSubscripts ? 1 : 0, summationLimitAccuracy: actualSums === expectedSums ? 1 : 0, equationNumberAccuracy: (body.final.equationNumber || null) === (sample.equationNumber || null) ? 1 : 0, highRiskAccuracy: risk.every((token) => actual.includes(normalize(token))) ? 1 : 0, renderSuccess: body.final.mathml?.includes('<math') ? 1 : 0, latencyMs: Math.round(performance.now() - started), cost: typeof body.cost === 'number' ? body.cost : null, error: null }
  } catch (error) {
    return { model, sample: sample.image, exact: 0, charAccuracy: 0, subscriptAccuracy: 0, summationLimitAccuracy: 0, equationNumberAccuracy: 0, highRiskAccuracy: 0, renderSuccess: 0, latencyMs: Math.round(performance.now() - started), cost: null, error: error instanceof Error ? error.message : String(error) }
  }
}

async function pool<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []; let cursor = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => { while (cursor < items.length) { const current = cursor; cursor += 1; results[current] = await worker(items[current]) } }))
  return results
}

async function main() {
  const options = args()
  if (!options.dataset || !options.models.length) throw new Error('--dataset and --models are required. Use --help for usage.')
  const manifestPath = resolve(options.dataset); const samples = (JSON.parse(await readFile(manifestPath, 'utf8')) as Sample[]).slice(0, options.limit)
  const work = options.models.flatMap((model) => samples.map((sample) => ({ model, sample })))
  const runs = await pool(work, options.concurrency, ({ model, sample }) => recognize(model, sample, dirname(manifestPath), options.mode))
  const summaries = options.models.map((model) => { const values = runs.filter((run) => run.model === model); const ok = values.filter((run) => !run.error); return { model, samples: values.length, successfulCalls: ok.length, normalizedLatexExactMatch: average(ok.map((run) => run.exact)), structureExactMatch: average(ok.map((run) => run.exact)), characterAccuracy: average(ok.map((run) => run.charAccuracy)), subscriptAccuracy: average(ok.map((run) => run.subscriptAccuracy)), summationLimitAccuracy: average(ok.map((run) => run.summationLimitAccuracy)), equationNumberAccuracy: average(ok.map((run) => run.equationNumberAccuracy)), highRiskCharacterAccuracy: average(ok.map((run) => run.highRiskAccuracy)), renderSuccessRate: average(ok.map((run) => run.renderSuccess)), averageLatencyMs: average(ok.map((run) => run.latencyMs)), p95LatencyMs: percentile(ok.map((run) => run.latencyMs), .95), averageApiCost: ok.some((run) => run.cost !== null) ? average(ok.flatMap((run) => run.cost === null ? [] : [run.cost])) : null, repeatConsistency: null } })
  const output = resolve(options.output); const jsonPath = output.endsWith('.json') ? output : `${output}.json`; const csvPath = output.endsWith('.json') ? output.replace(/\.json$/, '.csv') : `${output}.csv`; const recommendationPath = join(dirname(jsonPath), 'MODEL_RECOMMENDATION.md')
  await writeFile(jsonPath, JSON.stringify({ testedAt: new Date().toISOString(), options, datasetSize: samples.length, summaries, runs }, null, 2))
  const headers = Object.keys(summaries[0] || { model: '' }); await writeFile(csvPath, [headers.join(','), ...summaries.map((row) => headers.map((key) => JSON.stringify((row as any)[key])).join(','))].join('\n'))
  const ranked = [...summaries].filter((row) => row.successfulCalls).sort((a, b) => b.normalizedLatexExactMatch - a.normalizedLatexExactMatch || a.averageLatencyMs - b.averageLatencyMs)
  await writeFile(recommendationPath, `# Formula model benchmark recommendation\n\n- Actual test date: ${new Date().toISOString()}\n- Dataset size: ${samples.length}\n- Mode: ${options.mode}\n\n## Results\n\n${summaries.map((row) => `- ${row.model}: exact ${(row.normalizedLatexExactMatch * 100).toFixed(2)}%, average latency ${row.averageLatencyMs.toFixed(0)} ms, successful ${row.successfulCalls}/${row.samples}`).join('\n')}\n\n## Routing recommendation\n\n${ranked.length ? `This run ranks ${ranked[0].model} first on the measured dataset. Choose primary, secondary, judge and fast routes only after reviewing complementary error patterns and cost.` : 'No model completed successfully; no routing recommendation can be made.'}\n\n## Untested limitations\n\nCost and repeat consistency remain null unless the gateway returns cost data and the dataset contains repeated calls. Results do not generalize beyond this dated dataset.\n`)
  console.log(`Wrote ${jsonPath}, ${csvPath}, and ${recommendationPath}`)
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 })
