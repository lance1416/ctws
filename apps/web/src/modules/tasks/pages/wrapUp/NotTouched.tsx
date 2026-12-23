import type { TaskId, TaskResponse } from '@ctws/contracts'
import type { UseQueryResult } from '@tanstack/react-query'
import { useState } from 'react'
import { dayPhrase } from '../../../../platform/time/dates'
import { Block, BlockFailed, SkeletonRows } from '../../../../platform/ui/Block'
import { ICON_BUTTON } from '../../../../platform/ui/buttonStyles'
import { CollapseIcon, ExpandIcon, PLACE_ICON } from '../../../../platform/ui/icons'
import { isFinished } from '../../logic/status'
import { PlanButtons } from '../today/planParts'
import { DAY_ROWS, DayRow, type OpensTask, ProjectOf } from './DayRow'

/**
 * What was planned for the day and had nothing done to it, each with another day to plan it for.
 * Today's goes from the list as it is planned on. A day gone by keeps its own: each row is the
 * task as it is now, so one finished since says so, and one planned ahead says for when.
 */
export function NotTouched({
  day,
  today,
  plan,
  rows,
  planFor,
  opens,
}: {
  day: string
  today: string
  plan: Pick<UseQueryResult<TaskResponse[]>, 'data' | 'isError' | 'refetch'>
  /** As `useNotTouched` has them. */
  rows: readonly TaskResponse[]
  planFor: (id: TaskId, to: string) => void
  opens: OpensTask
}) {
  const [open, setOpen] = useState(true)
  const badge = { icon: PLACE_ICON.calendar, tint: 'bg-task-bg text-task-t' }
  if (!plan.data)
    return (
      <Block badge={badge} title="Planned and not touched" className="max-lg:rounded-phone">
        {plan.isError ? (
          <BlockFailed
            phrase="what was planned and not touched"
            onRetry={() => void plan.refetch()}
          />
        ) : (
          <SkeletonRows />
        )}
      </Block>
    )
  if (rows.length === 0) return null
  const Toggle = open ? ExpandIcon : CollapseIcon
  const title = `${rows.length} planned and not touched`
  return (
    <Block
      badge={badge}
      title={title}
      // Not cut off at its foot: the day picker hangs below its row.
      className="overflow-visible! max-lg:rounded-phone [&>div:first-child]:rounded-t-container"
      actions={
        <button
          type="button"
          aria-expanded={open}
          aria-label={title}
          onClick={() => setOpen(!open)}
          className={`${ICON_BUTTON} max-lg:-my-2`}
        >
          <Toggle size={14} aria-hidden="true" />
        </button>
      }
    >
      {open && (
        <ul className={DAY_ROWS}>
          {rows.map((t) => (
            <DayRow
              key={t.id}
              id={t.id}
              title={t.title}
              status={t.status}
              opens={opens}
              acts
              under={<ProjectOf id={t.projectId} named />}
              trailing={
                isFinished(t.status) ? null : t.scheduledOn !== null &&
                  t.scheduledOn >= today &&
                  day < today ? (
                  <span className="shrink-0 text-meta text-muted">
                    {dayPhrase(t.scheduledOn, today)}
                  </span>
                ) : (
                  // The picker is 44 to press and drawn smaller: the line keeps the height it shows.
                  <span className="max-lg:-my-2.5">
                    <PlanButtons task={t} day={today} onMove={planFor} late={false} />
                  </span>
                )
              }
            />
          ))}
        </ul>
      )}
    </Block>
  )
}
