import type { ComponentProps } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Preview } from './Preview'
import type { Resume } from '../types'

type PreviewProps = ComponentProps<typeof Preview>

const NOW = new Date().toISOString()

function makeResume(overrides: Partial<Resume> = {}): Resume {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'My Resume',
    content: '\\documentclass{article}',
    createdAt: NOW,
    updatedAt: NOW,
    compiledAt: null,
    lastCompileOk: null,
    pdfUrl: null,
    ...overrides,
  }
}

function renderPreview(overrides: Partial<PreviewProps> = {}) {
  const props: PreviewProps = {
    resume: makeResume(),
    compiling: false,
    compileError: null,
    onCompile: vi.fn(),
    onDismissError: vi.fn(),
    ...overrides,
  }
  const result = render(<Preview {...props} />)
  return { ...result, props }
}

describe('Preview', () => {
  it('shows an empty state and compiles from it', async () => {
    const user = userEvent.setup()
    const { props } = renderPreview()

    expect(screen.getByText('No PDF yet')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Compile PDF/ }))
    expect(props.onCompile).toHaveBeenCalled()
  })

  it('renders the compiled PDF in an iframe', () => {
    renderPreview({
      resume: makeResume({
        compiledAt: NOW,
        lastCompileOk: true,
        pdfUrl: '/api/resumes/abc/pdf',
      }),
    })

    const frame = screen.getByTitle('My Resume PDF preview')
    expect(frame).toHaveAttribute('src', '/api/resumes/abc/pdf#view=FitH')
    expect(screen.getByTitle('Open PDF in new tab')).toHaveAttribute(
      'href',
      '/api/resumes/abc/pdf',
    )
    expect(screen.getByText(/Compiled/)).toBeInTheDocument()
  })

  it('recompiles from the toolbar', async () => {
    const user = userEvent.setup()
    const { props } = renderPreview({
      resume: makeResume({ compiledAt: NOW, lastCompileOk: true, pdfUrl: '/pdf' }),
    })

    await user.click(screen.getByTitle('Recompile (⌘↵)'))
    expect(props.onCompile).toHaveBeenCalled()
  })

  it('shows a compiling overlay and disables controls', () => {
    renderPreview({
      compiling: true,
      resume: makeResume({ compiledAt: NOW, lastCompileOk: true, pdfUrl: '/pdf' }),
    })

    expect(screen.getByText(/Compiling LaTeX/)).toBeInTheDocument()
    expect(screen.getByTitle('Recompile (⌘↵)')).toBeDisabled()
  })

  it('disables the empty-state compile button while compiling', () => {
    renderPreview({ compiling: true })
    expect(screen.getByRole('button', { name: /Compile PDF/ })).toBeDisabled()
  })

  it('shows compilation errors with an optional log', async () => {
    const user = userEvent.setup()
    const { props } = renderPreview({
      compileError: {
        error: 'Undefined control sequence',
        log: 'line one\\nline two',
      },
    })

    expect(screen.getByText('Compilation failed')).toBeInTheDocument()
    expect(screen.getByText('Undefined control sequence')).toBeInTheDocument()
    expect(screen.queryByText(/line one/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Show log' }))
    expect(screen.getByText(/line one/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Hide log' }))
    expect(screen.queryByText(/line one/)).not.toBeInTheDocument()

    await user.click(screen.getByTitle('Dismiss'))
    expect(props.onDismissError).toHaveBeenCalled()
  })

  it('keeps the error panel visible alongside an existing PDF', () => {
    renderPreview({
      resume: makeResume({ compiledAt: NOW, lastCompileOk: false, pdfUrl: '/old.pdf' }),
      compileError: { error: 'New compile failed', log: '' },
    })

    expect(screen.getByTitle('My Resume PDF preview')).toBeInTheDocument()
    expect(screen.getByText('New compile failed')).toBeInTheDocument()
  })
})
