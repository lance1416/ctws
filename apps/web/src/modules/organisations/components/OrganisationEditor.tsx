import {
  api,
  idFrom,
  OBJECT_TYPES,
  organisationId,
  type OrganisationId,
  type OrganisationResponse,
} from '@ctws/contracts'
import { PhoneFormBar } from '../../../platform/ui/PhoneFormBar'
import { useQuery } from '@tanstack/react-query'
import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { FormNotices } from '../../../platform/forms/FormNotices'
import { useWrongFields } from '../../../platform/forms/useWrongFields'
import { WrongFields } from '../../../platform/forms/WrongFields'
import { changesOf, type FormSpec } from '../../../platform/forms/kept'
import { orGone } from '../../../platform/forms/saves'
import { useFormGuard, useFormSave, useOpenedForm } from '../../../platform/forms/useKeptForm'
import { call } from '../../../platform/http/api'
import { keyLabel } from '../../../platform/keyboard/keys'
import { BUTTON, KEY_ON_INK } from '../../../platform/ui/buttonStyles'
import { OneLine } from '../../../platform/ui/OneLine'
import { area, field, label } from '../../../platform/ui/formStyles'
import { DoneIcon, KIND_ICON, PlacesIcon, type IconComponent } from '../../../platform/ui/icons'
import { PickCity } from '../../../shell/cities'
import {
  createOrganisation,
  organisationKeys,
  overviewQuery,
  patchOrganisation,
  readOrganisation,
} from '../api'
import { OrganisationMark } from './OrganisationMark'

type Draft = {
  name: string
  type: string
  website: string
  city: string
  cityKey: string | null
  note: string
}

const draftOf = (o: OrganisationResponse | null): Draft => ({
  name: o?.name ?? '',
  type: o?.type ?? '',
  website: o?.website ?? '',
  city: o?.city ?? '',
  cityKey: o?.cityKey ?? null,
  note: o?.note ?? '',
})

const text = (v: string) => (v.trim() === '' ? null : v.trim())

/** A website typed without its scheme is read as https, as a browser's address bar does. */
const site = (v: string) => {
  const t = text(v)
  return t === null || /^https?:\/\//i.test(t) ? t : `https://${t}`
}

/** What the form says, as Create or Save sends it. */
const bodyOf = (d: Draft) => ({
  name: d.name.trim(),
  type: text(d.type),
  website: site(d.website),
  city: text(d.city),
  cityKey: d.cityKey,
  note: text(d.note),
})

const FIELD_ID = {
  name: 'organisation-name',
  type: 'organisation-type',
  website: 'organisation-website',
  city: 'organisation-city',
  note: 'organisation-notes',
}
const SPEC: FormSpec<Draft> = {
  fields: [
    { label: 'Name', keys: ['name'], says: (d) => d.name, at: FIELD_ID.name },
    { label: 'Type', keys: ['type'], says: (d) => d.type, at: FIELD_ID.type },
    { label: 'Website', keys: ['website'], says: (d) => d.website, at: FIELD_ID.website },
    { label: 'City', keys: ['city', 'cityKey'], says: (d) => d.city, at: FIELD_ID.city },
    { label: 'Notes', keys: ['note'], says: (d) => d.note, at: FIELD_ID.note },
  ],
}

/**
 * Writing an organisation down: the name, its type
 * from the ones used so far or a new one, its website and city, and notes. Only the name is
 * needed; Ctrl Enter saves from any field. The same form edits one, filled.
 */
export function OrganisationEditor({
  organisation,
  typedName = null,
  projectId = null,
  cancelTo,
  onSaved,
  children,
}: {
  /** Null on New organisation. */
  organisation: OrganisationResponse | null
  /** The words New organisation was asked for under (a project's picker). */
  typedName?: string | null
  /** The project New organisation was asked for from, linked to it. */
  projectId?: string | null
  cancelTo: string
  onSaved: (saved: OrganisationId) => void
  /** Under the form: an edit's delete. */
  children?: ReactNode
}) {
  const form = useOpenedForm<Draft>(
    organisation ? `organisation:edit:${organisation.id}` : `organisation:new:${projectId ?? ''}`,
    draftOf(organisation),
    { spec: SPEC, typed: typedName ? { name: typedName } : null },
  )
  const [d, setDraft] = useState(form.values)
  const set = (patch: Partial<Draft>) => setDraft((was) => ({ ...was, ...patch }))
  const types = useQuery(overviewQuery()).data?.types.map((t) => t.type) ?? []
  const saving = useFormSave(form, {
    values: d,
    set,
    spec: SPEC,
    name: organisation?.name ?? 'the new organisation',
    ...(organisation && {
      read: async () => {
        const now = await orGone(readOrganisation(organisation.id))
        return now && draftOf(now)
      },
    }),
    write: async ({ values, opened, make }) => {
      const body = bodyOf(values)
      if (organisation) {
        const changes = changesOf(body, bodyOf(opened), [['city', 'cityKey']])
        if (changes) await patchOrganisation(organisation.id, changes)
        return organisation.id
      }
      const made = await make(
        'organisation',
        (id) => createOrganisation({ id: idFrom(organisationId, id), ...body }),
        (there) => patchOrganisation(there.id, body),
      )
      if (projectId)
        await call(api.relations.create, {
          body: {
            from: { type: 'project', id: projectId },
            to: { type: 'organisation', id: made.id },
          },
        })
      return made.id
    },
    meta: { changes: OBJECT_TYPES, awaits: [organisationKeys.all] },
    saved: onSaved,
  })
  const { busy } = saving
  const guard = useFormGuard(saving)

  const formBox = useRef<HTMLFormElement>(null)
  const nameless = text(d.name) === null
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
      aria-label={organisation ? `Edit ${organisation.name}` : 'New organisation'}
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy) send()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing) return
        e.preventDefault()
        if (!busy) e.currentTarget.requestSubmit()
      }}
      // The actions come last in the document, so Tab reaches them after the last field, and sit
      // in the head on screen, as on New person.
      className="grid min-h-full shrink-0 grid-cols-[minmax(0,1fr)_auto] content-start gap-x-3 gap-y-4"
    >
      <div data-form-head className="col-start-1 row-start-1 flex min-w-0 items-center gap-3">
        <OrganisationMark name={d.name} size={56} />
        <h1 tabIndex={-1} className="flex min-w-0 text-title focus:outline-none">
          <OneLine>{organisation ? `Edit ${organisation.name}` : 'New organisation'}</OneLine>
        </h1>
      </div>

      <div className="col-span-2 row-start-2 flex flex-col gap-3">
        <FormNotices form={saving} guard={guard} />
        <WrongFields fields={said} not={organisation ? 'saved' : 'created'} />
      </div>

      <div className="col-span-2 row-start-3 grid items-start gap-3 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          <Group title="Name" icon={KIND_ICON.organisation}>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={FIELD_ID.name} className={label}>
                Name
              </label>
              <input
                id={FIELD_ID.name}
                value={d.name}
                autoFocus
                aria-invalid={unnamed || undefined}
                aria-describedby={unnamed ? `${FIELD_ID.name}-why` : undefined}
                onChange={(e) => set({ name: e.target.value })}
                className={field}
              />
              {unnamed && (
                <p id={`${FIELD_ID.name}-why`} role="alert" className="text-meta text-stop-t">
                  An organisation needs a name.
                </p>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={FIELD_ID.type} className={label}>
                Type
              </label>
              <input
                id={FIELD_ID.type}
                value={d.type}
                placeholder="Company, Law firm, School"
                onChange={(e) => set({ type: e.target.value })}
                className={field}
              />
              {/* The types used so far, one press each; a new one is just typed. */}
              {types.length > 0 && (
                <div role="group" aria-label="Types used so far" className="flex flex-wrap gap-1">
                  {types.map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={d.type.trim() === t}
                      onClick={() => set({ type: t })}
                      className="inline-flex h-6 items-center rounded-control bg-hover px-2 text-meta text-muted hover:text-ink aria-pressed:bg-select aria-pressed:font-medium aria-pressed:text-ink max-lg:tap"
                    >
                      {t}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Group>
          <Group title="About" icon={PlacesIcon}>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={FIELD_ID.website} className={label}>
                Website
              </label>
              <input
                id={FIELD_ID.website}
                value={d.website}
                inputMode="url"
                placeholder="example.com"
                onChange={(e) => set({ website: e.target.value })}
                className={field}
              />
            </div>
            <PickCity
              id={FIELD_ID.city}
              label="City"
              value={d.city}
              onChange={(city) => set({ city })}
              onPick={(c) => set({ cityKey: c?.key ?? null })}
            />
          </Group>
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <Group title="Notes" icon={KIND_ICON.note}>
            <textarea
              id={FIELD_ID.note}
              aria-label="Notes"
              placeholder="What you want to remember"
              value={d.note}
              onChange={(e) => set({ note: e.target.value })}
              rows={5}
              className={area}
            />
          </Group>
        </div>
      </div>

      {children && <div className="col-span-2 row-start-4">{children}</div>}

      <PhoneFormBar
        title={organisation ? `Edit ${organisation.name}` : 'New organisation'}
        submit={organisation ? 'Save' : 'Create organisation'}
        disabled={busy}
        cancelTo={cancelTo}
      />
      <div className="col-start-2 row-start-1 flex items-center gap-2 self-center max-lg:hidden">
        <Link to={cancelTo} className={BUTTON.quiet}>
          Cancel
        </Link>
        <button type="submit" disabled={busy} className={BUTTON.primary}>
          <DoneIcon size={16} aria-hidden="true" />
          {organisation ? 'Save' : 'Create organisation'}
          <kbd className={KEY_ON_INK}>{keyLabel('Ctrl Enter')}</kbd>
        </button>
      </div>
    </form>
  )
}

/** One group of the form, a block with its icon and title. */
function Group({
  title,
  icon: Icon,
  children,
}: {
  title: string
  icon: IconComponent
  children: ReactNode
}) {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col rounded-container border border-line bg-panel"
    >
      <h2 className="flex h-10 items-center gap-2 px-3 text-ui font-medium text-ink">
        <Icon size={16} aria-hidden="true" className="text-muted" />
        {title}
      </h2>
      <div className="flex flex-col gap-3 px-3 pb-3">{children}</div>
    </section>
  )
}
