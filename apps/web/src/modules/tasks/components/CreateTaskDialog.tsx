import {
  MAX_TASK_DEPTH,
  NEW_TASK_STATUS,
  type ObjectType,
  type PersonId,
  personId,
  type ProjectId,
  type TaskId,
  idFrom,
  taskId,
  type Who,
  type WorkspaceId,
} from '@ctws/contracts'
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { FormNotices } from '../../../platform/forms/FormNotices'
import { useWrongFields } from '../../../platform/forms/useWrongFields'
import { WrongFields } from '../../../platform/forms/WrongFields'
import { useFormSave, useOpenedForm } from '../../../platform/forms/useKeptForm'
import { FormSpace } from '../../../platform/http/formSpace'
import { isElsewhere, space } from '../../../platform/http/space'
import { DAY_MEANS, DayField, TimeField } from '../../../shell/dates'
import { inboxOf, ProjectChip, projectsQuery, useEveryProject } from '../../../shell/projects'
import { createTask, patchTask, projectTasksQuery, relateTask } from '../api'
import {
  dayEndIso,
  dayPhrase,
  fromDayTimeInput,
  toDayTimeInput,
  weekdayDay,
  ymd,
} from '../../../platform/time/dates'
import { useTimeZone } from '../../../shell/auth'
import { useSayAdded } from '../hooks/useSayAdded'
import { openHref } from '../logic/crumb'
import { lostWords } from '../logic/tree/applyMove'
import { flatten } from '../logic/tree/flatten'
import { area, boxed, label } from '../../../platform/ui/formStyles'
import { PickOne } from '../../../platform/ui/inline'
import { Modal } from '../../../platform/ui/Modal'
import { DateDecisions, StatusRadios } from './TaskFields'
import { TaskPeople } from './TaskPeople'
import {
  makeIn,
  SAVED_IN_ID,
  SavedIn,
  useGoesTo,
  useSayInTeam,
  useStillIn,
  useWriteIn,
  workspaceOf,
} from '../../../shell/teams'
import { NewPerson } from './TaskPerson'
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
  parentId: under = null,
  name = null,
  stays = false,
  onMade,
  onClose,
}: {
  /** The project the dialog opens on; still changeable inside it. */
  projectId: ProjectId
  /** What each task made here is related to: the person whose page it was made from. */
  relatedTo?: { type: ObjectType; id: string; title?: string } | null
  /** The day it opens planned for, made from a day on the calendar. */
  scheduledOn?: string | null
  /** The task it opens under, from that task's Add a subtask. */
  parentId?: TaskId | null
  /** Its title, typed already. */
  name?: string | null
  /** What it is made for is of the page's workspace, and so is it. */
  stays?: boolean
  /** As each is made, though the form is gone by then. */
  onMade?: (id: string) => void
  onClose: () => void
}) {
  const composing = useComposing()
  const sayAdded = useSayAdded()
  const titleField = useRef<HTMLInputElement>(null)
  const timeZone = useTimeZone()
  const todayYmd = ymd(useNow(), timeZone)

  const theirs = relatedTo?.type === 'person' ? [idFrom(personId, relatedTo.id)] : []
  // What was typed before Esc closed it, opened from the same place.
  const form = useOpenedForm<CreateTaskForm & { people: PersonId[]; person?: Who | null } & Place>(
    `task:new:${projectId}:${relatedTo?.id ?? ''}:${plannedOn ?? ''}${under ? `:${under}` : ''}${name ? `:${name}` : ''}`,
    {
      projectId,
      parentId: under,
      title: '',
      status: NEW_TASK_STATUS,
      scheduledOn: plannedOn,
      dueAt: null,
      notes: null,
      people: theirs,
    },
    { typed: name ? { title: name } : null },
  )
  // Not the task's own: each is connected to it once it is made.
  const {
    people: held = [],
    person: heldPerson = null,
    team: heldTeam = null,
    teamProject: heldProject = null,
    ...task
  } = form.values
  const [people, setPeople] = useState(held)
  /** Whose it is to be, in a team. */
  const [picked, setPerson] = useState(heldPerson)
  /** The team chosen on the private page, and the project there; without one, its Inbox. */
  const [{ team, teamProject }, setPlace] = useState<Required<Place>>({
    team: heldTeam,
    teamProject: heldProject,
  })
  const goesTo = team ?? space.team
  const { isOut } = useGoesTo(team)
  const qc = useQueryClient()
  const writeIn = useWriteIn()
  const sayInTeam = useSayInTeam()
  // Who has left since this was begun is not asked for.
  const person = useStillIn(goesTo, picked)

  // The deadline is held as the instant the contract takes; with no time said, its day's end.
  const { register, handleSubmit, setValue, watch } = useForm<
    CreateTaskForm,
    unknown,
    CreateTaskValues
  >({
    resolver: zodResolver(createTaskForm),
    defaultValues: task,
  })
  const projects = useEveryProject(goesTo)
  const ofPage = watch('projectId')
  const project = team ? (teamProject ?? inboxOf(projects.data ?? [])?.id ?? null) : ofPage
  /** Nothing of one workspace goes with the task to another. */
  const moveTo = (next: WorkspaceId | null) => {
    setPlace({ team: next, teamProject: null })
    setValue('projectId', projectId)
    setValue('parentId', null)
    setPerson(null)
    setPeople(next === null ? theirs : [])
  }
  const parentId = watch('parentId')
  const scheduledOn = watch('scheduledOn')
  const dueAt = watch('dueAt')
  const typed = typedIn({ title: watch('title'), notes: watch('notes') })

  const badTitle = titleProblem(
    createTaskForm.safeParse(watch()).error?.issues.find((i) => i.path[0] === 'title')?.code,
  )

  const tasks = useQuery({
    ...projectTasksQuery(project ?? ofPage, project ? goesTo : null),
    enabled: project !== null,
  })

  /** The held instant's day and clock; the day says which button is pressed. */
  const [dueDay = '', dueClock = ''] = toDayTimeInput(dueAt ?? null, timeZone).split('T')
  // A day's end is what no time means, so it is shown only when it was typed.
  const [timeSaid, setTimeSaid] = useState(false)
  const dueTime = dueClock === '23:59' && !timeSaid ? '' : dueClock
  const dueOn = (day: string, time: string) =>
    setValue(
      'dueAt',
      time ? fromDayTimeInput(`${day}T${time}`, timeZone) : dayEndIso(day, timeZone),
    )
  // Words in the date field that no day was read from go when a button decides.
  const [decided, setDecided] = useState(0)
  const decide = () => setDecided((n) => n + 1)

  /** The candidate parents in tree order, none collapsed and none already at the depth limit. */
  const parents = flatten(tasks.data?.tasks ?? [], new Set()).flatMap((row) => {
    if (row.depth >= MAX_TASK_DEPTH) return []
    const task = tasks.data?.tasks.find((t) => t.id === row.id)
    return task ? [{ id: row.id, depth: row.depth, title: task.title }] : []
  })

  // `⌘↵` creates and stays.
  const staying = useRef(false)
  const saving = useFormSave(form, {
    values: {
      ...watch(),
      people,
      ...(goesTo && { person }),
      ...(team && { team, teamProject }),
    },
    dirty: typed,
    name: 'the new task',
    back: {
      draw: (close) => (
        <CreateTaskDialog
          projectId={projectId}
          relatedTo={relatedTo}
          scheduledOn={plannedOn}
          parentId={under}
          name={name}
          stays={stays}
          {...(onMade ? { onMade } : {})}
          onClose={close}
        />
      ),
    },
    write: async ({ values: { people, person, team = null, teamProject, ...values }, make }) => {
      const how = workspaceOf(team)
      const inTeam =
        team &&
        (teamProject ??
          inboxOf(await writeIn(() => qc.ensureQueryData(projectsQuery(team))))?.id ??
          null)
      const body = createTaskForm.parse({
        ...values,
        ...(team && { projectId: inTeam }),
        ...((team ?? space.team) && { assigneeId: person?.id ?? null }),
      })
      const before = tasks.data?.tasks ?? []
      const made = await writeIn(() =>
        makeIn(team, make)(
          'task',
          (id) => createTask({ ...body, id: idFrom(taskId, id) }, how),
          (there) => {
            const { id: _, repeat: __, parentId = null, assigneeId, ...said } = body
            return patchTask(
              there.id,
              { ...said, parentId, ...(assigneeId !== undefined && { assigneeId }) },
              how,
            )
          },
        ),
      )
      if (isElsewhere(team)) {
        const { parentId: over = null, status = NEW_TASK_STATUS } = body
        // Nothing here is connected to it: that is of the private workspace.
        return sayInTeam(team, openHref(body.projectId, made.id), lostWords(before, over, status))
      }
      if (relatedTo && relatedTo.type !== 'person') await relateTask(made.id, relatedTo)
      for (const id of people) await relateTask(made.id, { type: 'person', id })
      const { projectId: into, parentId: over = null, status = NEW_TASK_STATUS } = body
      sayAdded(
        { id: made.id, projectId: into, parentId: over, status },
        before,
        over === null
          ? undefined
          : `Added under “${before.find((t) => t.id === over)?.title ?? 'its task'}”`,
      )
      onMade?.(made.id)
    },
    meta: {
      changes: [
        'task',
        ...(relatedTo ? [relatedTo.type] : []),
        ...(people.length > 0 ? ['person' as const] : []),
      ],
      awaits: [projectTasksQuery(project ?? ofPage, goesTo).queryKey],
    },
    saved: () => {
      if (!staying.current) return onClose()
      setValue('title', '')
      // The next one is the person's own again, unless they say so.
      if (team) moveTo(null)
      saving.startOver()
      titleField.current?.focus()
    },
  })

  const formBox = useRef<HTMLFormElement>(null)
  // A day or a time that was not read is not silently left out: it is refused as a missing title is.
  const { asked, said, refuse } = useWrongFields(formBox, [
    ...(isOut ? [{ label: 'Goes to', at: SAVED_IN_ID }] : []),
    ...(badTitle ? [{ label: 'Title', at: TITLE_ID }] : []),
  ])
  const submit = (stay: boolean) =>
    handleSubmit(
      () => {
        if (saving.busy || refuse()) return
        staying.current = stay
        saving.send()
      },
      () => void refuse(),
    )

  // The dialog needs its own ref too, for `initialFocus` and for ⌘↵; both get the element.
  const { ref: registerTitle, ...titleRest } = register('title')

  const problem = asked ? badTitle : null

  return (
    <FormSpace.Provider value={team}>
      <Modal
        title="New task"
        onClose={onClose}
        unsaved={saving.unsaved}
        initialFocus={titleField}
        // The footer already carries Cancel.
        dismissLabel={null}
      >
        <form
          ref={formBox}
          onSubmit={(e) => {
            e.preventDefault()
            void submit(false)()
          }}
          {...composing.bind}
          // The refusal grows the form as the date field is left, so a press on Create can lose its
          // click: a day or time not read is refused from the press.
          onMouseDown={(e) => {
            if (!(e.target as Element).closest('[type=submit]')) return
            setTimeout(() => {
              if (formBox.current?.querySelector('[data-reads][aria-invalid]')) refuse()
            })
          }}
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
          <WrongFields fields={said} not="created" />
          {/* The project's name sits beside its chip, so the colour is never the only signal. */}
          <div>
            {/* Not a native `<select>`: the OS draws that popup and ignores this palette. */}
            <SavedIn value={team} onChange={under || stays ? undefined : moveTo}>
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
                {...(team && { placeholder: 'Inbox' })}
                onPick={(id) => {
                  if (team) setPlace({ team, teamProject: id })
                  else setValue('projectId', id)
                  // A parent belongs to a project; keeping the old one would send a foreign id.
                  setValue('parentId', null)
                }}
              />
            </SavedIn>
            {team && relatedTo && (
              <p className="mt-1 text-meta text-muted">
                Not connected to {relatedTo.title ?? 'what you made it from'}, which is private.
              </p>
            )}
            <span aria-hidden="true" className={`${label} mt-2`}>
              Title
            </span>
            <input
              {...titleRest}
              ref={(el) => {
                registerTitle(el)
                titleField.current = el
              }}
              id={TITLE_ID}
              aria-label="Title"
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? `${TITLE_ID}-why` : undefined}
              className="mt-1.5 w-full rounded-control bg-transparent py-0.5 text-subject text-ink max-lg:mt-1 max-lg:h-11 max-lg:border max-lg:border-line-strong max-lg:bg-panel max-lg:px-2.5 max-lg:text-ui"
            />
            {problem && (
              <p id={`${TITLE_ID}-why`} role="alert" className="mt-1 text-meta text-stop-t">
                {problem}
              </p>
            )}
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

          {goesTo && <NewPerson value={person} onPick={setPerson} />}

          <StatusRadios
            id="create"
            field={register('status')}
            current={watch('status') ?? NEW_TASK_STATUS}
            onPick={(s) => setValue('status', s)}
          />

          {/* Each button shows a pressed state, since nothing is sent yet. */}
          <DateDecisions
            kind="plan"
            today={todayYmd}
            pressed={(day) => scheduledOn === day}
            onDay={(day) => setValue('scheduledOn', day)}
            onClear={() => setValue('scheduledOn', null)}
            exact={
              <DayField
                label="Planned"
                toward="coming"
                means={DAY_MEANS.planned}
                value={scheduledOn ?? null}
                onChange={(day) => setValue('scheduledOn', day)}
                today={todayYmd}
                className="mt-1.5 max-w-60"
              />
            }
            echo={scheduledOn ? dayPhrase(scheduledOn, todayYmd) : null}
          />
          <DateDecisions
            kind="due"
            today={todayYmd}
            pressed={(day) => dueDay === day}
            onDay={(day) => {
              decide()
              dueOn(day, dueTime)
            }}
            onClear={() => {
              decide()
              setTimeSaid(false)
              setValue('dueAt', null)
            }}
            exact={
              <div className="mt-1.5 flex flex-wrap items-start gap-1.5">
                <DayField
                  key={decided}
                  label="Due, day"
                  toward="coming"
                  means={DAY_MEANS.due}
                  value={dueDay || null}
                  onChange={(day) => {
                    if (day) return dueOn(day, dueTime)
                    setTimeSaid(false)
                    setValue('dueAt', null)
                  }}
                  today={todayYmd}
                  clearable={false}
                  className="max-w-60 min-w-0 flex-1"
                />
                <TimeField
                  label="Due, time"
                  disabled={!dueDay}
                  value={dueTime}
                  onChange={(time) => {
                    setTimeSaid(time !== '')
                    dueOn(dueDay, time)
                  }}
                  className={`${boxed} w-22 shrink-0 disabled:text-muted disabled:opacity-60 max-lg:w-28`}
                />
              </div>
            }
            echo={
              dueDay === ''
                ? null
                : `${weekdayDay(dueDay, todayYmd)}${dueTime ? ` ${dueTime}` : ''}`
            }
          />

          {!goesTo && <TaskPeople value={people} onChange={setPeople} />}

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
                <kbd className="rounded-small border border-line-strong px-1.5 text-meta">
                  Ctrl↵
                </kbd>{' '}
                Create and add another
              </p>
            }
          />
        </form>
      </Modal>
    </FormSpace.Provider>
  )
}

/** Where it goes, when that is not the workspace of the page. */
type Place = { team?: WorkspaceId | null; teamProject?: ProjectId | null }

const TITLE_ID = 'create-title'

const typedIn = (values: { title?: string | undefined; notes?: string | null | undefined }) =>
  (values.title ?? '').trim() !== '' || (values.notes ?? '').trim() !== ''
