export type UploadSource = 'picker' | 'drop' | 'clipboard'

export type ClipboardIssue = 'no-image' | 'remote-image'

export type ClipboardExtractionResult = {
  files: File[]
  issue?: ClipboardIssue
}

export type ImageFileValidation = {
  valid: boolean
  message?: string
}

export const SUPPORTED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const

export const MAX_IMAGE_FILE_SIZE = 20 * 1024 * 1024
export const MAX_FILES_PER_BATCH = 10
export const MAX_QUEUE_FILES = 50
export const DUPLICATE_WINDOW_MS = 10_000

const EDITABLE_TARGET_SELECTOR = [
  'input',
  'textarea',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="textbox"]',
  '.monaco-editor',
  '.CodeMirror',
  '.cm-editor',
  '[data-paste-scope="text"]',
  '[data-formula-editor]',
].join(',')

const MIME_EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/tiff': 'tiff',
  'image/heic': 'heic',
  'image/heif': 'heif',
}

export function isEditablePasteTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(target.closest(EDITABLE_TARGET_SELECTOR))
}

function clipboardFileName(mime: string, index: number): string {
  const extension = MIME_EXTENSION[mime.toLowerCase()] ?? 'img'
  const timestamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  return `clipboard-${timestamp}-${index + 1}.${extension}`
}

function dataUrlToFile(dataUrl: string, index: number): File | null {
  const match = /^data:(image\/[a-z0-9.+-]+)(;base64)?,([\s\S]*)$/i.exec(dataUrl.trim())
  if (!match) return null

  const mime = match[1].toLowerCase()
  try {
    let bytes: Uint8Array
    if (match[2]) {
      const binary = atob(match[3].replace(/\s/g, ''))
      bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(match[3]))
    }
    const fileBytes = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    return new File([fileBytes], clipboardFileName(mime, index), { type: mime, lastModified: Date.now() })
  } catch {
    return null
  }
}

function extractDataImageUrls(html: string): string[] {
  const urls: string[] = []
  const imagePattern = /<img\b[^>]*\bsrc\s*=\s*(["'])(data:image\/[\s\S]*?)\1/gi
  let match: RegExpExecArray | null
  while ((match = imagePattern.exec(html))) urls.push(match[2])
  return urls
}

function containsRemoteImage(html: string): boolean {
  return /<img\b[^>]*\bsrc\s*=\s*(["'])https?:\/\//i.test(html)
}

export function extractClipboardImages(clipboardData?: DataTransfer | null): ClipboardExtractionResult {
  if (!clipboardData) return { files: [], issue: 'no-image' }

  const itemFiles = Array.from(clipboardData.items ?? [])
    .filter((item) => item.kind === 'file' && item.type.toLowerCase().startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null)

  if (itemFiles.length > 0) return { files: itemFiles }

  const fallbackFiles = Array.from(clipboardData.files ?? [])
    .filter((file) => file.type.toLowerCase().startsWith('image/'))

  if (fallbackFiles.length > 0) return { files: fallbackFiles }

  const html = clipboardData.getData?.('text/html') ?? ''
  if (html) {
    const files = extractDataImageUrls(html)
      .map((url, index) => dataUrlToFile(url, index))
      .filter((file): file is File => file !== null)

    if (files.length > 0) return { files }
    if (containsRemoteImage(html)) return { files: [], issue: 'remote-image' }
  }

  return { files: [], issue: 'no-image' }
}

export function validateImageFile(file: File): ImageFileValidation {
  const mime = file.type.toLowerCase()
  if (!SUPPORTED_IMAGE_MIME_TYPES.includes(mime as (typeof SUPPORTED_IMAGE_MIME_TYPES)[number])) {
    return { valid: false, message: '图片格式暂不支持' }
  }
  if (file.size > MAX_IMAGE_FILE_SIZE) {
    return { valid: false, message: '图片超过大小限制' }
  }
  if (file.size === 0) {
    return { valid: false, message: '图片无法解码' }
  }
  return { valid: true }
}

export function validateBatchSize(files: readonly File[], currentQueueSize = 0): ImageFileValidation {
  if (files.length > MAX_FILES_PER_BATCH) {
    return { valid: false, message: `单次最多添加 ${MAX_FILES_PER_BATCH} 张图片` }
  }
  if (currentQueueSize + files.length > MAX_QUEUE_FILES) {
    return { valid: false, message: `图片队列最多保留 ${MAX_QUEUE_FILES} 张图片` }
  }
  return { valid: true }
}

async function readFileBytes(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.readAsArrayBuffer(file)
  })
}

export async function hashImageFile(file: File): Promise<string> {
  const bytes = await readFileBytes(file)
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  }

  let hash = 2166136261
  for (const byte of new Uint8Array(bytes)) {
    hash ^= byte
    hash = Math.imul(hash, 16777619)
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`
}

export async function dedupeRecentFiles(
  files: readonly File[],
  recentHashes: Map<string, number>,
  now = Date.now(),
): Promise<{ accepted: Array<{ file: File; hash: string }>; duplicates: File[] }> {
  const accepted: Array<{ file: File; hash: string }> = []
  const duplicates: File[] = []

  for (const [hash, timestamp] of recentHashes) {
    if (now - timestamp > DUPLICATE_WINDOW_MS) recentHashes.delete(hash)
  }

  for (const file of files) {
    const hash = await hashImageFile(file)
    const previousTimestamp = recentHashes.get(hash)
    if (previousTimestamp !== undefined && now - previousTimestamp <= DUPLICATE_WINDOW_MS) {
      duplicates.push(file)
      continue
    }
    recentHashes.set(hash, now)
    accepted.push({ file, hash })
  }

  return { accepted, duplicates }
}

export function canDecodeImagePreview(url: string, timeoutMs = 5000): Promise<boolean> {
  return new Promise((resolve) => {
    const image = new Image()
    const timeout = window.setTimeout(() => {
      image.src = ''
      resolve(false)
    }, timeoutMs)
    image.onload = () => {
      window.clearTimeout(timeout)
      resolve(image.naturalWidth > 0 && image.naturalHeight > 0)
    }
    image.onerror = () => {
      window.clearTimeout(timeout)
      resolve(false)
    }
    image.src = url
  })
}

export function registerPasteListener(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  listener: EventListener,
): () => void {
  target.addEventListener('paste', listener)
  return () => target.removeEventListener('paste', listener)
}
