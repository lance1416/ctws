import {
  idFrom,
  projectColors,
  projectId,
  type ProjectColor,
  type ProjectResponse,
} from '@ctws/contracts'
import { PhoneFormBar } from '../../platform/ui/PhoneFormBar'
import { initialsOf, leastUsedColor } from '@ctws/core'
import { useRef, useId, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { FormNotices } from '../../platform/forms/FormNotices'
import { useWrongFields } from '../../platform/forms/useWrongFields'
import { WrongFields } from '../../platform/forms/WrongFields'
import { changesOf, type FormSpec } from '../../platform/forms/kept'
import { orGone } from '../../platform/forms/saves'
import {
  type FormSaving,
  type OpenedForm,
  useFormGuard,
  useFormSave,
  useOpenedForm,
} from '../../platform/forms/useKeptForm'
import { keyLabel } from '../../platform/keyboard/keys'
import { BlockFailed } from '../../platform/ui/Block'
import { BUTTON, KEY_ON_INK } from '../../platform/ui/buttonStyles'
import { DangerZone } from '../../platform/ui/DangerZone'
import { boxed, field, label } from '../../platform/ui/formStyles'
import { DoneIcon, KIND_ICON } from '../../platform/ui/icons'
import type { Crumbs } from '../layout/page'
import { createProject, projectKeys, readProject, updateProject, useEveryProject } from './api'
import { DeleteProject } from './DeleteProject'
import { squareClass } from './projectColor'
import { ProjectSquare } from './ProjectSquare'
import { viewOf } from './viewOf'

const ProjectIcon = KIND_ICON.project

/**
 * What the form holds: the initials are the name's until they are typed over, and a new
 * project's colour is the one the server would choose until one is picked (`null`).
 */
type Draft = { name: string; color: ProjectColor | null; initials: string; own: boolean }

const shownInitials = (d: Draft) => (d.own ? d.initials : initialsOf(d.name.trim() || ' ').trim())

const draftOf = (p: ProjectResponse): Draft => ({
  name: p.name,
  color: p.color,
  initials: p.initials,
  own: true,
})

/** What the form says, as Create or Save sends it. */
const bodyOf = (d: Draft) => {
  const name = d.name.trim()
  return {
    name,
    ...(d.color ? { color: d.color } : {}),
    initials: shownInitials(d) || initialsOf(name),
  }
}

const colorName = (color: ProjectColor) => color.charAt(0).toUpperCase() + color.slice(1)

const FIELD_ID = { name: 'project-name', color: 'project-color', initials: 'project-initials' }
const SPEC: FormSpec<Draft> = {
  fields: [
    { label: 'Name', keys: ['name'], says: (d) => d.name, at: FIELD_ID.name },
    {
      label: 'Colour',
      keys: ['color'],
      says: (d) => (d.color ? colorName(d.color) : ''),
      at: FIELD_ID.color,
    },
    { label: 'Initials', keys: ['initials', 'own'], says: shownInitials, at: FIELD_ID.initials },
  ],
}
const META = { changes: ['project'], awaits: [projectKeys.all] } as const

export const useNewProjectCrumbs = (): Crumbs => [
  { label: 'Projects', to: '/projects' },
  { label: 'New project' },
]

/** A new project: a colour nobody has yet, the initials from the name as it is typed. */
export function NewProject() {
  const navigate = useNavigate()
  const every = useEveryProject()
  const form = useOpenedForm<Draft>(
    'project:new',
    { name: '', color: null, initials: '', own: false },
    { spec: SPEC },
  )
  const [draft, setDraft] = useState(form.values)
  const saving = useFormSave(form, {
    values: draft,
    spec: SPEC,
    name: 'the new project',
    write: ({ values, make }) =>
      make(
        'project',
        (id) => createProject({ id: idFrom(projectId, id), ...bodyOf(values) }),
        (made) => updateProject(made.id, bodyOf(values)),
      ),
    meta: META,
    saved: (made) => navigate(`/projects/${made.id}`),
  })
  return (
    <ProjectForm
      title="New project"
      draft={draft}
      setDraft={setDraft}
      saving={saving}
      // Counted over every project, archived ones and the inbox too, as the server counts them.
      chosen={leastUsedColor(every.data?.map((p) => p.color) ?? [])}
      submit="Create project"
      cancelTo="/projects"
    />
  )
}

/** The project the address names, live or archived. */
function useEditedProject() {
  const { id } = useParams()
  const every = useEveryProject()
  const project = id ? every.data?.find((p) => p.id === idFrom(projectId, id)) : undefined
  return { project, gone: every.isSuccess && !project, unread: every.unread, retry: every.retry }
}

/** The thing open is the project being edited. */
export function useEditProjectCrumbs(): Crumbs {
  const { project } = useEditedProject()
  return project ? [{ label: 'Projects', to: '/projects' }, { label: project.name }] : []
}

/**
 * A project's name, colour and initials, and delete at the foot. Changed here, they
 * change everywhere; renaming leaves the initials as they are.
 */
export function EditProject() {
  const { project, gone, unread, retry } = useEditedProject()
  if (gone) return <p className="text-ui text-muted">This project is not here any more.</p>
  if (project) return <EditOpen key={project.id} project={project} />
  return unread ? <BlockFailed what="project" onRetry={retry} /> : null
}

function EditOpen({ project }: { project: ProjectResponse }) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const back = `/projects/${project.id}${viewOf(params)}`
  const form: OpenedForm<Draft> = useOpenedForm(`project:edit:${project.id}`, draftOf(project), {
    spec: SPEC,
  })
  const [draft, setDraft] = useState(form.values)
  const saving = useFormSave(form, {
    values: draft,
    set: (part) => setDraft((was) => ({ ...was, ...part })),
    spec: SPEC,
    name: project.name,
    read: async () => {
      const now = await orGone(readProject(project.id))
      return now && draftOf(now)
    },
    write: async ({ values, opened }) => {
      const changes = changesOf(bodyOf(values), bodyOf(opened))
      if (changes) await updateProject(project.id, changes)
    },
    meta: META,
    saved: () => navigate(back),
  })
  return (
    <ProjectForm
      title="Edit project"
      draft={draft}
      setDraft={setDraft}
      saving={saving}
      chosen={project.color}
      submit="Save"
      cancelTo={back}
    >
      <DangerZone>
        <DeleteProject id={project.id} />
      </DangerZone>
    </ProjectForm>
  )
}

/**
 * The form both pages share, laid out as a person's form is.
 */
function ProjectForm({
  title,
  draft,
  setDraft,
  saving,
  chosen,
  submit,
  cancelTo,
  children,
}: {
  title: string
  draft: Draft
  setDraft: (next: Draft) => void
  saving: FormSaving
  /** The colour it has while none is picked. */
  chosen: ProjectColor
  submit: string
  cancelTo: string
  children?: ReactNode
}) {
  const guard = useFormGuard(saving)
  const { busy } = saving
  const ids = useId()
  const initials = shownInitials(draft)
  const color = draft.color ?? chosen

  const formBox = useRef<HTMLFormElement>(null)
  const nameless = draft.name.trim() === ''
  const { asked, said, refuse } = useWrongFields(
    formBox,
    nameless ? [{ label: 'Name', at: FIELD_ID.name }] : [],
  )
  const unnamed = asked && nameless
  const send = () => {
    if (!refuse()) saving.send()
  }

  return (
    <form
      ref={formBox}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy) send()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing) return
        e.preventDefault()
        if (!busy) e.currentTarget.requestSubmit()
      }}
      className="flex min-h-full shrink-0 flex-col gap-4"
    >
      <PhoneFormBar title={title} submit={submit} disabled={busy} cancelTo={cancelTo} />
      <div data-form-head className="flex flex-wrap items-center gap-3">
        <ProjectSquare
          project={{
            name: draft.name,
            color,
            initials: initials || '?',
            isInbox: false,
          }}
          size={34}
        />
        <h1 tabIndex={-1} className="min-w-0 flex-1 text-title focus:outline-none">
          {title}
        </h1>
        <Link to={cancelTo} className={`${BUTTON.quiet} max-lg:hidden`}>
          Cancel
        </Link>
        <button type="submit" disabled={busy} className={`${BUTTON.primary} max-lg:hidden`}>
          <DoneIcon size={16} aria-hidden="true" />
          {submit}
          <kbd className={KEY_ON_INK}>{keyLabel('Ctrl Enter')}</kbd>
        </button>
      </div>
      <FormNotices form={saving} guard={guard} />
      <WrongFields fields={said} not={submit === 'Save' ? 'saved' : 'created'} />

      <section
        aria-labelledby={`${ids}-head`}
        className="flex max-w-[34rem] flex-col rounded-container border border-line bg-panel"
      >
        <h2
          id={`${ids}-head`}
          className="flex h-10 items-center gap-2 border-b border-line px-3 text-ui font-medium text-ink"
        >
          <ProjectIcon size={16} aria-hidden="true" className="text-muted" />
          Project
        </h2>
        <div className="flex flex-col gap-4 p-3">
          <div className="flex flex-col gap-1">
            <label htmlFor={FIELD_ID.name} className={label}>
              Name
            </label>
            <input
              id={FIELD_ID.name}
              autoFocus
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              aria-invalid={unnamed || undefined}
              aria-describedby={unnamed ? `${ids}-unnamed` : undefined}
              className={field}
            />
            {unnamed && (
              <p id={`${ids}-unnamed`} className="text-meta text-stop-t">
                Give the project a name.
              </p>
            )}
          </div>

          <fieldset id={FIELD_ID.color} className="flex flex-col gap-1.5">
            <legend className={`${label} mb-1.5`}>Colour</legend>
            <div className="flex flex-wrap gap-2">
              {projectColors.map((c) => (
                <Swatch
                  key={c}
                  color={c}
                  name={`${ids}-color`}
                  checked={c === color}
                  onPick={() => setDraft({ ...draft, color: c })}
                />
              ))}
            </div>
          </fieldset>

          <div className="flex flex-col gap-1">
            <label htmlFor={FIELD_ID.initials} className={label}>
              Initials
            </label>
            <div className="flex items-center gap-3">
              <input
                id={FIELD_ID.initials}
                value={initials}
                maxLength={2}
                // Cleared, they are the name's again.
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    initials: e.target.value,
                    own: e.target.value.trim() !== '',
                  })
                }
                aria-describedby={`${ids}-initials-from`}
                className={`${boxed} w-16 font-medium uppercase`}
              />
              <span id={`${ids}-initials-from`} className="text-meta text-muted">
                {draft.own ? 'One or two characters' : 'From the name'}
              </span>
            </div>
          </div>
        </div>
      </section>
      {children}
    </form>
  )
}

/** One of the eight colours as a radio, named in words so the swatch is not the only sign. */
function Swatch({
  color,
  name,
  checked,
  onPick,
}: {
  color: ProjectColor
  name: string
  checked: boolean
  onPick: () => void
}) {
  const word = colorName(color)
  return (
    <label
      title={word}
      className={`relative grid size-7 cursor-pointer place-items-center rounded-control text-on-project max-lg:tap ${squareClass(color)} has-[:checked]:outline-2 has-[:checked]:outline-offset-2 has-[:checked]:outline-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-task`}
    >
      <input
        type="radio"
        name={name}
        value={color}
        checked={checked}
        onChange={onPick}
        className="sr-only"
      />
      <span className="sr-only">{word}</span>
      {checked && <DoneIcon size={14} aria-hidden="true" />}
    </label>
  )
}
