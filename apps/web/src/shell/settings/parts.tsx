import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Block } from '../../platform/ui/Block'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { AlertIcon, DoneIcon } from '../../platform/ui/icons'
import { usePhone } from '../../platform/ui/phone'

/**
 * A section of the settings: its name, a line on what it holds (not on a phone, where the page is
 * only its groups), and its blocks in one column. `back`, `mark`, `total` and `action` are round the
 * name, where the section is a list, or one thing of it. The
 * column stops at 720: a form wider than that is harder to read, so the room to its right stays
 * empty.
 */
export function SettingsPage({
  title,
  about,
  back,
  mark,
  total,
  action,
  children,
}: {
  title: string
  about?: string | undefined
  /** Over the name: the way back to the list it is in. */
  back?: ReactNode
  mark?: ReactNode
  /** How many it lists. */
  total?: number
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex max-w-[720px] flex-col gap-4">
      <div className="flex flex-col gap-1 pb-1">
        {back}
        <div className="flex items-center gap-3">
          {mark}
          <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
            <h1
              tabIndex={-1}
              className="min-w-0 text-title wrap-anywhere text-ink focus:outline-none"
            >
              {title}
            </h1>
            {total !== undefined && (
              <span data-total className="text-subject font-normal text-muted tabular-nums">
                {total}
              </span>
            )}
          </div>
          {action}
        </div>
        {about && <p className="text-ui text-muted max-lg:hidden">{about}</p>}
      </div>
      {children}
    </div>
  )
}

/**
 * A group of settings: a block with its head, its icon bare and grey since it holds settings
 * rather than a kind. On a phone, rows in a card under the group's name, as the phone's lists are.
 */
export function SettingsBlock({
  icon,
  title,
  actions,
  foot,
  children,
}: {
  icon: ComponentType<{ size?: number; className?: string }>
  title: string
  /** At the end of the head; on a phone, between the name and the rows. */
  actions?: ReactNode
  /** A muted line under the card, on a phone only. */
  foot?: ReactNode
  children: ReactNode
}) {
  const phone = usePhone()
  if (!phone)
    return (
      <Block badge={{ icon, tint: 'text-muted' }} title={title} actions={actions}>
        {children}
      </Block>
    )
  return (
    <section aria-label={title} className="flex flex-col gap-1.5">
      <h2 className="px-1 text-overline text-muted uppercase">{title}</h2>
      {actions}
      <div className="overflow-hidden rounded-phone border border-line bg-panel">{children}</div>
      {foot && <div className="px-1 text-meta text-muted">{foot}</div>}
    </section>
  )
}

/**
 * One setting in a block: its name on the left, then its control, a line on what it does and
 * what is wrong with it. On a phone the name and the control share a line while they fit, unless
 * the row is stacked.
 */
export function SettingRow({
  name,
  htmlFor,
  hint,
  problem,
  problemId,
  wide = false,
  stack = false,
  deskHint = false,
  children,
}: {
  name: string
  /** The control the name labels, where there is one. */
  htmlFor?: string
  hint?: ReactNode
  problem?: string | null
  problemId?: string
  /** Fields that take the phone's whole width, under the name. */
  wide?: boolean
  /** On a phone, the name on a line of its own above the control. */
  stack?: boolean
  /** The hint is left off a phone, where a setting that saves itself needs no telling. */
  deskHint?: boolean
  children: ReactNode
}) {
  const Name = htmlFor ? 'label' : 'span'
  return (
    <div className="grid grid-cols-[168px_minmax(0,1fr)] items-start gap-x-4 gap-y-1.5 px-4 py-3.5 max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:justify-between max-lg:gap-y-2 max-lg:px-3.5 max-lg:py-3">
      <Name
        {...(htmlFor ? { htmlFor } : {})}
        className="pt-1.5 text-ui font-medium text-ink max-lg:pt-0 max-lg:text-row max-lg:font-normal"
      >
        {name}
      </Name>
      <div
        className={`flex min-w-0 flex-col gap-1.5 ${wide || stack ? 'max-lg:basis-full' : 'max-lg:contents'}`}
      >
        {children}
        {problem && (
          <p
            id={problemId}
            className="flex items-center gap-1.5 text-meta text-stop-t max-lg:basis-full"
          >
            <AlertIcon size={12} aria-hidden="true" className="shrink-0" />
            {problem}
          </p>
        )}
        {hint && (
          <div
            className={`text-meta text-muted ${deskHint ? 'max-lg:hidden' : 'max-lg:basis-full'}`}
          >
            {hint}
          </div>
        )}
      </div>
    </div>
  )
}

/** A block's rows, a rule between each. */
export function Rows({ children }: { children: ReactNode }) {
  return <div className="flex flex-col divide-y divide-line">{children}</div>
}

/** A form's button while there is nothing it can do yet: grey, not hidden, and still focusable. */
export const SAVE_GREY =
  'aria-disabled:cursor-default aria-disabled:bg-hover aria-disabled:text-muted aria-disabled:hover:opacity-100'

/** How long "Saved" stays beside a switch that saved itself. */
const SAVED_MS = 2000

/** "Saved" for a moment after a switch saved itself, and the call that shows it again. */
export function useSaved(): [ReactNode, () => void] {
  const [n, setN] = useState(0)
  const [shown, setShown] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (n === 0) return
    setShown(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setShown(false), SAVED_MS)
  }, [n])
  const mark = (
    <span
      role="status"
      className={`inline-flex items-center gap-1 text-meta text-go-t transition-opacity duration-300 ${
        shown ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {shown && (
        <>
          <DoneIcon size={12} aria-hidden="true" />
          Saved
        </>
      )}
    </span>
  )
  return [mark, () => setN((x) => x + 1)]
}

/**
 * The foot of a block whose fields are typed: what is unsaved on the left, Cancel and Save on the
 * right. Save is grey until something changes.
 */
export function SaveBar({
  dirty,
  busy,
  label = 'Save',
  error,
  onCancel,
}: {
  dirty: boolean
  busy: boolean
  label?: string
  error?: string | null
  onCancel: () => void
}) {
  const phone = usePhone()
  return (
    <div className="flex min-h-13 flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
      <span className="min-w-0 flex-1 text-meta">
        {error ? (
          <span role="alert" className="text-stop-t">
            {error}
          </span>
        ) : (
          dirty && !phone && <span className="text-muted">You have unsaved changes.</span>
        )}
      </span>
      {dirty && (
        <button type="button" onClick={onCancel} className={BUTTON.secondary}>
          Cancel
        </button>
      )}
      <button
        type="submit"
        aria-disabled={!dirty || busy}
        className={`${BUTTON.primary} ${SAVE_GREY}`}
      >
        {label}
      </button>
    </div>
  )
}
