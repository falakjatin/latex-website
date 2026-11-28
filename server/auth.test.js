// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

vi.mock('./latex.js', () => ({
  detectEngine: vi.fn(),
  compileLatex: vi.fn(),
}))

import { createApp } from './app.js'
import { initStore } from './store.js'
import {
  allowedEmails,
  createOAuthState,
  createSessionValue,
  isEmailAllowed,
  parseCookies,
  readSessionValue,
  serializeCookie,
} from './auth.js'

const AUTH_ENV = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REDIRECT_URI',
  'ALLOWED_EMAILS',
  'SESSION_SECRET',
]

let app
let dir
let savedEnv
const fetchMock = vi.fn()

beforeAll(() => {
  app = createApp()
  savedEnv = Object.fromEntries(AUTH_ENV.map((key) => [key, process.env[key]]))
})

beforeEach(async () => {
  for (const key of AUTH_ENV) delete process.env[key]

  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'resume-auth-test-'))
  process.env.DATA_DIR = dir
  await initStore()

  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(async () => {
  for (const key of AUTH_ENV) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
  delete process.env.DATA_DIR
  await fs.rm(dir, { recursive: true, force: true })
})

function enableAuth() {
  process.env.GOOGLE_CLIENT_ID = 'test-client-id'
  process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret'
}

function fakeResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  }
}

function fakeGoogle(profile = {}) {
  fetchMock
    .mockResolvedValueOnce(fakeResponse({ access_token: 'access-token' }))
    .mockResolvedValueOnce(
      fakeResponse({
        email: 'ada@example.com',
        email_verified: true,
        name: 'Ada Lovelace',
        picture: 'https://example.com/ada.png',
        sub: 'google-123',
        ...profile,
      }),
    )
}

async function signIn(profile = {}) {
  fetchMock.mockReset()
  fakeGoogle(profile)

  const { state, signed } = await createOAuthState()
  const response = await request(app)
    .get('/api/auth/google/callback')
    .set('Cookie', `resume_oauth_state=${signed}`)
    .query({ code: 'auth-code', state })

  expect(response.status).toBe(302)
  const cookie = cookieFrom(response, 'resume_session')
  expect(cookie).toBeTruthy()
  return cookie
}

function cookieFrom(response, name) {
  const cookies = response.headers['set-cookie'] ?? []
  const match = cookies.find((cookie) => cookie.startsWith(`${name}=`))
  return match ? match.split(';')[0] : null
}

function authErrorFrom(response) {
  return new URL(response.headers.location, 'http://localhost').searchParams.get('auth_error')
}

describe('auth helpers', () => {
  it('parses and serializes cookies', () => {
    expect(parseCookies('a=1; b=hello%20world; bad')).toEqual({
      a: '1',
      b: 'hello world',
    })

    const cookie = serializeCookie('name', 'a b', { maxAge: 5_000, path: '/x', secure: true })
    expect(cookie).toContain('name=a%20b')
    expect(cookie).toContain('Path=/x')
    expect(cookie).toContain('Max-Age=5')
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Lax')
    expect(cookie).toContain('Secure')
  })

  it('parses the allowed email list', () => {
    process.env.ALLOWED_EMAILS = ' Ada@Example.com, grace@example.com ,, '
    expect(allowedEmails()).toEqual(['ada@example.com', 'grace@example.com'])
    expect(isEmailAllowed('ADA@example.com')).toBe(true)
    expect(isEmailAllowed('other@example.com')).toBe(false)
    delete process.env.ALLOWED_EMAILS
    expect(isEmailAllowed('anyone@example.com')).toBe(true)
  })

  it('accepts signed sessions and rejects tampered ones', async () => {
    process.env.SESSION_SECRET = 'test-secret'
    const value = await createSessionValue({ email: 'ada@example.com', name: 'Ada' })

    expect(await readSessionValue(value)).toMatchObject({ email: 'ada@example.com', name: 'Ada' })
    expect(await readSessionValue(`${value}x`)).toBeNull()
    expect(await readSessionValue('not-a-session')).toBeNull()
  })
})

describe('when Google auth is not configured', () => {
  it('reports auth as disabled and keeps resumes public', async () => {
    const session = await request(app).get('/api/auth/session')
    expect(session.status).toBe(200)
    expect(session.body).toEqual({ authEnabled: false, user: null })

    const created = await request(app)
      .post('/api/resumes')
      .send({ title: 'Public', templateId: 'blank' })
    expect(created.status).toBe(201)
  })

  it('does not start a sign-in flow', async () => {
    const response = await request(app).get('/api/auth/google')
    expect(response.status).toBe(503)
    expect(response.body.error).toMatch(/not configured/i)
  })
})

describe('when Google auth is configured', () => {
  it('protects resume routes but leaves health and templates public', async () => {
    enableAuth()

    const resumes = await request(app).get('/api/resumes')
    expect(resumes.status).toBe(401)
    expect(resumes.body).toMatchObject({ authRequired: true })

    expect((await request(app).get('/api/health')).status).toBe(200)
    expect((await request(app).get('/api/templates')).status).toBe(200)
  })

  it('starts the OAuth flow with a signed state cookie', async () => {
    enableAuth()

    const response = await request(app)
      .get('/api/auth/google')
      .set('x-forwarded-host', 'resumes.example.com')
      .set('x-forwarded-proto', 'https')

    expect(response.status).toBe(302)
    const location = new URL(response.headers.location)
    expect(location.origin).toBe('https://accounts.google.com')
    expect(location.searchParams.get('client_id')).toBe('test-client-id')
    expect(location.searchParams.get('redirect_uri')).toBe(
      'https://resumes.example.com/api/auth/google/callback',
    )
    expect(location.searchParams.get('state')).toBeTruthy()
    expect(location.searchParams.get('scope')).toContain('email')

    const stateCookie = cookieFrom(response, 'resume_oauth_state')
    expect(stateCookie).toBeTruthy()
    const setCookie = response.headers['set-cookie'].join(';')
    expect(setCookie).toContain('Path=/api/auth')
    expect(setCookie).toContain('Secure')
  })

  it('rejects a callback with an invalid state', async () => {
    enableAuth()

    const response = await request(app)
      .get('/api/auth/google/callback')
      .query({ code: 'abc', state: 'forged' })

    expect(response.status).toBe(302)
    expect(authErrorFrom(response)).toMatch(/expired/i)
    expect(cookieFrom(response, 'resume_oauth_state')).toBeTruthy()
    expect(response.headers['set-cookie'].join(';')).toContain('Max-Age=0')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('completes sign-in and returns a session for an allowed account', async () => {
    enableAuth()
    process.env.GOOGLE_REDIRECT_URI = 'https://resumes.example.com/api/auth/google/callback'
    process.env.ALLOWED_EMAILS = 'ada@example.com'
    fakeGoogle()

    const { state, signed } = await createOAuthState()
    const response = await request(app)
      .get('/api/auth/google/callback')
      .set('Cookie', `resume_oauth_state=${signed}`)
      .query({ code: 'auth-code', state })

    expect(response.status).toBe(302)
    expect(response.headers.location).toBe('/')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0][0]).toBe('https://oauth2.googleapis.com/token')
    expect(String(fetchMock.mock.calls[0][1].body)).toContain('code=auth-code')
    expect(String(fetchMock.mock.calls[0][1].body)).toContain(
      'redirect_uri=https%3A%2F%2Fresumes.example.com%2Fapi%2Fauth%2Fgoogle%2Fcallback',
    )

    const sessionCookie = cookieFrom(response, 'resume_session')
    expect(sessionCookie).toBeTruthy()

    const session = await request(app)
      .get('/api/auth/session')
      .set('Cookie', sessionCookie)
    expect(session.status).toBe(200)
    expect(session.body).toMatchObject({
      authEnabled: true,
      user: {
        email: 'ada@example.com',
        name: 'Ada Lovelace',
        picture: 'https://example.com/ada.png',
        sub: 'google-123',
      },
    })
  })

  it('rejects an unverified Google email', async () => {
    enableAuth()
    fakeGoogle({ email_verified: false })

    const { state, signed } = await createOAuthState()
    const response = await request(app)
      .get('/api/auth/google/callback')
      .set('Cookie', `resume_oauth_state=${signed}`)
      .query({ code: 'auth-code', state })

    expect(response.status).toBe(302)
    expect(authErrorFrom(response)).toMatch(/verified email/i)
    expect(cookieFrom(response, 'resume_session')).toBeNull()
  })

  it('rejects an account outside the allowlist', async () => {
    enableAuth()
    process.env.ALLOWED_EMAILS = 'someone-else@example.com'
    fakeGoogle()

    const { state, signed } = await createOAuthState()
    const response = await request(app)
      .get('/api/auth/google/callback')
      .set('Cookie', `resume_oauth_state=${signed}`)
      .query({ code: 'auth-code', state })

    expect(response.status).toBe(302)
    expect(authErrorFrom(response)).toMatch(/not allowed/i)
    expect(cookieFrom(response, 'resume_session')).toBeNull()
  })

  it('reports a cancelled Google consent screen', async () => {
    enableAuth()

    const response = await request(app)
      .get('/api/auth/google/callback')
      .query({ error: 'access_denied' })

    expect(response.status).toBe(302)
    expect(authErrorFrom(response)).toMatch(/cancelled/i)
  })

  it('rejects a tampered session cookie', async () => {
    enableAuth()
    process.env.SESSION_SECRET = 'test-secret'

    const response = await request(app)
      .get('/api/resumes')
      .set('Cookie', 'resume_session=tampered.value')

    expect(response.status).toBe(401)
  })

  it('clears the session cookie on logout', async () => {
    enableAuth()
    const response = await request(app).post('/api/auth/logout')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ ok: true })
    const cookie = cookieFrom(response, 'resume_session')
    expect(cookie).toBeTruthy()
    expect(response.headers['set-cookie'].join(';')).toContain('Max-Age=0')
  })

  it('shows each account only the resumes it owns', async () => {
    enableAuth()
    process.env.ALLOWED_EMAILS = 'ada@example.com,grace@example.com'

    const adaCookie = await signIn({ email: 'ada@example.com', sub: 'sub-ada' })
    const created = await request(app)
      .post('/api/resumes')
      .set('Cookie', adaCookie)
      .send({ title: 'Ada Resume', templateId: 'blank' })
    expect(created.status).toBe(201)
    const resumeId = created.body.resume.id

    const graceCookie = await signIn({ email: 'grace@example.com', sub: 'sub-grace' })

    const graceList = await request(app).get('/api/resumes').set('Cookie', graceCookie)
    expect(graceList.body.resumes).toEqual([])

    const adaList = await request(app).get('/api/resumes').set('Cookie', adaCookie)
    expect(adaList.body.resumes.map((resume) => resume.id)).toEqual([resumeId])

    const asGrace = (method, url) => request(app)[method](url).set('Cookie', graceCookie)
    expect((await asGrace('get', `/api/resumes/${resumeId}`)).status).toBe(404)
    expect((await asGrace('put', `/api/resumes/${resumeId}`).send({ title: 'Nope' })).status).toBe(404)
    expect((await asGrace('delete', `/api/resumes/${resumeId}`)).status).toBe(404)
    expect((await asGrace('post', `/api/resumes/${resumeId}/duplicate`)).status).toBe(404)
    expect((await asGrace('get', `/api/resumes/${resumeId}/pdf`)).status).toBe(404)

    expect((await request(app).get(`/api/resumes/${resumeId}`).set('Cookie', adaCookie)).status).toBe(200)
  })

  it('adopts resumes created before sign-in into the first account', async () => {
    const local = await request(app)
      .post('/api/resumes')
      .send({ title: 'Local', templateId: 'blank' })
    expect(local.status).toBe(201)

    enableAuth()
    process.env.ALLOWED_EMAILS = 'ada@example.com,grace@example.com'

    const adaCookie = await signIn({ email: 'ada@example.com', sub: 'sub-ada' })
    const adaList = await request(app).get('/api/resumes').set('Cookie', adaCookie)
    expect(adaList.body.resumes.map((resume) => resume.id)).toEqual([local.body.resume.id])

    const graceCookie = await signIn({ email: 'grace@example.com', sub: 'sub-grace' })
    const graceList = await request(app).get('/api/resumes').set('Cookie', graceCookie)
    expect(graceList.body.resumes).toEqual([])
  })
})
