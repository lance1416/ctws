import type { TaskId, TodayTaskResponse } from '@ctws/contracts'
import { clockTime } from '@ctws/core/clock'
import { addDays } from '@ctws/core/day'
import { useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { isUnread } from '../../../../platform/http/gone'
import { space } from '../../../../platform/http/space'
import { longDay, ymd } from '../../../../platform/time/dates'
import { DUE_CHIP } from '../../../../platform/time/dueTone'
import { useNow } from '../../../../platform/time/useNow'
import { useClosedByPressElsewhere } from '../../../../platform/ui/useClosedByPressElsewhere'
import { BottomSheet } from '../../../../platform/ui/BottomSheet'
import { BlockFailed, SkeletonRows } from '../../../../platform/ui/Block'
import { ICON_BUTTON, SWIPE } from '../../../../platform/ui/buttonStyles'
import {
  CarriedIcon,
  MarkDoneIcon,
  FlagIcon,
  InProgressIcon,
  PLACE_ICON,
} from '../../../../platform/ui/icons'
import { PhoneSection } from '../../../../platform/ui/PhoneSection'
import { StatusMark } from '../../../../platform/ui/StatusMark'
import { focusAfter } from '../../../../platform/ui/focusAfter'
import { useTimeZone } from '../../../../shell/auth'
import { useLunarName } from '../../../../shell/calendar'
import { DayGrid, monthOf } from '../../../../shell/dates'
import { PhoneHead } from '../../../../shell/layout'
import { ProjectSquare, useEveryProject } from '../../../../shell/projects'
import { useRegistry } from '../../../../shell/registry'
import { SearchDialog } from '../../../../shell/search'
import { todayQuery } from '../../api'
import { ProgressSquare } from '../../components/ProgressSquare'
import { RepeatMark } from '../../components/RepeatEditor'
import { AllInInspector, useShowInInspector } from '../../../../shell/inspector'
import { ALL_ROW, TODAY_LISTS } from '../../components/TodayLists'
import { useTaskActions } from '../../hooks/useTaskActions'
import { notDoneOn, dueMark } from '../../logic/todayMarks'
import { todaySegments } from '../../logic/today'
import { keyOf, NothingIn, Telling, useEmpties } from './emptyBlocks'
import { WrapUpLine } from '../wrapUp/WrapUpEntry'
import { LateLater } from '../../components/LateLater'
import { NewTag, PersonTag } from '../../components/TaskPerson'
import { useLatePlannedLater } from '../../hooks/useLate'
import { TopLine } from './TopLine'

/** How far a row slides left to show its buttons: two of 84, or a late one's three of 72. */
const openPx = (late: boolean) => (late ? 216 : 168)
/** How far a row is swiped right before letting go finishes it. */
const DONE_PX = 96

/** A block's rows before its "All N", as on the desk. */
const SHOWN = 5

/**
 * Today on a phone: the date and its lunar day, then a card for each of in progress, planned for
 * today and late, then what the modules add, those with nothing in one line at the end. No timeline;
 * Ready to start and This week in a team only. The circle finishes a row; swiped left it offers
 * Tomorrow and Pick a date, a late one Today too, swiped right it is done; its name opens it.
 */
export function PhoneToday() {
  const timeZone = useTimeZone()
  const now = useNow()
  const day = ymd(now, timeZone)
  const today = useQuery(todayQuery(day))
  const lunar = useLunarName(day)
  const registry = useRegistry()
  const blocks = registry.todayBlocks.filter((b) => b.Phone)
  const { empties, says } = useEmpties()
  const actions = useTaskActions()
  const [searching, setSearching] = useState(false)
  const [opened, setOpened] = useState<TaskId | null>(null)
  const [picking, setPicking] = useState<TodayTaskResponse | null>(null)
  // Its name opens it in the sheet over the page, a phone's inspector.
  const inspect = useShowInInspector()
  const rows = today.data ?? []
  const { inProgress, planned, overdue } = todaySegments(rows)
  const later = useLatePlannedLater(today.data)

  const row = (t: TodayTaskResponse) => (
    <PhoneTaskRow
      key={t.id}
      task={t}
      day={day}
      timeZone={timeZone}
      open={opened === t.id}
      setOpen={(open) => setOpened(open ? t.id : null)}
      onDone={() => actions.setStatus(t.id, 'done')}
      onToday={() => actions.patch(t.id, { scheduledOn: day })}
      onTomorrow={() => actions.patch(t.id, { scheduledOn: addDays(day, 1) })}
      onPick={() => setPicking(t)}
      onOpen={() => inspect({ type: 'task', id: t.id })}
    />
  )

  return (
    <div className="flex flex-col gap-4">
      <PhoneHead
        title="Today"
        actions={
          <button
            type="button"
            onClick={() => setSearching(true)}
            aria-label="Search"
            className={`${ICON_BUTTON} size-11`}
          >
            <PLACE_ICON.search size={22} aria-hidden="true" />
          </button>
        }
      >
        <p className="flex items-center gap-2 text-prose text-muted">
          {longDay(day)}
          {lunar && (
            <span data-lunar-day lang="zh-Hans" className="text-ui">
              {lunar}
            </span>
          )}
        </p>
      </PhoneHead>
      <TopLine late={today.data ? overdue.length : null} later={later} now={now} zone={timeZone} />
      {registry.wrapUp && <WrapUpLine now={clockTime(now, timeZone)} />}

      {isUnread(today) ? (
        <BlockFailed what="tasks for today" onRetry={() => void today.refetch()} />
      ) : today.isPending ? (
        <SkeletonRows rows={4} />
      ) : (
        <>
          {inProgress.length > 0 && (
            <PhoneSection
              icon={<InProgressIcon size={14} className="text-go" />}
              title="In progress"
              count={inProgress.length}
              foot={
                inProgress.length > SHOWN && (
                  <AllInInspector
                    list={TODAY_LISTS.inProgress}
                    count={inProgress.length}
                    className={ALL_ROW}
                  />
                )
              }
            >
              {inProgress.slice(0, SHOWN).map(row)}
            </PhoneSection>
          )}
          {planned.length > 0 && (
            <PhoneSection
              icon={<PLACE_ICON.calendar size={14} />}
              title="Planned for today"
              count={planned.length}
            >
              {planned.map(row)}
            </PhoneSection>
          )}
          {overdue.length > 0 && (
            <PhoneSection
              icon={<FlagIcon size={14} />}
              tone="text-stop-t"
              title="Late"
              count={overdue.length}
              foot={
                <>
                  {overdue.length > SHOWN && (
                    <AllInInspector
                      list={TODAY_LISTS.late}
                      count={overdue.length}
                      className={ALL_ROW}
                    />
                  )}
                  {later !== null && later > 0 && <LateLater count={later} />}
                </>
              }
            >
              {overdue.slice(0, SHOWN).map(row)}
            </PhoneSection>
          )}
          {inProgress.length + planned.length + overdue.length === 0 && (
            <p className="px-1 text-prose text-muted">Nothing planned for today.</p>
          )}
        </>
      )}
      {blocks.map(({ Phone, ...b }) => (
        <Telling key={keyOf(b)} of={keyOf(b)} says={says}>
          {Phone && <Phone today={day} />}
        </Telling>
      ))}
      <NothingIn blocks={blocks.filter((b) => empties.has(keyOf(b)))} />

      {picking && (
        <PickADay
          task={picking}
          today={day}
          onPick={(to) => {
            // A plan, not a deadline: the deadline stays where it was.
            actions.patch(picking.id, { scheduledOn: to })
            setPicking(null)
            setOpened(null)
          }}
          onClose={() => setPicking(null)}
        />
      )}
      {searching && <SearchDialog onClose={() => setSearching(false)} />}
    </div>
  )
}

/** The shared month grid from the foot, for the day a row moves to. */
function PickADay({
  task,
  today,
  onPick,
  onClose,
}: {
  task: TodayTaskResponse
  today: string
  onPick: (day: string) => void
  onClose: () => void
}) {
  const [month, setMonth] = useState(monthOf(today))
  // The day picked takes the row off its list, and the button that opened this with it.
  const next = useRef<(() => void) | null>(null)
  return (
    <BottomSheet
      title="Move to"
      about={task.title}
      onClose={onClose}
      onClosed={() => next.current?.()}
    >
      <div className="px-3 pb-4">
        <DayGrid
          month={month}
          setMonth={setMonth}
          value={null}
          today={today}
          onPick={(day) => {
            next.current = focusAfter(document.querySelector(`[data-phone-row="${task.id}"]`))
            onPick(day)
          }}
        />
      </div>
    </BottomSheet>
  )
}

/**
 * One task as a phone row: the circle (44 to touch), its name over the project's square and the
 * task it sits under, its deadline on the right. A parent wears its progress and is opened, not
 * finished or moved: those are its children's.
 */
function PhoneTaskRow({
  task: t,
  day,
  timeZone,
  open,
  setOpen,
  onDone,
  onToday,
  onTomorrow,
  onPick,
  onOpen,
}: {
  task: TodayTaskResponse
  day: string
  timeZone: string
  open: boolean
  setOpen: (open: boolean) => void
  onDone: () => void
  onToday: () => void
  onTomorrow: () => void
  onPick: () => void
  onOpen: () => void
}) {
  const projects = useEveryProject()
  const project = projects.data?.find((p) => p.id === t.projectId)
  const mark = dueMark(t.dueAt, day, timeZone)
  const carried = t.scheduledOn !== null && t.scheduledOn < day && t.segment === 'today'
  const leaf = t.children === null
  const late = t.segment === 'overdue'
  const swipe = useSwipe({ width: openPx(late), open, setOpen, onDone: leaf ? onDone : null })
  const row = useClosedByPressElsewhere<HTMLLIElement>(open, () => setOpen(false))
  return (
    <li ref={row} data-phone-row={t.id} className="relative overflow-hidden">
      {leaf && (
        // What a right swipe uncovers: it is done (the circle says the same to a screen reader).
        <div aria-hidden="true" className={`absolute inset-y-0 left-0 w-full ${SWIPE.done}`}>
          <MarkDoneIcon size={16} />
          Mark done
        </div>
      )}
      <div
        {...swipe.bind}
        style={swipe.style}
        className="relative z-10 flex min-h-16 touch-pan-y items-center gap-1 bg-panel pr-3.5 transition-transform"
      >
        {leaf ? (
          <button
            type="button"
            onClick={onDone}
            aria-label={`Done “${t.title}”`}
            className="grid size-11 shrink-0 place-items-center"
          >
            <StatusMark status={t.status} size={20} />
          </button>
        ) : (
          <span className="grid size-11 shrink-0 place-items-center">
            <ProgressSquare status={t.status} children={t.children!} size={20} />
          </span>
        )}
        <button
          type="button"
          onClick={() => (open ? setOpen(false) : onOpen())}
          className="flex min-w-0 flex-1 flex-col py-2.5 text-left"
        >
          {/* The deadline is the title's; the line under it has the whole width. */}
          <span className="flex items-center gap-1">
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              <span data-row-title className="line-clamp-2 min-w-0 wrap-anywhere text-row text-ink">
                <NewTag task={t} />
                {t.title}
              </span>
              {t.repeat && <RepeatMark repeat={t.repeat} today={day} />}
            </span>
            {mark && (
              <span
                data-row-mark
                className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-control px-2 text-ui font-medium whitespace-nowrap ${DUE_CHIP[mark.tone]}`}
              >
                {mark.tone !== 'late' && <FlagIcon size={12} aria-hidden="true" />}
                {mark.text}
              </span>
            )}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-row-sub text-muted">
            {project && <ProjectSquare project={project} />}
            <span className="truncate">{t.parentTitle ?? t.projectName}</span>
            {space.team && (
              <span className="ml-1.5 flex max-w-[60%] shrink-0">
                <PersonTag person={t.assignee} />
              </span>
            )}
            {carried && (
              <span
                data-date-hint="carried"
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-muted"
              >
                <CarriedIcon size={12} aria-hidden="true" />
                {notDoneOn(t.scheduledOn!, day, { year: false })}
              </span>
            )}
          </span>
        </button>
      </div>
      {leaf && (
        <div
          className="absolute inset-y-0 right-0 flex"
          // The swipe is a shortcut: a screen reader and a keyboard reach these as they are, and
          // reaching one slides the row open on it.
          onFocus={() => setOpen(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false)
          }}
        >
          {late && (
            <button
              type="button"
              onClick={onToday}
              aria-label={`Move “${t.title}” to today`}
              className={`${SWIPE.later} max-w-18`}
            >
              <PLACE_ICON.calendar size={16} aria-hidden="true" />
              Today
            </button>
          )}
          <button
            type="button"
            onClick={onTomorrow}
            aria-label={`Move “${t.title}” to tomorrow`}
            // One colour with Today beside it, so a line between them.
            className={`${SWIPE.later} ${late ? 'max-w-18 border-l border-on-ink/35' : ''}`}
          >
            <PLACE_ICON.calendar size={16} aria-hidden="true" />
            Tomorrow
          </button>
          <button
            type="button"
            onClick={onPick}
            aria-label={`Pick a date for “${t.title}”`}
            className={`${SWIPE.pick} ${late ? 'max-w-18' : ''}`}
          >
            <PLACE_ICON.calendar size={16} aria-hidden="true" />
            Pick a date
          </button>
        </div>
      )}
    </li>
  )
}

/**
 * A row's sideways swipe: left past a third of its buttons and it stays open on them; right past
 * DONE_PX and it is done. A move more up than sideways is the page's scroll, not a swipe.
 */
function useSwipe({
  width,
  open,
  setOpen,
  onDone,
}: {
  /** How wide its buttons are. */
  width: number
  open: boolean
  setOpen: (open: boolean) => void
  onDone: (() => void) | null
}) {
  const start = useRef<{ x: number; y: number; sideways: boolean | null } | null>(null)
  const [dx, setDx] = useState<number | null>(null)
  const rest = open ? -width : 0
  const x = dx ?? rest
  return {
    style: { transform: `translateX(${x}px)`, transitionDuration: dx === null ? '150ms' : '0ms' },
    bind: {
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return
        start.current = { x: e.clientX, y: e.clientY, sideways: null }
      },
      onPointerMove: (e: React.PointerEvent) => {
        const s = start.current
        if (!s) return
        const mx = e.clientX - s.x
        const my = e.clientY - s.y
        if (s.sideways === null && Math.hypot(mx, my) > 8) {
          s.sideways = Math.abs(mx) > Math.abs(my)
          if (s.sideways) e.currentTarget.setPointerCapture(e.pointerId)
        }
        if (!s.sideways) return
        const max = onDone ? DONE_PX + 24 : 0
        setDx(Math.max(-width - 24, Math.min(max, rest + mx)))
      },
      onPointerUp: () => {
        const s = start.current
        start.current = null
        if (!s?.sideways || dx === null) {
          setDx(null)
          return
        }
        if (onDone && dx > DONE_PX) onDone()
        else setOpen(dx < -width / 3)
        setDx(null)
      },
      onPointerCancel: () => {
        start.current = null
        setDx(null)
      },
      // A swipe's release is not a click on what it started on.
      onClickCapture: (e: React.MouseEvent) => {
        if (dx !== null) e.stopPropagation()
      },
    },
  }
}
