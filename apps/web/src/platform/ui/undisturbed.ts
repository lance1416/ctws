import { isFocusFree } from './focusFree'

/** How long the hands have to be still before the page may change under them. */
const STILL_MS = 2_000
/** How long after the last key somebody still writes in an editor: they think of the next words. */
const WRITING_MS = 30_000
/** How long the page is kept in its place after a change: its parts are drawn one after another. */
const KEPT_MS = 1_000

const MOVES = ['pointermove', 'pointerdown', 'keydown', 'input', 'wheel', 'scroll', 'touchmove']
const OWN_MOVES = ['wheel', 'touchstart', 'pointerdown', 'keydown']

/** What closes, or goes with its row, if the page changes. Not full screen: a text is read in it. */
const OPEN = [
  '[role="menu"]',
  '[role="listbox"]',
  '[role="alertdialog"]',
  '[data-day-menu]',
  '[data-calendar-open]',
  '[role="dialog"][data-state="open"]:not([data-full-screen])',
  // A row carried by the keyboard.
  '[aria-roledescription][aria-pressed="true"]',
].join()

/** What scrolls: the page, a panel, a list beside them. An editor keeps its own place. */
const SCROLLS = '.overflow-y-auto'
const IDS = /[0-9a-f]{8}-[0-9a-f-]{27}/g

const isTextBox = (el: unknown): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type !== 'search')

/**
 * Watches whether the person is in the middle of something: their hands moved just now, a button or
 * a finger is down, an IME composes, something is open over the page, or a box has words that they
 * typed and have not sent. An editor of long text is not such a box, as it takes in others' words:
 * `writtenIn` has the ids that the address names while somebody writes in one.
 */
export function watchHands(): {
  areBusy: () => boolean
  writtenIn: () => readonly string[]
  stop: () => void
} {
  const stopping = new AbortController()
  const on = (type: string, run: (e: Event) => void) =>
    window.addEventListener(type, run, { capture: true, passive: true, signal: stopping.signal })

  let movedAt = -STILL_MS
  let isDown = false
  let isComposing = false
  let writtenAt = -WRITING_MS
  let typedIn: HTMLInputElement | HTMLTextAreaElement | null = null

  for (const type of MOVES) on(type, () => (movedAt = performance.now()))
  on('pointerdown', () => (isDown = true))
  // Let go outside the window, it is heard of when the pointer is back.
  on('pointermove', (e) => {
    if ((e as PointerEvent).buttons === 0) isDown = false
  })
  for (const type of ['pointerup', 'touchend', 'touchcancel', 'dragend'])
    on(type, () => (isDown = false))
  // The browser takes the pointer for a scroll or a drag; a finger is still down then.
  on('pointercancel', (e) => (isDown = (e as PointerEvent).pointerType === 'touch'))
  on('compositionstart', () => (isComposing = true))
  on('compositionend', () => (isComposing = false))
  on('input', (e) => {
    writtenAt = performance.now()
    if (isTextBox(e.target)) typedIn = e.target
  })
  on('keydown', (e) => {
    // Sent, or given up. In a box of several lines a new line is typed again at once.
    const { key, isComposing } = e as KeyboardEvent
    if (!isComposing && (key === 'Enter' || key === 'Escape')) typedIn = null
  })

  const isTyped = () => {
    if (!typedIn?.isConnected || typedIn.value === '') return false
    const at = document.activeElement
    return typedIn === at || (typedIn.form?.contains(at) ?? false)
  }
  return {
    areBusy: () =>
      isDown ||
      isComposing ||
      performance.now() - movedAt < STILL_MS ||
      isTyped() ||
      document.querySelector(OPEN) !== null,
    writtenIn: () =>
      performance.now() - writtenAt < WRITING_MS && document.activeElement?.closest('.cm-editor')
        ? (window.location.href.match(IDS) ?? [])
        : [],
    stop: () => stopping.abort(),
  }
}

/** Runs what changes the page; what is read stays where it is on the screen, and so does the focus. */
export function inPlace(change: () => void): void {
  const keepers = [
    ...[...document.querySelectorAll<HTMLElement>(SCROLLS)].map(keepScroll),
    keepFocus(),
  ].filter((k) => k !== null)
  const settle = () => keepers.forEach((k) => k.settle())
  // Told before the change is painted, so nothing is seen to jump.
  const drawn = new MutationObserver(settle)
  const stopping = new AbortController()
  const stop = () => {
    clearTimeout(timer)
    drawn.disconnect()
    stopping.abort()
    for (const k of keepers) k.stop?.()
  }
  const timer = setTimeout(stop, KEPT_MS)
  for (const type of OWN_MOVES)
    window.addEventListener(type, stop, { capture: true, passive: true, signal: stopping.signal })
  drawn.observe(document.body, { childList: true, subtree: true, characterData: true })
  change()
}

type Keeper = { settle: () => void; stop?: () => void }

/** The rows in sight stay where they are, whatever comes or goes over them. Safari does not do it. */
function keepScroll(box: HTMLElement): Keeper | null {
  // At its top, what is new there is to be seen.
  if (box.scrollTop <= 0) return null
  const { top, bottom } = box.getBoundingClientRect()
  const inSight = [...box.querySelectorAll('li, tr, [data-handle-id]')].flatMap((el) => {
    const at = el.getBoundingClientRect()
    return at.height > 0 && at.top >= top && at.top < bottom ? [{ el, top: at.top }] : []
  })
  if (inSight.length === 0) return null
  // The browser's own way would move it a second time.
  const own = box.style.overflowAnchor
  box.style.overflowAnchor = 'none'
  return {
    settle: () => {
      // A row that went to another place in the list is not followed: the least of them counts.
      const moved = inSight
        .filter(({ el }) => el.isConnected)
        .map((row) => row.el.getBoundingClientRect().top - row.top)
        .sort((a, b) => Math.abs(a) - Math.abs(b))[0]
      if (moved !== undefined && Math.abs(moved) >= 1) box.scrollTop += moved
    },
    stop: () => (box.style.overflowAnchor = own),
  }
}

const ROWS = ['data-handle-id', 'data-today-row'] as const

/** The focus of a row that goes moves to the nearest before it, else after it, else to the page. */
function keepFocus(): Keeper | null {
  const at = document.activeElement
  const box = at?.closest(SCROLLS)
  if (!at || !box) return null
  const row = ROWS.find((name) => at.hasAttribute(name))
  const like = [
    ...box.querySelectorAll<HTMLElement>(row ? `[${row}]` : 'a[href], button, [tabindex="0"]'),
  ]
  const index = like.indexOf(at as HTMLElement)
  const near = [...like.slice(0, Math.max(index, 0)).reverse(), ...like.slice(index + 1)]
  let isAsked = false
  return {
    settle: () => {
      if (at.isConnected || isAsked) return
      isAsked = true
      // After the page's own way to go on from it.
      setTimeout(() => {
        if (!isFocusFree(null)) return
        const to =
          near.find((el) => el.isConnected) ?? document.querySelector<HTMLElement>('main h1')
        to?.focus({ preventScroll: true })
      }, 50)
    },
  }
}
