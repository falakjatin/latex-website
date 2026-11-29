import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { promises as fs } from 'node:fs'

import {
  createDriveFile,
  deleteDriveFile,
  downloadDriveFile,
  ensureDriveFolder,
  findDriveFile,
  listDriveFiles,
  updateDriveFileContent,
} from './drive.js'
import {
  getResume as getLocalResume,
  importResume as importLocalResume,
  listResumes as listLocalResumes,
  pdfPath,
} from './store.js'

const JSON_MIME = 'application/json'
const PDF_MIME = 'application/pdf'
const ID_RE = /^[a-f0-9-]{36}$/i

function normalizeOwner(owner) {
  return typeof owner === 'string' && owner.trim() ? owner : 'local'
}

function resumeFileName(id) {
  return `${id}.json`
}

function pdfFileName(id) {
  return `${id}.pdf`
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

async function readResumeFile(owner, folderId, file) {
  if (!file) return null
  const raw = await downloadDriveFile(owner, file.id)
  try {
    return JSON.parse(raw.toString('utf8'))
  } catch {
    return null
  }
}

async function loadResume(owner, folderId, id) {
  if (!ID_RE.test(id)) return null
  const file = await findDriveFile(owner, folderId, resumeFileName(id))
  return readResumeFile(owner, folderId, file)
}

async function saveResume(owner, folderId, resume, existingFile) {
  const payload = JSON.stringify(resume, null, 2)
  if (existingFile) {
    await updateDriveFileContent(owner, existingFile.id, {
      mimeType: JSON_MIME,
      content: payload,
    })
  } else {
    await createDriveFile(owner, {
      name: resumeFileName(resume.id),
      mimeType: JSON_MIME,
      parents: [folderId],
      content: payload,
    })
  }
}

export async function listResumes(owner) {
  const folderId = await ensureDriveFolder(owner)
  const files = await listDriveFiles(owner, folderId)
  const jsonFiles = files.filter(
    (file) => file.name?.endsWith('.json') && !file.name.endsWith('.tmp'),
  )

  const resumes = await Promise.all(
    jsonFiles.map(async (file) => {
      const resume = await readResumeFile(owner, folderId, file)
      return resume && typeof resume.id === 'string' ? publicSummary(resume) : null
    }),
  )

  return resumes
    .filter(Boolean)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
}

export async function getResume(id, owner) {
  const folderId = await ensureDriveFolder(owner)
  const resume = await loadResume(owner, folderId, id)
  if (!resume) return null

  const { owner: _owner, ...rest } = resume
  return {
    ...rest,
    pdfUrl: resume.compiledAt ? `/api/resumes/${resume.id}/pdf` : null,
  }
}

export async function createResume({ title, content, owner }) {
  const now = new Date().toISOString()
  const resume = {
    id: randomUUID(),
    owner: normalizeOwner(owner),
    title: title?.trim().slice(0, 120) || 'Untitled Resume',
    content: content ?? '',
    createdAt: now,
    updatedAt: now,
    compiledAt: null,
    lastCompileOk: null,
  }

  const folderId = await ensureDriveFolder(owner)
  await saveResume(owner, folderId, resume)
  return getResume(resume.id, owner)
}

export async function updateResume(id, patch, owner) {
  const folderId = await ensureDriveFolder(owner)
  if (!ID_RE.test(id)) return null

  const file = await findDriveFile(owner, folderId, resumeFileName(id))
  const resume = await readResumeFile(owner, folderId, file)
  if (!resume) return null

  if (typeof patch.title === 'string') {
    resume.title = patch.title.trim().slice(0, 120) || 'Untitled Resume'
  }
  if (typeof patch.content === 'string') {
    resume.content = patch.content
  }
  resume.updatedAt = new Date().toISOString()
  await saveResume(owner, folderId, resume, file)
  return getResume(id, owner)
}

export async function markCompiled(id, ok, owner) {
  const folderId = await ensureDriveFolder(owner)
  if (!ID_RE.test(id)) return null

  const file = await findDriveFile(owner, folderId, resumeFileName(id))
  const resume = await readResumeFile(owner, folderId, file)
  if (!resume) return null

  resume.lastCompileOk = ok
  if (ok) resume.compiledAt = new Date().toISOString()
  await saveResume(owner, folderId, resume, file)
  return getResume(id, owner)
}

export async function deleteResume(id, owner) {
  const folderId = await ensureDriveFolder(owner)
  if (!ID_RE.test(id)) return false

  const [resumeFile, pdfFile] = await Promise.all([
    findDriveFile(owner, folderId, resumeFileName(id)),
    findDriveFile(owner, folderId, pdfFileName(id)),
  ])
  if (!resumeFile) return false

  await deleteDriveFile(owner, resumeFile.id)
  if (pdfFile) await deleteDriveFile(owner, pdfFile.id)
  return true
}

export async function duplicateResume(id, owner) {
  const folderId = await ensureDriveFolder(owner)
  const resume = await loadResume(owner, folderId, id)
  if (!resume) return null

  return createResume({
    owner: normalizeOwner(owner),
    title: `${resume.title} (copy)`.slice(0, 120),
    content: resume.content,
  })
}

export async function uploadPdf(owner, id, localPath) {
  const folderId = await ensureDriveFolder(owner)
  const content = await fs.readFile(localPath)
  const existing = await findDriveFile(owner, folderId, pdfFileName(id))

  if (existing) {
    await updateDriveFileContent(owner, existing.id, { mimeType: PDF_MIME, content })
  } else {
    await createDriveFile(owner, {
      name: pdfFileName(id),
      mimeType: PDF_MIME,
      parents: [folderId],
      content,
    })
  }
}

export async function downloadPdf(owner, id) {
  const folderId = await ensureDriveFolder(owner)
  const file = await findDriveFile(owner, folderId, pdfFileName(id))
  if (!file) return null
  return downloadDriveFile(owner, file.id)
}

function storedResume(resume, owner) {
  return {
    id: resume.id,
    owner: normalizeOwner(owner),
    title: resume.title,
    content: resume.content,
    createdAt: resume.createdAt,
    updatedAt: resume.updatedAt,
    compiledAt: resume.compiledAt ?? null,
    lastCompileOk: resume.lastCompileOk ?? null,
  }
}

export async function migrateLocalResumes(owner) {
  const folderId = await ensureDriveFolder(owner)
  const files = await listDriveFiles(owner, folderId)
  const existing = new Map(
    files
      .filter((file) => file.name?.endsWith('.json') && !file.name.endsWith('.tmp'))
      .map((file) => [file.name, file]),
  )

  const local = await listLocalResumes(owner)
  let copied = 0

  for (const summary of local) {
    const resume = await getLocalResume(summary.id, owner)
    if (!resume) continue

    const stored = storedResume(resume, owner)
    const existingFile = existing.get(resumeFileName(resume.id))

    if (existingFile) {
      const current = await readResumeFile(owner, folderId, existingFile)
      const localUpdated = Date.parse(stored.updatedAt) || 0
      const driveUpdated = Date.parse(current?.updatedAt) || 0
      if (localUpdated <= driveUpdated) continue
      await saveResume(owner, folderId, stored, existingFile)
    } else {
      await saveResume(owner, folderId, stored)
    }

    try {
      await fs.access(pdfPath(resume.id))
      await uploadPdf(owner, resume.id, pdfPath(resume.id))
    } catch {
      /* No compiled PDF to copy. */
    }
    copied += 1
  }

  return copied
}

export async function copyDriveResumesToLocal(owner) {
  const folderId = await ensureDriveFolder(owner)
  const files = await listDriveFiles(owner, folderId)
  const jsonFiles = files.filter(
    (file) => file.name?.endsWith('.json') && !file.name.endsWith('.tmp'),
  )
  const pdfFiles = new Map(files.map((file) => [file.name, file]))

  let copied = 0
  for (const file of jsonFiles) {
    const resume = await readResumeFile(owner, folderId, file)
    if (!resume || typeof resume.id !== 'string') continue

    const imported = await importLocalResume(resume, owner)
    if (!imported) continue

    const pdfFile = pdfFiles.get(pdfFileName(resume.id))
    if (pdfFile) {
      try {
        const buffer = await downloadDriveFile(owner, pdfFile.id)
        const localPdf = pdfPath(resume.id)
        await fs.mkdir(path.dirname(localPdf), { recursive: true })
        await fs.writeFile(localPdf, buffer)
      } catch {
        /* The resume copy matters more than its cached PDF. */
      }
    }

    copied += 1
  }

  return copied
}
