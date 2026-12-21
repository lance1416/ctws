import type { TaskResponse, UpdateTaskBody } from '@ctws/contracts'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { useLeaving } from '../../../platform/http/leaving'
import { fromDayTimeInput, toDayTimeInput } from '../../../platform/time/dates'
import { useTimeZone } from '../../../shell/auth'
import { patchTask, taskKeys } from '../api'
import { forgetDraft, keepDraft, keptDraft } from '../../../platform/ui/drafts'
import {
  detailTaskForm,
  PATCH_KEYS,
  type DetailTaskForm,
  type DetailTaskValues,
} from '../logic/taskForm'

/** What a write from the pane waits to see refetched: any edit can move a task between lists. */
export const WRITE_AWAITS = [taskKeys.all]

/**
 * The pane's edit form. Defaults are read when editing starts (`start`), not on every render, so a
 * background refetch cannot make an untouched form look edited. The deadline is cut to the field's
 * minute, so seconds are no edit.
 */
export function useTaskDetailForm(task: TaskResponse) {
  const timeZone = useTimeZone()
  // What Esc left the edit with, for when Edit is pressed again.
  const draft = `task:edit:${task.id}`
  // The notes as stored, mentions and all: the editor writes them so.
  const defaults = (): DetailTaskForm => {
    return {
      projectId: task.projectId,
      parentId: task.parentId,
      title: task.title,
      notes: task.notes,
      status: task.status,
      scheduledOn: task.scheduledOn,
      dueAt: fromDayTimeInput(toDayTimeInput(task.dueAt, timeZone), timeZone),
      stageId: task.stageId,
    }
  }
  const form = useForm<DetailTaskForm, unknown, DetailTaskValues>({
    resolver: zodResolver(detailTaskForm),
    defaultValues: defaults(),
  })
  // Read at render, which is what subscribes the form to them.
  const { dirtyFields, isDirty } = form.formState

  const save = useMutation({
    mutationFn: async ({ values, changed }: { values: DetailTaskValues; changed: Set<string> }) => {
      // Only what the person touched, and the library is what knows it: comparing against the
      // live `task` would send a stale value back over a background refetch.
      const patch: UpdateTaskBody = {}
      for (const key of PATCH_KEYS) {
        if (changed.has(key)) Object.assign(patch, { [key]: values[key] })
      }
      // Crossing projects is a move, which carries the subtree along; the old parent is not in
      // the new project. It goes in the same PATCH, so a refused move changes nothing else.
      // A stage is its project's, so it does not come along.
      if (changed.has('projectId') || changed.has('parentId'))
        Object.assign(patch, {
          projectId: values.projectId,
          parentId: values.parentId ?? null,
          ...(values.projectId === task.projectId ? {} : { stageId: null }),
        })
      if (Object.keys(patch).length > 0) await patchTask(task.id, patch)
    },
    meta: { changes: ['task'], awaits: WRITE_AWAITS, ownsError: true },
  })

  /** Saves what changed; `onSaved` runs once the server has it and the form is clean again. */
  const submit = (onSaved: () => void) =>
    form.handleSubmit((values) => {
      save.mutate(
        { values, changed: new Set(Object.keys(dirtyFields)) },
        {
          onSuccess: () => {
            forgetDraft(draft)
            // `getValues()`, the input shape: resetting to the resolver's output (an ISO `dueAt`)
            // would leave those fields dirty and the leave guard blocking a cleanly saved pane.
            form.reset(form.getValues())
            onSaved()
          },
        },
      )
    })

  /**
   * Takes the task as it is now: the pane may have changed it since it opened (the status). What
   * an Esc kept is put back over it, the fields that were changed and only those.
   */
  const start = () => {
    form.reset(defaults())
    const kept = keptDraft<Kept>(draft)
    for (const key of kept?.changed ?? [])
      form.setValue(key, kept!.values[key] as never, { shouldDirty: true })
  }
  /** Esc: what was typed stays for the next Edit. */
  const keep = () =>
    keepDraft(
      draft,
      isDirty
        ? {
            values: form.getValues(),
            changed: Object.keys(dirtyFields) as (keyof DetailTaskForm)[],
          }
        : null,
    )
  // Nothing asks before a reload, which lets go of the form: kept as Esc keeps it.
  useLeaving(() => {
    if (isDirty) keep()
  })
  /** Cancel, answered Discard: it is let go. */
  const discard = () => forgetDraft(draft)

  return { form, isDirty, save, submit, start, keep, discard }
}

type Kept = { values: DetailTaskForm; changed: (keyof DetailTaskForm)[] }
