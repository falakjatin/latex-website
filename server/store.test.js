// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  initStore,
  createResume,
  getResume,
  listResumes,
  updateResume,
  deleteResume,
  duplicateResume,
  markCompiled,
  pdfPath,
} from './store.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

let dir

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'resume-store-test-'))
  process.env.DATA_DIR = dir
  await initStore()
})

afterEach(async () => {
  delete process.env.DATA_DIR
  await fs.rm(dir, { recursive: true, force: true })
})

describe('initStore', () => {
  it('creates the resumes and pdfs directories', async () => {
    await expect(fs.stat(path.join(dir, 'resumes'))).resolves.toBeTruthy()
    await expect(fs.stat(path.join(dir, 'pdfs'))).resolves.toBeTruthy()
  })
})

describe('createResume', () => {
  it('creates a resume with the given title and content', async () => {
    const created = await createResume({
      title: '  My Resume  ',
      content: '\\documentclass{article}',
    })

    expect(created.id).toMatch(UUID_RE)
    expect(created.title).toBe('My Resume')
    expect(created.content).toBe('\\documentclass{article}')
    expect(created.createdAt).toBeTruthy()
    expect(created.updatedAt).toBe(created.createdAt)
    expect(created.compiledAt).toBeNull()
    expect(created.lastCompileOk).toBeNull()
    expect(created.pdfUrl).toBeNull()
  })

  it('falls back to sensible defaults', async () => {
    const created = await createResume({})
    expect(created.title).toBe('Untitled Resume')
    expect(created.content).toBe('')
  })

  it('trims and caps the title at 120 characters', async () => {
    const created = await createResume({ title: 'a'.repeat(300), content: 'x' })
    expect(created.title).toHaveLength(120)
  })

  it('persists the resume so it can be read back', async () => {
    const created = await createResume({ title: 'Stored', content: 'body' })
    const loaded = await getResume(created.id)
    expect(loaded.title).toBe('Stored')
    expect(loaded.content).toBe('body')
  })
})

describe('getResume', () => {
  it('returns null for unknown or unsafe ids', async () => {
    expect(await getResume('00000000-0000-4000-8000-000000000000')).toBeNull()
    expect(await getResume('not-a-valid-id')).toBeNull()
    expect(await getResume('../../etc/passwd')).toBeNull()
  })

  it('does not expose a pdf url before the first successful compile', async () => {
    const created = await createResume({ title: 'No PDF', content: 'x' })
    expect(created.pdfUrl).toBeNull()
  })
})

describe('listResumes', () => {
  it('returns summaries without document content', async () => {
    const created = await createResume({ title: 'Summary', content: 'secret body' })
    const [summary] = await listResumes()

    expect(summary.id).toBe(created.id)
    expect(summary.title).toBe('Summary')
    expect(summary).not.toHaveProperty('content')
    expect(Object.keys(summary).sort()).toEqual([
      'compiledAt',
      'createdAt',
      'id',
      'lastCompileOk',
      'title',
      'updatedAt',
    ])
  })

  it('sorts documents by most recently updated first', async () => {
    const first = await createResume({ title: 'First', content: 'a' })
    await sleep(5)
    const second = await createResume({ title: 'Second', content: 'b' })

    const listed = await listResumes()
    expect(listed.map((resume) => resume.id)).toEqual([second.id, first.id])

    await sleep(5)
    await updateResume(first.id, { content: 'updated' })
    const reordered = await listResumes()
    expect(reordered.map((resume) => resume.id)).toEqual([first.id, second.id])
  })

  it('returns an empty list when there are no documents', async () => {
    expect(await listResumes()).toEqual([])
  })
})

describe('updateResume', () => {
  it('updates title and content and bumps updatedAt', async () => {
    const created = await createResume({ title: 'Old', content: 'old body' })
    await sleep(5)

    const updated = await updateResume(created.id, {
      title: 'New',
      content: 'new body',
    })

    expect(updated.title).toBe('New')
    expect(updated.content).toBe('new body')
    expect(updated.updatedAt > created.updatedAt).toBe(true)
    expect(updated.createdAt).toBe(created.createdAt)
  })

  it('only changes fields that were provided', async () => {
    const created = await createResume({ title: 'Keep', content: 'body' })
    const updated = await updateResume(created.id, { content: 'changed' })
    expect(updated.title).toBe('Keep')
    expect(updated.content).toBe('changed')
  })

  it('normalizes blank titles and caps long titles', async () => {
    const created = await createResume({ title: 'Title', content: 'x' })

    const blank = await updateResume(created.id, { title: '   ' })
    expect(blank.title).toBe('Untitled Resume')

    const long = await updateResume(created.id, { title: 'b'.repeat(500) })
    expect(long.title).toHaveLength(120)
  })

  it('returns null for unknown ids', async () => {
    expect(await updateResume('00000000-0000-4000-8000-000000000000', { title: 'x' })).toBeNull()
    expect(await updateResume('../../bad', { title: 'x' })).toBeNull()
  })
})

describe('markCompiled', () => {
  it('records a failed compile without creating a pdf url', async () => {
    const created = await createResume({ title: 'Failing', content: 'x' })
    const updated = await markCompiled(created.id, false)

    expect(updated.lastCompileOk).toBe(false)
    expect(updated.compiledAt).toBeNull()
    expect(updated.pdfUrl).toBeNull()
  })

  it('records a successful compile and exposes the pdf url', async () => {
    const created = await createResume({ title: 'Working', content: 'x' })
    const updated = await markCompiled(created.id, true)

    expect(updated.lastCompileOk).toBe(true)
    expect(updated.compiledAt).toBeTruthy()
    expect(updated.pdfUrl).toBe(`/api/resumes/${created.id}/pdf`)
  })

  it('keeps the last successful compile when a later compile fails', async () => {
    const created = await createResume({ title: 'Regressed', content: 'x' })
    const first = await markCompiled(created.id, true)
    const second = await markCompiled(created.id, false)

    expect(second.lastCompileOk).toBe(false)
    expect(second.compiledAt).toBe(first.compiledAt)
    expect(second.pdfUrl).toBe(`/api/resumes/${created.id}/pdf`)
  })

  it('returns null for unknown ids', async () => {
    expect(await markCompiled('00000000-0000-4000-8000-000000000000', true)).toBeNull()
  })
})

describe('deleteResume', () => {
  it('removes both the document and its pdf', async () => {
    const created = await createResume({ title: 'Delete me', content: 'x' })
    await fs.writeFile(pdfPath(created.id), '%PDF-1.4 fake')

    const removed = await deleteResume(created.id)

    expect(removed).toBe(true)
    expect(await getResume(created.id)).toBeNull()
    await expect(fs.access(pdfPath(created.id))).rejects.toThrow()
  })

  it('returns false when the document does not exist', async () => {
    expect(await deleteResume('00000000-0000-4000-8000-000000000000')).toBe(false)
    expect(await deleteResume('../../bad')).toBe(false)
  })
})

describe('duplicateResume', () => {
  it('creates an independent copy with a suffixed title', async () => {
    const created = await createResume({ title: 'Original', content: 'shared body' })
    const copy = await duplicateResume(created.id)

    expect(copy.id).not.toBe(created.id)
    expect(copy.title).toBe('Original (copy)')
    expect(copy.content).toBe('shared body')
    expect(copy.pdfUrl).toBeNull()
    expect(await listResumes()).toHaveLength(2)
  })

  it('returns null for unknown ids', async () => {
    expect(await duplicateResume('00000000-0000-4000-8000-000000000000')).toBeNull()
  })
})

describe('pdfPath', () => {
  it('stores pdfs inside the pdfs directory', () => {
    const id = '00000000-0000-4000-8000-000000000000'
    expect(pdfPath(id)).toBe(path.join(dir, 'pdfs', `${id}.pdf`))
  })
})
