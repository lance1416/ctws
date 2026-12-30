import { createContext } from 'react'

/**
 * What paints over what. Radix's popper wrapper is its own stacking context, so the menu's number
 * is also set on it in `styles.css`.
 */
export const LAYER = {
  /** Above its own row's stretched link, so a control in the row takes its own clicks. */
  raised: 'z-10',
  /** The head of a page that stays as it is scrolled: under the inspector, which is at 15. */
  head: 'z-12',
  /** The detail pane while the inspector, opened from it, shows in its place. */
  covered: 'z-14',
  /** The detail pane and modal dialogs, with their scrims. */
  pane: 'z-20',
  /** The top bar and the phone's tab bar. */
  bar: 'z-30',
  /** Full-screen writing and the capture box's message. */
  cover: 'z-40',
  /** Any menu or popover, whatever opened it. */
  menu: 'z-50',
} as const

/** Inside full-screen writing: a dialog opened from it goes over it. */
export const InCover = createContext(false)

/** Inside a small panel, which is over all that covers the page: a sheet opened from it goes over it. */
export const InPopover = createContext(false)
