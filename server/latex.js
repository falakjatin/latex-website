import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const execFileAsync = promisify(execFile)

const ENGINES = {
  tectonic: {
    bin: 'tectonic',
    versionArgs: ['--version'],
    timeout: 300_000,
  },
  pdflatex: {
    bin: 'pdflatex',
    versionArgs: ['--version'],
    timeout: 120_000,
  },
  xelatex: {
    bin: 'xelatex',
    versionArgs: ['--version'],
    timeout: 120_000,
  },
}

let cachedEngine

async function engineWorks(id) {
  const engine = ENGINES[id]
  try {
    await execFileAsync(engine.bin, engine.versionArgs, { timeout: 15_000 })
    return true
  } catch {
    return false
  }
}

export async function detectEngine(force = false) {
  if (cachedEngine !== undefined && cachedEngine !== null && !force) {
    return cachedEngine
  }

  const preferred = process.env.LATEX_ENGINE
  const order = preferred && ENGINES[preferred]
    ? [preferred]
    : ['tectonic', 'pdflatex', 'xelatex']

  for (const id of order) {
    if (await engineWorks(id)) {
      cachedEngine = id
      return id
    }
  }

  cachedEngine = null
  return null
}

export function extractError(log) {
  const lines = log.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim()
    if (!line) continue
    if (/^!\s/.test(line) || /^! LaTeX Error/.test(line) || /^error:/i.test(line)) {
      const parts = [lines[i].trim()]
      for (let j = i + 1; j < lines.length && parts.length < 3; j += 1) {
        const next = lines[j].trim()
        if (!next || /^error:/i.test(next)) break
        parts.push(next)
      }
      return parts.join('\n').slice(0, 1200)
    }
  }
  return null
}

export function formatLog(raw) {
  const text = raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\/var\/folders\/\S+/g, '<tmp>').trimEnd())
    .join('\n')
    .trim()
  return text.length > 40_000 ? `${text.slice(0, 40_000)}\n… output truncated …` : text
}

async function readLogFile(dir) {
  for (const name of ['main.log', 'texput.log']) {
    try {
      return await fs.readFile(path.join(dir, name), 'utf8')
    } catch {
      /* keep looking */
    }
  }
  return ''
}

export async function compileLatex(tex, destPdf) {
  const engine = await detectEngine()
  if (!engine) {
    return {
      ok: false,
      engine: null,
      error:
        'No LaTeX engine found. Install Tectonic with "brew install tectonic" (or install TeX Live / MacTeX), then try again.',
      log: '',
    }
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'resume-studio-'))
  await fs.writeFile(path.join(dir, 'main.tex'), tex, 'utf8')
  const collected = []

  try {
    if (engine === 'tectonic') {
      const { stdout, stderr } = await execFileAsync(
        'tectonic',
        ['--outdir', dir, '--keep-logs', '--chatter', 'minimal', 'main.tex'],
        { cwd: dir, timeout: ENGINES.tectonic.timeout, maxBuffer: 32 * 1024 * 1024 },
      )
      collected.push(stdout, stderr)
    } else {
      const args = [
        '-interaction=nonstopmode',
        '-halt-on-error',
        '-no-shell-escape',
        '-output-directory',
        dir,
        'main.tex',
      ]
      for (let pass = 0; pass < 2; pass += 1) {
        const { stdout, stderr } = await execFileAsync(engine, args, {
          cwd: dir,
          timeout: ENGINES[engine].timeout,
          maxBuffer: 32 * 1024 * 1024,
        })
        collected.push(stdout, stderr)
      }
    }

    const pdf = await fs.readFile(path.join(dir, 'main.pdf'))
    await fs.mkdir(path.dirname(destPdf), { recursive: true })
    await fs.writeFile(destPdf, pdf)

    return { ok: true, engine, error: null, log: formatLog(collected.join('\n')) }
  } catch (err) {
    const logFile = await readLogFile(dir)
    const raw = [
      collected.join('\n'),
      String(err.stdout ?? ''),
      String(err.stderr ?? ''),
      logFile,
    ].join('\n')
    return {
      ok: false,
      engine,
      error: extractError(raw) || err.message || `${engine} exited with an error.`,
      log: formatLog(raw),
    }
  } finally {
    fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
