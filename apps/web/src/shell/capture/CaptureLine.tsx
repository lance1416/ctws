import type { ProjectResponse } from '@ctws/contracts'
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type TextareaHTMLAttributes,
} from 'react'
import { useComposing } from '../../platform/keyboard/composition'
import { KEY } from '../../platform/ui/buttonStyles'
import { caretPoint } from '../../platform/ui/caretPoint'
import { useEscHides } from '../../platform/ui/useEscHides'
import { LAYER } from '../../platform/ui/layers'
import { useUnder } from '../../platform/ui/useUnder'
import { ProjectSquare } from '../projects/ProjectSquare'
import type { Part } from './readLine'

/** A `#` that starts a word, and what has been typed after it up to the caret. */
const TYPING = /(?:^|[^\p{L}\p{N}#])#([^#\n]{0,40})$/u

/** Each meaning its one tint: a plan and a repeat the task's, a deadline the due flag's. */
const TINT: Record<Part['kind'], string> = {
  plan: 'bg-task-bg text-task-t',
  repeat: 'bg-task-bg text-task-t',
  due: 'bg-warn-bg text-warn-t',
  project: 'bg-project-bg text-project-t',
}

type Asked = { from: number; words: string }

/**
 * The capture line: what was read in it is tinted where it stands, and a tinted part clicked is
 * words again. `#` lists the projects whose names start with what follows it; the one chosen is
 * written out in full. The tints are drawn on a copy of the text laid over the box, whose own
 * letters are clear, so the two always wrap alike.
 */
export function CaptureLine({
  box,
  text,
  setText,
  parts,
  onKeep,
  projects,
  onKeyDown,
  composing,
  look: shared,
  boxLook,
  ...rest
}: Pick<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  'rows' | 'placeholder' | 'disabled' | 'aria-label'
> & {
  box: RefObject<HTMLTextAreaElement | null>
  text: string
  setText: (text: string) => void
  /** What to tint; none while an IME is still choosing. */
  parts: readonly Part[]
  /** A tinted part clicked: it stays words. */
  onKeep: (part: Part) => void
  /** The projects `#` offers. */
  projects: readonly ProjectResponse[]
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  composing: ReturnType<typeof useComposing>
  /** What the box and the copy over it share for the text to wrap alike: border, padding, type. */
  look: string
  /** What only the box has: its colours. */
  boxLook: string
}) {
  const listId = useId()
  const copy = useRef<HTMLDivElement>(null)
  const [asked, setAsked] = useState<Asked | null>(null)
  // Esc puts the list away until the caret leaves that `#`.
  const [dismissed, setDismissed] = useState<number | null>(null)
  const [pointed, setPointed] = useState(0)
  const [point, setPoint] = useState({ left: 0, top: 0, height: 0 })
  const [hovered, setHovered] = useState<{ left: number; top: number } | null>(null)
  // The pointer may go from the part to its tip: it goes a moment after neither has it.
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const hold = () => clearTimeout(leaving.current)
  const leave = () => {
    hold()
    leaving.current = setTimeout(() => setHovered(null), 100)
  }
  useEffect(() => hold, [])
  useEscHides(hovered !== null, () => setHovered(null), { alone: true })
  const caretAfter = useRef<number | null>(null)

  const typed = asked?.words.toLowerCase() ?? ''
  const named = projects.filter((p) => !p.isInbox)
  // A name typed in full is read already, and Enter adds the line.
  const whole = named.some((p) => p.name.toLowerCase() === typed)
  const rows =
    asked && asked.from !== dismissed && !whole
      ? named.filter((p) => p.name.toLowerCase().startsWith(typed))
      : []
  const shown = rows.length > 0
  const active = Math.min(pointed, Math.max(rows.length - 1, 0))

  // Where the list opens: the word it is for.
  const caret = useRef<HTMLSpanElement>(null)
  const list = useUnder<HTMLUListElement>(caret, shown, { side: 'left', moved: point })

  const watch = (el: HTMLTextAreaElement) => {
    const m =
      el.selectionStart === el.selectionEnd
        ? TYPING.exec(el.value.slice(0, el.selectionStart))
        : null
    const next = m ? { from: el.selectionStart - m[1]!.length - 1, words: m[1]! } : null
    if (next?.from !== asked?.from || next?.words !== asked?.words) setPointed(0)
    setAsked(next)
    if (next === null || next.from !== dismissed) setDismissed(null)
    if (next) {
      const at = caretPoint(el, next.from)
      setPoint({
        left: el.offsetLeft + at.left,
        top: el.offsetTop + at.top,
        height: at.bottom - at.top,
      })
    }
  }

  const choose = (project: ProjectResponse) => {
    const el = box.current
    if (!asked || !el) return
    const said = `#${project.name}`
    setText(`${text.slice(0, asked.from)}${said} ${text.slice(el.selectionStart)}`)
    caretAfter.current = asked.from + said.length + 1
    setAsked(null)
  }

  useLayoutEffect(() => {
    const el = box.current
    if (caretAfter.current === null || !el) return
    el.setSelectionRange(caretAfter.current, caretAfter.current)
    caretAfter.current = null
  })

  // The copy, cut where each part starts and ends.
  const pieces: ReactNode[] = []
  let at = 0
  for (const p of parts) {
    pieces.push(text.slice(at, p.from))
    pieces.push(
      <mark
        key={p.key}
        data-read={p.kind}
        onMouseEnter={(e) => {
          hold()
          const m = e.currentTarget
          setHovered({ left: m.offsetLeft, top: m.offsetTop - (copy.current?.scrollTop ?? 0) })
        }}
        onMouseLeave={leave}
        onMouseDown={(e) => {
          // The box keeps its focus and its caret.
          e.preventDefault()
          setHovered(null)
          onKeep(p)
        }}
        className={`pointer-events-auto cursor-pointer rounded-small hover:outline-1 hover:outline-current ${TINT[p.kind]}`}
      >
        {text.slice(p.from, p.to)}
      </mark>,
    )
    at = p.to
  }
  // A last empty line is drawn only with something on it.
  pieces.push(`${text.slice(at)}​`)

  return (
    <div className="relative">
      <textarea
        {...rest}
        ref={box}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          watch(e.target)
        }}
        onSelect={(e) => watch(e.currentTarget)}
        onScroll={(e) => {
          if (copy.current) copy.current.scrollTop = e.currentTarget.scrollTop
        }}
        onBlur={() => setAsked(null)}
        {...composing.bind}
        aria-controls={shown ? listId : undefined}
        aria-autocomplete={shown ? 'list' : undefined}
        aria-activedescendant={shown ? `${listId}-${active}` : undefined}
        onKeyDown={(e) => {
          if (shown && !composing.composingNow(e)) {
            const plain = !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              const step = e.key === 'ArrowDown' ? 1 : -1
              setPointed((active + step + rows.length) % rows.length)
              return
            }
            if ((e.key === 'Enter' || e.key === 'Tab') && plain) {
              e.preventDefault()
              choose(rows[active]!)
              return
            }
            if (e.key === 'Escape') {
              // The list goes; the box stays open.
              e.preventDefault()
              e.stopPropagation()
              setDismissed(asked!.from)
              return
            }
          }
          onKeyDown?.(e)
        }}
        className={`${shared} ${boxLook} block w-full text-transparent caret-ink`}
      />
      <div
        ref={copy}
        aria-hidden="true"
        data-capture-copy
        className={`${shared} pointer-events-none absolute inset-0 overflow-hidden border-transparent break-words whitespace-pre-wrap text-ink`}
      >
        {pieces}
      </div>
      {hovered && (
        <span
          role="tooltip"
          onMouseEnter={hold}
          onMouseLeave={leave}
          // The box keeps its focus and its caret.
          onMouseDown={(e) => e.preventDefault()}
          style={{ left: hovered.left, top: hovered.top }}
          className={`absolute ${LAYER.menu} -translate-y-full rounded-small bg-ink px-1.5 py-0.5 text-meta whitespace-nowrap text-panel`}
        >
          Keep as text
        </span>
      )}
      <span ref={caret} aria-hidden="true" className="pointer-events-none absolute" style={point} />
      {shown && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-label="Projects"
          className={`fixed top-0 left-0 ${LAYER.menu} max-h-(--free) w-64 max-w-full overflow-y-auto rounded-container bg-float py-1 shadow-float`}
        >
          {rows.map((p, i) => (
            <li
              key={p.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault()
                choose(p)
              }}
              onMouseMove={() => setPointed(i)}
              className={`flex h-8 cursor-pointer items-center gap-2 px-3 text-ui text-ink ${
                i === active ? 'bg-select' : ''
              }`}
            >
              <ProjectSquare project={p} />
              <span className="flex-1 truncate">{p.name}</span>
              {i === active && <kbd className={`${KEY} max-lg:hidden`}>Enter</kbd>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
