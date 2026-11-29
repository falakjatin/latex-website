import crypto from 'node:crypto'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
const DRIVE_API = 'https://www.googleapis.com/drive/v3'
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3'
const FOLDER_MIME = 'application/vnd.google-apps.folder'

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
export const DRIVE_FOLDER_NAME = 'Resume Studio'

export class DriveError extends Error {
  constructor(message, status = 502) {
    super(message)
    this.name = 'DriveError'
    this.status = status
  }
}

function dataDir() {
  return process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data')
}

function tokensDir() {
  return path.join(dataDir(), 'drive-tokens')
}

function tokenFile(owner) {
  const hash = crypto.createHash('sha256').update(String(owner)).digest('hex')
  return path.join(tokensDir(), `${hash}.json`)
}

async function readTokenRecord(owner) {
  if (!owner) return null
  try {
    return JSON.parse(await fs.readFile(tokenFile(owner), 'utf8'))
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

async function writeTokenRecord(owner, record) {
  const target = tokenFile(owner)
  const tmp = `${target}.${crypto.randomUUID()}.tmp`
  await fs.mkdir(tokensDir(), { recursive: true })
  await fs.writeFile(tmp, JSON.stringify(record, null, 2), { mode: 0o600 })
  await fs.rename(tmp, target)
}

export async function isDriveConnected(owner) {
  const record = await readTokenRecord(owner)
  return Boolean(record && record.refreshToken)
}

export async function saveDriveTokens(owner, tokens) {
  if (!owner) throw new DriveError('Sign in required to connect Google Drive.', 401)

  const existing = (await readTokenRecord(owner)) ?? {}
  const refreshToken = tokens.refresh_token || existing.refreshToken
  if (!refreshToken) {
    throw new DriveError(
      'Google did not return a refresh token. Reconnect Drive and allow offline access.',
      409,
    )
  }

  const record = {
    ...existing,
    refreshToken,
    accessToken: tokens.access_token || existing.accessToken || null,
    expiresAt:
      typeof tokens.expires_in === 'number'
        ? Date.now() + tokens.expires_in * 1000
        : existing.expiresAt ?? null,
    scope: tokens.scope || existing.scope || null,
    tokenType: tokens.token_type || existing.tokenType || 'Bearer',
    connectedAt: existing.connectedAt || new Date().toISOString(),
  }
  await writeTokenRecord(owner, record)
  return record
}

export async function clearDriveTokens(owner) {
  if (!owner) return
  await fs.rm(tokenFile(owner), { force: true })
}

export async function revokeDriveTokens(owner) {
  const record = await readTokenRecord(owner)
  if (record?.refreshToken) {
    try {
      const body = new URLSearchParams({ token: record.refreshToken })
      await fetch(GOOGLE_REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(10_000),
      })
    } catch {
      /* Removing local tokens is what matters most. */
    }
  }
  await clearDriveTokens(owner)
}

async function refreshAccessToken(owner, record) {
  const body = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? '',
    client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    refresh_token: record.refreshToken,
    grant_type: 'refresh_token',
  })

  let response
  try {
    response = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new DriveError('Could not reach Google Drive. Try again in a moment.')
  }

  if (!response.ok) {
    await clearDriveTokens(owner).catch(() => {})
    throw new DriveError('Google Drive access expired. Reconnect your Drive.', 409)
  }

  const data = await response.json()
  if (!data || typeof data.access_token !== 'string') {
    throw new DriveError('Google did not return a Drive access token.')
  }

  const updated = {
    ...record,
    accessToken: data.access_token,
    expiresAt:
      typeof data.expires_in === 'number'
        ? Date.now() + data.expires_in * 1000
        : Date.now() + 3_600_000,
  }
  if (typeof data.refresh_token === 'string' && data.refresh_token) {
    updated.refreshToken = data.refresh_token
  }
  await writeTokenRecord(owner, updated)
  return updated
}

async function accessTokenFor(owner) {
  const record = await readTokenRecord(owner)
  if (!record?.refreshToken) {
    throw new DriveError('Google Drive is not connected.', 409)
  }
  if (record.accessToken && record.expiresAt && record.expiresAt > Date.now() + 60_000) {
    return record.accessToken
  }
  const refreshed = await refreshAccessToken(owner, record)
  return refreshed.accessToken
}

async function driveFetch(owner, url, options = {}, retry = true) {
  const token = await accessTokenFor(owner)
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.headers ?? {}),
      Authorization: `Bearer ${token}`,
    },
    signal: AbortSignal.timeout(30_000),
  })

  if (response.status === 401 && retry) {
    const record = await readTokenRecord(owner)
    if (record) {
      await writeTokenRecord(owner, { ...record, accessToken: null, expiresAt: 0 })
    }
    return driveFetch(owner, url, options, false)
  }

  return response
}

async function jsonOrThrow(response, message) {
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    const suffix = detail ? `: ${detail.slice(0, 300)}` : ''
    throw new DriveError(`${message} (${response.status})${suffix}`)
  }
  return response.json()
}

function escapeQuery(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

export async function ensureDriveFolder(owner) {
  const record = await readTokenRecord(owner)
  if (record?.folderId) return record.folderId

  const query = [
    `name = '${escapeQuery(DRIVE_FOLDER_NAME)}'`,
    `mimeType = '${FOLDER_MIME}'`,
    "'root' in parents",
    'trashed = false',
  ].join(' and ')

  const listUrl =
    `${DRIVE_API}/files?q=${encodeURIComponent(query)}` +
    '&fields=files(id,name)&pageSize=10&spaces=drive'
  const listed = await jsonOrThrow(
    await driveFetch(owner, listUrl),
    'Could not look up your Drive folder',
  )

  let folderId = listed.files?.[0]?.id
  if (!folderId) {
    const created = await jsonOrThrow(
      await driveFetch(owner, `${DRIVE_API}/files?fields=id,name`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: FOLDER_MIME, parents: ['root'] }),
      }),
      'Could not create your Drive folder',
    )
    folderId = created.id
  }

  const latest = (await readTokenRecord(owner)) ?? record ?? {}
  await writeTokenRecord(owner, { ...latest, folderId })
  return folderId
}

export async function listDriveFiles(owner, folderId) {
  const files = []
  let pageToken
  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'nextPageToken,files(id,name,mimeType,modifiedTime,size)',
      pageSize: '1000',
      spaces: 'drive',
    })
    if (pageToken) params.set('pageToken', pageToken)

    const data = await jsonOrThrow(
      await driveFetch(owner, `${DRIVE_API}/files?${params.toString()}`),
      'Could not list your Drive folder',
    )
    files.push(...(data.files ?? []))
    pageToken = data.nextPageToken
  } while (pageToken)

  return files
}

export async function findDriveFile(owner, folderId, name) {
  const query = [
    `name = '${escapeQuery(name)}'`,
    `'${folderId}' in parents`,
    'trashed = false',
  ].join(' and ')
  const params = new URLSearchParams({
    q: query,
    fields: 'files(id,name,mimeType,modifiedTime,size)',
    pageSize: '10',
    spaces: 'drive',
  })

  const data = await jsonOrThrow(
    await driveFetch(owner, `${DRIVE_API}/files?${params.toString()}`),
    'Could not look up that file in your Drive',
  )
  return data.files?.[0] ?? null
}

function multipartBody(metadata, mimeType, content) {
  const boundary = `resume-studio-${crypto.randomUUID()}`
  const head = Buffer.from(
    `--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`,
  )
  const tail = Buffer.from(`\r\n--${boundary}--`)
  const payload = Buffer.isBuffer(content) ? content : Buffer.from(String(content))
  return { boundary, body: Buffer.concat([head, payload, tail]) }
}

export async function createDriveFile(owner, { name, mimeType, parents, content }) {
  const { boundary, body } = multipartBody({ name, mimeType, parents }, mimeType, content)
  return jsonOrThrow(
    await driveFetch(
      owner,
      `${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size`,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      },
    ),
    'Could not save a file to your Drive',
  )
}

export async function updateDriveFileContent(owner, fileId, { mimeType, content }) {
  return jsonOrThrow(
    await driveFetch(
      owner,
      `${DRIVE_UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,modifiedTime,size`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': mimeType },
        body: Buffer.isBuffer(content) ? content : Buffer.from(String(content)),
      },
    ),
    'Could not update the file in your Drive',
  )
}

export async function downloadDriveFile(owner, fileId) {
  const response = await driveFetch(
    owner,
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`,
  )
  if (!response.ok) {
    throw new DriveError(
      `Could not read the file from your Drive (${response.status})`,
    )
  }
  return Buffer.from(await response.arrayBuffer())
}

export async function deleteDriveFile(owner, fileId) {
  const response = await driveFetch(
    owner,
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}`,
    { method: 'DELETE' },
  )
  if (!response.ok && response.status !== 404) {
    throw new DriveError(`Could not delete the file from your Drive (${response.status})`)
  }
}
