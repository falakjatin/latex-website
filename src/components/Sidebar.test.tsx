import type { ComponentProps } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Sidebar } from './Sidebar'
import type { Health, ResumeSummary } from '../types'

type SidebarProps = ComponentProps<typeof Sidebar>

const NOW = '2026-06-15T12:00:00.000Z'

function makeResume(overrides: Partial<ResumeSummary> = {}): ResumeSummary {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'My Resume',
    createdAt: NOW,
    updatedAt: NOW,
    compiledAt: null,
    lastCompileOk: null,
    ...overrides,
  }
}

const availableHealth: Health = {
  ok: true,
  engine: 'tectonic',
  available: true,
  message: 'Compiling with tectonic',
}

function renderSidebar(overrides: Partial<SidebarProps> = {}) {
  const props: SidebarProps = {
    resumes: [makeResume()],
    selectedId: null,
    query: '',
    onQueryChange: vi.fn(),
    onSelect: vi.fn(),
    onNew: vi.fn(),
    onImport: vi.fn(),
    health: availableHealth,
    checkingHealth: false,
    onRecheck: vi.fn(),
    open: false,
    onClose: vi.fn(),
    ...overrides,
  }
  const result = render(<Sidebar {...props} />)
  return { ...result, props }
}

describe('Sidebar', () => {
  it('renders the brand, document count, and documents', () => {
    renderSidebar({
      resumes: [
        makeResume({ title: 'Alpha' }),
        makeResume({ id: '22222222-2222-4222-8222-222222222222', title: 'Beta' }),
      ],
    })

    expect(screen.getByText('Resume Studio')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.getByText('Alpha')).toBeInTheDocument()
    expect(screen.getByText('Beta')).toBeInTheDocument()
  })

  it('shows an empty message when there are no documents', () => {
    renderSidebar({ resumes: [] })
    expect(screen.getByText(/No documents yet/)).toBeInTheDocument()
  })

  it('selects a document and closes the drawer', async () => {
    const user = userEvent.setup()
    const { props } = renderSidebar()

    await user.click(screen.getByRole('button', { name: /My Resume/ }))

    expect(props.onSelect).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111')
    expect(props.onClose).toHaveBeenCalled()
  })

  it('marks the selected document as active', () => {
    const { container } = renderSidebar({ selectedId: '11111111-1111-4111-8111-111111111111' })
    expect(container.querySelector('.doc-item.active')).toBeInTheDocument()
  })

  it('filters documents by the search query', () => {
    renderSidebar({
      query: 'beta',
      resumes: [
        makeResume({ title: 'Alpha' }),
        makeResume({ id: '22222222-2222-4222-8222-222222222222', title: 'Beta' }),
      ],
    })

    expect(screen.queryByText('Alpha')).not.toBeInTheDocument()
    expect(screen.getByText('Beta')).toBeInTheDocument()
  })

  it('shows a message when the search has no matches', () => {
    renderSidebar({ query: 'zzz' })
    expect(screen.getByText(/No matches for your search/)).toBeInTheDocument()
  })

  it('clears the search query', async () => {
    const user = userEvent.setup()
    const { props } = renderSidebar({ query: 'alpha' })

    await user.click(screen.getByTitle('Clear search'))

    expect(props.onQueryChange).toHaveBeenCalledWith('')
  })

  it('triggers new document and import actions', async () => {
    const user = userEvent.setup()
    const { props } = renderSidebar()

    await user.click(screen.getByRole('button', { name: /New document/ }))
    await user.click(screen.getByRole('button', { name: /Import .tex file/ }))

    expect(props.onNew).toHaveBeenCalled()
    expect(props.onImport).toHaveBeenCalled()
  })

  it('shows a loading state while health is being checked', () => {
    renderSidebar({ health: null })
    expect(screen.getByText(/Checking LaTeX/)).toBeInTheDocument()
  })

  it('shows the detected engine when available', () => {
    const { container } = renderSidebar()
    expect(container.textContent).toContain('tectonic ready')
  })

  it('shows installation instructions and rechecks when no engine is available', async () => {
    const user = userEvent.setup()
    const { props } = renderSidebar({
      health: {
        ok: false,
        engine: null,
        available: false,
        message: 'No LaTeX engine found.',
      },
    })

    expect(screen.getByText('LaTeX not found')).toBeInTheDocument()
    expect(screen.getByText('brew install tectonic')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Recheck/ }))
    expect(props.onRecheck).toHaveBeenCalled()
  })

  it('disables the recheck button while checking', () => {
    renderSidebar({
      checkingHealth: true,
      health: { ok: false, engine: null, available: false, message: 'missing' },
    })
    expect(screen.getByRole('button', { name: /Recheck/ })).toBeDisabled()
  })

  it('renders compile status dots for every state', () => {
    renderSidebar({
      resumes: [
        makeResume({ id: '11111111-1111-4111-8111-111111111111', title: 'Never' }),
        makeResume({
          id: '22222222-2222-4222-8222-222222222222',
          title: 'Failed',
          compiledAt: NOW,
          lastCompileOk: false,
        }),
        makeResume({
          id: '33333333-3333-4333-8333-333333333333',
          title: 'Worked',
          compiledAt: NOW,
          lastCompileOk: true,
        }),
      ],
    })

    expect(screen.getByTitle('Never compiled')).toBeInTheDocument()
    expect(screen.getByTitle('Last compile failed')).toBeInTheDocument()
    expect(screen.getByTitle('Compiled successfully')).toBeInTheDocument()
  })

  it('closes the mobile drawer when the backdrop is clicked', () => {
    const { props, container } = renderSidebar({ open: true })
    const backdrop = container.querySelector('.sidebar-backdrop.visible')

    expect(backdrop).toBeInTheDocument()
    fireEvent.click(backdrop as Element)
    expect(props.onClose).toHaveBeenCalled()
  })

  it('closes the drawer from the close button', async () => {
    const user = userEvent.setup()
    const { props } = renderSidebar({ open: true })

    await user.click(screen.getByTitle('Close menu'))
    expect(props.onClose).toHaveBeenCalled()
  })

  it('shows the signed-in user and signs out', async () => {
    const user = userEvent.setup()
    const onSignOut = vi.fn()
    renderSidebar({
      user: {
        email: 'ada@example.com',
        name: 'Ada Lovelace',
        picture: null,
        sub: '123',
      },
      onSignOut,
    })

    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument()
    expect(screen.getByText('ada@example.com')).toBeInTheDocument()
    expect(screen.getByText('AL')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(onSignOut).toHaveBeenCalled()
  })

  it('offers to connect Google Drive when available', () => {
    renderSidebar({
      drive: { authEnabled: true, available: true, connected: false, folderName: null },
    })

    expect(
      screen.getByRole('link', { name: /Connect Google Drive/ }),
    ).toHaveAttribute('href', '/api/drive/connect')
    expect(screen.getByText(/Files are stored locally/)).toBeInTheDocument()
  })

  it('shows a connected Drive and disconnects it', async () => {
    const user = userEvent.setup()
    const onDisconnectDrive = vi.fn()
    renderSidebar({
      drive: {
        authEnabled: true,
        available: true,
        connected: true,
        folderName: 'Resume Studio',
      },
      onDisconnectDrive,
    })

    expect(screen.getByText(/Resume Studio · synced/)).toBeInTheDocument()
    expect(screen.getByText('Saving to your Google Drive')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Disconnect Google Drive' }))
    expect(onDisconnectDrive).toHaveBeenCalled()
  })
})
