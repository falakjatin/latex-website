import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError, api } from './api'

const fetchMock = vi.fn()

function fakeResponse(
  data: unknown,
  { status = 200, ok = status < 400 }: { status?: number; ok?: boolean } = {},
): Response {
  return {
    ok,
    status,
    json: async () => data,
  } as Response
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

describe('successful requests', () => {
  it('gets the current session', async () => {
    const session = { authEnabled: true, user: null }
    fetchMock.mockResolvedValue(fakeResponse(session))

    await expect(api.getSession()).resolves.toEqual(session)
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/session', expect.anything())
  })

  it('logs out', async () => {
    fetchMock.mockResolvedValue(fakeResponse({ ok: true }))

    await expect(api.logout()).resolves.toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/logout',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('checks health', async () => {
    fetchMock.mockResolvedValue(
      fakeResponse({ ok: true, engine: 'tectonic', available: true, message: 'ready' }),
    )

    const health = await api.health()

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/health',
      expect.objectContaining({
        headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
      }),
    )
    expect(health.engine).toBe('tectonic')
  })

  it('lists templates', async () => {
    fetchMock.mockResolvedValue(fakeResponse({ templates: [] }))
    await expect(api.listTemplates()).resolves.toEqual({ templates: [] })
    expect(fetchMock).toHaveBeenCalledWith('/api/templates', expect.anything())
  })

  it('lists resumes', async () => {
    fetchMock.mockResolvedValue(fakeResponse({ resumes: [] }))
    await expect(api.listResumes()).resolves.toEqual({ resumes: [] })
    expect(fetchMock).toHaveBeenCalledWith('/api/resumes', expect.anything())
  })

  it('gets a single resume', async () => {
    fetchMock.mockResolvedValue(fakeResponse({ resume: { id: 'abc' } }))
    await expect(api.getResume('abc')).resolves.toEqual({ resume: { id: 'abc' } })
    expect(fetchMock).toHaveBeenCalledWith('/api/resumes/abc', expect.anything())
  })

  it('creates a resume with a JSON body', async () => {
    fetchMock.mockResolvedValue(fakeResponse({ resume: { id: 'new' } }))

    await api.createResume({ title: 'New', templateId: 'blank' })

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/resumes',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ title: 'New', templateId: 'blank' }),
      }),
    )
  })

  it('updates a resume', async () => {
    fetchMock.mockResolvedValue(fakeResponse({ resume: { id: 'abc' } }))

    await api.updateResume('abc', { title: 'Renamed', content: 'body' })

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/resumes/abc',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ title: 'Renamed', content: 'body' }),
      }),
    )
  })

  it('deletes a resume', async () => {
    fetchMock.mockResolvedValue(fakeResponse({ ok: true }))
    await expect(api.deleteResume('abc')).resolves.toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/resumes/abc',
      expect.objectContaining({ method: 'DELETE' }),
    )
  })

  it('duplicates a resume', async () => {
    fetchMock.mockResolvedValue(fakeResponse({ resume: { id: 'copy' } }))
    await expect(api.duplicateResume('abc')).resolves.toEqual({ resume: { id: 'copy' } })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/resumes/abc/duplicate',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('compiles a resume', async () => {
    fetchMock.mockResolvedValue(fakeResponse({ ok: true, pdfUrl: '/pdf' }))
    await expect(api.compileResume('abc')).resolves.toMatchObject({ ok: true })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/resumes/abc/compile',
      expect.objectContaining({ method: 'POST' }),
    )
  })
})

describe('errors', () => {
  it('throws ApiError with the server message and payload', async () => {
    const payload = { error: 'Resume not found.', log: 'details' }
    fetchMock.mockResolvedValue(fakeResponse(payload, { status: 404 }))

    let caught: unknown
    try {
      await api.getResume('missing')
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(ApiError)
    expect(caught).toBeInstanceOf(Error)
    expect(caught).toMatchObject({
      name: 'ApiError',
      message: 'Resume not found.',
      status: 404,
      data: payload,
    })
  })

  it('falls back to a status message when the body is not JSON', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => {
        throw new Error('invalid json')
      },
    } as unknown as Response)

    await expect(api.health()).rejects.toThrow('Request failed (500)')
  })

  it('uses a generic message when the error field is missing', async () => {
    fetchMock.mockResolvedValue(fakeResponse({}, { status: 418 }))
    await expect(api.health()).rejects.toThrow('Request failed (418)')
  })

  it('announces unauthorized responses', async () => {
    const listener = vi.fn()
    window.addEventListener('resume-studio:unauthorized', listener)
    fetchMock.mockResolvedValue(fakeResponse({ error: 'Sign in required.' }, { status: 401 }))

    await expect(api.listResumes()).rejects.toMatchObject({ status: 401 })

    expect(listener).toHaveBeenCalledTimes(1)
    window.removeEventListener('resume-studio:unauthorized', listener)
  })
})
