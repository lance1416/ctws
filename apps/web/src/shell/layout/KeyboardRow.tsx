import { type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  type EditorAction,
  type FocusedEditor,
  useFocusedEditor,
  useLineTaskable,
} from '../../platform/editor/focused'
import { GATED } from '../../platform/ui/buttonStyles'
import { FORMAT_ICON } from '../../platform/ui/icons'
import { usePhone } from '../../platform/ui/phone'

const BUTTONS: readonly { action: EditorAction; label: string }[] = [
  { action: 'heading', label: 'Heading' },
  { action: 'list', label: 'List' },
  { action: 'task', label: 'Check box' },
  { action: 'mention', label: 'Mention' },
  { action: 'link', label: 'Link' },
]

/** The row's own height, `h-12`. */
const ROW_PX = 48

/** Less than this between the window and what shows of it is a browser bar, not a keyboard. */
const KEYBOARD_PX = 120

/**
 * Where the row's foot goes with a keyboard up: the foot of what shows of the page. On Safari
 * that is the top of its own floating address bar, over its bar of up, down and Done; nothing of
 * the page can go lower. Null with no keyboard. And how much of the window the keyboard takes.
 */
function useKeyboard(): { foot: number | null; tall: number } {
  const [foot, setFoot] = useState<number | null>(null)
  const [tall, setTall] = useState(0)
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const measure = () => {
      // Not `innerHeight`: Safari takes from that as it moves the page up over the keyboard.
      const taken = Math.round(document.documentElement.clientHeight - vv.height)
      setFoot(taken > KEYBOARD_PX ? vv.offsetTop + vv.height : null)
      setTall(taken > KEYBOARD_PX ? taken : 0)
    }
    measure()
    vv.addEventListener('resize', measure)
    vv.addEventListener('scroll', measure)
    return () => {
      vv.removeEventListener('resize', measure)
      vv.removeEventListener('scroll', measure)
    }
  }, [])
  return { foot, tall }
}

/**
 * The editor the row writes in: the one with the focus, held a moment after it lets go, so a
 * press that took the focus with it still lands where it was meant.
 */
function useRowEditor(): FocusedEditor | null {
  const focused = useFocusedEditor()
  const [held, setHeld] = useState<FocusedEditor | null>(focused)
  useEffect(() => {
    if (focused) return setHeld(focused)
    const t = setTimeout(() => setHeld(null), 300)
    return () => clearTimeout(t)
  }, [focused])
  return focused ?? held
}

/**
 * One of the row's buttons. A touch acts as it lands and is kept from the page: on iOS that is the
 * one way the editor keeps the focus and the keyboard stays up, as React listens to touches
 * passively and could not stop them. A mouse's press is kept from the focus the same way
 * and acts on its click.
 */
function RowButton({
  action,
  label,
  editor,
  off = false,
  className = 'w-11',
  children,
}: {
  action: EditorAction
  label: string
  editor: FocusedEditor
  /** Nothing to do now: grey. A press still goes to the editor, which knows the line as it is. */
  off?: boolean
  className?: string
  /** Words after its icon. */
  children?: ReactNode
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const latest = useRef(editor)
  latest.current = editor
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const touch = (e: TouchEvent) => {
      e.preventDefault()
      latest.current.act(action)
    }
    el.addEventListener('touchstart', touch, { passive: false })
    return () => el.removeEventListener('touchstart', touch)
  }, [action])
  const Icon = FORMAT_ICON[action]
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      aria-disabled={off}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => editor.act(action)}
      className={`inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-control text-ink not-aria-disabled:active:bg-hover ${GATED} ${className}`}
    >
      <Icon size={20} aria-hidden="true" />
      {children}
    </button>
  )
}

/**
 * The phone's row over the keyboard: what is hard to type there, on top of Safari's own bar,
 * which keeps its Done to put the keyboard away. Drawn while an editor has the focus.
 */
export function KeyboardRow() {
  const phone = usePhone()
  const editor = useRowEditor()
  const taskable = useLineTaskable(editor)
  const { foot, tall } = useKeyboard()
  const shows = phone && editor !== null
  // As the row comes and as the keyboard grows or goes, which no key in the editor says. Not as
  // the page is moved by hand.
  useEffect(() => {
    if (shows) editor?.clearOfRow(true)
  }, [shows, editor, tall])
  useEffect(() => {
    if (shows) return () => editor?.clearOfRow(false)
  }, [shows, editor])
  if (!phone || !editor) return null
  // Full screen covers the page and takes every press: the row goes in it, over its text.
  const cover = document.querySelector('[data-full-screen]')
  const row = (
    <div
      role="toolbar"
      aria-label="Formatting"
      data-keyboard-row={foot === null ? '' : 'keyboard'}
      // On the keyboard's bar; with no keyboard (a hardware one), above the tab bar (BottomBar),
      // which full screen has not.
      style={
        foot !== null
          ? { top: foot - ROW_PX }
          : { bottom: `calc(${cover ? '0rem' : '4rem'} + env(safe-area-inset-bottom))` }
      }
      className="fixed inset-x-0 z-40 flex h-12 items-center border-t border-line bg-chrome px-2"
    >
      {BUTTONS.map((b) => (
        <RowButton
          key={b.action}
          action={b.action}
          label={b.label}
          editor={editor}
          className="w-11 max-[359px]:w-9"
        />
      ))}
      <RowButton
        action="makeTask"
        label="Make a task"
        editor={editor}
        off={!taskable}
        className="px-2 text-ui font-medium"
      >
        Task
      </RowButton>
      <span className="flex-1" />
      <RowButton action="undo" label="Undo" editor={editor} />
      {/* Safari's own floating bar (the address) sits between what shows of the page and the
          keyboard, and no page can put anything under it. The row stops above it; its ground runs
          on down to the foot of the screen, so no text shows through the gap or through the
          keyboard, which is itself see-through. */}
      {foot !== null && (
        <span aria-hidden="true" className="absolute inset-x-0 top-full h-screen bg-chrome" />
      )}
    </div>
  )
  return cover ? createPortal(row, cover) : row
}
