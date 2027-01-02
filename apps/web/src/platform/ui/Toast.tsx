import { Children, type ComponentProps, useEffect, useRef, useState, type ReactNode } from 'react'
import { space } from '../http/space'
import { ICON_BUTTON } from './buttonStyles'
import { CloseIcon } from './icons'

/** How long a line of what was done stays, read and gone. */
const SHOWN_MS = 5000
/** Longer with something to press, and held while the pointer or the focus is on it. */
const ACTION_MS = 10_000
/** It fades, and can be pressed as it does. */
const FADE_MS = 300
/** Gone, its place takes no press for a moment: one meant for it opens nothing under it. */
const GUARD_MS = 400

/** How long its box is there before its words: a reader only says what changes in a box it knows. */
const BOX_FIRST_MS = 100

/** The gap a line keeps above whatever ends the window under it. */
const CLEAR_PX = 12

/**
 * On a phone, how far up the line stands when something rises over the tab bar: the keyboard, the
 * editor's row over it, or a bottom sheet. Null while neither is up, and on a computer: the stylesheet places it then.
 */
function useRaisedFoot(): number | null {
  const [bottom, setBottom] = useState<number | null>(null)
  useEffect(() => {
    const phone = window.matchMedia('(max-width: 1023.98px)')
    const measure = () => {
      if (!phone.matches) return setBottom(null)
      const vv = window.visualViewport
      // Not `innerHeight`, which Safari makes less as it moves the page up over the keyboard.
      const tall = document.documentElement.clientHeight
      const keyboard = vv ? tall - (vv.height + vv.offsetTop) : 0
      const sheets = [...document.querySelectorAll<HTMLElement>('[data-bottom-sheet]')]
      const sheetTop = Math.min(...sheets.map((s) => s.getBoundingClientRect().top))
      const sheet = sheets.length > 0 ? window.innerHeight - sheetTop : 0
      const row = document.querySelector('[data-keyboard-row]')
      const rowed = row ? window.innerHeight - row.getBoundingClientRect().top : 0
      const over = Math.max(keyboard, rowed, sheet)
      setBottom(over > 0 ? over + CLEAR_PX : null)
    }
    measure()
    // A sheet comes and goes, or is dragged taller, without a resize: the page's changes say so.
    const seen = new MutationObserver(measure)
    seen.observe(document.body, { childList: true, subtree: true, attributes: true })
    window.visualViewport?.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('scroll', measure)
    phone.addEventListener('change', measure)
    return () => {
      seen.disconnect()
      window.visualViewport?.removeEventListener('resize', measure)
      window.visualViewport?.removeEventListener('scroll', measure)
      phone.removeEventListener('change', measure)
    }
  }, [])
  return bottom
}

/**
 * The foot of the window, 12 clear of what ends it: the status bar, the tab bar (its safe area
 * under it not counted), or the keyboard or a sheet over it. The first line is the lowest, and the
 * last to be reached by Tab.
 */
export function Foot({ children }: { children: ReactNode }) {
  const raised = useRaisedFoot()
  return (
    <div
      style={raised === null ? undefined : { bottom: raised }}
      className="pointer-events-none fixed inset-x-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 flex flex-col items-center gap-2 lg:bottom-9"
    >
      {[...Children.toArray(children)].reverse()}
    </div>
  )
}

/** Over where the line stood for a moment more, taking what is pressed there. */
function guardPlaceOf(line: HTMLElement | null) {
  if (!line) return
  const { left, top, width, height } = line.getBoundingClientRect()
  const guard = document.createElement('div')
  guard.className = 'fixed z-50'
  Object.assign(guard.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
  })
  document.body.append(guard)
  setTimeout(() => guard.remove(), GUARD_MS)
}

export function Toast(line: ComponentProps<typeof ToastLine>) {
  return (
    <Foot>
      <ToastLine {...line} />
    </Foot>
  )
}

/**
 * A line of what was done, at the foot of the window. Said once by a screen reader as it comes.
 * With `lines` under it there is more to read than a few seconds allow, so it stays until closed.
 */
export function ToastLine({
  children,
  lines,
  action,
  also,
  stands = false,
  quiet = false,
  onGone,
}: {
  children: ReactNode
  lines?: readonly string[]
  /** One thing to do about it, at the end of the line: Undo, Retry. */
  action?: { label: string; onPress: () => void }
  /** A second, after it: Open what was moved. */
  also?: { label: string; onPress: () => void } | undefined
  /** Stays until it is acted on or closed. */
  stands?: boolean
  /** Read out before: back after a line of the moment, it is not said again. */
  quiet?: boolean
  onGone: () => void
}) {
  const stays = lines !== undefined && lines.length > 0
  const [isOver, setIsOver] = useState(false)
  const [isIn, setIsIn] = useState(false)
  const presses = action !== undefined
  const held = presses && (isOver || isIn)
  const [fading, setFading] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const ms = presses ? ACTION_MS : SHOWN_MS
  const [worded, setWorded] = useState(quiet)
  useEffect(() => {
    const timer = setTimeout(() => setWorded(true), BOX_FIRST_MS)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    setFading(false)
    if (stays || stands || held) return
    const fade = setTimeout(() => setFading(true), ms)
    const go = setTimeout(() => {
      if (presses) guardPlaceOf(box.current)
      onGone()
    }, ms + FADE_MS)
    return () => {
      clearTimeout(fade)
      clearTimeout(go)
    }
  }, [onGone, stays, stands, held, ms, presses])
  return (
    <div
      {...(quiet ? {} : { role: 'status' })}
      data-toast
      ref={box}
      onPointerEnter={() => setIsOver(true)}
      onPointerLeave={() => setIsOver(false)}
      onFocus={() => setIsIn(true)}
      onBlur={(e) => setIsIn(e.currentTarget.contains(e.relatedTarget))}
      // 44 for a line, 48 on a phone.
      className={`pointer-events-auto flex max-w-full transition-opacity duration-300 ${fading ? 'opacity-0' : ''} gap-3 rounded-container bg-float px-3.5 text-ui text-ink shadow-float ${
        stays ? 'w-md items-start py-2.5' : 'min-h-11 items-center py-1.5 max-lg:min-h-12'
      }`}
    >
      {stays ? (
        <>
          <div className={`flex min-w-0 flex-1 flex-col gap-1 ${worded ? '' : 'invisible'}`}>
            <span>{children}</span>
            <ul className="flex flex-col gap-0.5 text-muted">
              {lines.map((line, i) => (
                <li key={`${i}:${line}`}>{line}</li>
              ))}
            </ul>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onGone}
            className={`${ICON_BUTTON} -my-1 -mr-1.5`}
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </>
      ) : (
        <>
          {/* In a team the name of a person comes before what happened: both are read. */}
          <span
            className={`${space.team ? 'line-clamp-6' : 'line-clamp-2'} min-w-0 wrap-anywhere ${worded ? '' : 'invisible'}`}
          >
            {children}
          </span>
          {action && (
            <button
              type="button"
              onClick={action.onPress}
              className="-my-1 -mr-1.5 h-7 shrink-0 rounded-control px-2 font-medium text-task-t hover:bg-hover max-lg:h-11 max-lg:min-w-11"
            >
              {action.label}
            </button>
          )}
          {also && (
            <button
              type="button"
              onClick={() => {
                also.onPress()
                onGone()
              }}
              className="-my-1 -mr-1.5 h-7 shrink-0 rounded-control px-2 font-medium text-task-t hover:bg-hover max-lg:h-11 max-lg:min-w-11"
            >
              {also.label}
            </button>
          )}
          {stands && (
            <button
              type="button"
              aria-label="Close"
              onClick={onGone}
              className={`${ICON_BUTTON} -my-1 -mr-1.5`}
            >
              <CloseIcon size={16} aria-hidden="true" />
            </button>
          )}
        </>
      )}
    </div>
  )
}
