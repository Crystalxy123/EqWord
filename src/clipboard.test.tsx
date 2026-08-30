import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import App from './App'
import {
  DUPLICATE_WINDOW_MS,
  MAX_FILES_PER_BATCH,
  MAX_IMAGE_FILE_SIZE,
  dedupeRecentFiles,
  extractClipboardImages,
  isEditablePasteTarget,
  registerPasteListener,
  validateBatchSize,
  validateImageFile,
} from './clipboard'

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z0iUAAAAASUVORK5CYII='

function imageFile(type = 'image/png', name = 'formula.png', contents = 'formula-image') {
  return new File([contents], name, { type })
}

function fileItem(file: File | null, type = file?.type ?? 'image/png') {
  return { kind: 'file', type, getAsFile: () => file }
}

function clipboardData({
  items = [], files = [], html = '', text = '',
}: {
  items?: Array<ReturnType<typeof fileItem>>
  files?: File[]
  html?: string
  text?: string
} = {}): DataTransfer {
  return {
    items,
    files,
    getData: (type: string) => type === 'text/html' ? html : type === 'text/plain' ? text : '',
  } as unknown as DataTransfer
}

describe('extractClipboardImages', () => {
  it('优先读取 clipboardData.items 中的 image/png', () => {
    const file = imageFile()
    expect(extractClipboardImages(clipboardData({ items: [fileItem(file)] })).files).toEqual([file])
  })

  it('读取 items 中的 image/jpeg', () => {
    const file = imageFile('image/jpeg', 'formula.jpg')
    expect(extractClipboardImages(clipboardData({ items: [fileItem(file)] })).files[0]).toBe(file)
  })

  it('items 无图片时回退到 clipboardData.files', () => {
    const file = imageFile()
    expect(extractClipboardImages(clipboardData({ files: [file] })).files).toEqual([file])
  })

  it('从 HTML 的 data:image/png 中创建 File', () => {
    const result = extractClipboardImages(clipboardData({ html: `<img src="${PNG_DATA_URL}">` }))
    expect(result.files).toHaveLength(1)
    expect(result.files[0].type).toBe('image/png')
    expect(result.files[0].name).toMatch(/^clipboard-.*\.png$/)
  })

  it('只含远程图片 URL 时不给后端抓取地址', () => {
    const result = extractClipboardImages(clipboardData({ html: '<img src="https://private.example/formula.png">' }))
    expect(result).toEqual({ files: [], issue: 'remote-image' })
  })

  it('只有 text/plain 时返回 no-image', () => {
    expect(extractClipboardImages(clipboardData({ text: 'E = mc^2' }))).toEqual({ files: [], issue: 'no-image' })
  })

  it('支持一次提取多张图片', () => {
    const files = [imageFile('image/png', 'one.png'), imageFile('image/jpeg', 'two.jpg')]
    expect(extractClipboardImages(clipboardData({ items: files.map((file) => fileItem(file)) })).files).toEqual(files)
  })

  it('getAsFile 返回 null 时安全回退', () => {
    const fallback = imageFile()
    expect(extractClipboardImages(clipboardData({ items: [fileItem(null)], files: [fallback] })).files).toEqual([fallback])
  })

  it('没有 clipboardData 时不抛错', () => {
    expect(extractClipboardImages(undefined)).toEqual({ files: [], issue: 'no-image' })
  })
})

describe('编辑器焦点排除', () => {
  it('textarea 保留自身粘贴行为', () => {
    expect(isEditablePasteTarget(document.createElement('textarea'))).toBe(true)
  })

  it('contenteditable 及其子元素保留自身粘贴行为', () => {
    const editor = document.createElement('div')
    editor.setAttribute('contenteditable', 'true')
    const child = document.createElement('span')
    editor.append(child)
    expect(isEditablePasteTarget(child)).toBe(true)
  })

  it('Monaco 和 CodeMirror 容器保留自身粘贴行为', () => {
    const monaco = document.createElement('div')
    monaco.className = 'monaco-editor'
    const codeMirror = document.createElement('div')
    codeMirror.className = 'cm-editor'
    expect(isEditablePasteTarget(monaco)).toBe(true)
    expect(isEditablePasteTarget(codeMirror)).toBe(true)
  })
})

describe('客户端校验与去重', () => {
  it('拒绝超过 20 MB 的图片', () => {
    const oversized = new File([new Uint8Array(MAX_IMAGE_FILE_SIZE + 1)], 'large.png', { type: 'image/png' })
    expect(validateImageFile(oversized)).toEqual({ valid: false, message: '图片超过大小限制' })
  })

  it('限制单次图片数量', () => {
    const files = Array.from({ length: MAX_FILES_PER_BATCH + 1 }, (_, index) => imageFile('image/png', `${index}.png`))
    expect(validateBatchSize(files).valid).toBe(false)
  })

  it('短时间内识别完全相同的重复图片', async () => {
    const hashes = new Map<string, number>()
    const first = imageFile('image/png', 'first.png', 'same-bytes')
    const duplicate = imageFile('image/png', 'duplicate.png', 'same-bytes')
    const initial = await dedupeRecentFiles([first], hashes, 1000)
    const repeated = await dedupeRecentFiles([duplicate], hashes, 1000 + DUPLICATE_WINDOW_MS - 1)
    expect(initial.accepted).toHaveLength(1)
    expect(repeated.duplicates).toEqual([duplicate])
  })
})

describe('paste 监听生命周期', () => {
  it('registerPasteListener 返回的清理函数会移除监听器', () => {
    const addEventListener = vi.fn()
    const removeEventListener = vi.fn()
    const listener = vi.fn() as EventListener
    const cleanup = registerPasteListener({ addEventListener, removeEventListener }, listener)
    cleanup()
    expect(addEventListener).toHaveBeenCalledWith('paste', listener)
    expect(removeEventListener).toHaveBeenCalledWith('paste', listener)
  })

  it('图片工作台卸载后移除 paste 监听器', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const { unmount } = render(<App />)
    fireEvent.click(screen.getAllByRole('button', { name: '图片工作台' })[0])
    unmount()
    expect(removeSpy.mock.calls.some(([type]) => type === 'paste')).toBe(true)
    removeSpy.mockRestore()
  })
})
