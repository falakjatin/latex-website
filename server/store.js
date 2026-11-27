import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(__dirname, '..')

function dataDir() {
  return process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data')
}

function resumesDir() {
  return path.join(dataDir(), 'resumes')
}

function pdfsDir() {
  return path.join(dataDir(), 'pdfs')
}

export async function initStore() {
  await fs.mkdir(resumesDir(), { recursive: true })
  await fs.mkdir(pdfsDir(), { recursive: true })
}

function resumePath(id) {
  return path.join(resumesDir(), `${id}.json`)
}

export function pdfPath(id) {
  return path.join(pdfsDir(), `${id}.pdf`)
}

function publicSummary(resume) {
  return {
    id: resume.id,
    title: resume.title,
    createdAt: resume.createdAt,
    updatedAt: resume.updatedAt,
    compiledAt: resume.compiledAt ?? null,
    lastCompileOk: resume.lastCompileOk ?? null,
  }
}

async function readResume(id) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) return null
  try {
    const raw = await fs.readFile(resumePath(id), 'utf8')
    return JSON.parse(raw)
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

async function writeResume(resume) {
  const target = resumePath(resume.id)
  const tmp = `${target}.${randomUUID()}.tmp`
  await fs.writeFile(tmp, JSON.stringify(resume, null, 2), 'utf8')
  await fs.rename(tmp, target)
}

export async function listResumes() {
  const files = await fs.readdir(resumesDir())
  const resumes = []
  for (const file of files) {
    if (!file.endsWith('.json') || file.endsWith('.tmp')) continue
    const id = file.slice(0, -'.json'.length)
    const resume = await readResume(id)
    if (resume) resumes.push(publicSummary(resume))
  }
  resumes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  return resumes
}

export async function getResume(id) {
  const resume = await readResume(id)
  if (!resume) return null
  return {
    ...resume,
    pdfUrl: resume.compiledAt ? `/api/resumes/${resume.id}/pdf` : null,
  }
}

export async function createResume({ title, content }) {
  const now = new Date().toISOString()
  const resume = {
    id: randomUUID(),
    title: title?.trim().slice(0, 120) || 'Untitled Resume',
    content: content ?? '',
    createdAt: now,
    updatedAt: now,
    compiledAt: null,
    lastCompileOk: null,
  }
  await writeResume(resume)
  return getResume(resume.id)
}

export async function updateResume(id, patch) {
  const resume = await readResume(id)
  if (!resume) return null

  if (typeof patch.title === 'string') {
    resume.title = patch.title.trim().slice(0, 120) || 'Untitled Resume'
  }
  if (typeof patch.content === 'string') {
    resume.content = patch.content
  }
  resume.updatedAt = new Date().toISOString()
  await writeResume(resume)
  return getResume(id)
}

export async function markCompiled(id, ok) {
  const resume = await readResume(id)
  if (!resume) return null
  resume.lastCompileOk = ok
  if (ok) resume.compiledAt = new Date().toISOString()
  await writeResume(resume)
  return getResume(id)
}

export async function deleteResume(id) {
  const resume = await readResume(id)
  if (!resume) return false
  await fs.rm(resumePath(id), { force: true })
  await fs.rm(pdfPath(id), { force: true })
  return true
}

export async function duplicateResume(id) {
  const resume = await readResume(id)
  if (!resume) return null
  return createResume({
    title: `${resume.title} (copy)`.slice(0, 120),
    content: resume.content,
  })
}
