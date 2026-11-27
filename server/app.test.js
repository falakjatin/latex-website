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
import { initStore, pdfPath, getResume } from './store.js'
import { detectEngine, compileLatex } from './latex.js'

const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000'

let app
let dir

beforeAll(() => {
  app = createApp()
})

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'resume-api-test-'))
  process.env.DATA_DIR = dir
  await initStore()
  vi.mocked(detectEngine).mockResolvedValue('tectonic')
  vi.mocked(compileLatex).mockReset()
})

afterEach(async () => {
  delete process.env.DATA_DIR
  await fs.rm(dir, { recursive: true, force: true })
})

async function createResume(overrides = {}) {
  const response = await request(app)
    .post('/api/resumes')
    .send({ title: 'Test Resume', templateId: 'classic', ...overrides })
  expect(response.status).toBe(201)
  return response.body.resume
}

describe('GET /api/health', () => {
  it('reports an available engine', async () => {
    vi.mocked(detectEngine).mockResolvedValueOnce('tectonic')

    const response = await request(app).get('/api/health')

    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({
      ok: true,
      engine: 'tectonic',
      available: true,
      message: 'Compiling with tectonic',
    })
    expect(detectEngine).toHaveBeenCalledWith(true)
  })

  it('explains how to install LaTeX when no engine is found', async () => {
    vi.mocked(detectEngine).mockResolvedValueOnce(null)

    const response = await request(app).get('/api/health')

    expect(response.status).toBe(200)
    expect(response.body.available).toBe(false)
    expect(response.body.engine).toBeNull()
    expect(response.body.message).toMatch(/No LaTeX engine found/)
  })
})

describe('GET /api/templates', () => {
  it('returns all built-in templates', async () => {
    const response = await request(app).get('/api/templates')

    expect(response.status).toBe(200)
    expect(response.body.templates).toHaveLength(3)
    expect(response.body.templates.map((template) => template.id)).toEqual([
      'classic',
      'cover-letter',
      'blank',
    ])
    for (const template of response.body.templates) {
      expect(template.content).toContain('\\documentclass')
    }
  })
})

describe('POST /api/resumes', () => {
  it('creates a resume from the selected template', async () => {
    const response = await request(app)
      .post('/api/resumes')
      .send({ title: 'My CV', templateId: 'cover-letter' })

    expect(response.status).toBe(201)
    expect(response.body.resume.title).toBe('My CV')
    expect(response.body.resume.content).toContain('Dear Hiring Manager')
    expect(response.body.resume.pdfUrl).toBeNull()
  })

  it('defaults the title to the template name', async () => {
    const response = await request(app)
      .post('/api/resumes')
      .send({ templateId: 'blank' })

    expect(response.status).toBe(201)
    expect(response.body.resume.title).toBe('Blank Document')
  })

  it('defaults to the classic template when none is specified', async () => {
    const response = await request(app).post('/api/resumes').send({})

    expect(response.status).toBe(201)
    expect(response.body.resume.title).toBe('Classic Resume')
    expect(response.body.resume.content).toContain('Classic one-page resume')
  })

  it('falls back to the classic template for unknown ids', async () => {
    const response = await request(app)
      .post('/api/resumes')
      .send({ templateId: 'not-a-template' })

    expect(response.status).toBe(201)
    expect(response.body.resume.content).toContain('Classic one-page resume')
  })

  it('accepts custom content, for example an imported file', async () => {
    const response = await request(app)
      .post('/api/resumes')
      .send({ title: 'Imported', content: '\\documentclass{article}' })

    expect(response.status).toBe(201)
    expect(response.body.resume.content).toBe('\\documentclass{article}')
  })

  it('rejects documents larger than 1 MB', async () => {
    const response = await request(app)
      .post('/api/resumes')
      .send({ title: 'Huge', content: 'a'.repeat(1_000_001) })

    expect(response.status).toBe(413)
    expect(response.body.error).toMatch(/too large/i)
  })

  it('returns 400 for malformed JSON', async () => {
    const response = await request(app)
      .post('/api/resumes')
      .set('Content-Type', 'application/json')
      .send('{"title":')

    expect(response.status).toBe(400)
    expect(response.body.error).toBeTruthy()
  })
})

describe('GET /api/resumes', () => {
  it('lists resumes without their content', async () => {
    await createResume({ title: 'First', content: 'first body' })
    await createResume({ title: 'Second', content: 'second body' })

    const response = await request(app).get('/api/resumes')

    expect(response.status).toBe(200)
    expect(response.body.resumes).toHaveLength(2)
    expect(response.body.resumes[0]).not.toHaveProperty('content')
  })
})

describe('GET /api/resumes/:id', () => {
  it('returns the full document', async () => {
    const created = await createResume({ title: 'Full', content: 'full body' })

    const response = await request(app).get(`/api/resumes/${created.id}`)

    expect(response.status).toBe(200)
    expect(response.body.resume.title).toBe('Full')
    expect(response.body.resume.content).toBe('full body')
  })

  it('returns 404 for unknown ids', async () => {
    const response = await request(app).get(`/api/resumes/${UNKNOWN_ID}`)
    expect(response.status).toBe(404)
    expect(response.body.error).toMatch(/not found/i)
  })
})

describe('PUT /api/resumes/:id', () => {
  it('updates title and content', async () => {
    const created = await createResume({ title: 'Before', content: 'old' })

    const response = await request(app)
      .put(`/api/resumes/${created.id}`)
      .send({ title: 'After', content: 'new' })

    expect(response.status).toBe(200)
    expect(response.body.resume.title).toBe('After')
    expect(response.body.resume.content).toBe('new')
  })

  it('normalizes an empty title', async () => {
    const created = await createResume({ title: 'Titled' })
    const response = await request(app)
      .put(`/api/resumes/${created.id}`)
      .send({ title: '   ' })

    expect(response.status).toBe(200)
    expect(response.body.resume.title).toBe('Untitled Resume')
  })

  it('returns 404 for unknown ids', async () => {
    const response = await request(app)
      .put(`/api/resumes/${UNKNOWN_ID}`)
      .send({ title: 'Nope' })
    expect(response.status).toBe(404)
  })

  it('rejects oversized content', async () => {
    const created = await createResume()
    const response = await request(app)
      .put(`/api/resumes/${created.id}`)
      .send({ content: 'a'.repeat(1_000_001) })
    expect(response.status).toBe(413)
  })
})

describe('DELETE /api/resumes/:id', () => {
  it('deletes the document', async () => {
    const created = await createResume({ title: 'Temporary' })

    const response = await request(app).delete(`/api/resumes/${created.id}`)

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ ok: true })
    expect((await request(app).get(`/api/resumes/${created.id}`)).status).toBe(404)
  })

  it('returns 404 when already deleted', async () => {
    const created = await createResume()
    await request(app).delete(`/api/resumes/${created.id}`)
    const response = await request(app).delete(`/api/resumes/${created.id}`)
    expect(response.status).toBe(404)
  })
})

describe('POST /api/resumes/:id/duplicate', () => {
  it('duplicates a document with a suffixed title', async () => {
    const created = await createResume({ title: 'Base', content: 'body' })

    const response = await request(app).post(`/api/resumes/${created.id}/duplicate`)

    expect(response.status).toBe(201)
    expect(response.body.resume.id).not.toBe(created.id)
    expect(response.body.resume.title).toBe('Base (copy)')
    expect(response.body.resume.content).toBe('body')
  })

  it('returns 404 for unknown ids', async () => {
    const response = await request(app).post(`/api/resumes/${UNKNOWN_ID}/duplicate`)
    expect(response.status).toBe(404)
  })
})

describe('POST /api/resumes/:id/compile', () => {
  it('compiles, stores the PDF, and marks the resume compiled', async () => {
    const created = await createResume({ content: '\\documentclass{article}' })
    vi.mocked(compileLatex).mockImplementation(async (_tex, dest) => {
      await fs.writeFile(dest, '%PDF-1.4 generated in test')
      return {
        ok: true,
        engine: 'tectonic',
        error: null,
        log: 'compiled cleanly',
      }
    })

    const response = await request(app).post(`/api/resumes/${created.id}/compile`)

    expect(response.status).toBe(200)
    expect(response.body.ok).toBe(true)
    expect(response.body.pdfUrl).toMatch(
      new RegExp(`^/api/resumes/${created.id}/pdf\\?v=`),
    )
    expect(compileLatex).toHaveBeenCalledWith(
      '\\documentclass{article}',
      pdfPath(created.id),
    )

    const stored = await getResume(created.id)
    expect(stored.lastCompileOk).toBe(true)
    expect(stored.compiledAt).toBeTruthy()
    expect(stored.pdfUrl).toBe(`/api/resumes/${created.id}/pdf`)

    const pdfResponse = await request(app).get(`/api/resumes/${created.id}/pdf`)
    expect(pdfResponse.status).toBe(200)
    expect(pdfResponse.headers['content-type']).toMatch(/application\/pdf/)
    expect(pdfResponse.headers['cache-control']).toBe('no-store')
  })

  it('returns 422 and records a failed compile', async () => {
    const created = await createResume({ content: '\\badcommand' })
    vi.mocked(compileLatex).mockResolvedValue({
      ok: false,
      engine: 'tectonic',
      error: 'Undefined control sequence',
      log: 'full compiler output',
    })

    const response = await request(app).post(`/api/resumes/${created.id}/compile`)

    expect(response.status).toBe(422)
    expect(response.body.error).toBe('Undefined control sequence')
    expect(response.body.log).toBe('full compiler output')

    const stored = await getResume(created.id)
    expect(stored.lastCompileOk).toBe(false)
    expect(stored.pdfUrl).toBeNull()
  })

  it('returns 404 for unknown ids', async () => {
    const response = await request(app).post(`/api/resumes/${UNKNOWN_ID}/compile`)
    expect(response.status).toBe(404)
    expect(compileLatex).not.toHaveBeenCalled()
  })
})

describe('GET /api/resumes/:id/pdf', () => {
  it('returns 404 before the first compile', async () => {
    const created = await createResume()
    const response = await request(app).get(`/api/resumes/${created.id}/pdf`)

    expect(response.status).toBe(404)
    expect(response.body.error).toMatch(/no compiled pdf/i)
  })

  it('returns 404 for unknown documents', async () => {
    const response = await request(app).get(`/api/resumes/${UNKNOWN_ID}/pdf`)
    expect(response.status).toBe(404)
  })
})
