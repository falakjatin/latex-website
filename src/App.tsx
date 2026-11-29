import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Code2,
  Columns2,
  Copy,
  Download,
  Eye,
  FileText,
  Loader2,
  Menu,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'

import { ApiError, api } from './api'
import type {
  AuthSession,
  CompileFailure,
  DriveStatus,
  Health,
  Resume,
  ResumeSummary,
  Template,
} from './types'
import { Editor } from './components/Editor'
import { Sidebar } from './components/Sidebar'
import { Preview, type CompileError } from './components/Preview'
import { NewResumeModal } from './components/NewResumeModal'
import { LoginScreen } from './components/LoginScreen'
import { slugify } from './utils'

type ViewMode = 'split' | 'editor' | 'preview'
type Toast = { message: string; tone: 'ok' | 'error' }

const VIEW_MODES: { mode: ViewMode; label: string; icon: typeof Columns2 }[] = [
  { mode: 'split', label: 'Split view', icon: Columns2 },
  { mode: 'editor', label: 'Editor only', icon: Code2 },
  { mode: 'preview', label: 'Preview only', icon: Eye },
]

function summaryOf(resume: Resume): ResumeSummary {
  const { id, title, createdAt, updatedAt, compiledAt, lastCompileOk } = resume
  return { id, title, createdAt, updatedAt, compiledAt, lastCompileOk }
}

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [sessionError, setSessionError] = useState<string | null>(null)
  const [sessionAttempt, setSessionAttempt] = useState(0)
  const [authError, setAuthError] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('auth_error'),
  )

  const [resumes, setResumes] = useState<ResumeSummary[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [health, setHealth] = useState<Health | null>(null)
  const [checkingHealth, setCheckingHealth] = useState(true)
  const [drive, setDrive] = useState<DriveStatus | null>(null)
  const [driveBusy, setDriveBusy] = useState(false)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [resume, setResume] = useState<Resume | null>(null)
  const [doc, setDoc] = useState('')
  const [title, setTitle] = useState('')
  const [loadingResume, setLoadingResume] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [compiling, setCompiling] = useState(false)
  const [compileError, setCompileError] = useState<CompileError | null>(null)

  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const stored = localStorage.getItem('resume-studio:view')
    return stored === 'editor' || stored === 'preview' || stored === 'split'
      ? stored
      : 'split'
  })
  const [query, setQuery] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(false)

  const [modalOpen, setModalOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [toast, setToast] = useState<Toast | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const compilingRef = useRef(false)

  const flash = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => {
    window.clearTimeout(toastTimer.current)
    setToast({ message, tone })
    toastTimer.current = window.setTimeout(() => setToast(null), 3200)
  }, [])

  useEffect(() => () => window.clearTimeout(toastTimer.current), [])

  useEffect(() => {
    let cancelled = false
    setCheckingSession(true)
    setSessionError(null)

    api
      .getSession()
      .then((value) => {
        if (cancelled) return
        setSession(value)
        setCheckingSession(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setSessionError(err instanceof Error ? err.message : 'Could not reach the server.')
        setCheckingSession(false)
      })

    return () => {
      cancelled = true
    }
  }, [sessionAttempt])

  useEffect(() => {
    if (!authError) return
    const url = new URL(window.location.href)
    if (!url.searchParams.has('auth_error')) return
    url.searchParams.delete('auth_error')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  }, [authError])

  useEffect(() => {
    const url = new URL(window.location.href)
    const connected = url.searchParams.get('drive')
    const error = url.searchParams.get('drive_error')
    if (!connected && !error) return

    if (error) flash(error, 'error')
    else flash('Google Drive connected')

    url.searchParams.delete('drive')
    url.searchParams.delete('drive_error')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  }, [flash])

  useEffect(() => {
    const onUnauthorized = () => {
      setSession((prev) => (prev && prev.authEnabled ? { ...prev, user: null } : prev))
    }
    window.addEventListener('resume-studio:unauthorized', onUnauthorized)
    return () => window.removeEventListener('resume-studio:unauthorized', onUnauthorized)
  }, [])

  const signOut = useCallback(async () => {
    try {
      await api.logout()
    } catch {
      /* Clear the local session even if the server is unreachable. */
    }
    setAuthError(null)
    setSession((prev) => (prev ? { ...prev, user: null } : prev))
  }, [])

  const handleDisconnectDrive = useCallback(async () => {
    if (
      !window.confirm(
        'Disconnect Google Drive? Your documents stay in Drive and a copy is saved locally so you can keep working.',
      )
    ) {
      return
    }
    setDriveBusy(true)
    try {
      await api.disconnectDrive()
      setDrive((prev) => (prev ? { ...prev, connected: false, folderName: null } : prev))
      const list = await api.listResumes()
      setResumes(list.resumes)
      setSelectedId(list.resumes[0]?.id ?? null)
      flash('Google Drive disconnected')
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not disconnect Google Drive.', 'error')
    } finally {
      setDriveBusy(false)
    }
  }, [flash])

  const checkHealth = useCallback(async () => {
    setCheckingHealth(true)
    try {
      setHealth(await api.health())
    } catch {
      setHealth({
        ok: false,
        engine: null,
        available: false,
        message: 'Could not reach the server.',
      })
    } finally {
      setCheckingHealth(false)
    }
  }, [])

  const canLoadWorkspace =
    !checkingSession && !sessionError && (!session?.authEnabled || Boolean(session.user))

  useEffect(() => {
    if (!canLoadWorkspace) return
    let cancelled = false
    ;(async () => {
      const [list, healthResult, templateResult, driveResult] = await Promise.allSettled([
        api.listResumes(),
        api.health(),
        api.listTemplates(),
        api.getDriveStatus(),
      ])
      if (cancelled) return

      if (list.status === 'fulfilled') {
        setResumes(list.value.resumes)
        if (list.value.resumes[0]) setSelectedId(list.value.resumes[0].id)
      } else {
        setLoadError(list.reason instanceof Error ? list.reason.message : 'Failed to load.')
      }

      if (healthResult.status === 'fulfilled') setHealth(healthResult.value)
      else {
        setHealth({
          ok: false,
          engine: null,
          available: false,
          message: 'Could not reach the server.',
        })
      }
      setCheckingHealth(false)

      if (templateResult.status === 'fulfilled') setTemplates(templateResult.value.templates)
      if (driveResult.status === 'fulfilled') setDrive(driveResult.value)
    })()
    return () => {
      cancelled = true
    }
  }, [canLoadWorkspace])

  useEffect(() => {
    if (!selectedId) {
      setResume(null)
      setDoc('')
      setTitle('')
      return
    }

    let cancelled = false
    setLoadingResume(true)
    setLoadError(null)
    api
      .getResume(selectedId)
      .then(({ resume: loaded }) => {
        if (cancelled) return
        setResume(loaded)
        setDoc(loaded.content)
        setTitle(loaded.title)
        setSaveError(false)
        setCompileError(null)
        setLoadingResume(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setLoadError(err instanceof Error ? err.message : 'Failed to load document.')
        setLoadingResume(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedId, reloadToken])

  useEffect(() => {
    document.title = title ? `${title} · Resume Studio` : 'Resume Studio'
  }, [title])

  useEffect(() => {
    localStorage.setItem('resume-studio:view', viewMode)
  }, [viewMode])

  const dirty = Boolean(resume) && (doc !== resume?.content || title !== resume?.title)

  const persist = useCallback(async (): Promise<boolean> => {
    if (!resume || resume.id !== selectedId) return false
    setSaving(true)
    setSaveError(false)
    try {
      const { resume: saved } = await api.updateResume(resume.id, {
        title,
        content: doc,
      })
      setResume((prev) => (prev && prev.id === saved.id ? { ...prev, ...saved } : prev))
      setResumes((prev) =>
        prev.map((item) => (item.id === saved.id ? { ...item, ...summaryOf(saved) } : item)),
      )
      setTitle((prev) => (prev.trim() === '' ? saved.title : prev))
      return true
    } catch {
      setSaveError(true)
      return false
    } finally {
      setSaving(false)
    }
  }, [resume, selectedId, title, doc])

  useEffect(() => {
    if (!resume || resume.id !== selectedId || loadingResume) return
    if (doc === resume.content && title === resume.title) return
    const timer = window.setTimeout(() => {
      void persist()
    }, 900)
    return () => window.clearTimeout(timer)
  }, [doc, title, resume, selectedId, loadingResume, persist])

  const compile = useCallback(async () => {
    if (!resume || resume.id !== selectedId || compilingRef.current) return
    compilingRef.current = true

    try {
      if (doc !== resume.content || title !== resume.title) {
        const saved = await persist()
        if (!saved) return
      }

      setCompiling(true)
      setCompileError(null)
      const result = await api.compileResume(resume.id)
      if (result.ok) {
        const compiledAt = new Date().toISOString()
        setResume((prev) =>
          prev && prev.id === resume.id
            ? { ...prev, pdfUrl: result.pdfUrl, compiledAt, lastCompileOk: true }
            : prev,
        )
        setResumes((prev) =>
          prev.map((item) =>
            item.id === resume.id ? { ...item, compiledAt, lastCompileOk: true } : item,
          ),
        )
        flash('PDF compiled')
      }
    } catch (err) {
      if (err instanceof ApiError) {
        const data = err.data as Partial<CompileFailure> | null
        setCompileError({
          error: data?.error ?? err.message,
          log: data?.log ?? '',
        })
      } else {
        setCompileError({
          error: err instanceof Error ? err.message : 'Compilation failed.',
          log: '',
        })
      }
      setResume((prev) =>
        prev && prev.id === resume.id ? { ...prev, lastCompileOk: false } : prev,
      )
      setResumes((prev) =>
        prev.map((item) =>
          item.id === resume.id ? { ...item, lastCompileOk: false } : item,
        ),
      )
    } finally {
      compilingRef.current = false
      setCompiling(false)
    }
  }, [resume, selectedId, doc, title, persist, flash])

  const actionsRef = useRef({
    save: () => {},
    compile: () => {},
    enabled: true,
  })
  actionsRef.current = {
    save: () => {
      void persist()
    },
    compile: () => {
      void compile()
    },
    enabled: !modalOpen,
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.defaultPrevented) return
      if (!actionsRef.current.enabled) return
      if (event.key.toLowerCase() === 's') {
        event.preventDefault()
        actionsRef.current.save()
      } else if (event.key === 'Enter') {
        event.preventDefault()
        actionsRef.current.compile()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  const selectResume = useCallback(
    (id: string) => {
      if (id === selectedId) return
      if (resume && (doc !== resume.content || title !== resume.title)) {
        void api.updateResume(resume.id, { title, content: doc }).catch(() => {})
      }
      setSelectedId(id)
    },
    [selectedId, resume, doc, title],
  )

  const handleCreate = useCallback(
    async (input: { title: string; templateId: string }) => {
      setCreating(true)
      setCreateError(null)
      try {
        const { resume: created } = await api.createResume({
          title: input.title || undefined,
          templateId: input.templateId,
        })
        setResumes((prev) => [summaryOf(created), ...prev])
        setModalOpen(false)
        setResume(created)
        setDoc(created.content)
        setTitle(created.title)
        setSaveError(false)
        setCompileError(null)
        setSelectedId(created.id)
        flash('Document created')
      } catch (err) {
        setCreateError(err instanceof Error ? err.message : 'Could not create document.')
      } finally {
        setCreating(false)
      }
    },
    [flash],
  )

  const handleDuplicate = useCallback(async () => {
    if (!resume) return
    if (doc !== resume.content || title !== resume.title) {
      const saved = await persist()
      if (!saved) return
    }
    try {
      const { resume: copy } = await api.duplicateResume(resume.id)
      const list = await api.listResumes()
      setResumes(list.resumes)
      setResume(copy)
      setDoc(copy.content)
      setTitle(copy.title)
      setSaveError(false)
      setCompileError(null)
      setSelectedId(copy.id)
      flash('Document duplicated')
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not duplicate.', 'error')
    }
  }, [resume, doc, title, persist, flash])

  const handleDelete = useCallback(async () => {
    if (!resume) return
    if (!window.confirm(`Delete “${resume.title}”? This cannot be undone.`)) return
    try {
      await api.deleteResume(resume.id)
      const remaining = resumes.filter((item) => item.id !== resume.id)
      setResumes(remaining)
      if (selectedId === resume.id) {
        setSelectedId(remaining[0]?.id ?? null)
      }
      flash('Document deleted')
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not delete.', 'error')
    }
  }, [resume, resumes, selectedId, flash])

  const handleDownload = useCallback(() => {
    if (!resume?.pdfUrl) return
    const anchor = document.createElement('a')
    anchor.href = resume.pdfUrl
    anchor.download = `${slugify(title)}.pdf`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
  }, [resume, title])

  const handleImportFile = useCallback(
    async (file: File) => {
      if (file.size > 1_000_000) {
        flash('File is too large (max 1 MB).', 'error')
        return
      }
      try {
        const content = await file.text()
        if (!content.trim()) {
          flash('That file is empty.', 'error')
          return
        }
        const title = file.name.replace(/\.(tex|latex|txt)$/i, '') || 'Imported document'
        const { resume: imported } = await api.createResume({ title, content })
        setResumes((prev) => [summaryOf(imported), ...prev])
        setResume(imported)
        setDoc(imported.content)
        setTitle(imported.title)
        setSaveError(false)
        setCompileError(null)
        setSelectedId(imported.id)
        flash(`Imported “${imported.title}”`)
      } catch (err) {
        flash(err instanceof Error ? err.message : 'Import failed.', 'error')
      }
    },
    [flash],
  )

  const openNew = () => {
    setCreateError(null)
    setModalOpen(true)
  }

  const showDocument = Boolean(selectedId) && Boolean(resume) && resume?.id === selectedId && !loadError

  if (checkingSession) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="brand-mark login-mark">
            <Loader2 size={20} className="spin" />
          </div>
          <h1>Resume Studio</h1>
          <p className="login-copy">Checking your session…</p>
        </div>
      </div>
    )
  }

  if (sessionError) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="login-mark login-mark-error">
            <AlertCircle size={22} />
          </div>
          <h1>Couldn’t reach Resume Studio</h1>
          <p className="login-copy">{sessionError}</p>
          <button
            className="primary-btn"
            onClick={() => setSessionAttempt((value) => value + 1)}
          >
            <RefreshCw size={15} />
            Try again
          </button>
        </div>
      </div>
    )
  }

  if (session?.authEnabled && !session.user) {
    return <LoginScreen error={authError} />
  }

  return (
    <div className="app">
      <Sidebar
        resumes={resumes}
        selectedId={selectedId}
        query={query}
        onQueryChange={setQuery}
        onSelect={selectResume}
        onNew={openNew}
        onImport={() => fileInputRef.current?.click()}
        health={health}
        checkingHealth={checkingHealth}
        onRecheck={() => void checkHealth()}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        user={session?.user ?? null}
        onSignOut={() => void signOut()}
        drive={drive}
        driveBusy={driveBusy}
        onDisconnectDrive={() => void handleDisconnectDrive()}
      />

      <main className="main">
        {!selectedId && !loadError && (
          <div className="empty-state">
            <button
              className="icon-btn menu-btn floating-menu"
              onClick={() => setSidebarOpen(true)}
              title="Open menu"
            >
              <Menu size={18} />
            </button>
            <div className="empty-art">
              <div className="empty-icon">
                <FileText size={30} />
              </div>
              <span className="empty-rule r1" />
              <span className="empty-rule r2" />
              <span className="empty-rule r3" />
            </div>
            <h1>Your LaTeX resume workspace</h1>
            <p>
              Write in LaTeX, compile locally, and keep every version of your resume in one
              place.
            </p>
            <button className="primary-btn large" onClick={openNew}>
              <Plus size={16} />
              Create your first document
            </button>
            <span className="empty-hint">
              Tip: press <kbd>⌘</kbd> + <kbd>↵</kbd> to compile from the editor.
            </span>
            {health && !health.available && (
              <div className="engine-banner inline">
                <AlertTriangle size={15} />
                <span>{health.message}</span>
                <button className="link-btn" onClick={() => void checkHealth()}>
                  Recheck
                </button>
              </div>
            )}
          </div>
        )}

        {loadError && (
          <div className="empty-state">
            <div className="empty-icon error">
              <AlertCircle size={28} />
            </div>
            <h1>Couldn’t load this document</h1>
            <p>{loadError}</p>
            <button
              className="primary-btn"
              onClick={() => {
                if (selectedId) {
                  setLoadError(null)
                  setReloadToken((value) => value + 1)
                } else {
                  window.location.reload()
                }
              }}
            >
              <RefreshCw size={15} />
              Try again
            </button>
          </div>
        )}

        {!loadError && selectedId && !showDocument && (
          <div className="loading-state">
            <Loader2 size={22} className="spin" />
            <span>Opening document…</span>
          </div>
        )}

        {!loadError && showDocument && resume && (
          <>
            <header className="doc-header">
              <button
                className="icon-btn menu-btn"
                onClick={() => setSidebarOpen(true)}
                title="Open menu"
              >
                <Menu size={18} />
              </button>

              <div className="doc-heading">
                <input
                  className="title-input"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Untitled Resume"
                  spellCheck={false}
                  maxLength={120}
                  aria-label="Document title"
                />
                <div
                  className={`save-status${
                    saveError ? ' error' : dirty || saving ? ' pending' : ''
                  }`}
                >
                  {saving ? (
                    <Loader2 size={12} className="spin" />
                  ) : saveError ? (
                    <AlertCircle size={12} />
                  ) : (
                    <span className={`dot ${dirty ? 'dot-warn' : 'dot-ok'}`} />
                  )}
                  {saving
                    ? 'Saving…'
                    : saveError
                      ? 'Save failed'
                      : dirty
                        ? 'Unsaved changes'
                        : 'All changes saved'}
                </div>
              </div>

              <div className="header-actions">
                <div className="segmented" role="group" aria-label="Layout">
                  {VIEW_MODES.map(({ mode, label, icon: Icon }) => (
                    <button
                      key={mode}
                      className={`seg-btn${viewMode === mode ? ' active' : ''}`}
                      onClick={() => setViewMode(mode)}
                      title={label}
                      aria-pressed={viewMode === mode}
                    >
                      <Icon size={15} />
                    </button>
                  ))}
                </div>
                <button
                  className="icon-btn"
                  onClick={handleDownload}
                  disabled={!resume.pdfUrl}
                  title="Download PDF"
                >
                  <Download size={16} />
                </button>
                <button className="icon-btn" onClick={() => void handleDuplicate()} title="Duplicate">
                  <Copy size={16} />
                </button>
                <button
                  className="icon-btn danger"
                  onClick={() => void handleDelete()}
                  title="Delete document"
                >
                  <Trash2 size={16} />
                </button>
                <button
                  className="compile-btn"
                  onClick={() => void compile()}
                  disabled={compiling}
                >
                  {compiling ? (
                    <Loader2 size={15} className="spin" />
                  ) : (
                    <Play size={15} />
                  )}
                  {compiling ? 'Compiling…' : 'Compile'}
                  <kbd>⌘↵</kbd>
                </button>
              </div>
            </header>

            {health && !health.available && (
              <div className="engine-banner">
                <AlertTriangle size={15} />
                <span>
                  No LaTeX engine detected. Install Tectonic with{' '}
                  <code>brew install tectonic</code> to compile PDFs.
                </span>
                <button className="link-btn" onClick={() => void checkHealth()}>
                  Recheck
                </button>
              </div>
            )}

            <div className={`workspace mode-${viewMode}`}>
              <section className="editor-pane">
                <header className="pane-head">
                  <div className="pane-title">
                    <Code2 size={14} />
                    main.tex
                  </div>
                  <div className="pane-actions">
                    <span className="file-hint">LaTeX · autosaves</span>
                  </div>
                </header>
                <div className="editor-scroll">
                  <Editor
                    key={resume.id}
                    value={doc}
                    onChange={setDoc}
                    onSave={() => void persist()}
                    onCompile={() => void compile()}
                  />
                </div>
              </section>

              <Preview
                resume={resume}
                compiling={compiling}
                compileError={compileError}
                onCompile={() => void compile()}
                onDismissError={() => setCompileError(null)}
              />
            </div>
          </>
        )}
      </main>

      <NewResumeModal
        open={modalOpen}
        templates={templates}
        creating={creating}
        error={createError}
        onClose={() => setModalOpen(false)}
        onCreate={(input) => void handleCreate(input)}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept=".tex,.latex,.txt,text/plain"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void handleImportFile(file)
        }}
      />

      {toast && (
        <div className={`toast ${toast.tone}`}>
          {toast.tone === 'ok' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
          {toast.message}
        </div>
      )}

      {loadingResume && showDocument && <div className="top-progress" aria-hidden="true" />}
    </div>
  )
}
