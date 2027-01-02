import { TASK_STATUSES, type TaskStatus } from '@ctws/contracts'
import { clockTime } from '@ctws/core/clock'
import { fullDay, monthDay, shortDay, unbroken, ymd } from '../../../platform/time/dates'
import {
  EditIcon,
  FlagIcon,
  GoOnIcon,
  KIND_ICON,
  ByStageIcon,
  LockIcon,
  NewIcon,
  PLACE_ICON,
  TreeIcon,
} from '../../../platform/ui/icons'
import type { ChangeLine } from '../../../shell/contract'
import { MemberName } from '../../../shell/teams'
import { ThingNamed } from '../../../shell/timeline'
import { StatusMark } from '../../../platform/ui/StatusMark'

/** What a status became, as the line says it: "Started", "Done". */
const BECAME: Record<TaskStatus, string> = {
  in_progress: 'Started',
  done: 'Done',
  cancelled: 'Cancelled',
  backlog: 'Put in the backlog',
  todo: 'Back to do',
}

const isStatus = (v: unknown): v is TaskStatus =>
  typeof v === 'string' && (TASK_STATUSES as readonly string[]).includes(v)
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
/** One field of a logged payload, whatever shape the payload has. */
const field = (payload: unknown, key: string): unknown =>
  typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>)[key] : null
/** The task a dependency names, by the title it had then, opening it. */
const named = (payload: unknown) => {
  const title = text(field(payload, 'title'))
  return (
    title && (
      <ThingNamed type="task" id={text(field(payload, 'blockerId'))}>
        {title}
      </ThingNamed>
    )
  )
}
/** Whose a task was or is, by the name they had then. */
const person = (v: unknown) => {
  const name = text(field(v, 'name'))
  return name ? <MemberName id={text(field(v, 'id')) ?? ''} name={name} /> : 'no person'
}
/** A logged value's `from` or `to`. */
const side = (payload: unknown, key: 'from' | 'to'): unknown => field(payload, key)

/**
 * A task's changes on its timeline: "Started", "Due Oct 22 → Oct 24", "Renamed from …". A parent's
 * status follows its children's and says nothing of its own here.
 */
export function describeTaskChange(
  event: { type: string; payload: unknown },
  timeZone: string,
  today: string,
): ChangeLine | null {
  const was = side(event.payload, 'from')
  const now = side(event.payload, 'to')
  // A deadline is an instant, said as its day on the account's clock; a plan is already a day.
  const dayOf = (v: unknown): string | null => {
    const s = text(v)
    if (!s) return null
    return event.type === 'due_changed' ? ymd(new Date(s), timeZone) : s
  }
  const span = (label: string, cleared: string) => {
    const [a, b] = [dayOf(was), dayOf(now)]
    if (!b) return cleared
    if (!a) return `${label} ${unbroken(shortDay(b, today))}`
    // The time alone moved: the day once, "Due Dec 31, 12:00 → 18:00".
    if (a === b && event.type === 'due_changed') {
      const at = (v: unknown) => clockTime(new Date(String(v)), timeZone)
      return `${label} ${unbroken(`${shortDay(b, today)}, ${at(was)}`)} → ${at(now)}`
    }
    // From one year to another, each says its year: "Dec 15 → Dec 15" would say nothing moved.
    const [from, to] =
      a.slice(0, 4) === b.slice(0, 4) ? [monthDay(a), shortDay(b, today)] : [fullDay(a), fullDay(b)]
    return `${label} ${unbroken(from)} → ${unbroken(to)}`
  }
  switch (event.type) {
    case 'created':
      return { mark: <NewIcon size={14} />, text: 'Created' }
    case 'status_changed': {
      if ((event.payload as { derived?: boolean } | null)?.derived) return null
      if (!isStatus(now)) return null
      return { mark: <StatusMark status={now} size={14} />, text: BECAME[now] }
    }
    case 'due_changed':
      return { mark: <FlagIcon size={14} />, text: span('Due', 'Due day cleared') }
    case 'scheduled_changed':
      return { mark: <PLACE_ICON.calendar size={14} />, text: span('Planned', 'Plan cleared') }
    case 'title_changed': {
      const old = text(was)
      return old ? { mark: <EditIcon size={14} />, text: `Renamed from “${old}”` } : null
    }
    case 'notes_changed':
      return { mark: <EditIcon size={14} />, text: 'Notes edited' }
    case 'stage_changed': {
      const [from, to] = [text(was), text(now)]
      const mark = <ByStageIcon size={14} />
      if (!to) return { mark, text: 'Stage cleared' }
      return { mark, text: from ? `Stage ${from} → ${to}` : `Stage set to ${to}` }
    }
    case 'assignee_changed':
      return {
        mark: <KIND_ICON.person size={14} />,
        text: (
          <>
            Person changed from {person(was)} to {person(now)}
          </>
        ),
      }
    case 'stage_renamed':
      return {
        mark: <ByStageIcon size={14} />,
        text: `Stage renamed ${text(was) ?? ''} → ${text(now) ?? ''}`,
      }
    case 'moved':
      return { mark: <GoOnIcon size={14} />, text: 'Moved' }
    // Named by the title it had then; a change logged before titles were kept says less.
    case 'dependency_added': {
      const blocker = named(event.payload)
      return {
        mark: <LockIcon size={14} />,
        text: blocker ? <>Waiting on {blocker}</> : 'Waiting on another task',
      }
    }
    case 'dependency_removed': {
      const blocker = named(event.payload)
      return {
        mark: <LockIcon size={14} />,
        text: blocker ? <>No longer waiting on {blocker}</> : 'No longer waiting',
      }
    }
    case 'became_parent':
      return { mark: <TreeIcon size={14} />, text: 'Broken into subtasks' }
    case 'became_leaf':
      return { mark: <TreeIcon size={14} />, text: 'Its last subtask went' }
    default:
      return null
  }
}
