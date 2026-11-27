import { fireEvent, render, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { Editor } from './Editor'

const SAMPLE = '\\documentclass{article}\n\\begin{document}\nHello LaTeX\n\\end{document}'

function setup(value = SAMPLE) {
  const onChange = vi.fn()
  const onSave = vi.fn()
  const onCompile = vi.fn()
  const result = render(
    <Editor value={value} onChange={onChange} onSave={onSave} onCompile={onCompile} />,
  )
  return { ...result, onChange, onSave, onCompile }
}

describe('Editor', () => {
  it('mounts CodeMirror and shows the document', async () => {
    const { container } = setup()

    await waitFor(() => {
      expect(container.querySelector('.cm-editor')).toBeInTheDocument()
    })
    expect(container.querySelector('.cm-content')?.textContent).toContain('Hello LaTeX')
  })

  it('updates the document when the value prop changes', async () => {
    const { container, rerender, onChange, onSave, onCompile } = setup()

    rerender(
      <Editor
        value={'\\documentclass{book}\nUpdated body'}
        onChange={onChange}
        onSave={onSave}
        onCompile={onCompile}
      />,
    )

    await waitFor(() => {
      expect(container.querySelector('.cm-content')?.textContent).toContain('Updated body')
    })
  })

  it('triggers save and compile keyboard shortcuts', async () => {
    const { container, onSave, onCompile } = setup()

    const content = container.querySelector('.cm-content') as HTMLElement
    expect(content).toBeTruthy()
    content.focus()

    fireEvent.keyDown(content, { key: 's', ctrlKey: true })
    fireEvent.keyDown(content, { key: 's', metaKey: true })
    expect(onSave.mock.calls.length).toBeGreaterThan(0)

    fireEvent.keyDown(content, { key: 'Enter', ctrlKey: true })
    fireEvent.keyDown(content, { key: 'Enter', metaKey: true })
    expect(onCompile.mock.calls.length).toBeGreaterThan(0)
  })
})
