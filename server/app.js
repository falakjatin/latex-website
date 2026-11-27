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
  pdfPath,
  ROOT,
} from './store.js'
import { TEMPLATES, getTemplate } from './templates.js'
import { compileLatex, detectEngine } from './latex.js'

const MAX_CONTENT = 1_000_000

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next)

export function createApp() {
  const app = express()
  app.use(express.json({ limit: '2mb' }))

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

  app.get('/api/resumes', wrap(async (_req, res) => {
    res.json({ resumes: await listResumes() })
  }))

  app.post('/api/resumes', wrap(async (req, res) => {
    const { title, templateId, content } = req.body ?? {}
    const template = getTemplate(templateId) ?? getTemplate('classic')

    const body = typeof content === 'string' ? content : template.content
    if (body.length > MAX_CONTENT) {
      return res.status(413).json({ error: 'Document is too large.' })
    }

    const resume = await createResume({
      title: typeof title === 'string' ? title : template.name,
      content: body,
    })
    res.status(201).json({ resume })
  }))

  app.get('/api/resumes/:id', wrap(async (req, res) => {
    const resume = await getResume(req.params.id)
    if (!resume) return res.status(404).json({ error: 'Resume not found.' })
    res.json({ resume })
  }))

  app.put('/api/resumes/:id', wrap(async (req, res) => {
    const { title, content } = req.body ?? {}
    if (typeof content === 'string' && content.length > MAX_CONTENT) {
      return res.status(413).json({ error: 'Document is too large.' })
    }
    const resume = await updateResume(req.params.id, { title, content })
    if (!resume) return res.status(404).json({ error: 'Resume not found.' })
    res.json({ resume })
  }))

  app.delete('/api/resumes/:id', wrap(async (req, res) => {
    const removed = await deleteResume(req.params.id)
    if (!removed) return res.status(404).json({ error: 'Resume not found.' })
    res.json({ ok: true })
  }))

  app.post('/api/resumes/:id/duplicate', wrap(async (req, res) => {
    const resume = await duplicateResume(req.params.id)
    if (!resume) return res.status(404).json({ error: 'Resume not found.' })
    res.status(201).json({ resume })
  }))

  app.post('/api/resumes/:id/compile', wrap(async (req, res) => {
    const resume = await getResume(req.params.id)
    if (!resume) return res.status(404).json({ error: 'Resume not found.' })

    const result = await compileLatex(resume.content, pdfPath(resume.id))

    if (!result.ok) {
      await markCompiled(resume.id, false)
      return res.status(422).json(result)
    }

    const updated = await markCompiled(resume.id, true)
    res.json({
      ...result,
      pdfUrl: `/api/resumes/${resume.id}/pdf?v=${encodeURIComponent(updated.compiledAt)}`,
    })
  }))

  app.get('/api/resumes/:id/pdf', wrap(async (req, res) => {
    const resume = await getResume(req.params.id)
    if (!resume) return res.status(404).json({ error: 'Resume not found.' })

    try {
      await fs.access(pdfPath(resume.id))
    } catch {
      return res.status(404).json({ error: 'No compiled PDF yet.' })
    }

    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/pdf')
    res.sendFile(pdfPath(resume.id))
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
