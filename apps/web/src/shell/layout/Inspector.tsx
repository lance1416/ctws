import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { keyDone } from '../../platform/editor/focused'
import { BUTTON, ICON_BUTTON } from '../../platform/ui/buttonStyles'
import {
  BackIcon,
  CloseIcon,
  EditIcon,
  KIND_ICON,
  OpenFullIcon,
  type IconComponent,
} from '../../platform/ui/icons'
import { MenuEndContext } from '../../platform/ui/ActionMenu'
import { HeadSlot, ownArrows, PanelHead, PanelKind } from '../../platform/ui/PanelHead'
import { KIND_TEXT } from '../../platform/ui/kinds'
import { InSheet, usePhone } from '../../platform/ui/phone'
import { useCloseWhenCovered, useInertBehind } from '../../platform/ui/behindPanel'
import { useEscFromPage } from '../../platform/ui/escFromPage'
import { LAYER } from '../../platform/ui/layers'
import { OutOfTeamLine } from '../../platform/ui/OutOfTeam'
import { useFocusBack, useIsOnTop, useUnder } from '../../platform/ui/onTop'
import { usePullToClose } from '../../platform/ui/BottomSheet'
import { InspectorContext, type ListAct, OpenFullContext } from '../inspector/narrow'
import { LINKED_LIST, LinkedList } from '../inspector/LinkedList'
import { useRegistry, type RegisteredRelation, type Registry } from '../registry'
import {
  eachOnce,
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

/**
 * A narrow look at something linked from the page you are on, over the page's right side: the page
 * under it does not move. It has its own address (`?inspect=`), so a reload brings it back. Not
 * modal: focus moves to it when it opens, Esc closes it, and focus goes back to what opened it.
 *
 * It shows the thing's narrow page, its module's. A thing clicked in it takes its place, and
 * "‹" or Alt ← goes back; the address keeps only the one shown, so a reload keeps no way back.
 */
export function Inspector() {
  const { open, swap, close, uncover } = useInspector()
  const under = useUnder()
  const registry = useRegistry()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const body = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const [behind, setBehind] = useState<Behind[]>([])
  const [title, setTitle] = useState('')
  const [main, setMain] = useState<HTMLElement | null>(null)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  // On a phone it is a sheet over the whole screen, its bar pulled down to close.
  const phone = usePhone()
  const sheet = useRef<HTMLElement>(null)
  const beside = useRef<HTMLElement>(null)
  const pull = usePullToClose(sheet, close)
  // The thing shown, as the address says; a change not made here starts afresh.
  const shown = open ? formatInspect(open) : null
  const ours = useRef<string | null>(null)
  useEffect(() => {
    if (shown === ours.current) {
      // A list and a thing each have a head of their own: the one with the focus may be gone.
      if (shown && document.activeElement === document.body) head.current?.focus()
      return
    }
    ours.current = shown
    setBehind([])
    if (shown) head.current?.focus()
  }, [shown])

  const last = behind.at(-1)
  const backTo = (step: Behind) => {
    setBehind((b) => b.slice(0, b.indexOf(step)))
    ours.current = formatInspect(step.thing)
    swap(step.thing)
    head.current?.focus()
    requestAnimationFrame(() => body.current?.scrollTo({ top: step.scrollTop }))
  }
  /** What was shown before it: here, or in the pane it was opened from. */
  const before = last ? last.title || last.thing.type : under?.title
  const back = () => {
    if (last) backTo(last)
    else if (under) uncover()
  }
  const context = {
    go: (thing: Inspected, among?: readonly Inspected[], act?: ListAct) => {
      if (!open) return
      // One that is on the way back is gone back to, not opened a second time.
      const step = behind.find((b) => formatInspect(b.thing) === formatInspect(thing))
      if (step) return backTo(step)
      if (under?.thing === formatInspect(thing)) return uncover()
      setBehind((b) => [
        ...b,
        {
          thing: open,
          title,
          scrollTop: body.current?.scrollTop ?? 0,
          ...(among ? { among: eachOnce(among) } : {}),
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
    hasBack: before !== undefined,
    // Opened from a list: its action for this row, offered on the page too.
    act: !open
      ? undefined
      : last
        ? last.act?.(open, back)
        : // Opened from a page's block: what that block offers (a person's Remove from Job hunt).
          openedAct(open)?.(open, close),
  }

  // On a phone too: Tab past the sheet's last control leaves the focus on <body>.
  const { isOnTop } = useIsOnTop(shown)
  const keepFocus = useFocusBack(phone ? sheet : beside, isOnTop, head)
  useEscFromPage(open && isOnTop ? close : null)
  useCloseWhenCovered(beside, open && isOnTop && !phone ? close : null)
  useInertBehind(sheet, open !== null && phone && isOnTop)
  useInspectedOf(
    open && isOnTop && open.type !== 'list' && title
      ? { type: open.type, id: open.id, title }
      : null,
  )

  if (!open) return null
  const view = viewOf(registry, open)
  const { relation, Narrow, Icon } = view
  // A kind with no narrow page, in an address kept from before or typed: its page is what is meant.
  if (relation && !Narrow) return <Navigate to={relation.to(open.id, params)} replace />
  // Opened from a list: where it is in it, and the ones either side.
  const among = last ? last.among : openedAmong(open)
  const place = among ? among.findIndex((t) => formatInspect(t) === shown) : -1
  const along = (step: number) => {
    const next = among?.[place + step]
    if (place < 0 || !next) return
    ours.current = formatInspect(next)
    swap(next)
    // What has the focus goes with the thing shown, and the next press has to be heard here.
    const at = document.activeElement
    if (body.current?.contains(at) || slot?.contains(at)) head.current?.focus()
    body.current?.scrollTo({ top: 0 })
  }
  const where =
    among && place >= 0 ? (
      <span className="shrink-0 text-muted tabular-nums">
        {place + 1} of {among.length}
      </span>
    ) : null
  // One step in the history: Back is the page as it is now, with this beside it.
  const openFull = () => {
    if (relation) navigate(relation.to(open.id, params))
  }
  const edit = relation?.edit
  const openEdit = () => {
    if (edit) navigate(edit(open.id, open.at, params))
  }
  // A thing, once its page has named it, can be set to come back on a day; one with its own
  // buttons offers that in its own menu.
  const named =
    relation && title && !relation.ownButtons && open.type !== 'list'
      ? { type: open.type, id: open.id, title }
      : null
  // Before what has the focus hears them: ↓ on a menu's button would open the menu too.
  const onArrows = (e: KeyboardEvent) => {
    if (!(e.target instanceof HTMLElement) || ownArrows(e.target, e.currentTarget)) return
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.altKey && place >= 0) {
      e.preventDefault()
      along(e.key === 'ArrowDown' ? 1 : -1)
    } else if (e.key === 'ArrowLeft' && e.altKey && before !== undefined) {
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
            <HeadSlot.Provider value={slot}>
              <Narrow key={shown} id={open.id} at={open.at} />
            </HeadSlot.Provider>
          ) : (
            <div key={shown} className="contents">
              {view.list}
            </div>
          )}
        </InspectorContext.Provider>
      ) : (
        <div className="flex flex-col gap-4 p-4">
          <h2 className="text-subject text-ink">{view.label}</h2>
          <button type="button" onClick={close} className={`self-start ${BUTTON.secondary}`}>
            Close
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
        onFocus={keepFocus}
        className={`fixed inset-x-0 top-[env(safe-area-inset-top)] bottom-0 ${isOnTop ? LAYER.cover : 'invisible z-15'} flex flex-col rounded-t-phone-sheet bg-float shadow-float`}
      >
        <OutOfTeamLine />
        <div
          ref={head}
          tabIndex={-1}
          {...pull}
          className="flex h-13 shrink-0 touch-none items-center gap-0.5 border-b border-line px-1.5 focus:outline-none"
        >
          {before !== undefined ? (
            // The way back takes the place of ×, which is the menu's last line while there is one.
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              <button
                type="button"
                onClick={back}
                aria-label={`Back to ${before}`}
                className="flex min-h-11 max-w-[50vw] min-w-0 items-center gap-0.5 rounded-control pr-2 text-prose text-ink active:bg-hover"
              >
                <BackIcon size={20} aria-hidden="true" className="shrink-0" />
                <span className="truncate">{before}</span>
              </button>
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
              </span>
            </>
          )}
          <span ref={setMain} className="contents" />
          <span ref={setSlot} className="contents" />
          <OpenFullContext.Provider value={openFull}>
            <MenuEndContext.Provider
              value={before !== undefined ? { label: 'Close', icon: CloseIcon, run: close } : null}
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
              onClick={openEdit}
              className="min-h-11 px-3 text-ui font-medium text-task-t"
            >
              Edit
            </button>
          )}
        </div>
        <div
          ref={body}
          data-keeps-place="inspector"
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
      onFocus={keepFocus}
      // One panel at a time: a `DetailPane` opened from it shows in its place, and it in that of
      // the one it was opened from.
      className={`absolute inset-y-0 right-0 z-15 flex w-inspector flex-col bg-float shadow-float ${isOnTop ? '' : 'invisible'}`}
    >
      {view.ownHead ? (
        // A narrow page with a head of its own keeps only the way back here.
        <div
          ref={head}
          tabIndex={-1}
          className={`flex shrink-0 items-center px-3 focus:outline-none ${before === undefined ? '' : 'pt-2'}`}
        >
          {before !== undefined && (
            <button
              type="button"
              onClick={back}
              title="Back  Alt ←"
              className="flex min-w-0 items-center gap-1.5 rounded-control px-1 py-1 text-meta text-muted hover:text-ink"
            >
              <BackIcon size={14} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{before}</span>
              {where}
            </button>
          )}
        </div>
      ) : (
        <PanelHead
          ref={head}
          steps={
            among && place >= 0
              ? {
                  previous: place > 0 ? () => along(-1) : null,
                  next: place < among.length - 1 ? () => along(1) : null,
                }
              : null
          }
          onClose={close}
          start={
            before !== undefined ? (
              <button
                type="button"
                onClick={back}
                title="Back  Alt ←"
                className="flex min-w-0 flex-1 items-center gap-1.5 rounded-control px-1 py-1 text-meta text-muted hover:text-ink"
              >
                <BackIcon size={14} aria-hidden="true" className="shrink-0" />
                <span className="truncate">{before}</span>
                {where}
              </button>
            ) : (
              <PanelKind icon={Icon} tone={KIND_TEXT[open.type as keyof typeof KIND_TEXT]}>
                {relation?.kind ?? view.label}
              </PanelKind>
            )
          }
        >
          {relation && !relation.ownButtons && (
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
              onClick={openEdit}
              aria-label="Edit"
              title="Edit"
              className={ICON_BUTTON}
            >
              <EditIcon size={16} aria-hidden="true" />
            </button>
          )}
          <span ref={setSlot} className="contents" />
          <OpenFullContext.Provider value={openFull}>
            {named &&
              (relation?.More ? (
                <relation.More key={shown} id={open.id} at={open.at} />
              ) : (
                <RemindMore thing={named} />
              ))}
          </OpenFullContext.Provider>
        </PanelHead>
      )}
      <div
        ref={body}
        data-keeps-place="inspector"
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        {content}
      </div>
    </aside>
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
  /** A list draws its own head; the inspector keeps only the way back. */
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
      ownHead: false,
    }
  }
  const dot = open.id.indexOf('.')
  const name = dot < 0 ? open.id : open.id.slice(0, dot)
  const arg = dot < 0 ? '' : open.id.slice(dot + 1)
  // A list's head is its block's: icon, name, count, the block's action, and close.
  const none = { relation: null, Narrow: undefined, ownHead: true }
  if (name === LINKED_LIST)
    return { ...none, label: 'Connections', Icon: undefined, list: <LinkedList arg={arg} /> }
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
