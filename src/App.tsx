import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, AlertCircle, ArrowDownToLine, ArrowRight, BadgeCheck,
  BookOpen, Braces, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight,
  CircleHelp, Clipboard, Cloud, Code2, Copy, Crop, Download, Eye, FileCheck2,
  FileText, Gauge, Highlighter, History, Image as ImageIcon,
  KeyRound, Laptop, Layers3, ListFilter, LockKeyhole, MoreHorizontal,
  PanelLeftClose, Plus, RefreshCcw, RotateCcw, ScanLine, Settings2,
  ShieldCheck, Sparkles, UploadCloud, WandSparkles, X, Zap,
} from 'lucide-react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import type { MathComponent, Paragraph } from 'docx'
import {
  MAX_FILES_PER_BATCH,
  SUPPORTED_IMAGE_MIME_TYPES,
  canDecodeImagePreview,
  dedupeRecentFiles,
  extractClipboardImages,
  isEditablePasteTarget,
  registerPasteListener,
  validateBatchSize,
  validateImageFile,
  type UploadSource,
} from './clipboard'
import { recognizeFormulaFile, responseMatchesTask } from './formula/client'
import { buildFinalFormulaResult } from './formula/outputs'
import type { FormulaConsensus, FormulaRecognitionResponse, RecognitionMode, RecognitionStage } from './formula/types'
import { ApiSettingsModal } from './components/ApiSettingsModal'
import { DEFAULT_PARATERA_CONFIG, type ApiValidationStatus, type ParateraApiConfig, type ParateraModel } from './paratera'

type DocxModule = typeof import('docx')

type View = 'home' | 'image' | 'word' | 'api'
type Risk = 'green' | 'yellow' | 'red'
type FormulaStatus = 'accepted' | 'review' | 'unprocessed' | 'skipped'

type FormulaItem = {
  id: string
  label: string
  latex: string
  unicode: string
  confidence: number
  risk: Risk
  status: FormulaStatus
  warning?: string
}

type ImageTaskStatus = 'waiting_config' | 'queued' | 'recognizing' | 'ready' | 'error'

type ImageUploadTask = {
  id: string
  file: File
  fileName: string
  previewUrl: string
  source: UploadSource
  status: ImageTaskStatus
  hash: string
  imageAssetId: string
  recognitionJobId: string
  requestId: string
  stage: RecognitionStage
  createdAt: number
  result: FormulaRecognitionResponse | null
  error?: string
  errorCode?: string
}

const WORD_DEMO_FIXTURES: FormulaItem[] = [
  {
    id: 'f-001', label: '公式 01',
    latex: String.raw`\int_0^\infty e^{-x^2}\,\mathrm{d}x = \frac{\sqrt{\pi}}{2}`,
    unicode: '∫_0^∞ e^(-x²) dx = √π/2', confidence: 98.7, risk: 'green', status: 'accepted',
  },
  {
    id: 'f-002', label: '公式 02',
    latex: String.raw`\lim_{x \to 0} \frac{\sin x}{x} = 1`,
    unicode: 'lim_(x→0) (sin x)/x = 1', confidence: 92.4, risk: 'yellow', status: 'review',
  },
  {
    id: 'f-003', label: '公式 03',
    latex: String.raw`A = \begin{pmatrix} a & b \\ c & d \end{pmatrix}`,
    unicode: 'A = (a b; c d)', confidence: 81.6, risk: 'red', status: 'review',
    warning: '矩阵边界',
  },
]

const WORD_FORMULAS: FormulaItem[] = [
  WORD_DEMO_FIXTURES[0], WORD_DEMO_FIXTURES[1],
  { ...WORD_DEMO_FIXTURES[2], id: 'f-003', label: '公式 03', confidence: 99.1, risk: 'green', status: 'accepted' },
  { id: 'f-004', label: '公式 04', latex: String.raw`F = ma`, unicode: 'F = ma', confidence: 97.8, risk: 'green', status: 'accepted' },
  { id: 'f-005', label: '公式 05', latex: String.raw`\sum_{i=1}^{n} x_i`, unicode: 'Σ_(i=1)^n x_i', confidence: 89.6, risk: 'yellow', status: 'review', warning: '1 / l' },
  { id: 'f-006', label: '公式 06', latex: String.raw`\sqrt[n]{x}`, unicode: 'ⁿ√x', confidence: 96.9, risk: 'green', status: 'accepted' },
  { id: 'f-007', label: '公式 07', latex: String.raw`\rho = \frac{m}{V}`, unicode: 'ρ = m/V', confidence: 78.2, risk: 'red', status: 'review', warning: 'ρ / p' },
  { id: 'f-008', label: '公式 08', latex: String.raw`a_i^2 + b_i^2 = c_i^2`, unicode: 'a_i² + b_i² = c_i²', confidence: 98.4, risk: 'green', status: 'accepted' },
]

const STATUS_TEXT: Record<FormulaStatus, string> = {
  accepted: '已接受', review: '待确认', unprocessed: '未处理', skipped: '已跳过',
}

function renderFormula(latex: string, displayMode = true) {
  try {
    return katex.renderToString(latex, { displayMode, throwOnError: false, strict: false, output: 'html' })
  } catch {
    return '<span class="math-error">公式语法待修正</span>'
  }
}

function Formula({ latex, block = true, className = '' }: { latex: string; block?: boolean; className?: string }) {
  return <div className={`formula-render ${className}`} dangerouslySetInnerHTML={{ __html: renderFormula(latex, block) }} />
}

function Logo({ onClick }: { onClick?: () => void }) {
  return (
    <button className="brand" onClick={onClick} aria-label="返回 EqWord 首页">
      <span className="brand-mark">E</span><span>EqWord</span>
    </button>
  )
}

function RiskDot({ risk }: { risk: Risk }) {
  return <span className={`risk-dot ${risk}`} aria-label={`${risk} risk`} />
}

function TopBar({ view, setView, apiStatus, openApiSettings }: { view: View; setView: (v: View) => void; apiStatus: ApiValidationStatus; openApiSettings: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false)
  return (
    <header className="topbar">
      <Logo onClick={() => setView('home')} />
      <nav className="main-nav" aria-label="主导航">
        <button className={view === 'image' ? 'active' : ''} onClick={() => setView('image')}>图片工作台</button>
        <button className={view === 'word' ? 'active' : ''} onClick={() => setView('word')}>Word 批量</button>
        <button className={view === 'api' ? 'active' : ''} onClick={() => setView('api')}>API</button>
      </nav>
      <div className="top-actions">
        <button className={`api-settings-trigger ${apiStatus}`} onClick={openApiSettings} data-testid="open-api-settings" aria-label={`API 设置：${apiStatus === 'validated' ? '已连接' : apiStatus === 'failed' ? '连接失败' : apiStatus === 'unverified' || apiStatus === 'validating' ? '待验证' : '未配置'}`}><i /><KeyRound size={15} /><span>API 设置</span></button>
        <button className="icon-button ghost" aria-label="帮助"><CircleHelp size={18} /></button>
        <button className="icon-button ghost" aria-label="通知"><Activity size={18} /><i className="notice-dot" /></button>
        <div className="profile-wrap">
          <button className="avatar" onClick={() => setMenuOpen((v) => !v)} aria-label="用户菜单">XY</button>
          {menuOpen && <div className="profile-menu"><strong>演示工作区</strong><span>xingyu@example.com</span><hr /><button><Settings2 size={15} />偏好设置</button></div>}
        </div>
      </div>
    </header>
  )
}

function AppRail({ view, setView }: { view: View; setView: (v: View) => void }) {
  return (
    <aside className="app-rail">
      <button className={view === 'image' ? 'active' : ''} onClick={() => setView('image')}><ImageIcon /><span>图片</span></button>
      <button className={view === 'word' ? 'active' : ''} onClick={() => setView('word')}><FileText /><span>Word</span></button>
      <button className={view === 'api' ? 'active' : ''} onClick={() => setView('api')}><Braces /><span>API</span></button>
      <div className="rail-spacer" />
      <button><History /><span>历史</span></button>
      <button><Settings2 /><span>设置</span></button>
    </aside>
  )
}

function Home({ setView }: { setView: (v: View) => void }) {
  return (
    <main className="home-shell">
      <section className="hero">
        <div className="eyebrow"><Sparkles size={14} /> 让每一个公式重新可编辑</div>
        <h1>图片公式，一键变成<br /><em>Word 原生公式</em></h1>
        <p>多引擎识别、逐字符校验、人工确认。<br />准确，不猜测，也不悄悄改写。</p>
      </section>

      <section className="entry-grid">
        <button className="entry primary" onClick={() => setView('image')}>
          <span className="entry-icon"><ImageIcon /></span>
          <span className="entry-copy"><strong>图片转公式</strong><small>上传、截图或直接粘贴</small></span>
          <ArrowRight className="entry-arrow" />
        </button>
        <button className="entry" onClick={() => setView('word')}>
          <span className="entry-icon"><FileText /></span>
          <span className="entry-copy"><strong>Word 批量替换（演示）</strong><small>保留原格式，逐条审核</small></span>
          <ArrowRight className="entry-arrow" />
        </button>
        <button className="entry" onClick={() => setView('api')}>
          <span className="entry-icon"><Braces /></span>
          <span className="entry-copy"><strong>API 控制台（演示）</strong><small>为你的工作流接入能力</small></span>
          <ArrowRight className="entry-arrow" />
        </button>
      </section>

      <section className="trustbar">
        <span><i className="mini-dot green" /> 双引擎交叉验证</span>
        <span><i className="mini-dot amber" /> 歧义字符显式标记</span>
        <span><i className="mini-dot blue" /> Word 原生可编辑</span>
      </section>

      <section className="recent-section">
        <div className="section-heading"><div><span>最近任务</span><small>继续上次的公式处理</small></div><button>查看全部 <ChevronRight size={15} /></button></div>
        <div className="recent-grid">
          <button className="recent-card" onClick={() => setView('word')}>
            <span className="file-badge word"><FileText /></span>
            <span className="recent-copy"><strong>chapter_06_热力学.docx</strong><small>28 个公式 · 3 项待确认</small></span>
            <span className="progress-ring"><b>82%</b></span>
          </button>
          <button className="recent-card" onClick={() => setView('image')}>
            <span className="file-badge image"><ImageIcon /></span>
            <span className="recent-copy"><strong>公式截图_0829.png</strong><small>3 个公式 · 已完成</small></span>
            <span className="status-pill success"><Check size={13} />已完成</span>
          </button>
        </div>
      </section>
    </main>
  )
}

function WorkspaceHeader({ title, subtitle, children }: { title: string; subtitle: string; children?: React.ReactNode }) {
  return (
    <div className="workspace-header">
      <div><h2>{title}</h2><p>{subtitle}</p></div>
      <div className="workspace-actions">{children}</div>
    </div>
  )
}

function makeFormulaMath(item: FormulaItem, docx: DocxModule): MathComponent[] {
  const { MathFraction, MathIntegral, MathRadical, MathRun, MathSubScript, MathSuperScript } = docx
  if (item.id === 'f-001') {
    return [
      new MathIntegral({
        subScript: [new MathRun('0')], superScript: [new MathRun('∞')],
        children: [new MathRun('e'), new MathSuperScript({ children: [new MathRun('−x')], superScript: [new MathRun('2')] }), new MathRun(' dx = ')],
      }),
      new MathFraction({ numerator: [new MathRadical({ children: [new MathRun('π')] })], denominator: [new MathRun('2')] }),
    ]
  }
  if (item.id === 'f-005') return [new MathRun('Σ'), new MathSubScript({ children: [new MathRun('x')], subScript: [new MathRun('i')] })]
  if (item.id === 'f-006') return [new MathRadical({ degree: [new MathRun('n')], children: [new MathRun('x')] })]
  if (item.id === 'f-007') return [new MathRun('ρ = '), new MathFraction({ numerator: [new MathRun('m')], denominator: [new MathRun('V')] })]
  if (item.id === 'f-008') return [new MathSubScript({ children: [new MathRun('a')], subScript: [new MathRun('i')] }), new MathRun('² + bᵢ² = cᵢ²')]
  return [new MathRun(item.unicode)]
}

async function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

async function downloadFormulaDocx(result: FormulaRecognitionResponse['final'], imageAssetId: string) {
  const docx = await import('docx')
  const { Document, Math: DocxMath, MathRun, Packer, Paragraph, TextRun } = docx
  if (!result.omml.includes('<m:oMath')) throw new Error('OMML_CONVERSION_FAILED: 当前结果未生成有效 OMML')
  const equationNumber = result.equationNumber ? ` ${result.equationNumber}` : ''
  const doc = new Document({
    sections: [{ children: [
      new Paragraph({ children: [new TextRun({ text: 'EqWord 可编辑公式', bold: true, size: 28 })], spacing: { after: 360 } }),
      new Paragraph({ children: [new DocxMath({ children: [new MathRun(`${result.unicodeMath}${equationNumber}`)] })] }),
      new Paragraph({ children: [new TextRun({ text: result.editedByUser ? '已根据人工编辑重新生成' : '来自当前识别结果', color: '63706C', size: 18 })], spacing: { before: 360 } }),
    ] }],
  })
  await saveBlob(await Packer.toBlob(doc), `EqWord_${imageAssetId}.docx`)
}

const STAGE_TEXT: Record<RecognitionStage, string> = {
  waiting_api_config: '等待 API 配置', validating_image: '正在验证图片', uploading_image: '正在上传图片', calling_primary_model: '正在调用主模型',
  calling_secondary_model: '正在调用第二识别模型', comparing_results: '正在比较结果',
  adjudicating_differences: '正在执行分歧裁决', visual_verification: '正在执行视觉回检',
  generating_word_formula: '正在生成 Word 公式', ready: '识别完成', failed: '识别失败',
}

function ImageWorkspace({ showToast, apiConfig, openApiSettings, onVisionValidated }: { showToast: (s: string) => void; apiConfig: ParateraApiConfig; openApiSettings: () => void; onVisionValidated: (models: ParateraModel[]) => void }) {
  const [tab, setTab] = useState<'visual' | 'latex' | 'unicode' | 'mathml' | 'omml' | 'diff'>('visual')
  const mode = apiConfig.mode
  const [preserveEquationNumber, setPreserveEquationNumber] = useState(true)
  const [forceRefresh, setForceRefresh] = useState(false)
  const [tasks, setTasks] = useState<ImageUploadTask[]>([])
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [manualLatex, setManualLatex] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const tasksRef = useRef<ImageUploadTask[]>([])
  const recentHashesRef = useRef(new Map<string, number>())
  const controllersRef = useRef(new Map<string, AbortController>())
  const activeTask = tasks.find((task) => task.id === activeTaskId) ?? tasks.at(-1) ?? null
  const finalFormulaResult = activeTask?.result?.final ?? null
  const canReadClipboard = typeof navigator.clipboard?.read === 'function'

  useEffect(() => { tasksRef.current = tasks }, [tasks])

  const updateTask = useCallback((taskId: string, patch: Partial<ImageUploadTask>) => {
    setTasks((current) => current.map((task) => task.id === taskId ? { ...task, ...patch } : task))
  }, [])

  const runRecognition = useCallback(async (task: ImageUploadTask, selectedMode = mode, refresh = forceRefresh) => {
    if (!apiConfig.apiKey || apiConfig.status !== 'validated') {
      updateTask(task.id, { status: 'waiting_config', stage: 'waiting_api_config', result: null, error: undefined, errorCode: undefined })
      openApiSettings()
      return
    }
    controllersRef.current.get(task.id)?.abort()
    const controller = new AbortController()
    controllersRef.current.set(task.id, controller)
    updateTask(task.id, { status: 'recognizing', stage: 'validating_image', result: null, error: undefined, errorCode: undefined })
    try {
      const response = await recognizeFormulaFile({
        file: task.file, mode: selectedMode, preserveEquationNumber, apiKey: apiConfig.apiKey,
        primaryModel: apiConfig.primaryModel, secondaryModel: apiConfig.secondaryModel, judgeModel: apiConfig.judgeModel,
        forceRefresh: refresh, imageAssetId: task.imageAssetId, imageSha256: task.hash,
        recognitionJobId: task.recognitionJobId, requestId: task.requestId, signal: controller.signal,
        onStage: (stage) => updateTask(task.id, { stage, status: stage === 'ready' ? 'ready' : 'recognizing' }),
      })
      if (!responseMatchesTask(response, { imageAssetId: task.imageAssetId, imageSha256: task.hash, recognitionJobId: task.recognitionJobId, requestId: task.requestId })) {
        updateTask(task.id, { status: 'error', stage: 'failed', errorCode: 'STALE_JOB_RESPONSE', error: '已忽略不属于当前图片的旧响应' })
        return
      }
      updateTask(task.id, { status: 'ready', stage: 'ready', result: response })
      const successfulModels = [response.models.primary, response.models.secondary, response.consensus.status === 'adjudicated' || response.consensus.status === 'unresolved' ? response.models.judge : null]
        .filter((model): model is ParateraModel => Boolean(model) && model!.startsWith('AWS-'))
      onVisionValidated(successfulModels)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      const typed = error as Error & { code?: string }
      updateTask(task.id, { status: 'error', stage: 'failed', result: null, errorCode: typed.code ?? 'MODEL_SERVER_ERROR', error: typed.message || '识别失败' })
    } finally {
      controllersRef.current.delete(task.id)
    }
  }, [apiConfig, forceRefresh, mode, onVisionValidated, openApiSettings, preserveEquationNumber, updateTask])

  useEffect(() => {
    if (apiConfig.apiKey && apiConfig.status === 'validated') {
      tasksRef.current.filter((task) => task.status === 'waiting_config').forEach((task) => { void runRecognition(task) })
      return
    }
    controllersRef.current.forEach((controller) => controller.abort())
    setTasks((current) => current.map((task) => task.status === 'recognizing'
      ? { ...task, status: 'waiting_config', stage: 'waiting_api_config', result: null }
      : task))
  }, [apiConfig.apiKey, apiConfig.status, runRecognition])

  const enqueueFiles = useCallback(async (files: File[], options: { source: UploadSource }) => {
    const batchValidation = validateBatchSize(files, tasksRef.current.length)
    if (!batchValidation.valid) { showToast(batchValidation.message ?? '图片无法加入队列'); return }
    const validFiles = files.filter((file) => {
      const validation = validateImageFile(file)
      if (!validation.valid) showToast(validation.message ?? '图片无法加入队列')
      return validation.valid
    })
    if (!validFiles.length) return
    const { accepted, duplicates } = await dedupeRecentFiles(validFiles, recentHashesRef.current)
    if (duplicates.length) showToast('图片已经在任务队列中')
    if (!accepted.length) return
    const queuedTasks: ImageUploadTask[] = accepted.map(({ file, hash }) => ({
      id: crypto.randomUUID(), file, hash, imageAssetId: `img_${crypto.randomUUID()}`,
      recognitionJobId: `job_${crypto.randomUUID()}`, requestId: `req_${crypto.randomUUID()}`,
      fileName: file.name || `clipboard-image-${Date.now()}.png`, previewUrl: URL.createObjectURL(file),
      source: options.source, status: 'queued', stage: 'validating_image', createdAt: Date.now(), result: null,
    }))
    setTasks((current) => [...current, ...queuedTasks])
    setActiveTaskId(queuedTasks[0].id)
    setTab('visual')
    showToast(options.source === 'clipboard' ? `已从剪贴板添加 ${queuedTasks.length} 张图片` : `已添加 ${queuedTasks.length} 张图片`)
    for (const task of queuedTasks) {
      if (!await canDecodeImagePreview(task.previewUrl)) {
        recentHashesRef.current.delete(task.hash)
        updateTask(task.id, { status: 'error', stage: 'failed', errorCode: 'IMAGE_DECODE_FAILED', error: '图片无法解码' })
      } else {
        void runRecognition(task)
      }
    }
  }, [runRecognition, showToast, updateTask])

  useEffect(() => {
    const handlePaste: EventListener = (rawEvent) => {
      const event = rawEvent as ClipboardEvent
      if (isEditablePasteTarget(event.target)) return
      const extraction = extractClipboardImages(event.clipboardData)
      if (extraction.files.length) { event.preventDefault(); void enqueueFiles(extraction.files, { source: 'clipboard' }) }
      else if (extraction.issue === 'remote-image') showToast('当前只有图片链接，请使用“复制图像”')
      else showToast('剪贴板中未检测到图片')
    }
    return registerPasteListener(window, handlePaste)
  }, [enqueueFiles, showToast])

  useEffect(() => () => {
    controllersRef.current.forEach((controller) => controller.abort())
    tasksRef.current.forEach((task) => URL.revokeObjectURL(task.previewUrl))
  }, [])

  async function readClipboardOnClick() {
    if (!navigator.clipboard?.read) { showToast('当前浏览器不支持读取按钮，请直接按 Command+V'); return }
    try {
      const clipboardItems = await navigator.clipboard.read()
      const files: File[] = []
      for (const item of clipboardItems) for (const type of item.types.filter((value) => value.startsWith('image/'))) {
        const blob = await item.getType(type)
        files.push(new File([blob], `clipboard-${Date.now()}.${type.split('/')[1] || 'img'}`, { type, lastModified: Date.now() }))
      }
      if (files.length) await enqueueFiles(files, { source: 'clipboard' }); else showToast('剪贴板中未检测到图片')
    } catch (error) {
      showToast(error instanceof DOMException && error.name === 'NotAllowedError' ? '无法读取剪贴板，请直接按 Command+V' : '剪贴板中未检测到图片')
    }
  }

  function removeTask(task: ImageUploadTask) {
    controllersRef.current.get(task.id)?.abort()
    URL.revokeObjectURL(task.previewUrl)
    recentHashesRef.current.delete(task.hash)
    setTasks((current) => current.filter((item) => item.id !== task.id))
    if (activeTaskId === task.id) setActiveTaskId(tasks.find((item) => item.id !== task.id)?.id ?? null)
  }

  function updateLatex(latexBody: string) {
    if (!activeTask?.result) return
    try {
      const final = buildFinalFormulaResult(latexBody, activeTask.result.final.equationNumber, activeTask.result.final.trailingPunctuation, true)
      updateTask(activeTask.id, { result: { ...activeTask.result, final } })
    } catch (error) {
      showToast(error instanceof Error ? error.message.replace('LATEX_RENDER_FAILED: ', '') : 'LaTeX 无法渲染')
    }
  }

  function applyManualResult() {
    if (!activeTask || !manualLatex.trim()) return
    try {
      const final = buildFinalFormulaResult(manualLatex, null, null, true)
      const candidate = { latexBody: final.latexBody, equationNumber: null, trailingPunctuation: null, isComplete: true, uncertainTokens: [], modelAlias: 'manual', latencyMs: 0 }
      const result: FormulaRecognitionResponse = {
        recognitionJobId: activeTask.recognitionJobId, imageAssetId: activeTask.imageAssetId, imageSha256: activeTask.hash, requestId: activeTask.requestId,
        status: 'ready', recognitionMode: mode, promptVersion: 'manual', preprocessingVersion: 'whole-image-original-v1.0.0', final,
        result: { latexBody: final.latexBody, equationNumber: null, trailingPunctuation: null, warnings: ['模型识别失败后由用户手工输入'] },
        models: { primary: 'manual', secondary: null, judge: null },
        consensus: { status: 'single_model', primaryModel: 'manual', secondaryModel: null, judgeModel: null, primaryResult: candidate, secondaryResult: null, differences: [], adjudicationReason: null, unresolvedUncertainties: [], visualVerification: 'not_run' },
        warnings: ['模型识别失败后由用户手工输入'], timing: { primaryMs: 0, secondaryMs: 0, judgeMs: 0, totalMs: 0 }, cacheHit: false,
      }
      updateTask(activeTask.id, { status: 'ready', stage: 'ready', result, error: undefined, errorCode: undefined })
    } catch { showToast('请输入可渲染的 LaTeX') }
  }

  async function copyText(value: string, label: string) {
    await navigator.clipboard.writeText(value)
    showToast(`${label}已复制`)
  }

  const statusText: Record<ImageTaskStatus, string> = { waiting_config: '等待 API 配置', queued: '等待识别', recognizing: '识别中', ready: activeTask?.result?.consensus.status === 'unresolved' ? '需确认' : '已完成', error: '识别失败' }
  const sourceText: Record<UploadSource, string> = { picker: '文件选择', drop: '拖拽', clipboard: '剪贴板' }

  return <div className="workspace-page image-page" data-testid="image-workspace">
    <WorkspaceHeader title="图片公式工作台" subtitle="一张输入图片 = 一条完整公式；支持 Command+V 连续添加">
      <button className="mode-select" onClick={openApiSettings} aria-label="识别模式设置"><Sparkles size={15} /><span><strong>{mode === 'fast' ? '快速' : mode === 'accurate' ? '高精度' : '自定义'}</strong><small>{mode === 'fast' ? '单模型 · 1 次调用' : '双模型 · 2–3 次调用'}</small></span><ChevronDown size={15} /></button>
      <details className="advanced-settings"><summary><Settings2 />高级设置</summary><div><label><input type="checkbox" checked={preserveEquationNumber} onChange={(event) => setPreserveEquationNumber(event.target.checked)} />保留公式编号</label><label><input type="checkbox" checked={forceRefresh} onChange={(event) => setForceRefresh(event.target.checked)} />强制重新识别</label><small>模型选择和 API Key 请在“API 设置”中管理。</small></div></details>
      {canReadClipboard && <button className="button secondary clipboard-read-button" onClick={readClipboardOnClick}><Clipboard size={15} />读取剪贴板</button>}
      <button className="button secondary" onClick={() => inputRef.current?.click()}><Plus size={16} />添加图片</button>
    </WorkspaceHeader>

    <div className="image-workbench">
      <section className="source-panel panel">
        <div className="panel-toolbar"><div className="file-identity"><span className="file-mini"><ImageIcon /></span><span><strong>{activeTask?.fileName ?? '等待添加公式图片'}</strong><small>{activeTask ? `${sourceText[activeTask.source]} · ${(activeTask.file.size / 1024).toFixed(1)} KB` : `支持 PNG、JPG、WebP · 单次最多 ${MAX_FILES_PER_BATCH} 张`}</small></span></div><div className="tool-group"><button title="向左旋转"><RotateCcw /></button><button title="用户裁剪"><Crop /></button><i /><button title="缩小">−</button><button title="放大">＋</button><button title="适应画布"><Eye /></button></div></div>
        <div className={`canvas-stage ${dragging ? 'dragging' : ''}`} onDragOver={(event) => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); void enqueueFiles(Array.from(event.dataTransfer.files), { source: 'drop' }) }}>
          {activeTask ? <div className="paper-canvas single-formula-canvas"><img src={activeTask.previewUrl} alt={activeTask.fileName} data-testid="active-image-preview" /><span className="single-formula-note"><CheckCircle2 />当前图片作为一条完整公式识别</span></div> : <div className="clipboard-empty-state" data-testid="clipboard-empty-state"><span className="paste-illustration"><Clipboard /><i>⌘V</i></span><h3>粘贴一张完整公式图片</h3><p>在 Preview、Word、PDF 或网页中复制图片，<br />然后在本页按 <kbd>⌘V</kbd></p><small>也可以拖拽图片，或点击选择文件</small><div><button className="button primary-button" onClick={() => inputRef.current?.click()}><UploadCloud />选择图片</button>{canReadClipboard && <button className="button secondary" onClick={readClipboardOnClick}><Clipboard />读取剪贴板</button>}</div><em><ShieldCheck />只读取图片，不读取或保存其他剪贴板内容</em></div>}
          <input ref={inputRef} data-testid="file-picker" type="file" multiple accept={SUPPORTED_IMAGE_MIME_TYPES.join(',')} hidden onChange={(event) => { void enqueueFiles(Array.from(event.target.files ?? []), { source: 'picker' }); event.target.value = '' }} />
        </div>
        <div className="asset-queue" data-testid="image-queue"><div className="queue-title"><span>公式队列 <b>{tasks.length}</b></span><small>每张图片独立识别</small></div><div className="queue-scroll">{tasks.length === 0 ? <span className="queue-placeholder">添加后的完整公式图片会出现在这里</span> : tasks.map((task, index) => <button key={task.id} className={`asset-card ${activeTask?.id === task.id ? 'selected' : ''}`} data-testid="image-task" data-source={task.source} data-status={task.status} onClick={() => { setActiveTaskId(task.id); setTab('visual') }}><img src={task.previewUrl} alt="" /><span><strong>公式 {String(index + 1).padStart(3, '0')}</strong><small><i className={task.status} />{statusText[task.status]} · {sourceText[task.source]}</small></span><em onClick={(event) => { event.stopPropagation(); removeTask(task) }} aria-label={`移除 ${task.fileName}`}><X /></em></button>)}</div></div>
      </section>

      <section className="result-panel panel" data-testid="recognition-result">
        {!activeTask && <div className="result-empty"><ImageIcon /><h3>等待公式图片</h3><p>添加图片后，识别结果会显示在这里。</p></div>}
        {activeTask && (activeTask.status === 'queued' || activeTask.status === 'waiting_config' || activeTask.status === 'recognizing') && <div className="result-empty recognizing-state" data-testid="recognition-stage">{activeTask.status === 'waiting_config' ? <KeyRound /> : <span className="spinner" />}<h3>{STAGE_TEXT[activeTask.stage]}</h3><p>{activeTask.status === 'waiting_config' ? '请先配置并行智算云 API Key；确认后会自动继续，无需重新粘贴图片。' : `当前图片正在按“${mode === 'fast' ? '快速' : mode === 'accurate' ? '高精度' : '自定义'}”模式识别，旧图片结果不会显示。`}</p>{activeTask.status === 'waiting_config' && <button className="button primary-button waiting-api-button" onClick={openApiSettings}><KeyRound />打开 API 设置</button>}</div>}
        {activeTask?.status === 'error' && <div className="result-empty error-state" data-testid="recognition-error"><AlertCircle /><h3>{activeTask.errorCode}</h3><p>{activeTask.error}</p><div className="error-actions"><button className="button primary-button" onClick={() => void runRecognition(activeTask, mode, true)}><RefreshCcw />重试</button><button className="button secondary" onClick={() => removeTask(activeTask)}><X />删除任务</button></div><label className="manual-entry"><span>或手工输入 LaTeX</span><textarea data-paste-scope="text" aria-label="手工输入 LaTeX" value={manualLatex} onChange={(event) => setManualLatex(event.target.value)} /><button className="button secondary" onClick={applyManualResult}>使用手工结果</button></label></div>}
        {activeTask?.status === 'ready' && finalFormulaResult && <>
          <div className="result-head"><div className="result-title"><span className={`consensus-badge ${activeTask.result?.consensus.status}`}><CheckCircle2 /></span><div><span>公式 {String(tasks.findIndex((task) => task.id === activeTask.id) + 1).padStart(3, '0')}</span><small>{consensusStatusText(activeTask.result!.consensus)}</small></div></div><button className="icon-button"><MoreHorizontal /></button></div>
          <div className="validation-summary"><span><CheckCircle2 />语法可渲染</span><span><CheckCircle2 />单公式整图输入</span>{activeTask.result!.consensus.visualVerification === 'passed' && <span><CheckCircle2 />视觉回检通过</span>}{activeTask.result!.warnings.map((warning) => <span className="warn" key={warning}><AlertCircle />{warning}</span>)}</div>
          <div className="result-tabs" role="tablist">{([['visual','可视化'],['latex','LaTeX'],['unicode','UnicodeMath'],['mathml','MathML'],['omml','OMML'],['diff','差异与候选']] as const).map(([id, label]) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>)}</div>
          <div className="editor-body">
            {tab === 'visual' && <><div className="editor-label"><span>公式预览</span><small>{finalFormulaResult.equationNumber ?? '无公式编号'}</small></div><div className="formula-preview" data-formula-editor><Formula latex={finalFormulaResult.latexDisplay} /></div><label className="latex-quick"><span>快速编辑 LaTeX</span><textarea data-paste-scope="text" aria-label="快速编辑 LaTeX" value={finalFormulaResult.latexBody} spellCheck={false} onChange={(event) => updateLatex(event.target.value)} /></label></>}
            {tab === 'latex' && <CodeEditor value={finalFormulaResult.latexBody} onChange={updateLatex} language="LaTeX" />}
            {tab === 'unicode' && <CodeEditor value={finalFormulaResult.unicodeMath} language="UnicodeMath" readOnly />}
            {tab === 'mathml' && <CodeEditor value={finalFormulaResult.mathml} language="MathML" readOnly />}
            {tab === 'omml' && <CodeEditor value={finalFormulaResult.omml} language="Office MathML" readOnly />}
            {tab === 'diff' && <DifferenceView consensus={activeTask.result!.consensus} />}
          </div>
          <div className="result-actions"><div className="action-secondary"><button onClick={() => copyText(finalFormulaResult.latexBody, 'LaTeX')}><Copy />复制 LaTeX</button><button onClick={() => copyText(finalFormulaResult.unicodeMath, 'UnicodeMath')}><Clipboard />复制到 Word</button><button onClick={async () => { try { await downloadFormulaDocx(finalFormulaResult, activeTask.imageAssetId); showToast('已生成 Word 原生公式文档') } catch (error) { showToast(error instanceof Error ? error.message : 'Word 转换失败') } }}><Download />下载 Word</button></div><div className="action-primary"><button className="review" onClick={() => showToast('已标记为待复核')}><Highlighter />标记复核</button><button className="accept" onClick={() => showToast('当前公式已接受')}><Check />接受结果</button></div></div>
        </>}
      </section>
    </div>
    <div className="save-state"><Cloud />当前为单公式模式 · 队列 {tasks.length} 条 · 结果按图片哈希与任务标识绑定</div>
  </div>
}

function CodeEditor({ value, onChange, language, readOnly = false }: { value: string; onChange?: (v: string) => void; language: string; readOnly?: boolean }) {
  return <div className="code-editor" data-paste-scope="text"><div className="code-editor-head"><span>{language}</span><small>{readOnly ? '由当前最终结果生成' : '输入后实时重建全部输出'}</small></div><div className="code-surface"><span className="line-no">1</span><textarea data-paste-scope="text" aria-label={`${language} 编辑器`} value={value} readOnly={readOnly} spellCheck={false} onChange={(event) => onChange?.(event.target.value)} /></div><div className="code-status"><span><CheckCircle2 />当前结果</span><span>{value.length} 个字符</span></div></div>
}

function consensusStatusText(consensus: FormulaConsensus): string {
  if (consensus.status === 'agreed') return '两个独立模型识别结果一致'
  if (consensus.status === 'adjudicated') return '双模型存在差异，已经第三模型裁决'
  if (consensus.status === 'unresolved') return '仍有未解决字符，需要人工确认'
  return consensus.primaryModel === 'manual' ? '用户手工输入' : '快速模式单模型结果'
}

function DifferenceView({ consensus }: { consensus: FormulaConsensus }) {
  if (!consensus.secondaryResult) return <div className="difference-view empty-diff"><p>当前模式只有一个真实模型结果，没有第二候选。</p></div>
  return <div className="difference-view"><div className="engine-card recommended"><div><span className="engine-logo">A</span><strong>{consensus.primaryModel}</strong><small>{consensus.primaryResult.latencyMs} ms</small></div><Formula latex={consensus.primaryResult.latexBody} /><p><CheckCircle2 />独立转录 A</p></div><div className="engine-card"><div><span className="engine-logo local">B</span><strong>{consensus.secondaryModel}</strong><small>{consensus.secondaryResult.latencyMs} ms</small></div><Formula latex={consensus.secondaryResult.latexBody} /><p className={consensus.differences.length ? 'warn' : ''}>{consensus.differences.length ? <><AlertCircle />{consensus.differences.length} 处实际差异</> : <><CheckCircle2 />与模型 A 一致</>}</p></div>{consensus.differences.length > 0 && <div className="diff-detail"><strong>符号级差异</strong>{consensus.differences.map((difference, index) => <div className="real-difference" key={`${difference.candidateA}-${index}`}><code>A: {difference.candidateA}　B: {difference.candidateB}</code>{difference.selected && <span>裁决：{difference.selected}</span>}{difference.reason && <p>{difference.reason}</p>}</div>)}{consensus.judgeModel && <small>裁决模型：{consensus.judgeModel}</small>}{consensus.adjudicationReason && <p>{consensus.adjudicationReason}</p>}</div>}{consensus.unresolvedUncertainties.length > 0 && <div className="ambiguity-callout"><AlertCircle /><div><strong>仍有未解决字符</strong>{consensus.unresolvedUncertainties.map((token, index) => <p key={index}>{token.observed}；候选：{token.alternatives.join('、')}；{token.reason}</p>)}</div></div>}</div>
}

async function downloadBatchDocx(items: FormulaItem[], filename: string) {
  const docx = await import('docx')
  const { Document, Math: DocxMath, Packer, Paragraph, TextRun } = docx
  const children: Paragraph[] = [
    new Paragraph({ children: [new TextRun({ text: '经典力学 · 第六章', bold: true, size: 34 })], spacing: { after: 220 } }),
    new Paragraph({ children: [new TextRun('以下公式由 EqWord 转换为 Word 原生可编辑公式。')], spacing: { after: 300 } }),
  ]
  items.filter((item) => item.status !== 'skipped').forEach((item, index) => {
    children.push(new Paragraph({ children: [new TextRun({ text: `${index + 1}. `, color: '65706D' }), new DocxMath({ children: makeFormulaMath(item, docx) })], spacing: { before: 140, after: 140 } }))
  })
  const doc = new Document({ sections: [{ children }] })
  await saveBlob(await Packer.toBlob(doc), filename.replace(/\.docx$/i, '') + '_EqWord.docx')
}

function WordWorkspace({ showToast }: { showToast: (s: string) => void }) {
  const [items, setItems] = useState(WORD_FORMULAS)
  const [selectedId, setSelectedId] = useState('f-002')
  const [filterRisk, setFilterRisk] = useState(false)
  const [fileName, setFileName] = useState('chapter_06_经典力学.docx')
  const [uploading, setUploading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const selected = items.find((item) => item.id === selectedId) ?? items[0]
  const visibleItems = filterRisk ? items.filter((item) => item.risk !== 'green') : items
  const acceptedCount = items.filter((item) => item.status === 'accepted').length

  function loadDocx(file?: File) {
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.docx')) { showToast('请选择 .docx 文件'); return }
    setFileName(file.name)
    setUploading(true)
    setTimeout(() => { setUploading(false); showToast('文档解析完成：提取到 8 个公式图片') }, 1500)
  }

  function acceptSelected() {
    setItems((all) => all.map((item) => item.id === selected.id ? { ...item, status: 'accepted' } : item))
    const index = items.findIndex((item) => item.id === selected.id)
    setSelectedId(items[(index + 1) % items.length].id)
    showToast(`${selected.label} 已接受`)
  }

  async function exportDocx() {
    setExporting(true)
    await new Promise((resolve) => setTimeout(resolve, 900))
    await downloadBatchDocx(items, fileName)
    setExporting(false)
    showToast('替换完成，已导出含原生公式的新 Word')
  }

  return <div className="workspace-page word-page">
    <WorkspaceHeader title="Word 批量替换（演示）" subtitle="静态演示页：提取文档中的公式图片，审核后替换为原生公式">
      <button className="button secondary" onClick={() => fileRef.current?.click()}><UploadCloud />更换文档</button>
      <button className="button primary-button" disabled={exporting} onClick={exportDocx}>{exporting ? <span className="spinner small" /> : <ArrowDownToLine />}{exporting ? '正在导出…' : '导出新 Word'}</button>
      <input ref={fileRef} type="file" hidden accept=".docx" onChange={(e) => loadDocx(e.target.files?.[0])} />
    </WorkspaceHeader>

    {uploading ? <div className="document-loading"><div className="doc-stack"><FileText /><i /><i /></div><h3>正在安全解析 Word 文档</h3><p>提取嵌入图片，并保留段落、表格和编号结构</p><div className="loading-bar"><i /></div></div> : <>
      <div className="document-overview">
        <div className="doc-identity"><span className="file-badge word"><FileText /></span><span><strong>{fileName}</strong><small>2.8 MB · 42 页 · 今天 21:36</small></span></div>
        <div className="doc-stats"><div><b>{items.length}</b><small>公式图片</small></div><i /><div><b className="green-text">{acceptedCount}</b><small>已通过</small></div><i /><div><b className="amber-text">{items.filter((x) => x.risk === 'yellow').length}</b><small>需确认</small></div><i /><div><b className="red-text">{items.filter((x) => x.risk === 'red').length}</b><small>高风险</small></div></div>
        <div className="doc-progress"><span><b>{Math.round(acceptedCount / items.length * 100)}%</b> 审核进度</span><div><i style={{ width: `${acceptedCount / items.length * 100}%` }} /></div></div>
      </div>

      <div className="batch-toolbar">
        <div><button className={!filterRisk ? 'active' : ''} onClick={() => setFilterRisk(false)}>全部 <span>{items.length}</span></button><button className={filterRisk ? 'active risk-only' : ''} onClick={() => setFilterRisk(true)}><AlertCircle />仅看需确认 <span>{items.filter((i) => i.risk !== 'green').length}</span></button></div>
        <div><button onClick={() => { setItems((all) => all.map((item) => item.risk === 'green' ? { ...item, status: 'accepted' } : item)); showToast('所有绿色项目已接受') }}><BadgeCheck />接受所有绿色项目</button><button onClick={() => { const csv = 'id,status,confidence,risk\n' + items.map((i) => `${i.id},${i.status},${i.confidence},${i.risk}`).join('\n'); saveBlob(new Blob([csv], { type: 'text/csv' }), 'EqWord_审核报告.csv'); showToast('审核报告已导出') }}><FileCheck2 />审核报告</button><button><ListFilter />筛选</button></div>
      </div>

      <div className="batch-layout">
        <aside className="formula-list panel">
          <div className="formula-list-head"><span>文档结构</span><button><PanelLeftClose /></button></div>
          <div className="chapter-row"><ChevronDown /><BookOpen /><span><strong>第六章 · 经典力学</strong><small>8 个公式</small></span></div>
          <div className="list-scroll">{visibleItems.map((item) => <button key={item.id} className={`list-formula ${item.id === selected.id ? 'selected' : ''}`} onClick={() => setSelectedId(item.id)}><span className={`list-status ${item.risk}`}><RiskDot risk={item.risk} /></span><span className="list-copy"><strong>{item.label}</strong><Formula latex={item.latex} /><small>{STATUS_TEXT[item.status]} · {item.confidence}%</small></span><ChevronRight /></button>)}</div>
        </aside>

        <section className="document-context panel">
          <div className="context-head"><span>原文上下文</span><div><button><ChevronLeft /></button><span>第 12 页 / 42</span><button><ChevronRight /></button></div></div>
          <div className="document-paper">
            <h3>6.2 Conservation of Mechanical Energy</h3>
            <p>Consider a particle of mass <i>m</i> moving under the influence of conservative forces. The total mechanical energy of the system remains constant throughout the motion.</p>
            <p>At any point along the trajectory, the energy may be expressed as the sum of its kinetic and potential components:</p>
            <button className="doc-formula-image"><Formula latex={selected.latex} /><span>原公式图片</span><i className={`doc-risk ${selected.risk}`}><AlertCircle /></i></button>
            <p>where <i>ν</i> denotes the velocity of the particle, <i>g</i> is the gravitational acceleration, and <i>h</i> is the height above the reference plane.</p>
            <p>The conservation principle provides a direct way to relate the particle's motion at two different positions without explicitly solving the equation of motion.</p>
          </div>
          <div className="page-minimap"><span>定位：第 12 页 · 第 3 段</span><button><ScanLine />在页面中高亮</button></div>
        </section>

        <section className="batch-review panel">
          <div className="batch-review-head"><div><RiskDot risk={selected.risk} /><span><strong>{selected.label}</strong><small>{selected.risk === 'green' ? '验证通过' : selected.risk === 'yellow' ? '待人工确认' : '高风险结构'}</small></span></div><span className={`confidence-chip ${selected.risk}`}>{selected.confidence}%</span></div>
          <div className="comparison-label"><span>原图</span><span>识别结果</span></div>
          <div className="side-by-side"><div className="original-crop"><Formula latex={selected.latex} /><small>320 × 96 px</small></div><div className="recognized-result"><Formula latex={selected.latex} /><small><CheckCircle2 />结构已解析</small></div></div>
          {selected.warning && <div className="inline-warning"><AlertCircle /><div><strong>发现易混淆字符：{selected.warning}</strong><p>点击候选可更正，系统不会自动替换。</p><div><button className="chosen">ν</button><button>v</button></div></div></div>}
          <label className="batch-latex"><span>LaTeX</span><textarea data-paste-scope="text" value={selected.latex} readOnly /></label>
          <div className="engine-agreement"><span>引擎一致性</span><div><i style={{ width: `${selected.confidence}%` }} /></div><strong>{selected.risk === 'green' ? '一致' : '局部差异'}</strong></div>
          <div className="batch-actions"><button onClick={() => showToast('已恢复原公式图片')}><RotateCcw />恢复原图</button><button onClick={() => setItems((all) => all.map((i) => i.id === selected.id ? { ...i, status: 'skipped' } : i))}>跳过</button><button className="accept" onClick={acceptSelected}><Check />接受并下一条</button></div>
        </section>
      </div>
    </>}
  </div>
}

const CURL_SAMPLE = `curl --request POST \\\n+  --url https://api.eqword.dev/v1/formula-jobs \\\n+  --header 'Authorization: Bearer eqw_live_••••••••' \\\n+  --form 'file=@formula.png' \\\n+  --form 'mode=high_accuracy'`

function ApiConsole({ showToast }: { showToast: (s: string) => void }) {
  const [apiKey, setApiKey] = useState('eqw_live_••••••••••••••••••••')
  const [revealed, setRevealed] = useState(false)
  const [testStatus, setTestStatus] = useState<'idle' | 'running' | 'done'>('idle')

  function createKey() {
    const key = 'eqw_live_' + crypto.randomUUID().replaceAll('-', '').slice(0, 24)
    setApiKey(key)
    setRevealed(true)
    showToast('新 API Key 已创建，请妥善保存')
  }

  function testRequest() {
    setTestStatus('running')
    setTimeout(() => { setTestStatus('done'); showToast('测试请求成功 · 642 ms') }, 1200)
  }

  return <div className="workspace-page api-page">
    <WorkspaceHeader title="API 控制台（演示）" subtitle="静态演示页：将公式识别与 Word 导出能力接入你的工作流">
      <button className="button secondary"><BookOpen />API 文档</button><button className="button primary-button" onClick={createKey}><KeyRound />创建 API Key</button>
    </WorkspaceHeader>

    <div className="api-overview">
      <div className="usage-card"><span className="metric-icon mint"><Activity /></span><div><span>本月调用</span><strong>1,284 <small>/ 5,000</small></strong><div className="usage-bar"><i style={{ width: '25.68%' }} /></div></div></div>
      <div className="usage-card"><span className="metric-icon blue"><Zap /></span><div><span>平均耗时</span><strong>0.82 <small>秒</small></strong><p><i className="down">↓ 12%</i> 较上月</p></div></div>
      <div className="usage-card"><span className="metric-icon amber"><Gauge /></span><div><span>自动通过率</span><strong>78.4 <small>%</small></strong><p>绿色结果精确率 99.7%</p></div></div>
      <div className="usage-card"><span className="metric-icon violet"><ShieldCheck /></span><div><span>服务状态</span><strong className="status-healthy"><i />运行正常</strong><p>所有识别引擎在线</p></div></div>
    </div>

    <div className="api-grid">
      <section className="api-main">
        <div className="api-section panel">
          <div className="api-section-head"><div><span className="section-icon"><KeyRound /></span><span><strong>API 密钥</strong><small>通过 Bearer Token 验证请求</small></span></div><button onClick={createKey}><Plus />创建密钥</button></div>
          <div className="key-row"><div><span>默认生产密钥</span><code>{revealed ? apiKey : 'eqw_live_••••••••••••••••••••'}</code><small>创建于 2026-08-12 · 最近使用 3 分钟前</small></div><div><button className="icon-button" onClick={() => setRevealed(!revealed)}>{revealed ? <Eye /> : <LockKeyhole />}</button><button className="icon-button" onClick={() => { navigator.clipboard.writeText(apiKey); showToast('API Key 已复制') }}><Copy /></button><button className="icon-button danger"><X /></button></div></div>
        </div>

        <div className="api-section panel quickstart">
          <div className="api-section-head"><div><span className="section-icon"><Code2 /></span><span><strong>快速开始</strong><small>发送第一条图片公式识别请求</small></span></div><div className="language-tabs"><button className="active">cURL</button><button>Python</button><button>Node.js</button></div></div>
          <div className="curl-block"><div><span className="window-dots"><i /><i /><i /></span><span>创建识别任务</span><button onClick={() => { navigator.clipboard.writeText(CURL_SAMPLE); showToast('请求示例已复制') }}><Copy />复制</button></div><pre><code><em>curl</em> --request <b>POST</b> {'\\'}{`\n`}  --url <u>https://api.eqword.dev/v1/formula-jobs</u> {'\\'}{`\n`}  --header <i>'Authorization: Bearer eqw_live_••••••••'</i> {'\\'}{`\n`}  --form <i>'file=@formula.png'</i> {'\\'}{`\n`}  --form <i>'mode=high_accuracy'</i></code></pre></div>
          <div className="try-row"><span><ShieldCheck />请求只会发送到你的工作区</span><button onClick={testRequest} disabled={testStatus === 'running'}>{testStatus === 'running' ? <span className="spinner small" /> : testStatus === 'done' ? <Check /> : <Zap />}{testStatus === 'running' ? '发送中…' : testStatus === 'done' ? '请求成功 · 642 ms' : '发送测试请求'}</button></div>
        </div>

        <div className="api-section panel endpoints">
          <div className="api-section-head"><div><span className="section-icon"><Layers3 /></span><span><strong>核心接口</strong><small>REST API v1</small></span></div><button>查看 OpenAPI <ArrowRight /></button></div>
          {[['POST','/v1/formula-jobs','创建图片识别任务'],['GET','/v1/formula-jobs/{job_id}','查询任务状态与结果'],['PATCH','/v1/formula-jobs/{job_id}/items/{id}','修改并确认公式'],['POST','/v1/formula-jobs/{job_id}/exports','导出 Word 或审核报告']].map((endpoint) => <div className="endpoint-row" key={endpoint[1]}><span className={`method ${endpoint[0].toLowerCase()}`}>{endpoint[0]}</span><code>{endpoint[1]}</code><span>{endpoint[2]}</span><ChevronRight /></div>)}
        </div>
      </section>

      <aside className="api-side">
        <div className="api-side-card panel"><div className="side-card-head"><span><Activity />最近请求</span><button>查看全部</button></div>{[['200','POST /formula-jobs','642 ms','刚刚'],['200','GET /formula-jobs/job_82','91 ms','3 分钟前'],['200','POST /exports','1.8 s','12 分钟前'],['422','POST /formula-jobs','48 ms','1 小时前']].map((r, i) => <div className="request-row" key={i}><span className={r[0] === '200' ? 'ok' : 'fail'}>{r[0]}</span><div><code>{r[1]}</code><small>{r[3]}</small></div><em>{r[2]}</em></div>)}</div>
        <div className="api-side-card panel privacy-card"><span className="privacy-graphic"><LockKeyhole /></span><h3>隐私本地模式</h3><p>通过本地容器处理未公开材料，文件无需发送到云端。</p><button>查看部署指南 <ArrowRight /></button></div>
        <div className="api-side-card panel webhook-card"><div className="side-card-head"><span><RefreshCcw />Webhook</span><span className="status-pill success"><i />已启用</span></div><code>https://example.com/eqword/hook</code><div><span>最近送达</span><strong><CheckCircle2 />成功 · 2 分钟前</strong></div></div>
      </aside>
    </div>
  </div>
}

export default function App() {
  const [view, setView] = useState<View>('home')
  const [toast, setToast] = useState('')
  const [apiSettingsOpen, setApiSettingsOpen] = useState(false)
  const [apiConfig, setApiConfig] = useState<ParateraApiConfig>(DEFAULT_PARATERA_CONFIG)
  const [apiIndicatorStatus, setApiIndicatorStatus] = useState<ApiValidationStatus>('unconfigured')
  const toastTimer = useRef<number | null>(null)

  const showToast = useCallback((message: string) => {
    setToast(message)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 2600)
  }, [])

  const openApiSettings = useCallback(() => setApiSettingsOpen(true), [])
  const recordVisionValidated = useCallback((models: ParateraModel[]) => {
    setApiConfig((current) => ({ ...current, visionValidatedModels: Array.from(new Set([...current.visionValidatedModels, ...models])) }))
  }, [])

  const content = useMemo(() => {
    if (view === 'image') return <ImageWorkspace showToast={showToast} apiConfig={apiConfig} openApiSettings={openApiSettings} onVisionValidated={recordVisionValidated} />
    if (view === 'word') return <WordWorkspace showToast={showToast} />
    if (view === 'api') return <ApiConsole showToast={showToast} />
    return <Home setView={setView} />
  }, [apiConfig, openApiSettings, recordVisionValidated, showToast, view])

  return <div className={`app ${view === 'home' ? 'is-home' : 'is-workspace'}`}>
    <TopBar view={view} setView={setView} apiStatus={apiIndicatorStatus} openApiSettings={openApiSettings} />
    {view !== 'home' && <AppRail view={view} setView={setView} />}
    {content}
    <ApiSettingsModal
      open={apiSettingsOpen}
      config={apiConfig}
      onClose={() => setApiSettingsOpen(false)}
      onClear={() => { setApiConfig(DEFAULT_PARATERA_CONFIG); setApiIndicatorStatus('unconfigured'); showToast('API Key 已从当前页面内存中清除') }}
      onStatusChange={setApiIndicatorStatus}
      onConfirm={(nextConfig) => { setApiConfig(nextConfig); setApiIndicatorStatus('validated'); setApiSettingsOpen(false); showToast('API 设置已在当前页面生效') }}
    />
    {toast && <div className="toast"><CheckCircle2 />{toast}</div>}
  </div>
}
