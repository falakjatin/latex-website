import { useEffect, useRef, useState } from 'react'
import { Check, FileText, Loader2, X } from 'lucide-react'
import type { Template } from '../types'

interface NewResumeModalProps {
  open: boolean
  templates: Template[]
  creating: boolean
  error: string | null
  onClose: () => void
  onCreate: (input: { title: string; templateId: string }) => void
}

const FALLBACK_TEMPLATES: Template[] = [
  {
    id: 'classic',
    name: 'Classic Resume',
    description: 'Clean single-column resume with a subtle accent color.',
    content: '',
  },
]

export function NewResumeModal({
  open,
  templates,
  creating,
  error,
  onClose,
  onCreate,
}: NewResumeModalProps) {
  const [title, setTitle] = useState('')
  const [templateId, setTemplateId] = useState('classic')
  const inputRef = useRef<HTMLInputElement>(null)
  const list = templates.length > 0 ? templates : FALLBACK_TEMPLATES

  useEffect(() => {
    if (!open) return
    setTitle('')
    setTemplateId(list[0]?.id ?? 'classic')
    const timer = setTimeout(() => inputRef.current?.focus(), 60)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !creating) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, creating, onClose])

  if (!open) return null

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!creating) onClose()
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Create a new document"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2>New document</h2>
            <p>Start from a template and make it yours.</p>
          </div>
          <button className="icon-btn" onClick={onClose} disabled={creating} title="Close">
            <X size={17} />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (creating) return
            onCreate({ title: title.trim(), templateId })
          }}
        >
          <label className="field-label" htmlFor="new-title">
            Title
          </label>
          <input
            id="new-title"
            ref={inputRef}
            className="text-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Software Engineer — 2026"
            maxLength={120}
          />

          <span className="field-label">Template</span>
          <div className="template-grid">
            {list.map((template) => {
              const active = template.id === templateId
              return (
                <button
                  type="button"
                  key={template.id}
                  className={`template-card${active ? ' active' : ''}`}
                  onClick={() => setTemplateId(template.id)}
                >
                  <span className="template-thumb">
                    <FileText size={20} />
                    <span className="thumb-lines">
                      <i />
                      <i />
                      <i />
                    </span>
                  </span>
                  <span className="template-info">
                    <span className="template-name">{template.name}</span>
                    <span className="template-desc">{template.description}</span>
                  </span>
                  {active && (
                    <span className="template-check">
                      <Check size={12} />
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {error && <p className="form-error">{error}</p>}

          <div className="modal-actions">
            <button type="button" className="ghost-btn" onClick={onClose} disabled={creating}>
              Cancel
            </button>
            <button type="submit" className="primary-btn" disabled={creating}>
              {creating ? <Loader2 size={15} className="spin" /> : <FileText size={15} />}
              Create document
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
