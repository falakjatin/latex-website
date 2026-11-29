import {
  AlertTriangle,
  FileText,
  HardDrive,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Unplug,
  Upload,
  X,
} from 'lucide-react'
import type { AuthUser, DriveStatus, Health, ResumeSummary } from '../types'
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
  user?: AuthUser | null
  onSignOut?: () => void
  drive?: DriveStatus | null
  driveBusy?: boolean
  onDisconnectDrive?: () => void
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
  user,
  onSignOut,
  drive,
  driveBusy = false,
  onDisconnectDrive,
}: SidebarProps) {
  const needle = query.trim().toLowerCase()
  const filtered = needle
    ? resumes.filter((r) => r.title.toLowerCase().includes(needle))
    : resumes

  const initials = user
    ? user.name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0])
        .join('')
        .toUpperCase() || user.email[0]?.toUpperCase() || '?'
    : ''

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

          {drive?.available && (
            drive.connected ? (
              <div className="drive-chip connected">
                <span className="drive-icon">
                  <HardDrive size={15} />
                </span>
                <span className="drive-info">
                  <span className="drive-title">Google Drive</span>
                  <span className="drive-sub">
                    {drive.folderName ?? 'Resume Studio'} · synced
                  </span>
                </span>
                {onDisconnectDrive && (
                  <button
                    className="icon-btn drive-action"
                    onClick={onDisconnectDrive}
                    disabled={driveBusy}
                    title="Disconnect Google Drive"
                    aria-label="Disconnect Google Drive"
                  >
                    {driveBusy ? (
                      <Loader2 size={14} className="spin" />
                    ) : (
                      <Unplug size={14} />
                    )}
                  </button>
                )}
              </div>
            ) : (
              <a className="drive-chip connect" href="/api/drive/connect">
                <span className="drive-icon">
                  <HardDrive size={15} />
                </span>
                <span className="drive-info">
                  <span className="drive-title">Connect Google Drive</span>
                  <span className="drive-sub">Save resumes to your own Drive</span>
                </span>
              </a>
            )
          )}

          {user && (
            <div className="user-chip">
              {user.picture ? (
                <img
                  className="user-avatar"
                  src={user.picture}
                  alt=""
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="user-avatar initials">{initials}</span>
              )}
              <span className="user-info">
                <span className="user-name">{user.name}</span>
                <span className="user-email">{user.email}</span>
              </span>
              {onSignOut && (
                <button
                  className="icon-btn signout-btn"
                  onClick={onSignOut}
                  title="Sign out"
                  aria-label="Sign out"
                >
                  <LogOut size={15} />
                </button>
              )}
            </div>
          )}

          <p className="footer-hint">
            {drive?.connected
              ? 'Saving to your Google Drive'
              : 'Files are stored locally in ./data'}
          </p>
        </div>
      </aside>
    </>
  )
}
