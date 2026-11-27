import { useEffect, useRef } from 'react'
import { basicSetup } from 'codemirror'
import { EditorView, keymap } from '@codemirror/view'
import { EditorState, Prec } from '@codemirror/state'
import { indentWithTab } from '@codemirror/commands'
import { StreamLanguage } from '@codemirror/language'
import { stex } from '@codemirror/legacy-modes/mode/stex'
import { oneDark } from '@codemirror/theme-one-dark'

interface EditorProps {
  value: string
  onChange: (value: string) => void
  onSave: () => void
  onCompile: () => void
}

const studioTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      backgroundColor: 'transparent',
      color: '#e6e8ef',
    },
    '.cm-content': {
      caretColor: '#a78bfa',
      padding: '16px 0',
    },
    '.cm-scroller': {
      fontFamily:
        '"SFMono-Regular", "SF Mono", ui-monospace, Menlo, Monaco, "Cascadia Code", monospace',
      fontSize: '13px',
      lineHeight: '1.75',
    },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      color: '#4a5064',
      border: 'none',
      paddingRight: '10px',
    },
    '.cm-activeLine': {
      backgroundColor: 'rgba(124, 108, 246, 0.06)',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'rgba(124, 108, 246, 0.08)',
      color: '#9aa0b4',
    },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
      backgroundColor: 'rgba(124, 108, 246, 0.28) !important',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: '#a78bfa',
    },
    '.cm-foldPlaceholder': {
      backgroundColor: '#1a1d27',
      border: '1px solid #2a2f3d',
      color: '#8b93a7',
    },
    '.cm-tooltip': {
      backgroundColor: '#161923',
      border: '1px solid #2a2f3d',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: 'rgba(124, 108, 246, 0.25)',
      color: '#f1f2f6',
    },
  },
  { dark: true },
)

export function Editor({ value, onChange, onSave, onCompile }: EditorProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)

  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  const onCompileRef = useRef(onCompile)
  onChangeRef.current = onChange
  onSaveRef.current = onSave
  onCompileRef.current = onCompile

  useEffect(() => {
    if (!hostRef.current) return

    const view = new EditorView({
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          StreamLanguage.define(stex),
          oneDark,
          studioTheme,
          EditorView.lineWrapping,
          EditorState.tabSize.of(2),
          Prec.highest(
            keymap.of([
              {
                key: 'Mod-s',
                preventDefault: true,
                run: () => {
                  onSaveRef.current()
                  return true
                },
              },
              {
                key: 'Mod-Enter',
                preventDefault: true,
                run: () => {
                  onCompileRef.current()
                  return true
                },
              },
              indentWithTab,
            ]),
          ),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              onChangeRef.current(update.state.doc.toString())
            }
          }),
        ],
      }),
      parent: hostRef.current,
    })

    viewRef.current = view
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // The editor is intentionally created once per mounted document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (value !== current) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
      })
    }
  }, [value])

  return <div className="editor-host" ref={hostRef} />
}
