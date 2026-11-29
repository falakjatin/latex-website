export interface AuthUser {
  email: string
  name: string
  picture: string | null
  sub: string | null
}

export interface AuthSession {
  authEnabled: boolean
  user: AuthUser | null
}

export interface DriveStatus {
  authEnabled: boolean
  available: boolean
  connected: boolean
  folderName: string | null
}

export interface ResumeSummary {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  compiledAt: string | null
  lastCompileOk: boolean | null
}

export interface Resume extends ResumeSummary {
  content: string
  pdfUrl: string | null
}

export interface Template {
  id: string
  name: string
  description: string
  content: string
}

export interface Health {
  ok: boolean
  engine: string | null
  available: boolean
  message: string
}

export interface CompileSuccess {
  ok: true
  engine: string
  error: null
  log: string
  pdfUrl: string
}

export interface CompileFailure {
  ok: false
  engine: string | null
  error: string
  log: string
}
