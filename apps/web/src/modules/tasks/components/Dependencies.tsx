import { UNDERLINE } from '../../../platform/ui/buttonStyles'
import {
  idFrom,
  taskId as taskIdSchema,
  type DependencyRef,
  type ProjectId,
  type TaskId,
} from '@ctws/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import { isGone, isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { useState } from 'react'
import { ApiError } from '../../../platform/http/api'
import { CloseIcon, LockIcon } from '../../../platform/ui/icons'
import { PickThing } from '../../../shell/search'
import { addDependency, dependenciesQuery, removeDependency } from '../api'
import { Field } from './InspectorField'
import { ThingName } from '../../../shell/inspector'

// Both directions, finished blockers too, the only place to remove such an edge. Adding goes
// through search: a dependency can reach any task in any project.

// `item`, not `ref`: React reserves that name in JSX.
function Row({
  item: task,
  here,
  onRemove,
}: {
  item: DependencyRef
  /** The project the open task is in. */
  here: string
  onRemove?: (() => void) | undefined
}) {
  return (
    <li className="flex min-h-8 min-w-0 items-center gap-2 text-ui max-lg:min-h-11">
      <ThingName
        type="task"
        id={task.id}
        title={task.title}
        className={`truncate ${UNDERLINE} max-lg:tap max-lg:wrap-anywhere max-lg:whitespace-normal ${task.done ? 'text-muted line-through' : 'text-ink'}`}
      >
        {task.title}
      </ThingName>
      {/* The project only when it is not the open task's. */}
      {task.projectId !== here && (
        <ThingName
          type="project"
          id={task.projectId}
          title={task.projectName}
          className={`truncate text-meta text-muted ${UNDERLINE} max-lg:tap`}
        >
          {task.projectName}
        </ThingName>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Stop waiting on “${task.title}”`}
          className="ml-auto grid size-7 shrink-0 place-items-center rounded-control text-muted hover:bg-hover hover:text-ink max-lg:size-11"
        >
          <CloseIcon size={14} aria-hidden="true" />
        </button>
      )}
    </li>
  )
}

/**
 * What it waits on, always there as the other fields are, and what it holds up, when there is
 * something: that is the other task's to change. Each change is written the moment it is made.
 */
export function DependencyRows({
  taskId,
  title,
  projectId,
  adding,
  onAdding,
}: {
  taskId: TaskId
  /** The task's own, for the picker's head. */
  title: string
  projectId: ProjectId
  /** The picker for another it waits on is open. */
  adding: boolean
  onAdding: (open: boolean) => void
}) {
  const [error, setError] = useState<string | null>(null)

  const lists = useQuery(dependenciesQuery(taskId))

  const awaits = [dependenciesQuery(taskId).queryKey]
  const add = useMutation({
    mutationFn: (blockerId: TaskId) => addDependency(taskId, blockerId),
    meta: { changes: ['task'], awaits, ownsError: true },
    onSuccess: () => {
      onAdding(false)
      setError(null)
    },
    // Our own words for a 409, the one refusal a person can act on.
    onError: (e) =>
      setError(
        e instanceof ApiError && e.status === 409
          ? 'That would leave the two waiting on each other'
          : 'Couldn’t wait on that task',
      ),
  })
  const drop = useMutation({
    mutationFn: (blockerId: TaskId) => removeDependency(taskId, blockerId),
    meta: { changes: ['task'], awaits, ownsError: true },
    onSuccess: () => setError(null),
    onError: () => setError('Couldn’t stop waiting on that task'),
  })

  const blockedBy = lists.data?.blockedBy ?? []
  const blocks = lists.data?.blocks ?? []
  const lock = <LockIcon size={16} aria-hidden="true" />

  // Of a task that is gone the panel says so itself.
  if (isUnread(lists) && !isGone(lists.error) && !adding)
    return <BlockFailed phrase="what this task waits on" onRetry={() => void lists.refetch()} />
  return (
    <>
      <Field icon={lock} name="Waiting on" top>
        <div className="flex min-w-0 flex-1 flex-col">
          {blockedBy.length > 0 && (
            <ul data-blocked-by className="flex flex-col">
              {blockedBy.map((t) => (
                <Row key={t.id} item={t} here={projectId} onRemove={() => drop.mutate(t.id)} />
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={() => {
              add.reset()
              setError(null)
              onAdding(true)
            }}
            className="-mx-1.5 h-8 self-start rounded-control px-1.5 text-ui text-muted hover:bg-hover hover:text-ink max-lg:h-11 max-lg:min-w-11 max-lg:text-left"
          >
            {blockedBy.length > 0 ? 'Add' : 'Choose a task'}
          </button>
          {/* Tasks only, never this one, which the server refuses outright, nor what it already
                waits on. */}
          {adding && (
            <PickThing
              of={{ type: 'task', id: taskId }}
              title={`“${title}” waits on`}
              only="task"
              leaveOut={[taskId, ...blockedBy.map((t) => t.id)]}
              busy={add.isPending}
              error={error}
              onPick={(t) => add.mutate(idFrom(taskIdSchema, t.id))}
              onClose={() => {
                setError(null)
                onAdding(false)
              }}
            />
          )}
          {error && !adding && (
            <p role="alert" className="text-ui text-stop-t">
              {error}
            </p>
          )}
        </div>
      </Field>
      {blocks.length > 0 && (
        <Field icon={lock} name="Waiting for this" top>
          {/* No remove on this side: the edge belongs to the other task, which is not open. */}
          <ul data-blocks className="flex min-w-0 flex-1 flex-col">
            {blocks.map((t) => (
              <Row key={t.id} item={t} here={projectId} />
            ))}
          </ul>
        </Field>
      )}
    </>
  )
}
