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
import {
  initStore,
  createResume as createLocalResume,
  getResume as getLocalResume,
  listResumes as listLocalResumes,
  updateResume as updateLocalResume,
} from './store.js'
import { createOAuthState, createSessionValue } from './auth.js'
import {
  DRIVE_FOLDER_NAME,
  clearDriveTokens,
  ensureDriveFolder,
  isDriveConnected,
  saveDriveTokens,
} from './drive.js'
import * as driveStore from './driveStore.js'

const FOLDER_MIME = 'application/vnd.google-apps.folder'
const OWNER = 'google:sub-ada'

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data),
    arrayBuffer: async () => Buffer.from(JSON.stringify(data)).buffer,
  }
}

function bufferResponse(buffer, status = 200) {
  const value = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(value.toString('utf8')),
    text: async () => value.toString('utf8'),
    arrayBuffer: async () =>
      value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength),
  }
}

function unescapeQuery(value) {
  return value.replace(/\\(.)/g, '$1')
}

class FakeDrive {
  constructor() {
    this.files = new Map()
    this.counter = 0
    this.tokenResponse = { access_token: 'fresh-token', expires_in: 3600 }
    this.profile = {
      email: 'ada@example.com',
      email_verified: true,
      name: 'Ada Lovelace',
      sub: 'sub-ada',
    }
  }

  nextId() {
    this.counter += 1
    return `file-${this.counter}`
  }

  add({ name, mimeType, parents = [], content = '' }) {
    const file = {
      id: this.nextId(),
      name,
      mimeType,
      parents,
      content: Buffer.isBuffer(content) ? content : Buffer.from(String(content)),
      modifiedTime: new Date().toISOString(),
    }
    this.files.set(file.id, file)
    return file
  }

  summary(file) {
    return {
      id: file.id,
      name: file.name,
      mimeType: file.mimeType,
      modifiedTime: file.modifiedTime,
      size: String(file.content.length),
    }
  }

  handle = async (url, options = {}) => {
    const parsed = new URL(url)
    const method = (options.method ?? 'GET').toUpperCase()

    if (parsed.hostname === 'oauth2.googleapis.com' && parsed.pathname === '/token') {
      return jsonResponse(this.tokenResponse)
    }
    if (parsed.hostname === 'oauth2.googleapis.com' && parsed.pathname === '/revoke') {
      return bufferResponse('', 200)
    }
    if (
      parsed.hostname === 'openidconnect.googleapis.com' &&
      parsed.pathname === '/v1/userinfo'
    ) {
      return jsonResponse(this.profile)
    }

    if (parsed.pathname === '/drive/v3/files' && method === 'GET') {
      const query = parsed.searchParams.get('q') ?? ''
      const parent = query.match(/'([^']+)' in parents/)?.[1]
      const name = query.match(/^name = '((?:[^'\\]|\\.)*)'/)?.[1]
      const wantsFolder = query.includes(FOLDER_MIME)

      let files = [...this.files.values()]
      if (parent) files = files.filter((file) => file.parents.includes(parent))
      if (name) files = files.filter((file) => file.name === unescapeQuery(name))
      if (wantsFolder) files = files.filter((file) => file.mimeType === FOLDER_MIME)

      return jsonResponse({ files: files.map((file) => this.summary(file)) })
    }

    if (parsed.pathname === '/drive/v3/files' && method === 'POST') {
      const metadata = JSON.parse(String(options.body ?? '{}'))
      const file = this.add({
        name: metadata.name,
        mimeType: metadata.mimeType,
        parents: metadata.parents ?? [],
      })
      return jsonResponse(this.summary(file))
    }

    if (parsed.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const contentType =
        options.headers?.['Content-Type'] ?? options.headers?.['content-type'] ?? ''
      const boundary = contentType.match(/boundary=(.+)$/)?.[1]
      const raw = Buffer.from(options.body)
      const parts = raw.toString('latin1').split(`--${boundary}`)
      const metaPart = parts[1] ?? ''
      const contentPart = parts[2] ?? ''
      const metaText = metaPart.slice(metaPart.indexOf('\r\n\r\n') + 4).trim()
      const metadata = JSON.parse(metaText)
      const contentText = contentPart
        .slice(contentPart.indexOf('\r\n\r\n') + 4)
        .replace(/\r\n$/, '')
      const file = this.add({
        name: metadata.name,
        mimeType: metadata.mimeType,
        parents: metadata.parents ?? [],
        content: Buffer.from(contentText, 'latin1'),
      })
      return jsonResponse(this.summary(file))
    }

    const uploadMatch = parsed.pathname.match(/^\/upload\/drive\/v3\/files\/([^/]+)$/)
    if (uploadMatch && method === 'PATCH') {
      const file = this.files.get(decodeURIComponent(uploadMatch[1]))
      if (!file) return jsonResponse({ error: 'not found' }, 404)
      file.content = Buffer.from(options.body)
      file.modifiedTime = new Date().toISOString()
      return jsonResponse(this.summary(file))
    }

    const fileMatch = parsed.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/)
    if (fileMatch) {
      const file = this.files.get(decodeURIComponent(fileMatch[1]))
      if (!file) return jsonResponse({ error: 'not found' }, 404)
      if (method === 'DELETE') {
        this.files.delete(file.id)
        return bufferResponse('', 204)
      }
      if (parsed.searchParams.get('alt') === 'media') {
        return bufferResponse(file.content)
      }
      return jsonResponse(this.summary(file))
    }

    return jsonResponse({ error: `unhandled ${method} ${parsed.pathname}` }, 500)
  }
}

let app
let dir
let fake
let savedEnv

const ENV_KEYS = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'DATA_DIR']

beforeAll(() => {
  app = createApp()
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
})

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'resume-drive-test-'))
  process.env.DATA_DIR = dir
  process.env.GOOGLE_CLIENT_ID = 'test-client-id'
  process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret'
  await initStore()

  fake = new FakeDrive()
  vi.stubGlobal('fetch', fake.handle)

  await saveDriveTokens(OWNER, {
    access_token: 'access-token',
    expires_in: 3600,
    refresh_token: 'refresh-token',
    scope: 'https://www.googleapis.com/auth/drive.file',
  })
})

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
  vi.unstubAllGlobals()
  await fs.rm(dir, { recursive: true, force: true })
})

async function sessionCookie() {
  const value = await createSessionValue({
    email: 'ada@example.com',
    name: 'Ada Lovelace',
    sub: 'sub-ada',
  })
  return `resume_session=${value}`
}

describe('Drive tokens and folders', () => {
  it('stores a refresh token and reports the connection', async () => {
    expect(await isDriveConnected(OWNER)).toBe(true)
    expect(await isDriveConnected('google:someone-else')).toBe(false)
  })

  it('creates a visible Resume Studio folder on first use', async () => {
    const folderId = await ensureDriveFolder(OWNER)
    expect(folderId).toBeTruthy()

    const folder = [...fake.files.values()].find((file) => file.id === folderId)
    expect(folder).toMatchObject({ name: DRIVE_FOLDER_NAME, mimeType: FOLDER_MIME })
    expect(folder.parents).toEqual(['root'])

    expect(await ensureDriveFolder(OWNER)).toBe(folderId)
  })
})

describe('Drive-backed resume store', () => {
  it('creates, lists, updates, duplicates, and deletes documents', async () => {
    const created = await driveStore.createResume({
      owner: OWNER,
      title: 'Drive CV',
      content: 'first body',
    })
    expect(created.title).toBe('Drive CV')
    expect(created.content).toBe('first body')

    const list = await driveStore.listResumes(OWNER)
    expect(list.map((item) => item.id)).toEqual([created.id])
    expect(list[0]).not.toHaveProperty('content')

    const updated = await driveStore.updateResume(
      created.id,
      { title: 'Renamed', content: 'second body' },
      OWNER,
    )
    expect(updated).toMatchObject({ title: 'Renamed', content: 'second body' })

    const copy = await driveStore.duplicateResume(created.id, OWNER)
    expect(copy.title).toBe('Renamed (copy)')
    expect(copy.content).toBe('second body')
    expect((await driveStore.listResumes(OWNER)).length).toBe(2)

    expect(await driveStore.deleteResume(created.id, OWNER)).toBe(true)
    expect(await driveStore.getResume(created.id, OWNER)).toBeNull()
    expect((await driveStore.listResumes(OWNER)).map((item) => item.id)).toEqual([copy.id])
  })

  it('copies existing local resumes into Drive once', async () => {
    const local = await createLocalResume({
      owner: OWNER,
      title: 'Local Only',
      content: 'local body',
    })

    expect(await driveStore.migrateLocalResumes(OWNER)).toBe(1)
    const migrated = await driveStore.getResume(local.id, OWNER)
    expect(migrated).toMatchObject({ title: 'Local Only', content: 'local body' })

    expect(await driveStore.migrateLocalResumes(OWNER)).toBe(0)
    expect((await driveStore.listResumes(OWNER)).length).toBe(1)
  })

  it('pushes newer local edits back to Drive when reconnecting', async () => {
    const created = await driveStore.createResume({
      owner: OWNER,
      title: 'Synced',
      content: 'original',
    })

    await driveStore.copyDriveResumesToLocal(OWNER)
    await updateLocalResume(created.id, { content: 'edited while offline' }, OWNER)

    expect(await driveStore.migrateLocalResumes(OWNER)).toBe(1)
    expect((await driveStore.getResume(created.id, OWNER)).content).toBe(
      'edited while offline',
    )
  })
})

describe('Drive API routes', () => {
  it('reports Drive status and disconnects the account', async () => {
    const cookie = await sessionCookie()

    const status = await request(app).get('/api/drive/status').set('Cookie', cookie)
    expect(status.status).toBe(200)
    expect(status.body).toMatchObject({
      authEnabled: true,
      available: true,
      connected: true,
      folderName: DRIVE_FOLDER_NAME,
    })

    const disconnected = await request(app)
      .post('/api/drive/disconnect')
      .set('Cookie', cookie)
    expect(disconnected.status).toBe(200)
    expect(disconnected.body).toEqual({ ok: true })
    expect(await isDriveConnected(OWNER)).toBe(false)

    const after = await request(app).get('/api/drive/status').set('Cookie', cookie)
    expect(after.body.connected).toBe(false)
  })

  it('copies Drive documents back locally before disconnecting', async () => {
    const cookie = await sessionCookie()
    const created = await driveStore.createResume({
      owner: OWNER,
      title: 'In Drive',
      content: 'drive body',
    })
    expect(await listLocalResumes(OWNER)).toHaveLength(0)

    const response = await request(app)
      .post('/api/drive/disconnect')
      .set('Cookie', cookie)

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ ok: true })
    expect(await isDriveConnected(OWNER)).toBe(false)

    expect((await listLocalResumes(OWNER)).map((item) => item.id)).toEqual([created.id])
    expect(await getLocalResume(created.id, OWNER)).toMatchObject({
      title: 'In Drive',
      content: 'drive body',
    })
  })

  it('stores resumes created through the API in Drive', async () => {
    const cookie = await sessionCookie()

    const created = await request(app)
      .post('/api/resumes')
      .set('Cookie', cookie)
      .send({ title: 'API Drive Resume', templateId: 'blank' })

    expect(created.status).toBe(201)
    const jsonFiles = [...fake.files.values()].filter((file) => file.name.endsWith('.json'))
    expect(jsonFiles).toHaveLength(1)
    expect(JSON.parse(jsonFiles[0].content.toString('utf8'))).toMatchObject({
      id: created.body.resume.id,
      title: 'API Drive Resume',
    })

    const list = await request(app).get('/api/resumes').set('Cookie', cookie)
    expect(list.body.resumes.map((item) => item.id)).toEqual([created.body.resume.id])
  })

  it('starts an offline Drive authorization with the Drive scope', async () => {
    const cookie = await sessionCookie()

    const response = await request(app).get('/api/drive/connect').set('Cookie', cookie)
    expect(response.status).toBe(302)

    const location = new URL(response.headers.location)
    expect(location.searchParams.get('scope')).toContain(
      'https://www.googleapis.com/auth/drive.file',
    )
    expect(location.searchParams.get('access_type')).toBe('offline')
    expect(location.searchParams.get('prompt')).toBe('consent')
    expect(response.headers['set-cookie'].join(';')).toContain('resume_drive_intent=1')
  })

  it('saves tokens and copies existing documents when the callback completes', async () => {
    await clearDriveTokens(OWNER)
    const local = await createLocalResume({
      title: 'Pre-connect Resume',
      content: 'legacy body',
    })

    fake.tokenResponse = {
      access_token: 'connected-access-token',
      refresh_token: 'connected-refresh-token',
      expires_in: 3600,
      scope: 'openid email profile https://www.googleapis.com/auth/drive.file',
    }

    const { state, signed } = await createOAuthState()
    const response = await request(app)
      .get('/api/auth/google/callback')
      .set('Cookie', [`resume_oauth_state=${signed}`, 'resume_drive_intent=1'])
      .query({ code: 'auth-code', state })

    expect(response.status).toBe(302)
    expect(response.headers.location).toBe('/?drive=connected')
    expect(await isDriveConnected(OWNER)).toBe(true)

    const migrated = await driveStore.getResume(local.id, OWNER)
    expect(migrated).toMatchObject({ title: 'Pre-connect Resume', content: 'legacy body' })
  })
})
