import { useEffect, useState } from 'react'
import { AlertCircle, Check, Eye, EyeOff, KeyRound, LockKeyhole, ShieldCheck, Trash2, X } from 'lucide-react'
import {
  PARATERA_MODELS,
  maskApiKey,
  testParateraConnection,
  type ApiValidationStatus,
  type ParateraApiConfig,
  type ParateraModel,
} from '../paratera'
import type { RecognitionMode } from '../formula/types'

type Props = {
  open: boolean
  config: ParateraApiConfig
  onClose: () => void
  onConfirm: (config: ParateraApiConfig) => void
  onClear: () => void
  onStatusChange: (status: ApiValidationStatus) => void
}

const STATUS_COPY: Record<ApiValidationStatus, string> = {
  unconfigured: '尚未配置',
  unverified: '已输入，尚未验证',
  validating: '正在验证连接',
  validated: 'API 连接成功',
  failed: '连接验证失败',
}

function ModelSelect({ label, value, onChange }: { label: string; value: ParateraModel; onChange: (value: ParateraModel) => void }) {
  return <label className="api-model-field"><span>{label}</span><select value={value} onChange={(event) => onChange(event.target.value as ParateraModel)}>{PARATERA_MODELS.map((model) => <option key={model} value={model}>{model}</option>)}</select></label>
}

export function ApiSettingsModal({ open, config, onClose, onConfirm, onClear, onStatusChange }: Props) {
  const [draftKey, setDraftKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [status, setStatus] = useState<ApiValidationStatus>('unconfigured')
  const [error, setError] = useState('')
  const [mode, setMode] = useState<RecognitionMode>('accurate')
  const [primaryModel, setPrimaryModel] = useState<ParateraModel>('AWS-GPT-5.6-Sol')
  const [secondaryModel, setSecondaryModel] = useState<ParateraModel>('AWS-Claude-Opus-5')
  const [judgeModel, setJudgeModel] = useState<ParateraModel>('AWS-GPT-5.6-Terra')
  const [testedKey, setTestedKey] = useState('')
  const [testedModel, setTestedModel] = useState<ParateraModel | null>(null)

  useEffect(() => {
    if (!open) return
    setDraftKey('')
    setShowKey(false)
    setStatus(config.status)
    setError('')
    setMode(config.mode)
    setPrimaryModel(config.primaryModel)
    setSecondaryModel(config.secondaryModel)
    setJudgeModel(config.judgeModel)
    setTestedKey(config.status === 'validated' ? config.apiKey : '')
    setTestedModel(config.status === 'validated' ? config.textConnectionModel : null)
  }, [open, config])

  if (!open) return null
  const effectiveKey = draftKey.trim() || config.apiKey
  const canConfirm = status === 'validated' && testedKey === effectiveKey && testedModel === primaryModel

  function updateStatus(nextStatus: ApiValidationStatus) {
    setStatus(nextStatus)
    onStatusChange(nextStatus)
  }

  function markUnverified(nextKey: string) {
    setDraftKey(nextKey)
    updateStatus(nextKey.trim() ? 'unverified' : config.apiKey ? config.status : 'unconfigured')
    setTestedKey('')
    setTestedModel(null)
    setError('')
  }

  async function pasteKey() {
    try {
      const value = await navigator.clipboard.readText()
      markUnverified(value.trim())
    } catch {
      setError('无法读取剪贴板，请直接粘贴到输入框')
    }
  }

  async function testConnection() {
    if (!effectiveKey) {
      updateStatus('failed')
      setError('请先输入 API Key')
      return
    }
    updateStatus('validating')
    setError('')
    try {
      await testParateraConnection(effectiveKey, primaryModel)
      setTestedKey(effectiveKey)
      setTestedModel(primaryModel)
      updateStatus('validated')
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'API 连接失败'
      updateStatus('failed')
      setTestedKey('')
      setTestedModel(null)
      setError(message)
    }
  }

  function changePrimary(model: ParateraModel) {
    setPrimaryModel(model)
    updateStatus(effectiveKey ? 'unverified' : 'unconfigured')
    setTestedKey('')
    setTestedModel(null)
    setError('')
  }

  function clearKey() {
    setDraftKey('')
    updateStatus('unconfigured')
    setTestedKey('')
    setTestedModel(null)
    setError('')
    onClear()
  }

  return <div className="api-settings-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="api-settings-modal" role="dialog" aria-modal="true" aria-labelledby="api-settings-title" data-testid="api-settings-modal">
      <header><div className="api-settings-heading"><span><KeyRound /></span><div><h2 id="api-settings-title">并行智算云 API 设置</h2><p>Key 仅保存在当前页面内存中，并由 EqWord 后端即时转发。</p></div></div><button className="icon-button ghost" aria-label="关闭 API 设置" onClick={onClose}><X /></button></header>

      <div className="api-settings-body">
        <div className={`api-connection-state ${status}`} data-testid="api-connection-status"><i />{STATUS_COPY[status]}{status === 'validated' && <Check />}</div>

        <div className="api-key-section">
          <div className="api-key-label"><span>并行智算云 API Key</span>{config.apiKey && <code>{maskApiKey(config.apiKey)}</code>}</div>
          <div className="api-key-input-row">
            <LockKeyhole />
            <input
              type={showKey ? 'text' : 'password'}
              aria-label="并行智算云 API Key"
              placeholder={config.apiKey ? '输入新 Key 以替换当前 Key' : '粘贴你的 Paratera API Key'}
              value={draftKey}
              onChange={(event) => markUnverified(event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
            <button aria-label={showKey ? '隐藏新输入的 API Key' : '显示新输入的 API Key'} disabled={!draftKey} onClick={() => setShowKey((value) => !value)}>{showKey ? <EyeOff /> : <Eye />}</button>
            <button onClick={pasteKey}>粘贴</button>
          </div>
          <div className="api-key-hint"><ShieldCheck />不会写入 localStorage、Cookie、数据库、日志或 URL；刷新页面后自动清除。</div>
        </div>

        <div className="api-mode-section">
          <span className="setting-section-title">识别模式</span>
          <div className="api-mode-grid">
            {([
              ['fast', '快速模式', '当前主模型调用 1 次', '预计 1 次调用'],
              ['accurate', '高精度模式', '双模型对照，分歧时裁决', '预计 2–3 次调用'],
              ['custom', '自定义模式', '自行选择主、第二和裁决模型', '预计 2–3 次调用'],
            ] as const).map(([value, title, detail, estimate]) => <button key={value} className={mode === value ? 'selected' : ''} onClick={() => setMode(value)}><strong>{title}</strong><span>{detail}</span><small>{estimate}</small>{mode === value && <Check />}</button>)}
          </div>
        </div>

        <div className="api-model-grid">
          <ModelSelect label="主模型" value={primaryModel} onChange={changePrimary} />
          {mode !== 'fast' && <ModelSelect label="第二模型" value={secondaryModel} onChange={setSecondaryModel} />}
          {mode !== 'fast' && <ModelSelect label="裁决模型" value={judgeModel} onChange={setJudgeModel} />}
        </div>
        <p className="vision-capability-note"><AlertCircle />连接测试仅验证 Key 与文本调用；只有当前会话内真实图片调用成功后，才会记录该模型的视觉能力。</p>

        {error && <div className="api-settings-error" role="alert"><AlertCircle />{error}</div>}
      </div>

      <footer>
        <button className="button key-clear-button" onClick={clearKey} disabled={!effectiveKey}><Trash2 />清除 Key</button>
        <span>测试连接会产生少量 Token 消耗</span>
        <button className="button secondary" data-testid="test-paratera-connection" onClick={testConnection} disabled={status === 'validating' || !effectiveKey}>{status === 'validating' ? '测试中…' : '测试连接'}</button>
        <button className="button primary-button" onClick={() => onConfirm({ apiKey: effectiveKey, status: 'validated', mode, primaryModel, secondaryModel, judgeModel, textConnectionModel: primaryModel, visionValidatedModels: config.visionValidatedModels })} disabled={!canConfirm}>确认并使用</button>
      </footer>
    </section>
  </div>
}
