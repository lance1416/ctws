import type { TaskResponse } from '@ctws/contracts'
import { useRef, useState } from 'react'
import { type Action, ActionMenu, type HeldMenu } from '../../../platform/ui/ActionMenu'
import {
  CopyLinkIcon,
  MoveDownIcon,
  MoveUpIcon,
  NewIcon,
  OpenFullIcon,
  PLACE_ICON,
  RemindIcon,
  DeleteIcon,
  MoveToIcon,
} from '../../../platform/ui/icons'
import { giveBack } from '../../../platform/ui/opener'
import { StatusMark } from '../../../platform/ui/StatusMark'
import { DayMenu } from '../../../shell/dates'
import { useRemind } from '../../../shell/reminders'
import { useCopyLink } from '../../../shell/thing'
import { useTaskActions } from '../hooks/useTaskActions'
import { isFinished } from '../logic/status'
import { PersonOfMenu, usePersonActs } from './TaskPerson'

/** The "…" of a task in its tree: all that a drag, the row's keys and its hover controls do. */
export function TreeRowMore({
  task: t,
  isParent,
  today,
  moves,
  onOpen,
  onAddChild,
  onMove,
  onDelete,
  held,
}: {
  task: TaskResponse
  isParent: boolean
  today: string
  /** Null where it cannot go that way. */
  moves: { up: (() => void) | null; down: (() => void) | null } | null
  onOpen: () => void
  /** Left out where a new row has no place. */
  onAddChild?: () => void
  onMove: () => void
  onDelete: () => void
  held?: HeldMenu | undefined
}) {
  const box = useRef<HTMLSpanElement>(null)
  const [planning, setPlanning] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const actions = useTaskActions()
  const personActs = usePersonActs({ task: t, assign: actions.assign }, () => setChoosing(true))
  const remind = useRemind()
  const copyLink = useCopyLink()
  const when = (is: unknown, action: Action): Action[] => (is ? [action] : [])
  return (
    <span
      ref={box}
      className="relative flex shrink-0"
      // A press in its menu, drawn elsewhere, is not the row's: it neither opens nor drags it.
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <ActionMenu
        inTree
        held={held}
        label={`More for “${t.title}”`}
        about={{ mark: <StatusMark status={t.status} size={20} />, title: t.title }}
        groups={[
          [
            { label: 'Open', icon: OpenFullIcon, run: onOpen },
            ...when(onAddChild && !t.repeat, {
              label: 'Add a subtask',
              icon: NewIcon,
              run: () => onAddChild?.(),
            }),
            ...when(moves?.up, { label: 'Move up', icon: MoveUpIcon, run: () => moves?.up?.() }),
            ...when(moves?.down, {
              label: 'Move down',
              icon: MoveDownIcon,
              run: () => moves?.down?.(),
            }),
            { label: 'Move to…', icon: MoveToIcon, run: onMove },
            ...personActs,
            // A parent's plan is its subtasks', and a finished task has nothing planned.
            ...when(!isParent && !isFinished(t.status), {
              label: 'Plan for a day…',
              icon: PLACE_ICON.calendar,
              run: () => setPlanning(true),
            }),
            {
              label: 'Remind me…',
              icon: RemindIcon,
              run: () => remind({ type: 'task', id: t.id, title: t.title }),
            },
            {
              label: 'Copy link',
              icon: CopyLinkIcon,
              run: () => void copyLink({ type: 'task', id: t.id }),
            },
          ],
          [{ label: 'Delete…', icon: DeleteIcon, danger: true, run: onDelete }],
        ]}
      />
      {choosing && (
        <PersonOfMenu
          task={t}
          onClose={() => {
            setChoosing(false)
            setTimeout(() => giveBack(box.current?.querySelector('button') ?? null))
          }}
        />
      )}
      {planning && (
        <DayMenu
          name={`Planned, “${t.title}”`}
          value={t.scheduledOn}
          today={today}
          inRow
          startOpen
          // Nothing to see: its calendar opens under the "…".
          chip="pointer-events-none absolute inset-0 opacity-0"
          onClose={() => {
            setPlanning(false)
            setTimeout(() => giveBack(box.current?.querySelector('button') ?? null))
          }}
          onChange={(next) => actions.patch(t.id, { scheduledOn: next?.day ?? null })}
        >
          {null}
        </DayMenu>
      )}
    </span>
  )
}
