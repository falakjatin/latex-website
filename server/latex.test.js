// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { compileLatex, detectEngine, extractError, formatLog } from './latex.js'

describe('extractError', () => {
  it('extracts a TeX error and its context line', () => {
    const log = 'This is XeTeX\n! Undefined control sequence.\nl.3 \\badcommand\n'
    expect(extractError(log)).toBe('! Undefined control sequence.\nl.3 \\badcommand')
  })

  it('extracts a LaTeX package error', () => {
    const log = '...\n! LaTeX Error: File `missing.sty` not found.\n\nType X to quit...'
    expect(extractError(log)).toBe('! LaTeX Error: File `missing.sty` not found.')
  })

  it('extracts tectonic errors without the wrapper noise', () => {
    const log = [
      'error: main.tex:1: Undefined control sequence',
      'error: something bad happened inside XeTeX; its output follows:',
      'error: more detail',
    ].join('\n')
    expect(extractError(log)).toBe('error: main.tex:1: Undefined control sequence')
  })

  it('returns null when no error is present', () => {
    expect(extractError('This is XeTeX\nOutput written on main.pdf')).toBeNull()
    expect(extractError('')).toBeNull()
  })
})

describe('formatLog', () => {
  it('normalizes line endings and trims surrounding whitespace', () => {
    expect(formatLog('  first\r\nsecond  \r\n')).toBe('first\nsecond')
  })

  it('replaces temporary directory paths', () => {
    const cleaned = formatLog('at /var/folders/m2/abc/T/file.log:12: boom')
    expect(cleaned).toBe('at <tmp> boom')
    expect(cleaned).not.toContain('/var/folders')
  })

  it('truncates extremely long output', () => {
    const cleaned = formatLog('x'.repeat(45_000))
    expect(cleaned).toContain('output truncated')
    expect(cleaned.length).toBeLessThan(41_000)
  })
})

describe('detectEngine', () => {
  it('returns a known engine id or null', async () => {
    const engine = await detectEngine(true)
    expect([null, 'tectonic', 'pdflatex', 'xelatex']).toContain(engine)
  })
})

describe('compileLatex', () => {
  let engine
  const tempDirs = []

  beforeAll(async () => {
    engine = await detectEngine()
  })

  afterEach(async () => {
    while (tempDirs.length > 0) {
      await fs.rm(tempDirs.pop(), { recursive: true, force: true })
    }
  })

  afterAll(() => {
    /* engine cache is intentionally reused between tests */
  })

  async function makeDest() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'resume-compile-test-'))
    tempDirs.push(dir)
    return path.join(dir, 'resume.pdf')
  }

  it(
    'compiles a valid document into a real PDF',
    async ({ skip }) => {
      if (!engine) skip()
      const dest = await makeDest()

      const result = await compileLatex(
        String.raw`\documentclass{article}
\begin{document}
Hello from the test suite.
\end{document}`,
        dest,
      )

      expect(result.ok).toBe(true)
      expect(result.engine).toBe(engine)
      expect(result.error).toBeNull()

      const pdf = await fs.readFile(dest)
      expect(pdf.subarray(0, 4).toString()).toBe('%PDF')
      expect(pdf.length).toBeGreaterThan(500)
    },
    180_000,
  )

  it(
    'reports a helpful error and writes no PDF for invalid LaTeX',
    async ({ skip }) => {
      if (!engine) skip()
      const dest = await makeDest()

      const result = await compileLatex(
        String.raw`\documentclass{article}
\begin{document}
\thisCommandDoesNotExist
\end{document}`,
        dest,
      )

      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/undefined control sequence/i)
      expect(result.log.length).toBeGreaterThan(0)
      await expect(fs.access(dest)).rejects.toThrow()
    },
    180_000,
  )
})
