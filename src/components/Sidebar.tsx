import {
  AlertTriangle,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-react'
import type { Health, ResumeSummary } from '../types'
import { timeAgo } from '../utils'

interface SidebarProps {
  resumes: ResumeSummary[]
  selectedId: string | null
  query: string
  onQueryChange: (value: string) => void
  onSelect: (id: string) => void
  onNew: () => void
  onImport: () => void
  health: Health | null
  checkingHealth: boolean
  onRecheck: () => void
  open: boolean
  onClose: () => void
}

function CompileDot({ resume }: { resume: ResumeSummary }) {
  if (!resume.compiledAt) {
    return <span className="dot dot-idle" title="Never compiled" />
  }
  if (resume.lastCompileOk === false) {
    return <span className="dot dot-error" title="Last compile failed" />
  }
  return <span className="dot dot-ok" title="Compiled successfully" />
}

export function Sidebar({
  resumes,
  selectedId,
  query,
  onQueryChange,
  onSelect,
  onNew,
  onImport,
  health,
  checkingHealth,
  onRecheck,
  open,
  onClose,
}: SidebarProps) {
  const needle = query.trim().toLowerCase()
  const filtered = needle
    ? resumes.filter((r) => r.title.toLowerCase().includes(needle))
    : resumes

  return (
    <>
      <div
        className={`sidebar-backdrop${open ? ' visible' : ''}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className={`sidebar${open ? ' open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">
            <FileText size={18} />
          </div>
          <div className="brand-text">
            <span className="brand-title">Resume Studio</span>
            <span className="brand-sub">LaTeX workspace</span>
          </div>
          <button className="icon-btn sidebar-close" onClick={onClose} title="Close menu">
            <X size={16} />
          </button>
        </div>

        <button className="new-btn" onClick={onNew}>
          <Plus size={16} />
          New document
        </button>

        <button className="import-btn" onClick={onImport}>
          <Upload size={14} />
          Import .tex file
        </button>

        <div className="search-box">
          <Search size={15} />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search documents"
            spellCheck={false}
          />
          {query && (
            <button
              className="search-clear"
              onClick={() => onQueryChange('')}
              title="Clear search"
            >
              <X size={13} />
            </button>
          )}
        </div>

        <div className="sidebar-section-label">
          <span>Documents</span>
          <span className="count">{resumes.length}</span>
        </div>

        <nav className="doc-list">
          {filtered.length === 0 && (
            <p className="empty-list">
              {resumes.length === 0
                ? 'No documents yet. Create your first resume.'
                : 'No matches for your search.'}
            </p>
          )}
          {filtered.map((resume) => (
            <button
              key={resume.id}
              className={`doc-item${resume.id === selectedId ? ' active' : ''}`}
              onClick={() => {
                onSelect(resume.id)
                onClose()
              }}
              title={resume.title}
            >
              <span className="doc-icon">
                <FileText size={15} />
              </span>
              <span className="doc-info">
                <span className="doc-title">{resume.title}</span>
                <span className="doc-meta">Edited {timeAgo(resume.updatedAt)}</span>
              </span>
              <CompileDot resume={resume} />
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          {health === null && (
            <div className="engine-chip">
              <Loader2 size={14} className="spin" />
              <span>Checking LaTeX…</span>
            </div>
          )}

          {health?.available && (
            <div className="engine-chip ok">
              <span className="dot dot-ok" />
              <span>
                {health.engine} <span className="engine-note">ready</span>
              </span>
            </div>
          )}

          {health && !health.available && (
            <div className="engine-warning">
              <div className="engine-warning-title">
                <AlertTriangle size={14} />
                LaTeX not found
              </div>
              <p>
                Install Tectonic with <code>brew install tectonic</code>, then recheck.
              </p>
              <button className="ghost-btn" onClick={onRecheck} disabled={checkingHealth}>
                {checkingHealth ? (
                  <Loader2 size={13} className="spin" />
                ) : (
                  <RefreshCw size={13} />
                )}
                Recheck
              </button>
            </div>
          )}

          <p className="footer-hint">Files are stored locally in ./data</p>
        </div>
      </aside>
    </>
  )
}
