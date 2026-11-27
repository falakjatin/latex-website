import type { ComponentProps } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { NewResumeModal } from './NewResumeModal'
import type { Template } from '../types'

type ModalProps = ComponentProps<typeof NewResumeModal>

const templates: Template[] = [
  {
    id: 'classic',
    name: 'Classic Resume',
    description: 'Clean single-column resume.',
    content: 'classic',
  },
  {
    id: 'cover-letter',
    name: 'Cover Letter',
    description: 'Matching cover letter layout.',
    content: 'cover',
  },
  {
    id: 'blank',
    name: 'Blank Document',
    description: 'Start from scratch.',
    content: 'blank',
  },
]

function renderModal(overrides: Partial<ModalProps> = {}) {
  const props: ModalProps = {
    open: true,
    templates,
    creating: false,
    error: null,
    onClose: vi.fn(),
    onCreate: vi.fn(),
    ...overrides,
  }
  const result = render(<NewResumeModal {...props} />)
  return { ...result, props }
}

describe('NewResumeModal', () => {
  it('renders nothing when closed', () => {
    renderModal({ open: false })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renders all templates with the classic one selected by default', () => {
    const { container } = renderModal()

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('Classic Resume')).toBeInTheDocument()
    expect(screen.getByText('Cover Letter')).toBeInTheDocument()
    expect(screen.getByText('Blank Document')).toBeInTheDocument()

    const active = container.querySelector('.template-card.active')
    expect(active).toBeInTheDocument()
    expect(active?.textContent).toContain('Classic Resume')
  })

  it('creates a document with the chosen template and title', async () => {
    const user = userEvent.setup()
    const { props } = renderModal()

    await user.click(screen.getByRole('button', { name: /Cover Letter/ }))
    await user.type(screen.getByLabelText('Title'), 'My Application')
    await user.click(screen.getByRole('button', { name: /Create document/ }))

    expect(props.onCreate).toHaveBeenCalledWith({
      title: 'My Application',
      templateId: 'cover-letter',
    })
  })

  it('submits an empty title so the server can apply a default', async () => {
    const user = userEvent.setup()
    const { props } = renderModal()

    await user.click(screen.getByRole('button', { name: /Create document/ }))

    expect(props.onCreate).toHaveBeenCalledWith({ title: '', templateId: 'classic' })
  })

  it('submits when pressing Enter in the title field', async () => {
    const user = userEvent.setup()
    const { props } = renderModal()

    await user.type(screen.getByLabelText('Title'), 'Entered{Enter}')

    expect(props.onCreate).toHaveBeenCalledWith({
      title: 'Entered',
      templateId: 'classic',
    })
  })

  it('shows a creation error', () => {
    renderModal({ error: 'Could not create document.' })
    expect(screen.getByText('Could not create document.')).toBeInTheDocument()
  })

  it('falls back to a classic template when none are loaded', () => {
    renderModal({ templates: [] })
    expect(screen.getByText('Classic Resume')).toBeInTheDocument()
  })

  it('disables actions and ignores dismissal while creating', () => {
    const { props, container } = renderModal({ creating: true })

    expect(screen.getByRole('button', { name: /Create document/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Cancel/ })).toBeDisabled()
    expect(screen.getByTitle('Close')).toBeDisabled()

    fireEvent.click(container.querySelector('.modal-backdrop') as Element)
    fireEvent.keyDown(window, { key: 'Escape' })

    expect(props.onClose).not.toHaveBeenCalled()
  })

  it('closes on Escape when idle', () => {
    const { props } = renderModal()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(props.onClose).toHaveBeenCalled()
  })

  it('closes when the backdrop is clicked but not the dialog', () => {
    const { props, container } = renderModal()

    fireEvent.click(screen.getByRole('dialog'))
    expect(props.onClose).not.toHaveBeenCalled()

    fireEvent.click(container.querySelector('.modal-backdrop') as Element)
    expect(props.onClose).toHaveBeenCalled()
  })

  it('closes from the close button and cancel button', async () => {
    const user = userEvent.setup()
    const { props } = renderModal()

    await user.click(screen.getByTitle('Close'))
    await user.click(screen.getByRole('button', { name: /Cancel/ }))

    expect(props.onClose).toHaveBeenCalledTimes(2)
  })
})
