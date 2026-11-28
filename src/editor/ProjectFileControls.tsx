import { useRef, useState } from 'react'
import { parseProjectFile, serializeProject } from '../application/projectFile'
import type { Project } from '../domain/project'

const filename = 'kitchen-builder.json'
const mimeType = 'application/json'

type SaveFilePicker = (options: {
  suggestedName: string
  types: readonly { description: string; accept: Record<string, string[]> }[]
}) => Promise<FileSystemFileHandle>

async function chooseSaveFile() {
  const browser = window as Window & { showSaveFilePicker?: SaveFilePicker }
  if (typeof browser.showSaveFilePicker !== 'function') return { type: 'download' } as const
  try {
    const file = await browser.showSaveFilePicker({
      suggestedName: filename,
      types: [{ description: 'Kitchen Builder project', accept: { [mimeType]: ['.json'] } }],
    })
    return { type: 'file', file } as const
  } catch (error) {
    if (error instanceof DOMException) {
      if (error.name === 'AbortError') return { type: 'cancel' } as const
      if (error.name === 'SecurityError' || error.name === 'NotSupportedError') return { type: 'download' } as const
    }
    throw error
  }
}

function downloadProject(contents: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: mimeType }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  // The browser needs the URL after the click to start the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

interface ProjectFileControlsProps {
  project: Project
  disabled: boolean
  onOpen: (project: Project) => void
}

export function ProjectFileControls({ project, disabled, onOpen }: ProjectFileControlsProps) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ message: string; error?: boolean } | null>(null)

  async function openFile(file: File) {
    setBusy(true)
    setNotice(null)
    try {
      const result = parseProjectFile(await file.text())
      if (!result.ok) {
        setNotice({ message: result.error, error: true })
        return
      }
      onOpen(result.project)
      setNotice({ message: `Opened ${file.name}.` })
    } catch {
      setNotice({ message: 'Could not read the project file.', error: true })
    } finally {
      setBusy(false)
    }
  }

  async function saveFile() {
    setBusy(true)
    setNotice(null)
    try {
      const destination = await chooseSaveFile()
      if (destination.type === 'cancel') return
      const contents = serializeProject(project)
      if (destination.type === 'download') {
        downloadProject(contents)
        setNotice({ message: 'Project download started.' })
        return
      }

      const writable = await destination.file.createWritable()
      try {
        await writable.write(contents)
        await writable.close()
      } catch (error) {
        await writable.abort().catch(() => {})
        throw error
      }
      setNotice({ message: `Saved ${destination.file.name}.` })
    } catch {
      setNotice({ message: 'Could not save the project file.', error: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="project-file-controls">
      <div className="object-actions" role="group" aria-label="Project file">
        <button type="button" disabled={disabled || busy} onClick={() => input.current?.click()}>Open</button>
        <button type="button" disabled={disabled || busy} onClick={() => void saveFile()}>Save</button>
        <input
          ref={input}
          type="file"
          accept={`.json,${mimeType}`}
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void openFile(file)
          }}
        />
      </div>
      {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
    </div>
  )
}
