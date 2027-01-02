import { idFrom, projectId, type ProjectColor, type WorkspaceId } from '@ctws/contracts'
import { PhoneFormBar } from '../../platform/ui/PhoneFormBar'
import { initialsOf, leastUsedColor } from '@ctws/core'
import { useRef, useId, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { FormNotices } from '../../platform/forms/FormNotices'
import { useWrongFields } from '../../platform/forms/useWrongFields'
import { WrongFields } from '../../platform/forms/WrongFields'
import type { FormSpec } from '../../platform/forms/kept'
import {
  type FormSaving,
  useFormGuard,
  useFormSave,
  useOpenedForm,
} from '../../platform/forms/useKeptForm'
import { isElsewhere } from '../../platform/http/space'
import { useOutOfTeam } from '../../platform/http/outOfTeam'
import { keyLabel } from '../../platform/keyboard/keys'
import { BUTTON, KEY_ON_INK } from '../../platform/ui/buttonStyles'
import { boxed, field, label } from '../../platform/ui/formStyles'
import { KIND_ICON } from '../../platform/ui/icons'
import type { Crumbs } from '../layout/page'
import {
  makeIn,
  SAVED_IN_ID,
  SavedIn,
  useGoesTo,
  useSayInTeam,
  useWriteIn,
  workspaceOf,
} from '../teams/SavedIn'
import { createProject, projectKeys, updateProject, useEveryProject } from './api'
import { ColourSwatches, colorName } from './ColourSwatches'
import { ProjectSquare } from './ProjectSquare'

const ProjectIcon = KIND_ICON.project

/**
 * What the form holds: the initials are the name's until they are typed over, and a new
 * project's colour is the one the server would choose until one is picked (`null`).
 */
type Draft = {
  name: string
  color: ProjectColor | null
  initials: string
  own: boolean
  /** The team it goes to, where that is not the workspace of the page. */
  team?: WorkspaceId | null
}

const shownInitials = (d: Draft) => (d.own ? d.initials : initialsOf(d.name.trim() || ' ').trim())

/** What the form says, as Create or Save sends it. */
const bodyOf = (d: Draft) => {
  const name = d.name.trim()
  return {
    name,
    ...(d.color ? { color: d.color } : {}),
    initials: shownInitials(d) || initialsOf(name),
  }
}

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
/** Where it goes is kept with what is written; chosen alone, nothing is written yet. */
const KEPT: FormSpec<Draft> = {
  fields: [...SPEC.fields, { label: 'Goes to', keys: ['team'], says: () => '', at: SAVED_IN_ID }],
}
const META = { changes: ['project'], awaits: [projectKeys.all] } as const

export const useNewProjectCrumbs = (): Crumbs => [
  { label: 'Projects', to: '/projects' },
  { label: 'New project' },
]

/** A new project: a colour nobody has yet, the initials from the name as it is typed. */
export function NewProject() {
  const navigate = useNavigate()
  const writeIn = useWriteIn()
  const sayInTeam = useSayInTeam()
  const form = useOpenedForm<Draft>(
    'project:new',
    { name: '', color: null, initials: '', own: false },
    { spec: KEPT },
  )
  const [draft, setDraft] = useState(form.values)
  const every = useEveryProject(draft.team ?? undefined)
  const saving = useFormSave(form, {
    values: draft,
    spec: SPEC,
    name: 'the new project',
    write: async ({ values, make }) => {
      const { team = null } = values
      const how = workspaceOf(team)
      const made = await writeIn(() =>
        makeIn(team, make)(
          'project',
          (id) => createProject({ id: idFrom(projectId, id), ...bodyOf(values) }, how),
          (there) => updateProject(there.id, bodyOf(values), how),
        ),
      )
      if (isElsewhere(team)) sayInTeam(team, `/projects/${made.id}`)
      return made
    },
    meta: META,
    // One that is in a team has no page here.
    saved: (made) =>
      navigate(isElsewhere(draft.team ?? null) ? '/projects' : `/projects/${made.id}`),
  })
  return (
    <ProjectForm
      draft={draft}
      setDraft={setDraft}
      saving={saving}
      // Counted over every project, archived ones and the inbox too, as the server counts them.
      chosen={leastUsedColor(every.data?.map((p) => p.color) ?? [])}
    />
  )
}

/** Laid out as a person's form is. */
function ProjectForm({
  draft,
  setDraft,
  saving,
  chosen,
}: {
  draft: Draft
  setDraft: (next: Draft) => void
  saving: FormSaving
  /** The colour it has while none is picked. */
  chosen: ProjectColor
}) {
  const guard = useFormGuard(saving)
  const busy = useOutOfTeam() !== null || saving.busy
  const ids = useId()
  const initials = shownInitials(draft)
  const color = draft.color ?? chosen

  const formBox = useRef<HTMLFormElement>(null)
  const { isOut } = useGoesTo(draft.team ?? null)
  const nameless = draft.name.trim() === ''
  const { asked, said, refuse } = useWrongFields(formBox, [
    ...(isOut ? [{ label: 'Goes to', at: SAVED_IN_ID }] : []),
    ...(nameless ? [{ label: 'Name', at: FIELD_ID.name }] : []),
  ])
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
      <PhoneFormBar
        title="New project"
        submit="Create project"
        disabled={busy}
        cancelTo="/projects"
      />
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
          New project
        </h1>
        <Link to="/projects" className={`${BUTTON.quiet} max-lg:hidden`}>
          Cancel
        </Link>
        <button type="submit" disabled={busy} className={`${BUTTON.primary} max-lg:hidden`}>
          Create project
          <kbd className={KEY_ON_INK}>{keyLabel('Ctrl Enter')}</kbd>
        </button>
      </div>
      <FormNotices form={saving} guard={guard} />
      <WrongFields fields={said} not="created" />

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
          <SavedIn value={draft.team ?? null} onChange={(team) => setDraft({ ...draft, team })} />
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
            <ColourSwatches color={color} onPick={(c) => setDraft({ ...draft, color: c })} />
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
    </form>
  )
}
