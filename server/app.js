import express from 'express'
import path from 'node:path'
import { promises as fs } from 'node:fs'

import {
  listResumes,
  getResume,
  createResume,
  updateResume,
  deleteResume,
  duplicateResume,
  markCompiled,
  claimLegacyResumes,
  pdfPath,
  ROOT,
} from './store.js'
import { TEMPLATES, getTemplate } from './templates.js'
import { compileLatex, detectEngine } from './latex.js'
import * as driveStore from './driveStore.js'
import {
  DRIVE_FOLDER_NAME,
  isDriveConnected,
  revokeDriveTokens,
  saveDriveTokens,
} from './drive.js'
import {
  COOKIES,
  SESSION_TTL_MS,
  STATE_TTL_MS,
  buildGoogleAuthUrl,
  createOAuthState,
  createSessionValue,
  currentUser,
  exchangeGoogleCode,
  fetchGoogleProfile,
  googleRedirectUri,
  isAuthEnabled,
  isEmailAllowed,
  isSecureRequest,
  ownerKeyForUser,
  parseCookies,
  serializeCookie,
  verifyOAuthState,
} from './auth.js'

const MAX_CONTENT = 1_000_000

const localBackend = {
  listResumes,
  getResume,
  createResume,
  updateResume,
  deleteResume,
  duplicateResume,
  markCompiled,
}

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next)

function authErrorRedirect(res, message) {
  const params = new URLSearchParams({ auth_error: message })
  res.redirect(302, `/?${params.toString()}`)
}

function driveErrorRedirect(res, message) {
  const params = new URLSearchParams({ drive_error: message })
  res.redirect(302, `/?${params.toString()}`)
}

function clearCookie(res, req, name, cookiePath) {
  res.append(
    'Set-Cookie',
    serializeCookie(name, '', {
      maxAge: 0,
      path: cookiePath,
      secure: isSecureRequest(req),
    }),
  )
}

export function createApp() {
  const app = express()
  app.use(express.json({ limit: '2mb' }))

  app.get('/api/auth/session', wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json({ authEnabled: isAuthEnabled(), user: await currentUser(req) })
  }))

  app.get('/api/auth/google', wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (!isAuthEnabled()) {
      return res.status(503).json({ error: 'Google sign-in is not configured.' })
    }

    const { state, signed } = await createOAuthState()
    res.append(
      'Set-Cookie',
      serializeCookie(COOKIES.state, signed, {
        maxAge: STATE_TTL_MS,
        path: '/api/auth',
        secure: isSecureRequest(req),
      }),
    )
    res.redirect(302, buildGoogleAuthUrl(req, state))
  }))

  app.get('/api/auth/google/callback', wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (!isAuthEnabled()) {
      return authErrorRedirect(res, 'Google sign-in is not configured.')
    }

    const cookies = parseCookies(req.headers.cookie)
    const driveIntent = cookies[COOKIES.driveIntent] === '1'
    clearCookie(res, req, COOKIES.state, '/api/auth')
    clearCookie(res, req, COOKIES.driveIntent, '/api/auth')

    const { code, state, error } = req.query
    if (error) {
      return driveIntent
        ? driveErrorRedirect(res, 'Google Drive connection was cancelled.')
        : authErrorRedirect(res, 'Google sign-in was cancelled.')
    }
    if (typeof code !== 'string' || typeof state !== 'string') {
      return driveIntent
        ? driveErrorRedirect(res, 'Google did not return a Drive connection code.')
        : authErrorRedirect(res, 'Google did not return a sign-in code.')
    }
    if (!(await verifyOAuthState(state, cookies[COOKIES.state]))) {
      return driveIntent
        ? driveErrorRedirect(res, 'Your Drive connection session expired. Please try again.')
        : authErrorRedirect(res, 'Your sign-in session expired. Please try again.')
    }

    let profile
    let tokens
    try {
      tokens = await exchangeGoogleCode(code, googleRedirectUri(req))
      profile = await fetchGoogleProfile(tokens.access_token)
    } catch (err) {
      console.error('Google sign-in failed:', err)
      return authErrorRedirect(res, 'Could not complete Google sign-in. Please try again.')
    }

    const email =
      profile && typeof profile.email === 'string'
        ? profile.email.trim().toLowerCase()
        : ''
    if (!email || !profile || profile.email_verified !== true) {
      return authErrorRedirect(res, 'Google did not return a verified email address.')
    }
    if (!isEmailAllowed(email)) {
      return authErrorRedirect(res, 'This Google account is not allowed.')
    }

    const sub = typeof profile.sub === 'string' ? profile.sub : null
    const owner = ownerKeyForUser({ email, sub })
    const session = await createSessionValue({
      email,
      name: typeof profile.name === 'string' ? profile.name : email,
      picture: typeof profile.picture === 'string' ? profile.picture : null,
      sub,
    })
    await claimLegacyResumes(owner).catch((err) => {
      console.error('Could not adopt existing resumes:', err)
    })

    let redirectTo = '/'
    if (driveIntent) {
      try {
        await saveDriveTokens(owner, tokens)
        await driveStore.migrateLocalResumes(owner)
        redirectTo = '/?drive=connected'
      } catch (err) {
        console.error('Could not connect Google Drive:', err)
        redirectTo = `/?${new URLSearchParams({
          drive_error: err.message || 'Could not connect Google Drive.',
        }).toString()}`
      }
    } else if (await isDriveConnected(owner).catch(() => false)) {
      await driveStore.migrateLocalResumes(owner).catch((err) => {
        console.error('Could not sync local resumes to Google Drive:', err)
      })
    }

    res.append(
      'Set-Cookie',
      serializeCookie(COOKIES.session, session, {
        maxAge: SESSION_TTL_MS,
        path: '/',
        secure: isSecureRequest(req),
      }),
    )
    res.redirect(302, redirectTo)
  }))

  app.post('/api/auth/logout', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    clearCookie(res, req, COOKIES.session, '/')
    res.json({ ok: true })
  })

  const requireAuth = wrap(async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    if (!isAuthEnabled()) {
      res.locals.owner = null
      res.locals.backend = localBackend
      res.locals.drive = false
      return next()
    }
    const user = await currentUser(req)
    if (!user) {
      return res.status(401).json({ error: 'Sign in required.', authRequired: true })
    }
    const owner = ownerKeyForUser(user)
    if (!owner) {
      return res.status(401).json({ error: 'Sign in required.', authRequired: true })
    }
    const drive = await isDriveConnected(owner)
    res.locals.user = user
    res.locals.owner = owner
    res.locals.drive = drive
    res.locals.backend = drive ? driveStore : localBackend
    next()
  })

  app.use('/api/drive', requireAuth)

  app.get('/api/drive/status', wrap(async (req, res) => {
    res.json({
      authEnabled: isAuthEnabled(),
      available: Boolean(res.locals.owner),
      connected: res.locals.drive,
      folderName: res.locals.drive ? DRIVE_FOLDER_NAME : null,
    })
  }))

  app.get('/api/drive/connect', wrap(async (req, res) => {
    if (!isAuthEnabled() || !res.locals.owner) {
      return res.redirect(302, '/?drive_error=Google+sign-in+is+not+configured.')
    }

    const { state, signed } = await createOAuthState()
    const cookieOptions = {
      maxAge: STATE_TTL_MS,
      path: '/api/auth',
      secure: isSecureRequest(req),
    }
    res.append('Set-Cookie', serializeCookie(COOKIES.state, signed, cookieOptions))
    res.append('Set-Cookie', serializeCookie(COOKIES.driveIntent, '1', cookieOptions))
    res.redirect(302, buildGoogleAuthUrl(req, state, { drive: true }))
  }))

  app.post('/api/drive/disconnect', wrap(async (req, res) => {
    if (!res.locals.owner) {
      return res.status(400).json({ error: 'Sign in to disconnect Google Drive.' })
    }
    if (res.locals.drive) {
      await driveStore.copyDriveResumesToLocal(res.locals.owner).catch((err) => {
        console.error('Could not copy Drive documents locally:', err)
      })
    }
    await revokeDriveTokens(res.locals.owner)
    res.json({ ok: true })
  }))

  app.get('/api/health', wrap(async (_req, res) => {
    const engine = await detectEngine(true)
    res.json({
      ok: true,
      engine,
      available: Boolean(engine),
      message: engine
        ? `Compiling with ${engine}`
        : 'No LaTeX engine found. Install Tectonic with "brew install tectonic".',
    })
  }))

  app.get('/api/templates', (_req, res) => {
    res.json({ templates: TEMPLATES })
  })

  app.use('/api/resumes', requireAuth)

  app.get('/api/resumes', wrap(async (_req, res) => {
    res.json({ resumes: await res.locals.backend.listResumes(res.locals.owner) })
  }))

  app.post('/api/resumes', wrap(async (req, res) => {
    const { title, templateId, content } = req.body ?? {}
    const template = getTemplate(templateId) ?? getTemplate('classic')

    const body = typeof content === 'string' ? content : template.content
    if (body.length > MAX_CONTENT) {
      return res.status(413).json({ error: 'Document is too large.' })
    }

    const resume = await res.locals.backend.createResume({
      owner: res.locals.owner,
      title: typeof title === 'string' ? title : template.name,
      content: body,
    })
    res.status(201).json({ resume })
  }))

  app.get('/api/resumes/:id', wrap(async (req, res) => {
    const resume = await res.locals.backend.getResume(req.params.id, res.locals.owner)
    if (!resume) return res.status(404).json({ error: 'Resume not found.' })
    res.json({ resume })
  }))

  app.put('/api/resumes/:id', wrap(async (req, res) => {
    const { title, content } = req.body ?? {}
    if (typeof content === 'string' && content.length > MAX_CONTENT) {
      return res.status(413).json({ error: 'Document is too large.' })
    }
    const resume = await res.locals.backend.updateResume(
      req.params.id,
      { title, content },
      res.locals.owner,
    )
    if (!resume) return res.status(404).json({ error: 'Resume not found.' })
    res.json({ resume })
  }))

  app.delete('/api/resumes/:id', wrap(async (req, res) => {
    const removed = await res.locals.backend.deleteResume(req.params.id, res.locals.owner)
    if (!removed) return res.status(404).json({ error: 'Resume not found.' })
    res.json({ ok: true })
  }))

  app.post('/api/resumes/:id/duplicate', wrap(async (req, res) => {
    const resume = await res.locals.backend.duplicateResume(req.params.id, res.locals.owner)
    if (!resume) return res.status(404).json({ error: 'Resume not found.' })
    res.status(201).json({ resume })
  }))

  app.post('/api/resumes/:id/compile', wrap(async (req, res) => {
    const resume = await res.locals.backend.getResume(req.params.id, res.locals.owner)
    if (!resume) return res.status(404).json({ error: 'Resume not found.' })

    const result = await compileLatex(resume.content, pdfPath(resume.id))

    if (!result.ok) {
      await res.locals.backend.markCompiled(resume.id, false, res.locals.owner)
      return res.status(422).json(result)
    }

    if (res.locals.drive) {
      try {
        await driveStore.uploadPdf(res.locals.owner, resume.id, pdfPath(resume.id))
      } catch (err) {
        await res.locals.backend.markCompiled(resume.id, false, res.locals.owner)
        throw err
      }
    }

    const updated = await res.locals.backend.markCompiled(
      resume.id,
      true,
      res.locals.owner,
    )
    res.json({
      ...result,
      pdfUrl: `/api/resumes/${resume.id}/pdf?v=${encodeURIComponent(updated.compiledAt)}`,
    })
  }))

  app.get('/api/resumes/:id/pdf', wrap(async (req, res) => {
    const resume = await res.locals.backend.getResume(req.params.id, res.locals.owner)
    if (!resume) return res.status(404).json({ error: 'Resume not found.' })

    const localPdf = pdfPath(resume.id)
    if (res.locals.drive) {
      try {
        await fs.access(localPdf)
      } catch {
        const buffer = await driveStore.downloadPdf(res.locals.owner, resume.id)
        if (!buffer) return res.status(404).json({ error: 'No compiled PDF yet.' })
        await fs.mkdir(path.dirname(localPdf), { recursive: true })
        await fs.writeFile(localPdf, buffer)
      }
    } else {
      try {
        await fs.access(localPdf)
      } catch {
        return res.status(404).json({ error: 'No compiled PDF yet.' })
      }
    }

    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/pdf')
    res.sendFile(localPdf)
  }))

  if (process.env.NODE_ENV === 'production') {
    const dist = path.join(ROOT, 'dist')
    app.use(express.static(dist))
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next()
      res.sendFile(path.join(dist, 'index.html'))
    })
  }

  app.use((err, _req, res, _next) => {
    const status =
      Number.isInteger(err.status) && err.status >= 400 && err.status < 600
        ? err.status
        : 500
    if (status >= 500) console.error(err)
    res.status(status).json({ error: err.message || 'Internal server error.' })
  })

  return app
}
