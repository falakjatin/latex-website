import crypto from 'node:crypto'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { DRIVE_SCOPE } from './drive.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

export const COOKIES = {
  session: 'resume_session',
  state: 'resume_oauth_state',
  driveIntent: 'resume_drive_intent',
}

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const STATE_TTL_MS = 10 * 60 * 1000

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo'

const secretCache = new Map()
const pendingSecrets = new Map()

function dataDir() {
  return process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data')
}

export function isAuthEnabled() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
}

export function allowedEmails() {
  return (process.env.ALLOWED_EMAILS ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
}

export function isEmailAllowed(email) {
  const list = allowedEmails()
  if (list.length === 0) return true
  return list.includes(String(email).trim().toLowerCase())
}

async function loadOrCreateSecret(file) {
  try {
    const existing = (await fs.readFile(file, 'utf8')).trim()
    if (existing) {
      secretCache.set(file, existing)
      return existing
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }

  const generated = crypto.randomBytes(32).toString('hex')
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, generated, { mode: 0o600 })
  secretCache.set(file, generated)
  return generated
}

export async function getSessionSecret() {
  const configured = process.env.SESSION_SECRET
  if (configured) return configured

  const file = path.join(dataDir(), '.session-secret')
  if (secretCache.has(file)) return secretCache.get(file)
  if (pendingSecrets.has(file)) return pendingSecrets.get(file)

  const pending = loadOrCreateSecret(file)
  pendingSecrets.set(file, pending)
  try {
    return await pending
  } finally {
    pendingSecrets.delete(file)
  }
}

function hmac(value, secret) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url')
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  return left.length === right.length && crypto.timingSafeEqual(left, right)
}

export async function createSessionValue(user) {
  const secret = await getSessionSecret()
  const payload = Buffer.from(
    JSON.stringify({
      email: user.email,
      name: user.name,
      picture: user.picture ?? null,
      sub: user.sub ?? null,
      exp: Date.now() + SESSION_TTL_MS,
    }),
  ).toString('base64url')

  return `${payload}.${hmac(payload, secret)}`
}

export async function readSessionValue(value) {
  if (!value || typeof value !== 'string') return null

  const separator = value.lastIndexOf('.')
  if (separator <= 0) return null

  const payload = value.slice(0, separator)
  const signature = value.slice(separator + 1)
  const secret = await getSessionSecret()
  if (!safeEqual(signature, hmac(payload, secret))) return null

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (!data || typeof data.email !== 'string' || typeof data.exp !== 'number') return null
    if (data.exp <= Date.now()) return null
    return {
      email: data.email,
      name: typeof data.name === 'string' ? data.name : data.email,
      picture: typeof data.picture === 'string' ? data.picture : null,
      sub: typeof data.sub === 'string' ? data.sub : null,
    }
  } catch {
    return null
  }
}

export async function createOAuthState() {
  const secret = await getSessionSecret()
  const state = crypto.randomBytes(24).toString('base64url')
  return { state, signed: `${state}.${hmac(state, secret)}` }
}

export async function verifyOAuthState(state, signed) {
  if (!state || !signed || typeof state !== 'string' || typeof signed !== 'string') {
    return false
  }

  const separator = signed.lastIndexOf('.')
  if (separator <= 0) return false

  const cookieState = signed.slice(0, separator)
  const signature = signed.slice(separator + 1)
  if (!safeEqual(state, cookieState)) return false

  const secret = await getSessionSecret()
  return safeEqual(signature, hmac(cookieState, secret))
}

export function parseCookies(header = '') {
  const cookies = {}
  for (const part of String(header).split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    const name = part.slice(0, separator).trim()
    if (!name) continue
    const raw = part.slice(separator + 1).trim()
    try {
      cookies[name] = decodeURIComponent(raw)
    } catch {
      cookies[name] = raw
    }
  }
  return cookies
}

export function serializeCookie(name, value, { maxAge, path: cookiePath = '/', secure = false } = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${cookiePath}`,
    'HttpOnly',
    'SameSite=Lax',
  ]
  if (typeof maxAge === 'number') {
    parts.push(`Max-Age=${Math.max(0, Math.floor(maxAge / 1000))}`)
  }
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

export function isSecureRequest(req) {
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'http')
    .split(',')[0]
    .trim()
  return proto === 'https'
}

export function requestOrigin(req) {
  const host = (req.get('x-forwarded-host') || req.get('host') || '')
    .split(',')[0]
    .trim()
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'http')
    .split(',')[0]
    .trim()

  if (host) return `${proto}://${host}`

  const referer = req.get('referer')
  if (referer) {
    try {
      return new URL(referer).origin
    } catch {
      /* fall through */
    }
  }

  return `http://localhost:${process.env.PORT || 3001}`
}

export function googleRedirectUri(req) {
  if (process.env.GOOGLE_REDIRECT_URI) return process.env.GOOGLE_REDIRECT_URI
  return `${requestOrigin(req)}/api/auth/google/callback`
}

export function buildGoogleAuthUrl(req, state, { drive = false } = {}) {
  const scope = drive
    ? `openid email profile ${DRIVE_SCOPE}`
    : 'openid email profile'
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: googleRedirectUri(req),
    response_type: 'code',
    scope,
    state,
    prompt: drive ? 'consent' : 'select_account',
  })
  if (drive) {
    params.set('access_type', 'offline')
    params.set('include_granted_scopes', 'true')
  }
  return `${GOOGLE_AUTH_URL}?${params.toString()}`
}

export async function exchangeGoogleCode(code, redirectUri) {
  const body = new URLSearchParams({
    code,
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  })

  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15_000),
  })

  if (!response.ok) {
    throw new Error(`Google token exchange failed with status ${response.status}`)
  }

  const data = await response.json()
  if (!data || typeof data.access_token !== 'string') {
    throw new Error('Google token exchange did not return an access token')
  }
  return data
}

export async function fetchGoogleProfile(accessToken) {
  const response = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  })

  if (!response.ok) {
    throw new Error(`Google userinfo request failed with status ${response.status}`)
  }

  return response.json()
}

export async function currentUser(req) {
  if (!isAuthEnabled()) return null
  const cookies = parseCookies(req.headers.cookie)
  return readSessionValue(cookies[COOKIES.session])
}

export function ownerKeyForUser(user) {
  if (!user) return null
  if (typeof user.sub === 'string' && user.sub.trim()) {
    return `google:${user.sub.trim()}`
  }
  if (typeof user.email === 'string' && user.email.trim()) {
    return `email:${user.email.trim().toLowerCase()}`
  }
  return null
}
