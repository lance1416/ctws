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
import { type ReactNode, useState } from 'react'
import { ApiError } from '../../../platform/http/api'
import { CloseIcon, LockIcon } from '../../../platform/ui/icons'
import { useRefresh } from '../../../shell/registry'
import { useUndo } from '../../../platform/ui/undo'
import { PickThing } from '../../../shell/search'
import { addDependency, dependenciesQuery, removeDependency } from '../api'
import { Field, FIELD_ADD } from './InspectorField'
import { ThingName } from '../../../shell/inspector'

// Both directions, finished blockers too, the only place to remove such an edge. Adding goes
// through search: a dependency can reach any task in any project.

type Blocker = Pick<DependencyRef, 'id' | 'title'>

/** Another task in a field of this one's: its name, which opens it. `item`, not `ref`, which React keeps. */
export function OtherTask({
  item: task,
  here,
  mark,
  onRemove,
}: {
  item: Pick<DependencyRef, 'id' | 'title' | 'projectId' | 'projectName' | 'done'>
  /** The project the open task is in. */
  here: string
  /** Its status, before its name. */
  mark?: ReactNode
  onRemove?: (() => void) | undefined
}) {
  return (
    <li className="flex min-h-8 min-w-0 items-center gap-2 text-ui max-lg:min-h-11">
      {mark}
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
  const say = useUndo()
  const refresh = useRefresh()
  /** An Undo's write, and the lists read again after it. */
  const again = async (write: () => Promise<unknown>) => {
    await write()
    await refresh(['task'], awaits)
  }
  const add = useMutation({
    mutationFn: ({ id }: Blocker) => addDependency(taskId, id),
    meta: { changes: ['task'], awaits, ownsError: true },
    onSuccess: (_, { id, title: of }) => {
      onAdding(false)
      setError(null)
      say.offer({
        said: `Waiting on “${of}”`,
        undo: () => again(() => removeDependency(taskId, id)),
      })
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
    mutationFn: ({ id }: Blocker) => removeDependency(taskId, id),
    meta: { changes: ['task'], awaits, ownsError: true },
    onSuccess: (_, { id, title: of }) => {
      setError(null)
      say.offer({
        said: `No longer waiting on “${of}”`,
        undo: () => again(() => addDependency(taskId, id)),
      })
    },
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
                <OtherTask key={t.id} item={t} here={projectId} onRemove={() => drop.mutate(t)} />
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
            className={FIELD_ADD}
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
              onPick={(t) => add.mutate({ id: idFrom(taskIdSchema, t.id), title: t.title })}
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
              <OtherTask key={t.id} item={t} here={projectId} />
            ))}
          </ul>
        </Field>
      )}
    </>
  )
}
