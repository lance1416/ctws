import type { ProjectId, TaskId, Who, WorkspaceId } from '@ctws/contracts'
import { usePhone } from '../../platform/ui/phone'
import { CaptureSheet } from './CaptureSheet'
import { radioKeys } from '../../platform/ui/choiceKeys'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useComposing } from '../../platform/keyboard/composition'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { keyRunning, useDocumentKeys } from '../../platform/keyboard/keyTable'
import { BUTTON, KEY, KEY_ON_INK, LINK } from '../../platform/ui/buttonStyles'
import { FormSpace } from '../../platform/http/formSpace'
import { addressIn, isElsewhere, space } from '../../platform/http/space'
import { useFormSave, useOpenedForm } from '../../platform/forms/useKeptForm'
import { useOnline } from '../../platform/http/online'
import { useOutOfTeam } from '../../platform/http/outOfTeam'
import {
  ExpandIcon,
  InboxIcon,
  PinIcon,
  WebAddressIcon,
  NewIcon,
  RepeatIcon,
} from '../../platform/ui/icons'
import { LAYER } from '../../platform/ui/layers'
import { OutOfTeamBox } from '../../platform/ui/OutOfTeam'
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
import { useStillIn } from '../teams/api'
import { OutOfChosen, SavedInChip, useGoesTo, useSayInTeam } from '../teams/SavedIn'
import { useGoToSpace } from '../teams/useSpace'
import { NOT_AN_ADDRESS, typedUrl } from '../webLinks/WebLinkForm'
import { useAccountToday, useTimeZone } from '../auth/useMe'
import { dayEndIso, fromDayTimeInput } from '../../platform/time/dates'
import { OpenedBy } from '../shortcuts/OpenedBy'
import { CaptureLine } from './CaptureLine'
import { datesOf, ofKind, readLine, titleOf, type Part } from './readLine'
import type { DayAndTime } from '../dates'
import { DayChips } from './DayChips'
import { KINDS, type Kind } from './kinds'
import { PersonChip } from './PersonChip'
import { usePinCapture } from './usePinCapture'

/** A line, and what was picked for it by hand: kept over a reload and a session that ended. */
type Held = {
  text: string
  switched: Kind | null
  /** The team it goes to, chosen on the private page. */
  team?: WorkspaceId | null
  /** Whose the task is to be, in a team. */
  person?: Who | null
  projectId: ProjectId | null
  /** A task in the project to put it under, picked on a phone's Goes to. */
  parent: { id: TaskId; title: string } | null
  /** The day planned and the deadline, picked by hand. */
  date: string | null
  due: DayAndTime | null
  /** Parts of the line clicked back into words, until the box is emptied. */
  kept: string[]
  /** A place or a day picked by hand wins over one read from the line. */
  handPlace: boolean
  handDay: boolean
  handDue: boolean
  /** The line that was here when a project's own Add asked for an empty box: back after it. */
  before: Omit<Held, 'before'> | null
}
const EMPTY: Held = {
  text: '',
  switched: null,
  team: null,
  person: null,
  projectId: null,
  parent: null,
  date: null,
  due: null,
  kept: [],
  handPlace: false,
  handDay: false,
  handDue: false,
  before: null,
}

/** An empty box for `projectId`, with a line that was there put aside. */
function startIn(was: Held, projectId: ProjectId, kind: Kind | null): Held {
  const { before, ...line } = was
  // One line is put aside at a time; a second stays where it is.
  if (before && line.text.trim() !== '')
    return {
      ...was,
      switched: kind,
      // The project is of this page's workspace.
      team: null,
      person: null,
      parent: null,
      projectId,
      handPlace: true,
    }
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

/** Another workspace: nothing that was picked in the one before goes along. */
const movedTo = (was: Held, team: WorkspaceId | null): Held => ({
  ...was,
  team,
  switched: was.switched === 'task' ? 'task' : null,
  projectId: null,
  parent: null,
  person: null,
  handPlace: false,
})

/** An empty box opens on the person's own workspace, whatever was chosen in it before. */
const fresh = (was: Held): Held => (was.team && was.text.trim() === '' ? movedTo(was, null) : was)

/** "New reading" is for the private workspace: a line meant for a team is put aside, and not moved. */
const startReading = (was: Held): Held => {
  const { before, ...line } = was
  if (!was.team) return { ...was, switched: 'reading' }
  return before ? was : { ...EMPTY, switched: 'reading', before: line }
}

/** The event a page's own Add sends to open the box on one kind: "New reading". */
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
  /** The single key it was opened with, if one was. */
  const [press, setPress] = useState<string | null>(null)
  const form = useOpenedForm<Held>('capture', EMPTY)
  const [held, setHeld] = useState(form.values)
  const { team = null, person: picked = null } = held
  const goesTo = team ?? space.team
  const person = useStillIn(goesTo, picked)
  const { isOut: isChosenOut, name: teamName } = useGoesTo(team)
  const sayInTeam = useSayInTeam()
  const goTo = useGoToSpace()
  const set = (part: Partial<Held>) => setHeld((was) => ({ ...was, ...part }))
  const { text, switched, projectId, parent, date, kept, handPlace, handDay, handDue } = held
  const phone = usePhone()
  const online = useOnline()
  // Where the last line landed, and the page it was said on: another page has moved on.
  const [said, setLanded] = useState<{
    name: string
    to: string
    on: string
    team: WorkspaceId | null
  } | null>(null)
  const { pathname } = useLocation()
  const landed = said?.on === pathname ? said : null
  const box = useRef<HTMLTextAreaElement>(null)
  // What had the focus as the box opened, to have it back on Esc.
  const from = useRef<Opener>(() => null)
  const show = () => {
    if (!box.current) from.current = openerNow()
    setPress(keyRunning())
    setOpen(true)
    box.current?.focus()
  }
  /** Opened by hand, for a line of its own: one put aside is back. */
  const reopen = () => {
    setHeld((was) => fresh(tookBack(was)))
    show()
  }
  const projects = useProjects(goesTo)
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
    ...capture.useTarget(team),
  }))
  const pinned = usePinCapture(team, projects.data)
  const line = text.trim()
  const isLink = /^https?:\/\/\S+$/i.test(line)
  const guessed: Kind = goesTo
    ? isLink
      ? 'link'
      : 'task'
    : (modules.find((m) => m.accepts?.(line))?.kind ?? 'task')
  const kind = switched ?? guessed
  const module = modules.find((m) => m.kind === kind)
  const target: CaptureTarget | null = kind === 'link' ? pinned : (module?.target ?? null)
  const fallback = modules.find((m) => m.moduleId === registry.captureModuleId)
  // A team has pinned links in place of reading.
  const other: Kind | null = goesTo
    ? 'link'
    : modules.some((m) => m.kind === 'reading')
      ? 'reading'
      : null

  const sayRepeat = module?.repeatName
  if (!choosing)
    lastRead.current = readLine(text, {
      today,
      projects: projects.data?.filter((p) => !p.isInbox) ?? [],
      datesToo: sayRepeat !== undefined,
      kept: new Set(kept),
    }).filter(
      (p) =>
        !(p.kind === 'project' && handPlace) &&
        !(p.kind === 'plan' && handDay) &&
        !(p.kind === 'due' && handDue),
    )
  const parts = lastRead.current
  const dates = datesOf(parts, today)
  const readPlace = ofKind(parts, 'project')
  const place = readPlace?.projectId ?? projectId
  const due = handDue ? held.due : dates.due
  // A repeat's first day stands in for a plan only while there is no deadline either.
  const day = handDay ? date : due && !ofKind(parts, 'plan') ? null : dates.plan
  const title = titleOf(line, parts)
  // Of a team that is closed to them, the projects are not there either: that alone is said.
  const missing = isChosenOut ? null : fallback?.missing
  const unavailable = isChosenOut ? null : fallback?.unavailable
  const trouble = missing ?? unavailable ?? null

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
        const before = fresh(tookBack(was))
        const now = asked.kind === 'reading' && !asked.back ? startReading(before) : before
        return {
          ...now,
          switched: asked.back || now.team ? now.switched : (asked.kind ?? null),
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
    text: text.trim() === '' ? (held.before?.text ?? '') : text,
    back: { open: () => ask({ back: true }) },
    write: async ({ make }) => {
      const made = await target!.submit(
        title,
        {
          projectId: place,
          // Reading has no line of dates: one picked while it was a task stays behind.
          date: kind === 'task' ? day : null,
          // A task picked to go under is in the project picked by hand, not one read.
          parentId: readPlace ? null : (parent?.id ?? null),
          dueAt: due
            ? due.time
              ? fromDayTimeInput(`${due.day}T${due.time}`, timeZone)
              : dayEndIso(due.day, timeZone)
            : null,
          repeat: dates.repeat,
          ...(goesTo && { assigneeId: person?.id ?? null }),
        },
        make,
      )
      if (isElsewhere(team)) return { sent: line, name: teamName, to: made, team }
      const project = place ? projects.data?.find((p) => p.id === place) : undefined
      return {
        sent: line,
        team: null,
        ...(project ? { name: project.name, to: `/projects/${project.id}` } : target!),
      }
    },
    // `submit` refreshes the lists that now hold the line itself.
    meta: { refresh: false },
    saved: ({ sent, name, to, team }) => {
      if (open) setLanded({ name, to, on: pathname, team })
      else if (team) sayInTeam(team, to)
      else foot.tell(`Added to ${name}`, { label: 'Open', onPress: () => void navigate(to) })
      // Emptied only if it still holds what was sent: what was typed since is the next line.
      // The place stays picked for the next line, which may still name another.
      // After one for a team, that is for the private workspace again, unless they have chosen
      // where it goes since.
      setHeld((was) => {
        const isChosen = (was.team ?? null) !== team
        return {
          ...EMPTY,
          text: was.text.trim() === sent ? '' : was.text,
          ...(isChosen && { team: was.team ?? null, person: was.person ?? null }),
          ...((isChosen || !team) && { projectId: was.projectId, parent: was.parent }),
          before: was.before,
        }
      })
      add.startOver()
      box.current?.focus()
    },
  })
  // Offline, nothing can be saved, so Add waits with the line kept.
  // A "#" alone is a project not yet named.
  const isOut = useOutOfTeam() !== null
  const isNoAddress = kind === 'link' && title !== '' && typedUrl(title) === null
  const canSend = !isOut && !isChosenOut && !isNoAddress
  const canAdd =
    canSend && title.length > 0 && title !== '#' && target !== null && !add.busy && online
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
      else entered.current = canSend && target === null && title !== '#' && online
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
    placeholder: other ? 'Capture a task or a link' : 'Capture a task',
  }
  const pickPlace = (to: ProjectId | null) => {
    set({ projectId: to, handPlace: true })
  }
  const days = kind === 'task' && (
    <>
      <DayChips
        dates={{ planned: day ? { day, time: null } : null, due }}
        onChange={(which, next) =>
          set(
            which === 'due'
              ? { due: next, handDue: true }
              : { date: next?.day ?? null, handDay: true },
          )
        }
        today={today}
        phone={phone}
      />
      {goesTo && <PersonChip value={person} onPick={(to) => set({ person: to })} phone={phone} />}
      {dates.repeat && sayRepeat && (
        <span
          data-read-out="repeat"
          className={`inline-flex items-center gap-1.5 rounded-control bg-task-bg font-medium text-task-t ${
            phone ? 'h-11 px-2.5 text-ui' : 'h-6.5 px-2 text-meta'
          }`}
        >
          <RepeatIcon size={phone ? 14 : 12} aria-hidden="true" />
          {sayRepeat(dates.repeat, today)}
        </span>
      )}
    </>
  )

  const KindIcon = KINDS[kind].icon
  // A link guessed from the line says so with the link's own icon.
  const WhyIcon = kind !== 'task' && !switched ? WebAddressIcon : KindIcon
  const why =
    kind !== 'task'
      ? switched
        ? KINDS[kind].saved
        : `A link becomes ${KINDS[kind].becomes}. Switch to Task to keep it as a to-do instead.`
      : switched
        ? 'Kept as a task.'
        : 'A sentence becomes a task.'
  const landing = place ? (projects.data?.find((p) => p.id === place) ?? null) : null
  const inbox = projects.data?.find((p) => p.isInbox)

  const landedLine = landed && !add.error && (
    <span role="status">
      Added to {/* The phone's sheet covers the page: going there puts it away. */}
      {landed.team ? (
        <a
          href={addressIn(landed.team, landed.to)}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
            e.preventDefault()
            void goTo(landed.team, landed.to)
          }}
          className={LINK}
        >
          {landed.name}
        </a>
      ) : (
        <Link to={landed.to} onClick={() => phone && setOpen(false)} className={LINK}>
          {landed.name}
        </Link>
      )}
    </span>
  )
  const statuses = (trouble ||
    isChosenOut ||
    isNoAddress ||
    (landed && !phone) ||
    add.error ||
    !online) && (
    <div className="flex flex-col gap-1 border-t border-line px-3 py-2 text-meta">
      {!online && (
        <p role="status" className="text-muted">
          You’re offline. This stays here until you can save.
        </p>
      )}
      <OutOfChosen value={team} />
      {isNoAddress && !isChosenOut && (
        <p role="status" className="text-stop-t">
          {NOT_AN_ADDRESS}
        </p>
      )}
      {missing && (
        <p role="alert" className="text-stop-t">
          {missing}
        </p>
      )}
      {/* `status`, not `alert`: the projects page already alerts on the same failure. */}
      {unavailable && (
        <p role="status" className="text-stop-t">
          {unavailable}
        </p>
      )}
      {add.error && !isChosenOut && (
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
      {!phone && landedLine && <p className="truncate text-muted">{landedLine}</p>}
    </div>
  )

  const statusLines = (
    <>
      {statuses}
      {press && (
        <OpenedBy
          press={press}
          onLeave={() => setOpen(false)}
          className="border-t border-line px-3 py-2"
        />
      )}
    </>
  )

  const savedIn = (
    <SavedInChip
      value={team}
      onChange={(next) => {
        // An Enter that waits was for the place that was shown.
        entered.current = false
        setHeld((was) => movedTo(was, next))
        setLanded(null)
      }}
      size={phone ? 'phone' : 'small'}
    />
  )
  const whose = (drawn: ReactNode) => <FormSpace.Provider value={team}>{drawn}</FormSpace.Provider>

  if (phone)
    return open
      ? whose(
          <CaptureSheet
            line={{ ...line_, onKeyDown }}
            days={days}
            kind={kind}
            other={other}
            savedIn={savedIn}
            setKind={(k) => {
              set({ switched: k, ...(k !== 'task' ? { parent: null } : {}) })
            }}
            landing={{ projectId: place, parent: readPlace ? null : parent }}
            setLanding={(at) => {
              pickPlace(at.projectId)
              set({ parent: at.parent })
            }}
            landingName={target?.name ?? KINDS[kind].place}
            inbox={inbox}
            projects={projects.data ?? []}
            canAdd={canAdd}
            onAdd={() => add.send()}
            onClose={() => setOpen(false)}
            landed={landedLine}
            status={statusLines}
          />,
        )
      : null

  return whose(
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
          {/* The box lies over the line that says it on the page. */}
          <div className="mx-3 mb-3 empty:hidden">
            <OutOfTeamBox />
          </div>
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
          {other && (
            <>
              <div
                role="radiogroup"
                onKeyDown={radioKeys}
                aria-label="Kind"
                className="mx-3 mt-2.5 grid grid-cols-3 rounded-container bg-hover p-0.5"
              >
                <Segment
                  on={kind === 'task'}
                  onClick={() => set({ switched: 'task' })}
                  icon={KINDS.task.icon}
                >
                  {KINDS.task.label}
                </Segment>
                <Segment
                  on={kind === other}
                  onClick={() => set({ switched: other })}
                  icon={KINDS[other].icon}
                >
                  {KINDS[other].label}
                </Segment>
              </div>
              <p className="mx-3 mt-1.5 flex items-center gap-1.5 text-meta text-muted">
                <WhyIcon size={12} aria-hidden="true" />
                {why}
              </p>
            </>
          )}
          {days && <div className="mx-3 mt-2.5 flex flex-wrap gap-2">{days}</div>}
          <div className="mt-2.5 flex items-start gap-2 border-t border-line px-3 py-2.5">
            <span className="text-meta leading-7.5 whitespace-nowrap text-muted">Goes to</span>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 py-0.75">
              {savedIn}
              <DropdownMenu.Root>
                <DropdownMenu.Trigger
                  aria-label="Goes to"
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
                      <span className="truncate">{target?.name ?? KINDS[kind].place}</span>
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
                        <KindIcon
                          size={14}
                          aria-hidden="true"
                          className={kind === 'reading' ? KIND_TEXT.reading : 'text-muted'}
                        />
                      )}
                      {kind === 'task' ? (inbox?.name ?? 'Inbox') : KINDS[kind].place}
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
    </div>,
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
  icon: typeof PinIcon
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
