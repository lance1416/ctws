import type { ProjectId, Repeat, TaskId } from '@ctws/contracts'
import { usePhone } from '../../platform/ui/phone'
import { CaptureSheet } from './CaptureSheet'
import { radioKeys } from '../../platform/ui/choiceKeys'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useComposing } from '../../platform/keyboard/composition'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useDocumentKeys } from '../../platform/keyboard/keyTable'
import { BUTTON, KEY, KEY_ON_INK, LINK } from '../../platform/ui/buttonStyles'
import { useFormSave, useOpenedForm } from '../../platform/forms/useKeptForm'
import { useOnline } from '../../platform/http/online'
import {
  AlertIcon,
  ExpandIcon,
  FlagIcon,
  InboxIcon,
  KIND_ICON,
  LinkIcon,
  NewIcon,
  PLACE_ICON,
  RepeatIcon,
} from '../../platform/ui/icons'
import { LAYER } from '../../platform/ui/layers'
import { giveBack, openerNow, type Opener } from '../../platform/ui/opener'
import { MenuContent } from '../../platform/ui/MenuContent'
import { useUndo } from '../../platform/ui/undo'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'
import type { CaptureTarget } from '../contract'
import { useActions } from '../actions'
import { KIND_TEXT } from '../../platform/ui/kinds'
import { useProjects } from '../projects/api'
import { ProjectSquare } from '../projects/ProjectSquare'
import { useRegistry } from '../registry'
import { useAccountToday, useTimeZone } from '../auth/useMe'
import { dayEndIso, fromDayTimeInput, shortDay, weekdayOf } from '../../platform/time/dates'
import { CaptureLine } from './CaptureLine'
import { datesOf, ofKind, readLine, titleOf, type Part } from './readLine'
import { DayField } from '../dates'
import { ReadingImports } from './ReadingImports'

type Kind = 'task' | 'reading'

/** A line, and what was picked for it by hand: kept over a reload and a session that ended. */
type Held = {
  text: string
  switched: Kind | null
  projectId: ProjectId | null
  /** A task in the project to put it under, picked on a phone's Lands in. */
  parent: { id: TaskId; title: string } | null
  date: string | null
  /** Parts of the line clicked back into words, until the box is emptied. */
  kept: string[]
  /** A place or a day picked by hand wins over one read from the line. */
  handPlace: boolean
  handDay: boolean
  /** The line that was here when a project's own Add asked for an empty box: back after it. */
  before: Omit<Held, 'before'> | null
}
const EMPTY: Held = {
  text: '',
  switched: null,
  projectId: null,
  parent: null,
  date: null,
  kept: [],
  handPlace: false,
  handDay: false,
  before: null,
}

/** An empty box for `projectId`, with a line that was there put aside. */
function startIn(was: Held, projectId: ProjectId, kind: Kind | null): Held {
  const { before, ...line } = was
  // One line is put aside at a time; a second stays where it is.
  if (before && line.text.trim() !== '')
    return { ...was, switched: kind, projectId, handPlace: true }
  return {
    ...EMPTY,
    switched: kind,
    projectId,
    handPlace: true,
    before: line.text.trim() === '' ? before : line,
  }
}

/** The line put aside, once the box is empty again. */
const tookBack = (was: Held): Held =>
  was.before && was.text.trim() === '' ? { ...was.before, before: null } : was

/** The event a page's own Add sends to open the box on one kind: "Add reading". */
const OPEN = 'ctws:capture'
type Asked = {
  kind?: Kind | undefined
  text?: string | undefined
  projectId?: ProjectId | undefined
  back?: true
}
const ask = (asked: Asked) => window.dispatchEvent(new CustomEvent<Asked>(OPEN, { detail: asked }))

/**
 * Opens the capture box, with this kind chosen when a page's own button says which, and these
 * words in it, unless a line is there already.
 */
export function openCapture(kind?: Kind, text?: string): void {
  ask({ kind, text })
}

/** Opens it empty, to add to this project: a line there already is put aside, and back after. */
export function openCaptureIn(projectId: ProjectId, kind: Kind): void {
  ask({ kind, projectId })
}

/**
 * The kind is picked from the line (a link becomes reading, a sentence a task) until it is
 * switched by hand. Enter adds and keeps the box open and empty for the next one; Esc closes it
 * and keeps what was typed.
 */
export function Capture() {
  const composing = useComposing()
  const [open, setOpen] = useState(false)
  const form = useOpenedForm<Held>('capture', EMPTY)
  const [held, setHeld] = useState(form.values)
  const set = (part: Partial<Held>) => setHeld((was) => ({ ...was, ...part }))
  const { text, switched, projectId, parent, date, kept, handPlace, handDay } = held
  const phone = usePhone()
  const [picking, setPicking] = useState(false)
  // A day the field could not read, said in the box's status line so the row does not grow.
  const [refusal, setRefusal] = useState<string | null>(null)
  const online = useOnline()
  // Where the last line landed, and the page it was said on: another page has moved on.
  const [said, setLanded] = useState<{ name: string; to: string; on: string } | null>(null)
  const { pathname } = useLocation()
  const landed = said?.on === pathname ? said : null
  const box = useRef<HTMLTextAreaElement>(null)
  // What had the focus as the box opened, to have it back on Esc.
  const from = useRef<Opener>(() => null)
  const show = () => {
    if (!box.current) from.current = openerNow()
    setOpen(true)
    box.current?.focus()
  }
  /** Opened by hand, for a line of its own: one put aside is back. */
  const reopen = () => {
    setHeld(tookBack)
    show()
  }
  const projects = useProjects()
  const today = useAccountToday()
  const timeZone = useTimeZone()
  // While an IME is still choosing, its letters are not read: what was read before stands.
  const [choosing, setChoosing] = useState(false)
  const lastRead = useRef<Part[]>([])

  // One hook per module that captures; the registry's list is fixed, so the hook order is too.
  const registry = useRegistry()
  const modules = registry.captures.map(({ moduleId, capture }) => ({
    moduleId,
    kind: capture.kind,
    accepts: capture.accepts,
    repeatName: capture.repeatName,
    ...capture.useTarget(),
  }))
  const line = text.trim()
  const guessed: Kind = modules.find((m) => m.accepts?.(line))?.kind ?? 'task'
  const kind = switched ?? guessed
  const module = modules.find((m) => m.kind === kind)
  const target: CaptureTarget | null = module?.target ?? null
  const fallback = modules.find((m) => m.moduleId === registry.captureModuleId)

  const sayRepeat = module?.repeatName
  if (!choosing)
    lastRead.current = readLine(text, {
      today,
      projects: projects.data?.filter((p) => !p.isInbox) ?? [],
      datesToo: sayRepeat !== undefined,
      kept: new Set(kept),
    }).filter((p) => !(p.kind === 'project' && handPlace) && !(p.kind === 'plan' && handDay))
  const parts = lastRead.current
  const dates = datesOf(parts, today)
  const readPlace = ofKind(parts, 'project')
  const place = readPlace?.projectId ?? projectId
  const day = handDay ? date : dates.plan
  const title = titleOf(line, parts)
  const trouble = fallback?.missing ?? fallback?.unavailable ?? null

  useDocumentKeys(registry.anywhere, {
    capture: reopen,
  })
  useActions(() => ({
    at: 'anywhere',
    title: 'Anywhere',
    actions: [{ id: 'capture', label: 'Capture', icon: NewIcon, keys: 'C', run: show }],
  }))
  // And again once the box can take it: with nowhere to add to, it is disabled.
  const shut = trouble !== null
  useEffect(() => {
    if (open && !shut) box.current?.focus()
  }, [open, shut])
  useEffect(() => {
    const onOpen = (e: Event) => {
      const asked = (e as CustomEvent<Asked>).detail
      setHeld((was) => {
        if (asked.projectId) return startIn(was, asked.projectId, asked.kind ?? null)
        const now = tookBack(was)
        return {
          ...now,
          switched: asked.back ? now.switched : (asked.kind ?? null),
          text: now.text.trim() === '' ? (asked.text ?? now.text) : now.text,
        }
      })
      show()
    }
    window.addEventListener(OPEN, onOpen)
    return () => window.removeEventListener(OPEN, onOpen)
  }, [])

  // The box says how a line went; closed before it was known, the foot of the window does.
  const foot = useUndo()
  const navigate = useNavigate()
  const add = useFormSave(form, {
    values: held,
    dirty: line !== '' || held.before !== null,
    name: 'what you captured',
    seen: open,
    back: { open: () => ask({ back: true }) },
    write: async ({ make }) => {
      const due = dates.due
      await target!.submit(
        title,
        {
          projectId: place,
          date: day,
          // A task picked to go under is in the project picked by hand, not one read.
          parentId: readPlace ? null : (parent?.id ?? null),
          dueAt: due
            ? due.time
              ? fromDayTimeInput(`${due.day}T${due.time}`, timeZone)
              : dayEndIso(due.day, timeZone)
            : null,
          repeat: dates.repeat,
        },
        make,
      )
      const project = place ? projects.data?.find((p) => p.id === place) : undefined
      return {
        sent: line,
        ...(project ? { name: project.name, to: `/projects/${project.id}` } : target!),
      }
    },
    // `submit` refreshes the lists that now hold the line itself.
    meta: { refresh: false },
    saved: ({ sent, name, to }) => {
      if (open) setLanded({ name, to, on: pathname })
      else foot.tell(`Added to ${name}`, { label: 'Open', onPress: () => void navigate(to) })
      // Emptied only if it still holds what was sent: what was typed since is the next line.
      // The place stays picked for the next line, which may still name another.
      setHeld((was) => ({
        ...EMPTY,
        text: was.text.trim() === sent ? '' : was.text,
        projectId: was.projectId,
        parent: was.parent,
        before: was.before,
      }))
      add.startOver()
      box.current?.focus()
    },
  })
  // Offline, nothing can be saved, so Add waits with the line kept.
  // A "#" alone is a project not yet named.
  const canAdd = title.length > 0 && title !== '#' && target !== null && !add.busy && online
  // Enter before the projects are read adds the line once they are, if it is not written on; the
  // box may be closed by then.
  const entered = useRef(false)
  useEffect(() => {
    if (!entered.current || (!canAdd && !trouble)) return
    entered.current = false
    if (canAdd) add.send()
    else if (!open)
      foot.tell('Couldn’t add that. It is still in Capture.', {
        label: 'Open',
        onPress: () => setOpen(true),
      })
  })

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
      // Once the box has gone, and the focus with it.
      setTimeout(() => giveBack(from.current()))
      return
    }
    // The Enter that commits IME text is not an add, in Safari's order too (`useComposing`).
    if (e.key === 'Enter' && !e.shiftKey && !composing.composingNow(e)) {
      e.preventDefault()
      if (canAdd) add.send()
      else entered.current = target === null && title !== '#' && online
    }
  }

  const write = (next: string) => {
    entered.current = false
    set(next.trim() === '' ? { text: next, kept: [] } : { text: next })
    // What was said about the last line goes once the next one starts.
    setLanded(null)
  }
  const ime = {
    ...composing,
    bind: {
      onCompositionStart: () => {
        composing.bind.onCompositionStart()
        setChoosing(true)
      },
      onCompositionEnd: () => {
        composing.bind.onCompositionEnd()
        setChoosing(false)
      },
    },
  }
  const line_ = {
    box,
    text,
    setText: write,
    parts: choosing ? [] : parts,
    onKeep: (p: Part) => set({ kept: [...kept, p.key] }),
    projects: projects.data ?? [],
    composing: ime,
    'aria-label': 'Capture',
    placeholder: 'A thought, or a link',
  }
  const pickPlace = (to: ProjectId | null) => {
    set({ projectId: to, handPlace: true })
  }
  const pickDay = (next: string | null) => {
    set({ date: next, handDay: true })
  }
  const readOuts = (
    <ReadOuts due={dates.due} repeat={dates.repeat} sayRepeat={sayRepeat} today={today} />
  )

  const KindIcon = KIND_ICON[kind]
  // A link guessed into reading says so with the link's own icon.
  const WhyIcon = kind === 'reading' && !switched ? LinkIcon : KindIcon
  const why =
    kind === 'reading'
      ? switched
        ? 'Saved as reading.'
        : 'A link becomes reading. Switch to Task to keep it as a to-do instead.'
      : switched
        ? 'Kept as a task.'
        : 'A sentence becomes a task.'
  const landing = place ? (projects.data?.find((p) => p.id === place) ?? null) : null
  const inbox = projects.data?.find((p) => p.isInbox)

  const statusLines = (trouble || landed || add.error || refusal || !online) && (
    <div className="flex flex-col gap-1 border-t border-line px-3 py-2 text-meta">
      {refusal && (
        <p role="alert" className="flex items-start gap-1 text-stop-t">
          <AlertIcon size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
          {refusal}
        </p>
      )}
      {!online && (
        <p role="status" className="text-muted">
          You’re offline. This stays here until you can save.
        </p>
      )}
      {fallback?.missing && (
        <p role="alert" className="text-stop-t">
          {fallback.missing}
        </p>
      )}
      {/* `status`, not `alert`: the projects page already alerts on the same failure. */}
      {fallback?.unavailable && (
        <p role="status" className="text-stop-t">
          {fallback.unavailable}
        </p>
      )}
      {add.error && (
        <p role="alert" className="flex items-center gap-2 text-stop-t">
          {add.again ? 'Couldn’t save. What you typed is still here.' : add.error}
          {/* Refused, the same line is refused again: Enter sends it once it is changed. */}
          {add.again && (
            <button type="button" onClick={() => add.send()} disabled={!canAdd} className={LINK}>
              Try again
            </button>
          )}
        </p>
      )}
      {landed && !add.error && (
        <p role="status" className="truncate text-muted">
          Added to{' '}
          <Link to={landed.to} className={LINK}>
            {landed.name}
          </Link>
        </p>
      )}
    </div>
  )

  if (phone)
    return open ? (
      <CaptureSheet
        line={line_}
        readOuts={
          <ReadOuts
            due={dates.due}
            repeat={dates.repeat}
            sayRepeat={sayRepeat}
            today={today}
            size="phone"
          />
        }
        noDate={dates.due ? 'No plan date' : 'No date'}
        kind={kind}
        setKind={(k) => {
          set({ switched: k, ...(k === 'reading' ? { parent: null } : {}) })
        }}
        landing={{ projectId: place, parent: readPlace ? null : parent }}
        setLanding={(at) => {
          pickPlace(at.projectId)
          set({ parent: at.parent })
        }}
        landingName={target?.name ?? (kind === 'task' ? 'Inbox' : 'To read')}
        inbox={inbox}
        projects={projects.data ?? []}
        date={day}
        setDate={pickDay}
        today={today}
        canAdd={canAdd}
        onAdd={() => add.send()}
        onClose={() => setOpen(false)}
        status={statusLines}
      />
    ) : null

  return (
    <div className="relative w-60 shrink">
      <button
        type="button"
        onClick={() => (open ? setOpen(false) : reopen())}
        aria-expanded={open}
        className={`flex h-7.5 w-full items-center gap-2 rounded-control border bg-panel px-2.5 text-ui hover:bg-hover ${
          open ? 'border-task text-ink' : 'border-line-strong text-muted'
        }`}
      >
        <NewIcon size={16} aria-hidden="true" className={open ? 'text-task' : ''} />
        <span className="flex-1 text-left">Capture</span>
        <kbd className={KEY}>{open ? 'Esc' : 'C'}</kbd>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Capture"
          className={`absolute top-full left-0 ${LAYER.menu} mt-2 flex w-105 flex-col rounded-container bg-float pt-3 shadow-float max-sm:fixed max-sm:inset-x-4 max-sm:w-auto`}
        >
          <div className="mx-3">
            <CaptureLine
              {...line_}
              onKeyDown={onKeyDown}
              rows={2}
              // Written in while the projects are still read; the keys would go to the page instead.
              disabled={shut}
              look="min-h-16 rounded-container border px-3 py-2.5 text-prose"
              boxLook="resize-none border-line-strong bg-panel placeholder:text-muted disabled:opacity-50"
            />
          </div>
          <div
            role="radiogroup"
            onKeyDown={radioKeys}
            aria-label="Kind"
            className="mx-3 mt-2.5 grid grid-cols-3 rounded-container bg-hover p-0.5"
          >
            <Segment
              on={kind === 'task'}
              onClick={() => set({ switched: 'task' })}
              icon={KIND_ICON.task}
            >
              Task
            </Segment>
            <Segment
              on={kind === 'reading'}
              onClick={() => set({ switched: 'reading' })}
              icon={KIND_ICON.reading}
            >
              Reading
            </Segment>
            <Segment on={false} disabled icon={KIND_ICON.meeting}>
              Event
              <span className="inline-flex h-5 items-center rounded-small bg-warn-bg px-1.5 text-meta font-medium text-warn-t">
                Later
              </span>
            </Segment>
          </div>
          <p className="mx-3 mt-1.5 flex items-center gap-1.5 text-meta text-muted">
            <WhyIcon size={12} aria-hidden="true" />
            {why}
          </p>
          {kind === 'reading' && (
            <div className="mx-3 mt-2.5">
              <ReadingImports />
            </div>
          )}
          <div className="mt-2.5 flex items-start gap-2 border-t border-line px-3 py-2.5">
            <span className="text-meta leading-7.5 whitespace-nowrap text-muted">Lands in</span>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 py-0.75">
              <DropdownMenu.Root>
                <DropdownMenu.Trigger
                  aria-label="Lands in"
                  // A task lands in a project, grey; only reading's shelf wears its kind.
                  className={`inline-flex h-6 max-w-36 min-w-0 shrink-0 items-center gap-1.5 rounded-control px-2 text-meta font-medium ${
                    kind === 'reading' && !landing
                      ? 'bg-reading-bg text-reading-t'
                      : 'bg-project-bg text-project-t'
                  }`}
                >
                  {landing ? (
                    <>
                      {/* A project square at its smallest, 20 with 11 initials: 2 from the chip's edges all round. */}
                      <ProjectSquare project={landing} className="-ml-1" />
                      <span className="truncate">{landing.name}</span>
                    </>
                  ) : (
                    <>
                      {kind === 'task' ? (
                        <InboxIcon size={12} aria-hidden="true" className="shrink-0" />
                      ) : (
                        <KindIcon size={12} aria-hidden="true" className="shrink-0" />
                      )}
                      <span className="truncate">
                        {target?.name ?? (kind === 'task' ? 'Inbox' : 'To read')}
                      </span>
                    </>
                  )}
                  <ExpandIcon size={12} aria-hidden="true" />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <MenuContent align="start" sideOffset={6} className={MENU_SURFACE}>
                    <DropdownMenu.Item onSelect={() => pickPlace(null)} className={MENU_ITEM}>
                      {kind === 'task' ? (
                        <InboxIcon size={14} aria-hidden="true" className="text-project" />
                      ) : (
                        <KindIcon size={14} aria-hidden="true" className={KIND_TEXT[kind]} />
                      )}
                      {kind === 'task' ? (inbox?.name ?? 'Inbox') : 'To read'}
                    </DropdownMenu.Item>
                    {projects.data
                      ?.filter((p) => !p.isInbox)
                      .map((p) => (
                        <DropdownMenu.Item
                          key={p.id}
                          onSelect={() => pickPlace(p.id)}
                          className={MENU_ITEM}
                        >
                          <ProjectSquare project={p} />
                          <span className="truncate">{p.name}</span>
                        </DropdownMenu.Item>
                      ))}
                  </MenuContent>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
              {picking || (handDay && date) ? (
                <DayField
                  label="Day"
                  value={date}
                  onChange={(next) => {
                    pickDay(next)
                    if (next === null) setPicking(false)
                  }}
                  today={today}
                  onRefusal={setRefusal}
                  // Room for "Oct 29" and its two buttons; it gives way before the chip or Add do.
                  className="w-28 min-w-24 shrink"
                />
              ) : day ? (
                // Read from the line: opened, it is the day picked by hand from then on.
                <button
                  type="button"
                  onClick={() => {
                    pickDay(day)
                    setPicking(true)
                  }}
                  className="inline-flex h-6 items-center gap-1.5 rounded-control bg-task-bg px-2 text-meta font-medium text-task-t"
                >
                  <PLACE_ICON.calendar size={12} aria-hidden="true" />
                  Planned {shortDay(day, today)}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setPicking(true)}
                  className="inline-flex h-6 items-center gap-1.5 rounded-control bg-hover px-2 text-meta font-medium text-muted"
                >
                  <PLACE_ICON.calendar size={12} aria-hidden="true" />
                  {dates.due ? 'No plan date' : 'No date'}
                </button>
              )}
              {readOuts}
            </div>
            <button
              type="button"
              onClick={() => add.send()}
              disabled={!canAdd}
              className={`${BUTTON.primary} h-7.5 shrink-0`}
            >
              Add
              <kbd className={KEY_ON_INK}>Enter</kbd>
            </button>
          </div>
          {statusLines}
        </div>
      )}
    </div>
  )
}

function Segment({
  on,
  disabled = false,
  onClick,
  icon: Icon,
  children,
}: {
  on: boolean
  disabled?: boolean
  onClick?: () => void
  icon: (typeof KIND_ICON)[keyof typeof KIND_ICON]
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      tabIndex={on ? 0 : -1}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-7 items-center justify-center gap-1.5 rounded-control text-meta font-medium ${
        on ? 'bg-panel text-ink ring-1 ring-line' : 'text-muted'
      } disabled:opacity-60`}
    >
      <Icon size={14} aria-hidden="true" />
      {children}
    </button>
  )
}

const PILL = 'inline-flex items-center gap-1.5 rounded-control font-medium'

/** What was read beside the plan: the deadline, in the due flag's tint, and the repeat. */
function ReadOuts({
  due,
  repeat,
  sayRepeat,
  today,
  size = 'desk',
}: {
  due: { day: string; time: string | null } | null
  repeat: Repeat | null
  sayRepeat: ((repeat: Repeat, today: string) => string) | undefined
  today: string
  size?: 'desk' | 'phone'
}): ReactNode {
  const look = size === 'phone' ? `${PILL} h-11 px-2.5 text-ui` : `${PILL} h-6 px-2 text-meta`
  const icon = size === 'phone' ? 14 : 12
  return (
    <>
      {due && (
        <span data-read-out="due" className={`${look} bg-warn-bg text-warn-t`}>
          <FlagIcon size={icon} aria-hidden="true" />
          Due {weekdayOf(due.day, true)} {shortDay(due.day, today)}
          {due.time && `, ${due.time}`}
        </span>
      )}
      {repeat && sayRepeat && (
        <span data-read-out="repeat" className={`${look} bg-task-bg text-task-t`}>
          <RepeatIcon size={icon} aria-hidden="true" />
          {sayRepeat(repeat, today)}
        </span>
      )}
    </>
  )
}
