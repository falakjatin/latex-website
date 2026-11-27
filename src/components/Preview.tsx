import { useState } from 'react'
import {
  AlertCircle,
  ExternalLink,
  FileText,
  Loader2,
  Play,
  RefreshCw,
  X,
} from 'lucide-react'
import type { Resume } from '../types'
import { timeAgo } from '../utils'

export interface CompileError {
  error: string
  log: string
}

interface PreviewProps {
  resume: Resume
  compiling: boolean
  compileError: CompileError | null
  onCompile: () => void
  onDismissError: () => void
}

export function Preview({
  resume,
  compiling,
  compileError,
  onCompile,
  onDismissError,
}: PreviewProps) {
  const [showLog, setShowLog] = useState(false)
  const hasPdf = Boolean(resume.pdfUrl)

  return (
    <section className="preview-pane">
      <header className="pane-head">
        <div className="pane-title">
          <span className="live-dot" />
          PDF Preview
        </div>
        <div className="pane-actions">
          {resume.compiledAt && (
            <span className="compiled-at">Compiled {timeAgo(resume.compiledAt)}</span>
          )}
          {hasPdf && (
            <a
              className="icon-btn"
              href={resume.pdfUrl ?? '#'}
              target="_blank"
              rel="noreferrer"
              title="Open PDF in new tab"
            >
              <ExternalLink size={15} />
            </a>
          )}
          <button
            className="icon-btn"
            onClick={onCompile}
            disabled={compiling}
            title="Recompile (⌘↵)"
          >
            <RefreshCw size={15} className={compiling ? 'spin' : undefined} />
          </button>
        </div>
      </header>

      <div className="preview-body">
        {hasPdf ? (
          <iframe
            key={`${resume.id}-${resume.pdfUrl}`}
            className="pdf-frame"
            src={`${resume.pdfUrl}#view=FitH`}
            title={`${resume.title} PDF preview`}
          />
        ) : (
          <div className="preview-empty">
            <div className="preview-empty-icon">
              <FileText size={26} />
            </div>
            <h3>No PDF yet</h3>
            <p>Compile your LaTeX document to see the result here.</p>
            <button className="primary-btn" onClick={onCompile} disabled={compiling}>
              {compiling ? (
                <Loader2 size={15} className="spin" />
              ) : (
                <Play size={15} />
              )}
              Compile PDF
            </button>
          </div>
        )}

        {compiling && (
          <div className="compile-overlay">
            <Loader2 size={22} className="spin" />
            <span>Compiling LaTeX…</span>
            <small>The first compile can take a moment while packages download.</small>
          </div>
        )}

        {compileError && (
          <div className="error-panel">
            <div className="error-head">
              <span className="error-title">
                <AlertCircle size={15} />
                Compilation failed
              </span>
              <div className="error-actions">
                <button
                  className="link-btn"
                  onClick={() => setShowLog((v) => !v)}
                >
                  {showLog ? 'Hide log' : 'Show log'}
                </button>
                <button
                  className="icon-btn small"
                  onClick={onDismissError}
                  title="Dismiss"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
            <pre className="error-message">{compileError.error}</pre>
            {showLog && compileError.log && (
              <pre className="error-log">{compileError.log}</pre>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
