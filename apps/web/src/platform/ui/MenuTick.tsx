import { DoneIcon } from './icons'

/** The mark at the end of a menu's current choice. */
export function MenuTick() {
  return (
    <span className="ml-auto flex shrink-0 pl-3">
      <DoneIcon size={14} aria-hidden="true" />
      <span className="sr-only">Current</span>
    </span>
  )
}
