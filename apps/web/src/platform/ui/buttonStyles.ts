/** A link in running text, told apart by its underline, never by a hue. */
export const UNDERLINE =
  'underline decoration-line-strong underline-offset-[3px] hover:decoration-current'
export const LINK = `text-ink ${UNDERLINE}`

/** What every standalone button shares; on a phone at least 44, what a finger needs. */
const BASE =
  'inline-flex h-8 items-center gap-2 rounded-control px-3 text-ui font-medium max-lg:min-h-11'

/**
 * The tone says what an action is: `primary` the one thing a screen is
 * for, in ink; `secondary` a grey frame; `quiet` no frame; `destructive` a red frame and red
 * words, for a danger zone's confirming press only.
 */
export const BUTTON = {
  primary: `${BASE} bg-ink text-on-ink hover:opacity-90 disabled:opacity-50`,
  secondary: `${BASE} border border-line-strong text-ink hover:bg-hover disabled:opacity-50`,
  quiet: `${BASE} text-ink hover:bg-hover disabled:opacity-50`,
  destructive: `${BASE} border border-stop text-stop-t hover:bg-stop-bg disabled:opacity-50`,
  /**
   * `secondary` kept small in a row or a block head (Start, Later, Looks right), sized where it is
   * used: on a phone it still looks small, and an unseen 44 takes the finger.
   */
  small:
    'inline-flex h-8 items-center gap-2 rounded-control border border-line-strong px-3 text-ui font-medium text-ink hover:bg-hover disabled:opacity-50 max-lg:tap',
  /** A small action inside a row or a block head: no frame, muted until hovered. */
  inline: 'rounded-control px-2 py-1 text-ui text-muted hover:bg-hover hover:text-ink max-lg:tap',
  /** The phone's capture, the middle of the tab bar. */
  tab: 'grid size-11 place-items-center rounded-container bg-ink text-ui text-on-ink',
  /** An offer to add something, not a command. */
  link: `rounded-control px-2 py-1 text-ui ${LINK} hover:bg-hover max-lg:tap`,
} as const

/** An offer in the place of a value there is none of yet, "+ Website". */
export const OFFER =
  'inline-flex h-7 items-center gap-1.5 rounded-control border border-dashed border-line-strong px-2 text-meta font-medium text-muted hover:bg-hover hover:text-ink'

/** A chip that is chosen among others (a person's circles): ink, so it parts from the rest. */
export const CHOSEN = 'bg-ink font-medium text-on-ink'

export const KEY =
  'inline-flex h-4.5 items-center rounded-small border border-b-2 border-line-strong px-1.25 font-mono text-meta text-muted'

/** The key cap inside a primary button, on its ink. */
export const KEY_ON_INK = `${KEY} border-on-ink/35 text-on-ink`

/** An icon-only button. Give it `aria-label`. */
export const ICON_BUTTON =
  'inline-grid size-7 shrink-0 place-items-center rounded-control text-muted hover:bg-hover hover:text-ink disabled:opacity-50 max-lg:min-h-11 max-lg:min-w-11'

/** A button greyed while it cannot act (`aria-disabled`): offline, a save. */
export const GATED = 'aria-disabled:cursor-default aria-disabled:opacity-45'

/** What a phone's row shows when swiped. */
export const SWIPE = {
  later:
    'flex w-21 flex-col items-center justify-center gap-1 bg-swipe-later text-meta font-medium text-on-ink',
  pick: 'flex w-21 flex-col items-center justify-center gap-1 bg-swipe-pick text-meta font-medium text-on-ink',
  done: 'flex items-center gap-1.5 bg-swipe-done pl-5 text-meta font-medium text-on-ink',
  /** Remove: the hover × of the desk, a swipe away on a phone. */
  remove:
    'flex w-21 flex-col items-center justify-center gap-1 bg-swipe-remove text-meta font-medium text-on-ink',
} as const

/** What a thing's page is mostly opened to do, in a phone's bar: its icon and a short word. */
export const PHONE_MAIN =
  'flex min-h-11 shrink-0 items-center gap-2 rounded-control px-2 text-prose font-medium text-ink active:bg-hover'
