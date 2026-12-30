import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { keyDone } from '../../platform/editor/focused'
import { BUTTON, GATED, ICON_BUTTON } from '../../platform/ui/buttonStyles'
import {
  BackIcon,
  CloseIcon,
  EditIcon,
  KIND_ICON,
  OpenFullIcon,
  NextIcon,
  PreviousIcon,
  type IconComponent,
} from '../../platform/ui/icons'
import { MenuEndContext } from '../../platform/ui/ActionMenu'
import { KIND_TEXT } from '../../platform/ui/kinds'
import { InSheet, usePhone } from '../../platform/ui/phone'
import { useCloseWhenCovered, useInertBehind } from '../../platform/ui/behindPanel'
import { useEscFromPage } from '../../platform/ui/escFromPage'
import { LAYER } from '../../platform/ui/layers'
import { useIsOnTop } from '../../platform/ui/onTop'
import { usePullToClose } from '../../platform/ui/BottomSheet'
import { InspectorContext, type ListAct, OpenFullContext } from '../inspector/narrow'
import { LINKED_LIST, LinkedList } from '../inspector/LinkedList'
import { useRegistry, type RegisteredRelation, type Registry } from '../registry'
import {
  formatInspect,
  openedAct,
  openedAmong,
  useInspector,
  type Inspected,
} from './inspectorAddress'
import { RemindMore } from '../reminders/RemindMenu'
import { useInspectedOf } from './subject'

/** One thing gone back past: what it was, its name, and where its page was scrolled to. */
type Behind = {
  thing: Inspected
  title: string
  scrollTop: number
  /** The list the next was opened from, for "3 of 7" and ↑ ↓ along it. */
  among?: readonly Inspected[]
  /** That list's action for a row, which the opened page offers too. */
  act?: ListAct
}

/** Choices drawn in the inspector itself, which the arrows step through. */
const CHOICES =
  '[role="menu"], [role="listbox"], [role="dialog"], [role="tablist"], [role="radiogroup"], [data-calendar-open]'

/**
 * Whether the arrows are for what has the focus: a field's text, choices, or a menu or dialog
 * opened from the inspector, which is drawn outside it but whose keys come up through it.
 */
const ownArrows = (at: HTMLElement, inspector: Element): boolean =>
  !inspector.contains(at) ||
  at.isContentEditable ||
  /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName) ||
  at.closest(CHOICES) !== null

/**
 * A narrow look at something linked from the page you are on, over the page's right side: the page
 * under it does not move. It has its own address (`?inspect=`), so a reload brings it back. Not
 * modal: focus moves to it when it opens, Esc closes it, and focus goes back to what opened it.
 *
 * It shows the thing's narrow page, its module's. A thing clicked in it takes its place, and
 * "‹" or Alt ← goes back; the address keeps only the one shown, so a reload keeps no way back.
 */
export function Inspector() {
  const { open, swap, close } = useInspector()
  const registry = useRegistry()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const body = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const [behind, setBehind] = useState<Behind[]>([])
  const [title, setTitle] = useState('')
  const [main, setMain] = useState<HTMLElement | null>(null)
  // On a phone it is a sheet over the whole screen, its bar pulled down to close.
  const phone = usePhone()
  const sheet = useRef<HTMLElement>(null)
  const beside = useRef<HTMLElement>(null)
  const pull = usePullToClose(sheet, close)
  // The thing shown, as the address says; a change not made here starts afresh.
  const shown = open ? formatInspect(open) : null
  const ours = useRef<string | null>(null)
  useEffect(() => {
    if (shown === ours.current) return
    ours.current = shown
    setBehind([])
    if (shown) head.current?.focus()
  }, [shown])

  const last = behind.at(-1)
  const back = () => {
    if (!last) return
    setBehind((b) => b.slice(0, -1))
    ours.current = formatInspect(last.thing)
    swap(last.thing)
    head.current?.focus()
    requestAnimationFrame(() => body.current?.scrollTo({ top: last.scrollTop }))
  }
  const context = {
    go: (thing: Inspected, among?: readonly Inspected[], act?: ListAct) => {
      if (!open) return
      setBehind((b) => [
        ...b,
        {
          thing: open,
          title,
          scrollTop: body.current?.scrollTop ?? 0,
          ...(among ? { among } : {}),
          ...(act ? { act } : {}),
        },
      ])
      ours.current = formatInspect(thing)
      setTitle('')
      swap(thing)
      body.current?.scrollTo({ top: 0 })
      // What was clicked is gone with the page it was on; focus stays in the inspector, where
      // Esc and Alt ← still answer.
      head.current?.focus()
    },
    name: setTitle,
    main,
    back,
    // Opened from a list: its action for this row, offered on the page too.
    act: !open
      ? undefined
      : last
        ? last.act?.(open, back)
        : // Opened from a page's block: what that block offers (a person's Remove from Job hunt).
          openedAct(open)?.(open, close),
  }

  // On a phone too: Tab past the sheet's last control leaves the focus on <body>.
  const isOnTop = useIsOnTop(shown)
  useEscFromPage(open && isOnTop ? close : null)
  useCloseWhenCovered(beside, open && !phone ? close : null)
  useInertBehind(sheet, open !== null && phone && isOnTop)
  useInspectedOf(
    open && isOnTop && open.type !== 'list' && title
      ? { type: open.type, id: open.id, title }
      : null,
  )

  if (!open) return null
  const view = viewOf(registry, open)
  const { relation, Narrow, Icon } = view
  // Opened from a list: where it is in it, and the ones either side.
  const among = last ? last.among : openedAmong(open)
  const place = among ? among.findIndex((t) => formatInspect(t) === shown) : -1
  const along = (step: number) => {
    const next = among?.[place + step]
    if (place < 0 || !next) return
    ours.current = formatInspect(next)
    swap(next)
    // What has the focus goes with the thing shown, and the next press has to be heard here.
    if (body.current?.contains(document.activeElement)) head.current?.focus()
    body.current?.scrollTo({ top: 0 })
  }
  const where =
    among && place >= 0 ? (
      <span className="shrink-0 text-muted tabular-nums">
        {place + 1} of {among.length}
      </span>
    ) : null
  const openFull = () => {
    close()
    if (relation) navigate(relation.to(open.id, params))
  }
  const edit = relation?.edit
  // A thing, once its page has named it, can be set to come back on a day; a head of its own
  // offers that in its own menu.
  const named =
    relation && title && !view.ownHead && open.type !== 'list'
      ? { type: open.type, id: open.id, title }
      : null
  // Before what has the focus hears them: ↓ on a menu's button would open the menu too.
  const onArrows = (e: KeyboardEvent) => {
    if (!(e.target instanceof HTMLElement) || ownArrows(e.target, e.currentTarget)) return
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.altKey && place >= 0) {
      e.preventDefault()
      along(e.key === 'ArrowDown' ? 1 : -1)
    } else if (e.key === 'ArrowLeft' && e.altKey && last) {
      e.preventDefault()
      back()
    }
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || keyDone(e.nativeEvent)) return
    e.preventDefault()
    close()
  }
  const content = (
    <>
      {Narrow || view.list ? (
        <InspectorContext.Provider value={context}>
          {Narrow ? (
            <Narrow key={shown} id={open.id} at={open.at} />
          ) : (
            <div key={shown} className="contents">
              {view.list}
            </div>
          )}
        </InspectorContext.Provider>
      ) : (
        <div className="flex flex-col gap-4 p-4">
          <h2 className="text-subject text-ink">{relation?.kind ?? view.label}</h2>
          <button type="button" onClick={openFull} className={`self-start ${BUTTON.secondary}`}>
            Open full page
          </button>
        </div>
      )}
    </>
  )

  if (phone)
    return (
      <aside
        ref={sheet}
        aria-label="Inspector"
        onKeyDownCapture={onArrows}
        onKeyDown={onKeyDown}
        className={`fixed inset-x-0 top-[env(safe-area-inset-top)] bottom-0 ${isOnTop ? LAYER.cover : 'z-15'} flex flex-col rounded-t-phone-sheet bg-float shadow-float`}
      >
        <div
          ref={head}
          tabIndex={-1}
          {...pull}
          className="flex h-13 shrink-0 touch-none items-center gap-0.5 border-b border-line px-1.5 focus:outline-none"
        >
          {last ? (
            // The way back takes the place of ×, which is the menu's last line while there is one.
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              <button
                type="button"
                onClick={back}
                aria-label={`Back to ${last.title || last.thing.type}`}
                className="flex min-h-11 max-w-[50vw] min-w-0 items-center gap-0.5 rounded-control pr-2 text-prose text-ink active:bg-hover"
              >
                <BackIcon size={20} aria-hidden="true" className="shrink-0" />
                <span className="truncate">{last.title || last.thing.type}</span>
              </button>
              {where}
            </span>
          ) : (
            <>
              <button
                type="button"
                onClick={close}
                aria-label="Close"
                className={`${ICON_BUTTON} size-11`}
              >
                <CloseIcon size={20} aria-hidden="true" />
              </button>
              <span className="flex min-w-0 flex-1 items-center gap-1.5 text-prose font-medium text-ink">
                {Icon && (
                  <Icon
                    size={16}
                    aria-hidden="true"
                    className={KIND_TEXT[open.type as keyof typeof KIND_TEXT] ?? 'text-muted'}
                  />
                )}
                <span className="truncate">
                  {(view.isNamedInBar && title) || (relation?.kind ?? view.label)}
                </span>
                {where}
              </span>
            </>
          )}
          <span ref={setMain} className="contents" />
          <OpenFullContext.Provider value={openFull}>
            <MenuEndContext.Provider
              value={last ? { label: 'Close', icon: CloseIcon, run: close } : null}
            >
              {named &&
                (relation?.More ? (
                  <relation.More key={shown} id={open.id} at={open.at} className="size-11" />
                ) : (
                  <RemindMore thing={named} className="size-11" />
                ))}
            </MenuEndContext.Provider>
          </OpenFullContext.Provider>
          {edit && (
            <button
              type="button"
              onClick={() => {
                close()
                navigate(edit(open.id, open.at, params))
              }}
              className="min-h-11 px-3 text-ui font-medium text-task-t"
            >
              Edit
            </button>
          )}
        </div>
        <div
          ref={body}
          className="relative flex min-h-0 flex-1 flex-col overflow-y-auto pb-[env(safe-area-inset-bottom)]"
        >
          <InSheet.Provider value>{content}</InSheet.Provider>
        </div>
      </aside>
    )

  return (
    <aside
      ref={beside}
      aria-label="Inspector"
      onKeyDownCapture={onArrows}
      onKeyDown={onKeyDown}
      // Under a `DetailPane` opened after it, and over one it was opened from.
      className="absolute inset-y-0 right-0 z-15 flex w-inspector flex-col bg-float shadow-float"
    >
      {view.ownHead ? (
        // A narrow page with a head of its own keeps only the way back here.
        <div
          ref={head}
          tabIndex={-1}
          className="flex shrink-0 items-center px-3 pt-2 focus:outline-none"
        >
          {last && (
            <button
              type="button"
              onClick={back}
              title="Back  Alt ←"
              className="flex min-w-0 items-center gap-1.5 rounded-control px-1 py-1 text-meta text-muted hover:text-ink"
            >
              <BackIcon size={14} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{last.title || last.thing.type}</span>
              {where}
            </button>
          )}
        </div>
      ) : (
        <div
          ref={head}
          tabIndex={-1}
          className="flex h-11 shrink-0 items-center gap-1 border-b border-line pr-2 pl-3 *:named-on-focus focus:outline-none"
        >
          {last ? (
            <button
              type="button"
              onClick={back}
              title="Back  Alt ←"
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-control px-1 py-1 text-meta text-muted hover:text-ink"
            >
              <BackIcon size={14} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{last.title || last.thing.type}</span>
              {where}
            </button>
          ) : (
            <span className="flex min-w-0 flex-1 items-center gap-2 px-1 text-meta text-muted">
              {Icon && (
                <Icon
                  size={14}
                  aria-hidden="true"
                  className={KIND_TEXT[open.type as keyof typeof KIND_TEXT] ?? ''}
                />
              )}
              <span className="truncate">{relation?.kind ?? view.label}</span>
            </span>
          )}
          {among && place >= 0 && (
            <>
              <Step
                label="Previous"
                keys="↑"
                icon={PreviousIcon}
                go={place > 0 ? () => along(-1) : null}
              />
              <Step
                label="Next"
                keys="↓"
                icon={NextIcon}
                go={place < among.length - 1 ? () => along(1) : null}
              />
            </>
          )}
          {/* A list is the rest of a block on the page under it: there is no page of its own. */}
          {relation && (
            <button
              type="button"
              onClick={openFull}
              aria-label="Open full page"
              title="Open full page"
              className={ICON_BUTTON}
            >
              <OpenFullIcon size={16} aria-hidden="true" />
            </button>
          )}
          {edit && (
            <button
              type="button"
              onClick={() => {
                close()
                navigate(edit(open.id, open.at, params))
              }}
              aria-label="Edit"
              title="Edit"
              className={ICON_BUTTON}
            >
              <EditIcon size={16} aria-hidden="true" />
            </button>
          )}
          <OpenFullContext.Provider value={openFull}>
            {named &&
              (relation?.More ? (
                <relation.More key={shown} id={open.id} at={open.at} />
              ) : (
                <RemindMore thing={named} />
              ))}
          </OpenFullContext.Provider>
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            title="Close  Esc"
            className={ICON_BUTTON}
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      <div ref={body} className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
        {content}
      </div>
    </aside>
  )
}

/** To the row before or after, in the list the thing was opened from. */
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

/**
 * What the inspector shows for an address: a thing's narrow page, by its kind's module; or a full
 * list (`list:<name>.<arg>`), the linked things of one kind by the shell, the rest by a module.
 */
function viewOf(
  registry: Registry,
  open: Inspected,
): {
  relation: RegisteredRelation | null
  label: string
  Icon: IconComponent | undefined
  Narrow: ComponentType<{ id: string; at?: string | undefined }> | undefined
  list: ReactNode
  /** Its page draws its own head; the inspector keeps only the way back. */
  ownHead: boolean
  isNamedInBar?: true | undefined
} {
  if (open.type !== 'list') {
    const relation = registry.relationFor(open.type)
    return {
      relation,
      label: relation.plural,
      Icon: KIND_ICON[open.type as keyof typeof KIND_ICON],
      Narrow: relation.Narrow,
      list: null,
      ownHead: relation.ownHead === true,
    }
  }
  const dot = open.id.indexOf('.')
  const name = dot < 0 ? open.id : open.id.slice(0, dot)
  const arg = dot < 0 ? '' : open.id.slice(dot + 1)
  // A list's head is its block's: icon, name, count, the block's action, and close.
  const none = { relation: null, Narrow: undefined, ownHead: true }
  if (name === LINKED_LIST)
    return { ...none, label: 'Linked', Icon: undefined, list: <LinkedList arg={arg} /> }
  const list = registry.listFor(name)
  if (!list) return { ...none, label: 'Not here any more', Icon: undefined, list: null }
  return {
    ...none,
    label: list.label,
    Icon: list.icon,
    isNamedInBar: list.isNamedInBar,
    list: <list.Body arg={arg} />,
  }
}
