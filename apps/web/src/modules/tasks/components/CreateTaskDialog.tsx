import {
  MAX_TASK_DEPTH,
  NEW_TASK_STATUS,
  type ObjectType,
  type ProjectId,
  type TaskId,
  idFrom,
  taskId,
} from '@ctws/contracts'
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import { useForm } from 'react-hook-form'
import { FormNotices } from '../../../platform/forms/FormNotices'
import { useFormSave, useOpenedForm } from '../../../platform/forms/useKeptForm'
import { DayField } from '../../../shell/dates'
import { ProjectChip, useEveryProject } from '../../../shell/projects'
import { createTask, patchTask, projectTasksQuery, relateTask } from '../api'
import { dayEndIso, dayPhrase, ymd } from '../../../platform/time/dates'
import { useTimeZone } from '../../../shell/auth'
import { flatten } from '../logic/tree/flatten'
import { area, label } from '../../../platform/ui/formStyles'
import { PickOne } from '../../../platform/ui/inline'
import { Modal } from '../../../platform/ui/Modal'
import { DateDecisions, StatusRadios } from './TaskFields'
import { useComposing } from '../../../platform/keyboard/composition'
import {
  createTaskForm,
  titleProblem,
  type CreateTaskForm,
  type CreateTaskValues,
} from '../logic/taskForm'
import { DialogFooter } from '../../../platform/ui/DialogFooter'
import { useNow } from '../../../platform/time/useNow'

/**
 * A task created with its details in one request. `⌘↵` creates and stays: the title clears and
 * takes focus, and everything else is kept for the next task.
 */
export function CreateTaskDialog({
  projectId,
  relatedTo = null,
  scheduledOn: plannedOn = null,
  onClose,
}: {
  /** The project the dialog opens on; still changeable inside it. */
  projectId: ProjectId
  /** What each task made here is related to: the person whose page it was made from. */
  relatedTo?: { type: ObjectType; id: string } | null
  /** The day it opens planned for, made from a day on the calendar. */
  scheduledOn?: string | null
  onClose: () => void
}) {
  const composing = useComposing()
  const titleField = useRef<HTMLInputElement>(null)
  const timeZone = useTimeZone()
  const todayYmd = ymd(useNow(), timeZone)

  // What was typed before Esc closed it, opened from the same place.
  const form = useOpenedForm<CreateTaskForm>(
    `task:new:${projectId}:${relatedTo?.id ?? ''}:${plannedOn ?? ''}`,
    {
      projectId,
      parentId: null,
      title: '',
      status: NEW_TASK_STATUS,
      scheduledOn: plannedOn,
      dueAt: null,
      notes: null,
    },
  )

  // The deadline is picked as a named day and held as the end of that day, the instant the
  // contract takes.
  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<CreateTaskForm, unknown, CreateTaskValues>({
    resolver: zodResolver(createTaskForm),
    defaultValues: form.values,
  })
  const project = watch('projectId')
  const parentId = watch('parentId')
  const scheduledOn = watch('scheduledOn')
  const dueAt = watch('dueAt')
  const typed = typedIn({ title: watch('title'), notes: watch('notes') })

  const projects = useEveryProject()
  const tasks = useQuery(projectTasksQuery(project))

  /** Which named day the held instant is, so the buttons can say which one is pressed. */
  const dueDay = dueAt ? ymd(new Date(dueAt), timeZone) : ''

  /** The candidate parents in tree order, none collapsed and none already at the depth limit. */
  const parents = flatten(tasks.data?.tasks ?? [], new Set()).flatMap((row) => {
    if (row.depth >= MAX_TASK_DEPTH) return []
    const task = tasks.data?.tasks.find((t) => t.id === row.id)
    return task ? [{ id: row.id, depth: row.depth, title: task.title }] : []
  })

  // `⌘↵` creates and stays.
  const staying = useRef(false)
  const saving = useFormSave(form, {
    values: watch(),
    dirty: typed,
    name: 'the new task',
    back: {
      draw: (close) => (
        <CreateTaskDialog
          projectId={projectId}
          relatedTo={relatedTo}
          scheduledOn={plannedOn}
          onClose={close}
        />
      ),
    },
    write: async ({ values, make }) => {
      const body = createTaskForm.parse(values)
      const made = await make(
        'task',
        (id) => createTask({ ...body, id: idFrom(taskId, id) }),
        (there) => {
          const { id: _, repeat: __, parentId = null, ...said } = body
          return patchTask(there.id, { ...said, parentId })
        },
      )
      if (relatedTo) await relateTask(made.id, relatedTo)
    },
    meta: {
      changes: relatedTo ? ['task', relatedTo.type] : ['task'],
      awaits: [projectTasksQuery(project).queryKey],
    },
    saved: () => {
      if (!staying.current) return onClose()
      setValue('title', '')
      saving.startOver()
      titleField.current?.focus()
    },
  })

  /** `handleSubmit` refuses an invalid form on both routes. */
  const submit = (stay: boolean) =>
    handleSubmit(() => {
      if (saving.busy) return
      staying.current = stay
      saving.send()
    })

  // The dialog needs its own ref too, for `initialFocus` and for ⌘↵; both get the element.
  const { ref: registerTitle, ...titleRest } = register('title')

  const problem = titleProblem(errors.title?.type as string | undefined)

  return (
    <Modal
      title="New task"
      onClose={onClose}
      unsaved={saving.unsaved}
      initialFocus={titleField}
      // The footer already carries Cancel.
      dismissLabel={null}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit(false)()
        }}
        {...composing.bind}
        onKeyDown={(e) => {
          // isComposing: Enter confirms an IME candidate, it must not submit half a word.
          if (e.key !== 'Enter' || composing.composingNow(e)) return
          if (!e.metaKey && !e.ctrlKey) return
          // Caught on the form so it also works from the notes, where a plain Enter is a newline.
          e.preventDefault()
          void submit(true)()
        }}
        className="flex flex-col gap-5 px-5 py-4"
      >
        {/* The project's name sits beside its chip, so the colour is never the only signal. */}
        <div>
          {/* Not a native `<select>`: the OS draws that popup and ignores this palette. */}
          <PickOne
            label="Projects"
            value={project}
            choices={(projects.data ?? [])
              // Live projects, and the archived one the dialog was opened on.
              .filter((p) => !p.archivedAt || p.id === projectId)
              .map((p) => ({
                value: p.id,
                label: p.name,
                mark: <ProjectChip projectId={p.id} />,
              }))}
            onPick={(id) => {
              setValue('projectId', id)
              // A parent belongs to a project; keeping the old one would send a foreign id.
              setValue('parentId', null)
            }}
          />
          {/* On a phone a field like the others, named above it. */}
          <span aria-hidden="true" className={`${label} mt-2 lg:hidden`}>
            Title
          </span>
          <input
            {...titleRest}
            ref={(el) => {
              registerTitle(el)
              titleField.current = el
            }}
            aria-label="Title"
            aria-invalid={errors.title ? true : undefined}
            className="mt-0.5 w-full rounded-control bg-transparent py-0.5 text-subject text-ink max-lg:mt-1 max-lg:h-11 max-lg:border max-lg:border-line-strong max-lg:bg-panel max-lg:px-2.5 max-lg:text-ui"
          />
        </div>

        <div>
          <span className={label}>Put it under</span>
          <div className="mt-1.5">
            <PickOne<TaskId | null>
              label="Put it under"
              value={parentId ?? null}
              /* Indented with figure spaces: a picker row renders text only. */
              choices={[
                { value: null, label: 'Top level' },
                ...parents.map((p) => ({
                  value: p.id,
                  label: `${' '.repeat((p.depth - 1) * 2)}${p.title}`,
                })),
              ]}
              onPick={(v) => setValue('parentId', v)}
            />
          </div>
        </div>

        <StatusRadios
          id="create"
          field={register('status')}
          current={watch('status') ?? NEW_TASK_STATUS}
          onPick={(s) => setValue('status', s)}
        />

        {/* Named days only. Each button shows a pressed state, since nothing is sent yet. */}
        <DateDecisions
          kind="due"
          today={todayYmd}
          pressed={(day) => dueDay === day}
          onDay={(day) => setValue('dueAt', dayEndIso(day, timeZone))}
          onClear={() => setValue('dueAt', null)}
          echo={dueDay === '' ? null : `${dayPhrase(dueDay, todayYmd)} 23:59`}
        />
        <DateDecisions
          kind="plan"
          today={todayYmd}
          pressed={(day) => scheduledOn === day}
          onDay={(day) => setValue('scheduledOn', day)}
          onClear={() => setValue('scheduledOn', null)}
          exact={
            <DayField
              label="Plan"
              value={scheduledOn ?? null}
              onChange={(day) => setValue('scheduledOn', day)}
              today={todayYmd}
              className="mt-1.5 max-w-60"
            />
          }
          echo={scheduledOn ? dayPhrase(scheduledOn, todayYmd) : null}
        />

        {/* `htmlFor`, not a wrapping label: React writes a textarea's value into its text, which
            a wrapping label would add to its name. */}
        <div>
          <label htmlFor="create-notes" className={label}>
            Notes
          </label>
          <textarea
            id="create-notes"
            // Empty is null, not the '' the contract rejects; the first render hands this a
            // non-string.
            {...register('notes', {
              setValueAs: (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : null),
            })}
            rows={3}
            className={`${area} mt-1.5 max-w-reading`}
          />
        </div>

        {problem && (
          <p role="alert" className="text-ui text-stop-t">
            {problem}
          </p>
        )}
        <FormNotices form={saving} />

        <DialogFooter
          title="New task"
          submit="Create"
          onCancel={() => {
            saving.forget()
            onClose()
          }}
          hint={
            // Both chords: one guessed from the user agent could teach the wrong key.
            <p className="text-meta text-muted">
              <kbd className="rounded-small border border-line-strong px-1.5 text-meta">⌘↵</kbd> /{' '}
              <kbd className="rounded-small border border-line-strong px-1.5 text-meta">Ctrl↵</kbd>{' '}
              Create and add another
            </p>
          }
        />
      </form>
    </Modal>
  )
}

const typedIn = (values: { title?: string | undefined; notes?: string | null | undefined }) =>
  (values.title ?? '').trim() !== '' || (values.notes ?? '').trim() !== ''
