import { createContext, useContext, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { GATED, ICON_BUTTON } from './buttonStyles'
import { CloseIcon, NextIcon, PreviousIcon, type IconComponent } from './icons'

/** To the rows either side of the one shown, in the list it was opened from; null at its ends. */
export type Steps = { previous: (() => void) | null; next: (() => void) | null }

/**
 * The bar over a side panel, the same for every kind of thing: what it is, or the way back, at the
 * left; previous, next, the thing's own buttons and close at the right.
 */
export function PanelHead({
  ref,
  start,
  steps,
  onClose,
  children,
}: {
  ref?: Ref<HTMLDivElement>
  /** The kind (`PanelKind`), or the way back. */
  start: ReactNode
  /** Left out where it was not opened from a list. */
  steps?: Steps | null
  onClose: () => void
  /** Between next and close: open, edit, "…". */
  children?: ReactNode
}) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      data-panel-head
      className="flex h-11 shrink-0 items-center gap-1 border-b border-line pr-2 pl-3 *:named-on-focus focus:outline-none"
    >
      {start}
      {steps && (
        <>
          <Step label="Previous" keys="↑" icon={PreviousIcon} go={steps.previous} />
          <Step label="Next" keys="↓" icon={NextIcon} go={steps.next} />
        </>
      )}
      {children}
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        title="Close  Esc"
        data-detail-close
        className={ICON_BUTTON}
      >
        <CloseIcon size={16} aria-hidden="true" />
      </button>
    </div>
  )
}

/** What kind of thing the panel shows, at the left of its head. */
export function PanelKind({
  icon: Icon,
  tone = '',
  children,
}: {
  icon?: IconComponent | undefined
  tone?: string | undefined
  children: ReactNode
}) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2 px-1 text-meta text-muted">
      {Icon && <Icon size={14} aria-hidden="true" className={tone} />}
      <span className="truncate">{children}</span>
    </span>
  )
}

function Step({
  label,
  keys,
  icon: Icon,
  go,
}: {
  label: string
  keys: string
  icon: IconComponent
  /** Null at the list's end: it stays, so the ones beside it do not move. */
  go: (() => void) | null
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={`${label}  ${keys}`}
      aria-disabled={go === null || undefined}
      onClick={() => go?.()}
      className={`${ICON_BUTTON} ${GATED}`}
    >
      <Icon size={16} aria-hidden="true" />
    </button>
  )
}

/** The place in the head for the buttons a page puts there itself. */
export const HeadSlot = createContext<HTMLElement | null>(null)

/** Buttons that act on what a page holds open (a task's "…"), drawn in the panel's head. */
export function InPanelHead({ children }: { children: ReactNode }) {
  const slot = useContext(HeadSlot)
  return slot && createPortal(children, slot)
}

/** Choices drawn in the panel itself, which the arrows step through. */
const CHOICES =
  '[role="menu"], [role="listbox"], [role="dialog"], [role="tablist"], [role="radiogroup"], [data-calendar-open]'

/**
 * Whether the arrows are for what has the focus: a field's text, choices, or a menu or dialog
 * opened from the panel, which is drawn outside it but whose keys come up through it.
 */
export function ownArrows(at: HTMLElement, panel: Element): boolean {
  const choices = at.closest(CHOICES)
  return (
    !panel.contains(at) ||
    at.isContentEditable ||
    /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName) ||
    (choices !== null && choices !== panel)
  )
}
