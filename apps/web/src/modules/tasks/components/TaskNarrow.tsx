import { idFrom, taskId } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { isGone } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { useCloseInspector, useListAct, useNarrowName } from '../../../shell/inspector'
import { useForgetWhenGone } from '../../../shell/search'
import { taskQuery } from '../api'
import { TaskDetailBody } from './TaskDetail'
import { useHasUnsavedNotes } from './useTaskNotes'

/** A task in the inspector: the pane's own reading and editing, in place. */
export function TaskNarrow({ id }: { id: string }) {
  const task = useQuery(taskQuery(idFrom(taskId, id)))
  const isUnsaved = useHasUnsavedNotes(idFrom(taskId, id))
  const close = useCloseInspector()
  const act = useListAct()
  useForgetWhenGone('task', id, isGone(task.error))
  useNarrowName(task.data?.title)
  // Deleted, it hands focus to the row above it in the project's tree, desk or phone, as the row it
  // was opened from goes; the first row's goes to the tree's New task.
  const deleted = () => {
    const rows = [...document.querySelectorAll<HTMLElement>('[data-handle-id]')]
    const at = rows.findIndex((r) => r.dataset.handleId === id)
    const next =
      at > 0
        ? rows[at - 1]
        : at === 0
          ? document.querySelector<HTMLElement>('[data-tree-new-task]')
          : null
    close()
    next?.focus()
  }
  // Deleted elsewhere, it stays as it was while its notes have words not yet saved.
  if (isGone(task.error) && !(task.data && isUnsaved))
    return <p className="p-4 text-ui text-muted">This task is not here any more.</p>
  if (!task.data)
    return task.isError ? <BlockFailed what="task" onRetry={() => void task.refetch()} /> : null
  return (
    <div className="flex flex-1 flex-col p-5">
      <TaskDetailBody task={task.data} onClose={close} act={act} onDeleted={deleted} />
    </div>
  )
}
