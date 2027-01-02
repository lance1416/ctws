import { isFinished, type StatusMove, toggleDoneTarget, toggleStartTarget } from '../logic/status'
import { CollapseIcon, ExpandIcon, NewIcon } from '../../../platform/ui/icons'
import { useSortable } from '@dnd-kit/sortable'
import type { ChildCounts, TaskId, TaskResponse } from '@ctws/contracts'
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import type { FlatRow } from '../logic/tree/flatten'
import { blockedLabel, waitingOn } from '../logic/blockedLabel'
import { space } from '../../../platform/http/space'
import { ymd } from '../../../platform/time/dates'
import { capturedLabel } from '../logic/dueDates'
import { treeDue } from '../logic/tree/treeDue'
import { useTimeZone } from '../../../shell/auth'
import {
  INDENT_PX,
  MORE_ROOM,
  OrganisationLink,
  RemindDay,
  WaitingBadge,
  opensOnClick,
  treeCol,
  treeRow,
} from './TaskRowParts'
import { Grip } from '../../../platform/ui/Grip'
import { GripMenu, type GripAct } from '../../../platform/ui/GripMenu'
import { StageLabel } from '../../../platform/ui/StageLabel'
import { DueLabel, WaitingOn } from './DueLabel'
import { InboxCells, INBOX_ROW } from './InboxRow'
import { ProgressSquare } from './ProgressSquare'
import { RepeatMark } from './RepeatEditor'
import { useFresh } from '../logic/freshNext'
import { StartButton, StatusButton } from './StatusControls'
import { StatusPicker } from './StatusPicker'
import { NewTag, PersonCell } from './TaskPerson'
import { PlannedDay } from './PlannedDay'
import { useNow } from '../../../platform/time/useNow'

type Props = {
  row: FlatRow
  /** What the row draws; missing only for the moment a moved row's list is read again. */
  task: TaskResponse | undefined
  /** Whether the row says how long ago it was captured: only the inbox's do. */
  aged: boolean
  /** A parent's leaves, for its square and its "1/4"; a leaf has none. */
  counts: ChildCounts | undefined
  /** A parent at the top that follows others: a gap and a line above it set its group apart. */
  opensGroup: boolean
  /** The stage it has reached, and whether that stage is one folded away by default. */
  stage: { name: string; quiet: boolean } | null
  /** What is still in the way, said under the name while there is any. */
  blockedBy: readonly { id: TaskId; title: string }[] | undefined
  /** The organisations it is linked to: a mark after its name says which. */
  organisations: readonly { id: string; title: string }[] | undefined
  /**
   * `open` is the row whose task is in the pane. `tabStop` is the roving tabindex: one row carries
   * it, so the tree is one tab stop and Tab leaves it.
   */
  state: { open: boolean; selected: boolean; tabStop: boolean }
  /** The handle's ref: the row's focus carrier, which the tree moves focus to. */
  handleRef: (el: HTMLElement | null) => () => void
  on: RowActions
  /** On a list of its own rather than in its tree: what it is part of, under its name. */
  under?: ReactNode
  /** Its "…", where the list has them: at the right end. */
  more?: ReactNode
  /** Opens it: a right click on the row. */
  onMenu?: (() => void) | undefined
  /** The day of its reminder, on a list that has a column for it. */
  remindOn?: string | undefined
  /** In the inbox: its columns are what is decided about the line. */
  inbox?: { onMove: () => void; onDelete: () => void } | undefined
}

/** What a row's parts ask the tree to do. Shift+click toggles the selection; a click opens. */
type RowActions = {
  focus: () => void
  setStatus: (status: StatusMove) => void
  toggle: () => void
  keyDown: (e: KeyboardEvent<HTMLButtonElement>) => void
  open: () => void
  toggleSelected: () => void
  /** The moves its grip's menu has, asked as it opens; none on a list that is not in its tree. */
  moves?: () => readonly GripAct[]
  /** None where a new row would have no place. */
  addChild?: (() => void) | undefined
}

const HANDLE =
  'absolute inset-y-0 left-0 flex w-3 touch-none items-center justify-center text-muted opacity-0 focus-visible:opacity-100'

/**
 * One row of the tree: the name, behind its fold and its status (a leaf) or its progress square (a
 * parent); a leaf's status, to be changed there; the stage; a parent's progress; the planned day and the
 * deadline.
 */
export function TaskRow({
  row,
  task,
  aged,
  counts,
  opensGroup,
  stage,
  blockedBy,
  organisations,
  state: { open, selected, tabStop },
  handleRef,
  on,
  under,
  more,
  onMenu,
  remindOn,
  inbox,
}: Props) {
  const title = task?.title ?? ''
  const cols = treeCol()
  /** Whose it is, in a team. */
  const person = space.team && task ? <PersonCell task={task} /> : null
  const status = task?.status ?? 'todo'
  const dueAt = task?.dueAt ?? null
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
    // Out of its tree there is no place to move it to.
    disabled: under !== undefined,
  })
  const settled = isFinished(status)
  // The next one of a repeating task just finished, tinted for a moment where it appears.
  const fresh = useFresh(row.id)
  const blocked = blockedLabel(blockedBy)
  // The account's zone, not the browser's: the server decides what is overdue in that zone.
  const timeZone = useTimeZone()
  const now = useNow()
  const today = ymd(now, timeZone)
  const due = treeDue({ dueAt, status }, today, timeZone)
  const waiting = settled ? null : waitingOn(blockedBy)
  // A parent's plan is its children's, and a finished task has nothing planned.
  const planned = !counts && !settled ? (task?.scheduledOn ?? null) : null
  // The inbox's rows say their age while no date says more; on its own page a column has it.
  const age =
    aged && !inbox && !dueAt && !task?.scheduledOn && task
      ? capturedLabel(task.createdAt, timeZone, now)
      : null

  // The row's own small actions, before its "…", their place kept free on every row: over the name
  // or the days they took the presses meant for the row. Where nothing hovers they always show.
  const acts = (
    <span
      data-row-acts
      className="flex items-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100"
    >
      {/* A parent takes its status from its subtasks: there is nothing to start. */}
      {!counts && (
        <StartButton
          status={status}
          title={title}
          onClick={() => on.setStatus(toggleStartTarget(status))}
        />
      )}
      {/* The pointer's way to add a subtask; the keyboard has Alt+Enter. A repeating task holds none. */}
      {on.addChild && !task?.repeat && (
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Add a subtask to “${title}”`}
          onClick={on.addChild}
          className="flex h-8 w-7 shrink-0 items-center justify-center rounded-control text-muted hover:text-ink"
        >
          <NewIcon size={16} />
        </button>
      )}
    </span>
  )

  return (
    <li
      ref={setNodeRef}
      role="listitem"
      aria-level={row.depth}
      data-depth={row.depth}
      aria-current={open || undefined}
      // With Shift a press picks the row: it selects none of the page's words.
      onMouseDown={(e) => {
        if (e.shiftKey) e.preventDefault()
      }}
      // A mouse takes the row anywhere, as it does a card on the board; a finger scrolls the list
      // there, and takes it by the handle.
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && !e.shiftKey && opensOnClick(e))
          listeners?.onPointerDown?.(e)
      }}
      // A click on the row opens the detail; the fold, the handle and the controls are buttons
      // with their own jobs. A drag's end is not a click: the sensor stops it.
      {...(onMenu && {
        onContextMenu: (e: MouseEvent) => {
          e.preventDefault()
          onMenu()
        },
      })}
      onClick={(e) => {
        // Shift picks rows instead of opening one: on its person and its status too, which are its middle.
        const onCell =
          e.target instanceof Element && e.target.closest('[data-row-status], [data-row-person]')
        if (!opensOnClick(e) && !(e.shiftKey && onCell)) return
        if (e.shiftKey) {
          e.preventDefault()
          on.toggleSelected()
          return
        }
        on.open()
      }}
      style={{
        transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
        transition,
      }}
      // A parent sits on the band with its line under it; a leaf under a faint one. Between top
      // parents only, a gap and a line: the band is the group's head.
      className={`group relative cursor-pointer py-2 select-none ${inbox ? INBOX_ROW : `${treeRow(!!remindOn)} ${more ? MORE_ROOM : ''}`} hover:bg-hover ${
        counts ? `${opensGroup ? RULE.both : RULE.under} bg-band` : RULE.faint
      } ${opensGroup ? 'mt-2' : ''} ${isDragging ? 'bg-float opacity-70' : ''} ${
        // A selected row wears the select layer plus an ink edge: a layer alone would be hard to
        // tell from whatever the pointer happens to be over.
        selected ? 'bg-select shadow-[inset_2px_0_0_0_var(--color-ink)]' : ''
      } ${
        // The one in the pane, which floats over the list: which row it is stays in sight.
        open ? 'bg-select shadow-[inset_3px_0_0_0_var(--color-task)]' : ''
      } ${fresh ? 'bg-select transition-colors duration-500' : ''}`}
      data-fresh={fresh || undefined}
    >
      {/* The focus carrier and drag handle, in the row's left gutter. Only the pointer sensor is
          registered, so `listeners` is just onPointerDown and our own onKeyDown owns the keys. */}
      {on.moves ? (
        <GripMenu
          ref={handleRef}
          aria-label={`Task: ${title}`}
          data-handle-id={row.id}
          attributes={attributes}
          listeners={listeners}
          tabIndex={tabStop ? 0 : -1}
          onFocus={on.focus}
          onKeys={on.keyDown}
          acts={() => [
            on.moves?.() ?? [],
            [{ label: selected ? 'Deselect' : 'Select', keys: 'V', run: on.toggleSelected }],
          ]}
          className={`${HANDLE} cursor-grab group-hover:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100`}
        />
      ) : (
        <button
          ref={handleRef}
          type="button"
          aria-label={`Task: ${title}`}
          data-handle-id={row.id}
          tabIndex={tabStop ? 0 : -1}
          onFocus={on.focus}
          onKeyDown={on.keyDown}
          className={HANDLE}
        >
          <Grip />
        </button>
      )}

      <span
        data-row-cell
        className="relative flex min-w-0 items-start gap-1.5"
        style={{ paddingLeft: (row.depth - 1) * INDENT_PX }}
      >
        {/* Gated on hasChildren, not on collapsed: a stale collapsed id for a row that has since
            become a leaf yields collapsed: true with no children, and must not show a fold. */}
        {row.hasChildren ? (
          <button
            type="button"
            aria-label={row.collapsed ? 'Expand' : 'Collapse'}
            aria-expanded={!row.collapsed}
            onClick={on.toggle}
            className="-my-2 -ml-1 flex h-9 w-5 shrink-0 items-center justify-center self-center text-muted hover:text-ink"
          >
            {row.collapsed ? <CollapseIcon size={14} /> : <ExpandIcon size={14} />}
          </button>
        ) : (
          <span aria-hidden="true" className="-ml-1 w-5 shrink-0" />
        )}
        {counts ? (
          <span className="flex h-5 shrink-0 items-center">
            <ProgressSquare status={status} children={counts} />
          </span>
        ) : (
          <span className="relative -mx-1.5 -my-1 flex shrink-0">
            <StatusButton
              status={status}
              title={title}
              size={16}
              onClick={() => on.setStatus(toggleDoneTarget(status))}
            />
            {waiting && <WaitingBadge />}
          </span>
        )}
        <span className="ml-1 flex min-w-0 flex-col gap-0.5">
          <span
            data-row-title
            // Two lines at most; the whole of it on hover.
            title={blocked ? `${title}\n${blocked}` : title}
            className={`line-clamp-2 break-words ${counts ? 'text-head' : 'text-ui'} ${
              settled ? 'text-muted' : 'text-ink'
            } ${status === 'cancelled' ? 'line-through' : ''}`}
          >
            {task && <NewTag task={task} />}
            {title}
            {age && (
              <span data-row-age className="ml-2 text-meta font-normal text-muted">
                {age}
              </span>
            )}
            {task?.repeat && (
              <span className="ml-1.5 inline-flex align-[-1px]">
                <RepeatMark repeat={task.repeat} today={today} />
              </span>
            )}
          </span>
          {under}
          {waiting && <WaitingOn on={waiting} />}
          {(person || (!inbox && (planned || due))) && (
            <span
              className={`${cols.under} ${inbox || planned ? '' : person ? cols.personUnder : cols.dueUnder}`}
            >
              {!inbox && planned && (
                <span className={cols.plannedUnder}>
                  <PlannedDay day={planned} today={today} />
                </span>
              )}
              {!inbox && due && (
                <span className={cols.dueUnder}>
                  <DueLabel due={due} under />
                </span>
              )}
              {person && (
                <span data-row-person className={inbox ? 'flex max-w-full' : cols.personUnder}>
                  {person}
                </span>
              )}
            </span>
          )}
        </span>
        {organisations && organisations.length > 0 && (
          <span className="ml-1.5 flex">
            {organisations.map((o) => (
              <OrganisationLink key={o.id} {...o} />
            ))}
          </span>
        )}
        {/* The select layer is drawn; this says it. A list item cannot carry aria-selected. */}
        {selected && <span className="sr-only">Selected</span>}
      </span>

      {inbox && task ? (
        <InboxCells
          task={task}
          counts={counts}
          today={today}
          {...inbox}
          more={
            <>
              {acts}
              {more}
            </>
          }
        />
      ) : (
        <>
          {person && (
            <span data-row-person className={`min-w-0 ${cols.person}`}>
              {person}
            </span>
          )}
          <span data-row-status className={`min-w-0 ${counts ? cols.noStatus : cols.status}`}>
            {/* A parent's state is its square; a leaf says its own, To do as well. */}
            {!counts && (
              <StatusPicker
                status={status}
                of={title}
                look="row"
                onPick={(next) => on.setStatus(next)}
              />
            )}
          </span>

          <span data-row-stage className={`min-w-0 ${cols.stage}`}>
            {stage && (
              <>
                <span className="sr-only">Stage </span>
                <StageLabel name={stage.name} quiet={stage.quiet} />
              </>
            )}
          </span>

          <span
            data-row-progress
            className={`h-5 min-w-0 items-center gap-2 ${counts ? cols.progress : cols.noProgress}`}
          >
            {counts && (
              <>
                <span
                  aria-hidden="true"
                  className={`h-1 min-w-0 flex-1 rounded-full bg-hover ${cols.bar}`}
                >
                  <span
                    className="block h-full rounded-full bg-go"
                    style={{
                      width: `${counts.counted === 0 ? 0 : (counts.done / counts.counted) * 100}%`,
                    }}
                  />
                </span>
                <span className="font-mono text-meta text-ink tabular-nums">
                  <span className="sr-only">Done </span>
                  {counts.done}/{counts.counted}
                </span>
              </>
            )}
          </span>

          <span data-row-planned-cell className={`h-5 min-w-0 items-center ${cols.planned}`}>
            {planned && <PlannedDay day={planned} today={today} />}
          </span>

          {remindOn && (
            <span className={`h-5 min-w-0 items-center ${cols.remind}`}>
              <RemindDay day={remindOn} today={today} />
            </span>
          )}

          <span data-row-due-cell className={`min-w-0 flex-col items-start gap-0.5 ${cols.due}`}>
            {due && <DueLabel due={due} />}
          </span>
          <span className="absolute top-0.5 right-1.5 flex h-8 items-center">
            {acts}
            {more}
          </span>
        </>
      )}
    </li>
  )
}

// Lines drawn inside the row, so a row is its 36 whatever rules it carries.
export const RULE = {
  under: 'shadow-[inset_0_-1px_0_var(--color-line)]',
  over: 'shadow-[inset_0_1px_0_var(--color-line)]',
  both: 'shadow-[inset_0_1px_0_var(--color-line),inset_0_-1px_0_var(--color-line)]',
  faint: 'shadow-[inset_0_-1px_0_color-mix(in_oklab,var(--color-line)_55%,transparent)]',
} as const
