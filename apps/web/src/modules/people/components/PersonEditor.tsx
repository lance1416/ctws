import {
  idFrom,
  organisationId,
  personId,
  type PersonId,
  type PersonResponse,
  type PersonRoleInput,
  type ProjectId,
} from '@ctws/contracts'
import { PhoneFormBar } from '../../../platform/ui/PhoneFormBar'
import { avatarInitials, clockTime, displayName } from '@ctws/core'
import { useQuery } from '@tanstack/react-query'
import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { Link } from 'react-router-dom'
import { FormNotices } from '../../../platform/forms/FormNotices'
import { useWrongFields } from '../../../platform/forms/useWrongFields'
import { WrongFields } from '../../../platform/forms/WrongFields'
import { changesOf, type FormSpec, sameJson } from '../../../platform/forms/kept'
import { orGone } from '../../../platform/forms/saves'
import { useFormGuard, useFormSave, useOpenedForm } from '../../../platform/forms/useKeptForm'
import { keyLabel } from '../../../platform/keyboard/keys'
import { useNow } from '../../../platform/time/useNow'
import { Avatar } from '../../../platform/ui/Avatar'
import { BUTTON, KEY_ON_INK } from '../../../platform/ui/buttonStyles'
import { OneLine } from '../../../platform/ui/OneLine'
import { area, boxed, field, label } from '../../../platform/ui/formStyles'
import {
  CakeIcon,
  CirclesIcon,
  ContactIcon,
  DoneIcon,
  KIND_ICON,
  NewIcon,
  PlacesIcon,
  type IconComponent,
} from '../../../platform/ui/icons'
import { ZoneBox, zoneFrom } from '../../../platform/ui/ZoneBox'
import { useAccountToday } from '../../../shell/auth'
import { PickCity } from '../../../shell/cities'
import {
  circlesQuery,
  createOrganisation,
  createPerson,
  patchPerson,
  peopleKeys,
  putRoles,
  readPerson,
} from '../api'
import { BirthdayEditor } from '../birthday/BirthdayEditor'
import { cityAndCountry } from '../logic/places'
import { VALUE_LABEL } from '../logic/channels'
import { GENDER_CHOICES } from '../logic/labels'
import { setNewPersonDraft } from '../logic/newPersonDraft'
import {
  aliasesOf,
  birthdayText,
  draftOf,
  namedParts,
  nameParts,
  nextKey,
  personBody,
  type PersonDraft,
  type Role,
  roleProblem,
  rolesOf,
  textOrNull,
  TOGETHER,
} from '../logic/personForm'
import { channelBox, ChannelsEditor, useChannelRows } from './ChannelsEditor'
import { useSortKey } from '../hooks/useSortKey'
import { Circles, type TypedCircle } from './Circles'
import { PersonPhoto, usePersonPhoto } from './PersonPhoto'
import { Remove } from './Remove'
import { roleBox, RoleRow } from './RoleRow'

const PersonIcon = KIND_ICON.person
const OrganisationIcon = KIND_ICON.organisation
const NoteIcon = KIND_ICON.note

/**
 * New person, and the same form filled to edit them. Tab runs from the first field to Create, and
 * Ctrl Enter sends it from any field. Only the name is needed.
 */
export function PersonEditor({
  person,
  projectId = null,
  typedName = null,
  cancelTo,
  onSaved,
  children,
}: {
  /** Null on New person. */
  person: PersonResponse | null
  /** The project New person was asked for from, kept on them. */
  projectId?: ProjectId | null
  /** The words New person was asked for under (a project's picker): split into the name's parts. */
  typedName?: string | null
  cancelTo: string
  onSaved: (saved: PersonId) => void
  /** Under the form: an edit's delete. */
  children?: ReactNode
}) {
  const ids = useId()
  const today = useAccountToday()
  const now = useNow()
  const spec = usePersonSpec(ids)
  const form = useOpenedForm(
    person ? `person:edit:${person.id}` : `person:new:${projectId ?? ''}`,
    draftOf(person),
    { spec, typed: typedName ? namedParts(typedName) : null },
  )
  const [d, setDraft] = useState(form.values)
  const set = (patch: Partial<PersonDraft>) => setDraft((was) => ({ ...was, ...patch }))
  const channels = useChannelRows(
    d.channels,
    (change) => setDraft((was) => ({ ...was, channels: change(was.channels) })),
    person?.id,
  )
  const [badDay, setBadDay] = useState(false)
  // Bumped to start the birthday controls afresh, after its day is cleared or taken from elsewhere.
  const [dayKey, setDayKey] = useState(0)
  // The row Another name or Another role just added: its first box takes the typing.
  const [added, setAdded] = useState<{ to: 'aliases' | 'roles'; key: number } | null>(null)

  const parts = nameParts(d)
  const named = parts.givenName !== '' || parts.familyName !== null
  // A family name alone is the name they go by.
  const shown = parts.givenName
    ? displayName(parts)
    : displayName({ givenName: parts.familyName ?? '', middleName: null, familyName: null })
  const sortKey = useSortKey()
  const filed =
    named && sortKey
      ? sortKey(parts.givenName ? parts : { ...parts, givenName: parts.familyName ?? '' })
      : null
  const initials = named
    ? avatarInitials(
        parts.givenName ? parts : { givenName: parts.familyName ?? '', familyName: null },
      )
    : null

  // The sidebar holds a place for them, marked New, while they are written down.
  useEffect(() => {
    if (person) return
    setNewPersonDraft(named && filed && initials ? { name: shown, sortKey: filed, initials } : null)
  }, [person, named, shown, filed, initials])
  useEffect(() => () => setNewPersonDraft(null), [])

  const saving = useFormSave(form, {
    values: d,
    set: (part) => {
      set(part)
      if ('birthday' in part) {
        setBadDay(false)
        setDayKey((k) => k + 1)
      }
    },
    spec,
    name: person?.name ?? 'the new person',
    ...(person && {
      read: async () => {
        const now = await orGone(readPerson(person.id))
        return now && draftOf(now)
      },
    }),
    write: async ({ values, opened, make }) => {
      const body = {
        ...personBody(values, channels.save),
        ...(person === null && projectId ? { projectIds: [projectId] } : {}),
      }
      /** The roles, with the organisations only named so far added first. */
      const roles = async () => {
        const out: PersonRoleInput[] = []
        for (const r of values.roles) {
          const name = r.organisationName.trim()
          if (!r.organisationId && !name) continue
          out.push({
            organisationId:
              r.organisationId ??
              // One name in two roles is one organisation.
              (await make(`organisation:${name}`, (id) =>
                createOrganisation(idFrom(organisationId, id), name),
              )),
            title: textOrNull(r.title),
            from: r.from,
            to: r.to,
          })
        }
        return out
      }
      if (person) {
        const was = personBody(opened, channels.save)
        const changes = changesOf<typeof was>(body, was, TOGETHER)
        if (changes) await patchPerson(person.id, changes)
        if (!sameJson(rolesOf(values.roles), rolesOf(opened.roles)))
          await putRoles(person.id, await roles())
        return person.id
      }
      const made = await make(
        'person',
        (id) => {
          const { birthday, ...said } = body
          return createPerson({
            id: idFrom(personId, id),
            ...said,
            ...(birthday ? { birthday } : {}),
          })
        },
        (there) => patchPerson(there.id, body),
      )
      const list = await roles()
      if (list.length > 0 || made.roles.length > 0) await putRoles(made.id, list)
      return made.id
    },
    meta: { changes: ['person', 'organisation'], awaits: [peopleKeys.all] },
    saved: onSaved,
  })
  const { busy } = saving
  const guard = useFormGuard(saving)

  const zone = d.manualZone ?? d.cityZone
  const formBox = useRef<HTMLFormElement>(null)
  const { asked, said, refuse } = useWrongFields(formBox, [
    ...(named ? [] : [{ label: 'Given name', at: `${ids}-given` }]),
    ...d.roles.flatMap((r) => {
      const wrong = roleProblem(r)
      return wrong ? [{ label: wrong.box, at: roleBox(ids, r, wrong.box) }] : []
    }),
    ...channels.problems.flatMap((why, i) =>
      why ? [{ label: VALUE_LABEL[channels.rows[i]!.kind], at: channelBox(`${ids}-way`, i) }] : [],
    ),
    ...(badDay ? [{ label: 'Birthday', at: `${ids}-birthday` }] : []),
  ])
  const unnamed = asked && !named

  // A circle being named and a zone being typed are the person's too, though neither box is closed.
  const circleTyped = useRef<TypedCircle>(null)
  const zoneTyped = useRef<TypedZone>(null)
  const settling = useRef(false)
  const send = async () => {
    if (settling.current) return
    settling.current = true
    try {
      const manualZone = zoneTyped.current ? zoneTyped.current() : d.manualZone
      const circleIds = circleTyped.current ? await circleTyped.current() : d.circleIds
      if (manualZone !== undefined && circleIds) sendWith({ manualZone, circleIds })
    } finally {
      settling.current = false
    }
  }
  const sendWith = ({ manualZone, circleIds }: Pick<PersonDraft, 'manualZone' | 'circleIds'>) => {
    if (refuse()) return
    saving.send({ manualZone, circleIds })
  }

  const nowRoles = d.roles.filter((r) => r.to === null).length
  const beforeRoles = d.roles.length - nowRoles

  return (
    <form
      ref={formBox}
      noValidate
      aria-label={person ? `Edit ${person.name}` : 'New person'}
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy) void send()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing) return
        e.preventDefault()
        if (!busy) e.currentTarget.requestSubmit()
      }}
      // The actions come last in the document, so Tab reaches them after the last field, and sit
      // in the head on screen.
      className="grid min-h-full shrink-0 grid-cols-[minmax(0,1fr)_auto] content-start gap-x-3 gap-y-4"
    >
      <div data-form-head className="col-start-1 row-start-1 flex min-w-0 items-center gap-3">
        {person ? (
          <EditedPhoto person={person} initials={initials} />
        ) : (
          <Avatar initials={initials} size={56} />
        )}
        <div className="flex min-w-0 flex-col">
          <h1 tabIndex={-1} className="flex min-w-0 text-title focus:outline-none">
            <OneLine>{person ? `Edit ${person.name}` : 'New person'}</OneLine>
          </h1>
          <p data-name-preview className="text-meta text-muted">
            {named
              ? `Shown as ${shown}.${filed ? ` Sorted under ${filed}.` : ''}`
              : 'Shown as their name, once given.'}
          </p>
        </div>
      </div>

      <div className="col-span-2 row-start-2 flex flex-col gap-3">
        <FormNotices form={saving} guard={guard} />
        <WrongFields fields={said} not={person ? 'saved' : 'created'} />
      </div>

      <div className="col-span-2 row-start-3 grid items-start gap-3 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          <Block title="Name" icon={PersonIcon}>
            <div className="grid gap-3 sm:grid-cols-3">
              <Text
                id={`${ids}-given`}
                label="Given name"
                value={d.givenName}
                autoFocus
                invalid={unnamed}
                why={`${ids}-unnamed`}
                onChange={(givenName) => {
                  set({ givenName })
                }}
              />
              <Text
                id={`${ids}-middle`}
                label="Middle name"
                placeholder="Optional"
                value={d.middleName}
                onChange={(middleName) => set({ middleName })}
              />
              <Text
                id={`${ids}-family`}
                label="Family name"
                value={d.familyName}
                invalid={unnamed}
                why={`${ids}-unnamed`}
                onChange={(familyName) => {
                  set({ familyName })
                }}
              />
            </div>
            {unnamed && (
              <p id={`${ids}-unnamed`} role="alert" className="text-meta text-stop-t">
                Give them a name.
              </p>
            )}
            <div id={`${ids}-aliases`} className="flex flex-col gap-2">
              <span className={label}>Other names</span>
              {d.aliases.map((a, i) => (
                <div key={a.key} className="flex items-center gap-2">
                  <input
                    autoFocus={added?.to === 'aliases' && a.key === added.key}
                    aria-label={`Label of other name ${i + 1}`}
                    placeholder="Label"
                    value={a.label}
                    onChange={(e) =>
                      set({
                        aliases: d.aliases.map((x) =>
                          x.key === a.key ? { ...x, label: e.target.value } : x,
                        ),
                      })
                    }
                    className={`${boxed} w-36 shrink-0`}
                  />
                  <input
                    aria-label={`Other name ${i + 1}`}
                    placeholder="Name"
                    value={a.name}
                    onChange={(e) =>
                      set({
                        aliases: d.aliases.map((x) =>
                          x.key === a.key ? { ...x, name: e.target.value } : x,
                        ),
                      })
                    }
                    className={`${boxed} min-w-0 flex-1`}
                  />
                  <Remove
                    what={`other name ${i + 1}`}
                    onRemove={() => set({ aliases: d.aliases.filter((x) => x.key !== a.key) })}
                  />
                </div>
              ))}
              <AddAnother
                onAdd={() => {
                  const key = nextKey(d.aliases)
                  setAdded({ to: 'aliases', key })
                  set({ aliases: [...d.aliases, { key, name: '', label: '' }] })
                }}
              >
                Add a name
              </AddAnother>
            </div>
          </Block>

          <Block
            title="Work"
            id={`${ids}-work`}
            icon={OrganisationIcon}
            note={
              d.roles.length === 0
                ? null
                : [
                    nowRoles > 0 ? `${nowRoles} now` : null,
                    beforeRoles > 0 ? `${beforeRoles} before` : null,
                  ]
                    .filter(Boolean)
                    .join(', ')
            }
          >
            {d.roles.length > 0 && (
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_6rem_6rem_auto] items-start gap-2 max-lg:grid-cols-1 max-lg:gap-6">
                {['Organisation', 'Role', 'From', 'To'].map((h) => (
                  <span key={h} aria-hidden="true" className={`${label} max-lg:hidden`}>
                    {h}
                  </span>
                ))}
                <span className="max-lg:hidden" />
                {d.roles.map((r, i) => {
                  const change = (patch: Partial<Role>) =>
                    set({ roles: d.roles.map((x) => (x.key === r.key ? { ...x, ...patch } : x)) })
                  return (
                    <RoleRow
                      key={r.key}
                      ids={ids}
                      at={i + 1}
                      role={r}
                      asked={asked}
                      fresh={added?.to === 'roles' && r.key === added.key}
                      today={today}
                      onChange={change}
                      onRemove={() => set({ roles: d.roles.filter((x) => x.key !== r.key) })}
                    />
                  )
                })}
              </div>
            )}
            <AddAnother
              onAdd={() => {
                const key = nextKey(d.roles)
                setAdded({ to: 'roles', key })
                set({
                  roles: [
                    ...d.roles,
                    {
                      key,
                      organisationId: null,
                      organisationName: '',
                      title: '',
                      from: null,
                      to: null,
                    },
                  ],
                })
              }}
            >
              Add a role
            </AddAnother>
          </Block>

          <Block title="Places and time" icon={PlacesIcon}>
            <div className="grid gap-3 sm:grid-cols-2">
              <PickCity
                id={`${ids}-city`}
                label="Lives in"
                value={d.city}
                shown={d.cityKey ? cityAndCountry(d.city) : undefined}
                onChange={(city) => set({ city })}
                onPick={(c) => set({ cityKey: c?.key ?? null, cityZone: c?.timeZone ?? null })}
              />
              <PickCity
                id={`${ids}-hometown`}
                label="Hometown"
                value={d.hometown}
                shown={d.hometownKey ? cityAndCountry(d.hometown) : undefined}
                onChange={(hometown) => set({ hometown })}
                onPick={(c) => set({ hometownKey: c?.key ?? null })}
              />
            </div>
            <ZoneLine
              id={`${ids}-zone`}
              zone={zone}
              fromCity={d.manualZone === null && d.cityZone !== null}
              now={now}
              onZone={(manualZone) => set({ manualZone })}
              typedRef={zoneTyped}
            />
          </Block>

          <Block title="Circles" id={`${ids}-circles`} icon={CirclesIcon} note="Pick any">
            <Circles
              picked={d.circleIds}
              onPick={(circleIds) => set({ circleIds })}
              typedRef={circleTyped}
            />
            <fieldset id={`${ids}-gender`} className="flex flex-wrap items-center gap-3">
              {/* Centred on the 32 of the choices beside it by the box, not by a tall line. */}
              <legend className={`${label} float-left mr-3 flex h-8 items-center`}>Gender</legend>
              <div className="flex gap-0.5 rounded-control bg-hover p-0.5">
                {GENDER_CHOICES.map((g) => (
                  <label
                    key={g.label}
                    className="flex h-7 cursor-pointer items-center rounded-control px-2.5 text-ui text-muted max-lg:tap has-[:checked]:bg-panel has-[:checked]:font-medium has-[:checked]:text-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-task"
                  >
                    <input
                      type="radio"
                      name={`${ids}-gender`}
                      checked={d.gender === g.value}
                      onChange={() => set({ gender: g.value })}
                      className="sr-only"
                    />
                    {g.label}
                  </label>
                ))}
              </div>
            </fieldset>
          </Block>
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          <Block title="Ways to reach them" id={`${ids}-channels`} icon={ContactIcon}>
            <ChannelsEditor id={`${ids}-way`} channels={channels} asked={asked} />
          </Block>

          <Block title="Birthday" id={`${ids}-birthday`} icon={CakeIcon} tint="text-person">
            {/* Out from the start, nothing chosen until a day is picked. */}
            {d.birthday === null && person?.birthday ? (
              <p className="flex items-center gap-2 text-ui text-muted">
                No birthday.
                <button
                  type="button"
                  onClick={() => set({ birthday: draftOf(person).birthday })}
                  className={BUTTON.link}
                >
                  Undo
                </button>
              </p>
            ) : (
              <>
                <BirthdayEditor
                  key={dayKey}
                  birthday={d.birthday}
                  onChange={(birthday, refused) => {
                    set({ birthday })
                    setBadDay(refused)
                  }}
                />
                {person?.birthday ? (
                  <button
                    type="button"
                    onClick={() => {
                      set({ birthday: null })
                      setBadDay(false)
                    }}
                    // Its words in line with the fields above; the hover keeps its padding.
                    className={`${BUTTON.inline} -ml-2 self-start`}
                  >
                    Remove the birthday
                  </button>
                ) : (
                  d.birthday !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        set({ birthday: null })
                        setBadDay(false)
                        setDayKey((k) => k + 1)
                      }}
                      className={`${BUTTON.inline} self-start`}
                    >
                      Clear the birthday
                    </button>
                  )
                )}
              </>
            )}
          </Block>

          <Block title="Notes" icon={NoteIcon}>
            <textarea
              id={`${ids}-note`}
              aria-label="Notes"
              placeholder="What you want to remember"
              value={d.note}
              onChange={(e) => set({ note: e.target.value })}
              rows={5}
              className={area}
            />
          </Block>
        </div>
      </div>

      {children && <div className="col-span-2 row-start-4">{children}</div>}

      <PhoneFormBar
        title={person ? `Edit ${person.name}` : 'New person'}
        submit={person ? 'Save' : 'Create person'}
        disabled={busy}
        cancelTo={cancelTo}
      />
      <div className="col-start-2 row-start-1 flex items-center gap-2 self-center max-lg:hidden">
        <Link to={cancelTo} className={BUTTON.quiet}>
          Cancel
        </Link>
        <button type="submit" disabled={busy} className={BUTTON.primary}>
          <DoneIcon size={16} aria-hidden="true" />
          {person ? 'Save' : 'Create person'}
          <kbd className={KEY_ON_INK}>{keyLabel('Ctrl Enter')}</kbd>
        </button>
      </div>
    </form>
  )
}

function EditedPhoto({ person, initials }: { person: PersonResponse; initials: string | null }) {
  return (
    <PersonPhoto person={person} picker={usePersonPhoto(person)} initials={initials} removable />
  )
}

/** The form's fields as it names them, for what was also changed elsewhere. */
function usePersonSpec(ids: string): FormSpec<PersonDraft> {
  const circles = useQuery(circlesQuery()).data
  const { save } = useChannelRows([], () => {})
  const at = (part: string) => `${ids}-${part}`
  return {
    same: {
      aliases: (a, b) => sameJson(aliasesOf(a), aliasesOf(b)),
      roles: (a, b) => sameJson(rolesOf(a), rolesOf(b)),
      channels: (a, b) => sameJson(save(a), save(b)),
    },
    fields: [
      { label: 'Given name', keys: ['givenName'], says: (d) => d.givenName, at: at('given') },
      { label: 'Middle name', keys: ['middleName'], says: (d) => d.middleName, at: at('middle') },
      { label: 'Family name', keys: ['familyName'], says: (d) => d.familyName, at: at('family') },
      {
        label: 'Other names',
        keys: ['aliases'],
        says: (d) => d.aliases.map((a) => a.name).join('\n'),
        at: at('aliases'),
      },
      {
        label: 'Work',
        keys: ['roles'],
        says: (d) =>
          d.roles.map((r) => [r.title, r.organisationName].filter(Boolean).join(', ')).join('\n'),
        at: at('work'),
      },
      {
        label: 'Lives in',
        keys: ['city', 'cityKey', 'cityZone'],
        says: (d) => (d.cityKey ? cityAndCountry(d.city) : d.city),
        at: at('city'),
      },
      {
        label: 'Hometown',
        keys: ['hometown', 'hometownKey'],
        says: (d) => (d.hometownKey ? cityAndCountry(d.hometown) : d.hometown),
        at: at('hometown'),
      },
      {
        label: 'Time zone',
        keys: ['manualZone'],
        says: (d) => d.manualZone ?? 'From Lives in',
        at: at('zone'),
      },
      {
        label: 'Circles',
        keys: ['circleIds'],
        says: (d) =>
          (circles ?? [])
            .filter((c) => d.circleIds.includes(c.id))
            .map((c) => c.name)
            .join(', '),
        at: at('circles'),
      },
      {
        label: 'Gender',
        keys: ['gender'],
        says: (d) => GENDER_CHOICES.find((g) => g.value === d.gender)?.label ?? '',
        at: at('gender'),
      },
      {
        label: 'Ways to reach them',
        keys: ['channels'],
        says: (d) =>
          save(d.channels)
            .map((c) => c.value)
            .join('\n'),
        at: at('channels'),
      },
      {
        label: 'Birthday',
        keys: ['birthday'],
        says: (d) => birthdayText(d.birthday),
        at: at('birthday'),
      },
      { label: 'Notes', keys: ['note'], says: (d) => d.note, at: at('note') },
    ],
  }
}

/** One group of the form, a block with its icon and title. */
function Block({
  id,
  title,
  icon: Icon,
  tint = 'text-muted',
  note,
  children,
}: {
  id?: string
  title: string
  icon: IconComponent
  tint?: string
  note?: string | null
  children: ReactNode
}) {
  return (
    <section
      id={id}
      aria-label={title}
      className="flex min-w-0 flex-col rounded-container border border-line bg-panel"
    >
      <h2 className="flex h-10 items-center gap-2 px-3 text-ui font-medium text-ink">
        <Icon size={16} aria-hidden="true" className={tint} />
        {title}
        {note && <span className="text-meta font-normal text-muted">{note}</span>}
      </h2>
      <div className="flex flex-col gap-3 px-3 pb-3">{children}</div>
    </section>
  )
}

function Text({
  id,
  label: name,
  value,
  onChange,
  placeholder,
  autoFocus = false,
  invalid = false,
  why,
}: {
  id: string
  label: string
  value: string
  onChange: (next: string) => void
  placeholder?: string
  autoFocus?: boolean
  invalid?: boolean
  /** The id of what says why it is invalid. */
  why?: string
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={label}>
        {name}
      </label>
      <input
        id={id}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? why : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={field}
      />
    </div>
  )
}

function AddAnother({ onAdd, children }: { onAdd: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onAdd}
      className="inline-flex items-center gap-1.5 self-start rounded-control px-1 py-0.5 text-ui text-muted hover:text-ink max-lg:tap"
    >
      <NewIcon size={14} aria-hidden="true" />
      {children}
    </button>
  )
}

/** Takes what is typed in a box still open, for the form that is being sent. */
type TypedZone = (() => string | null | undefined) | null

/** Where they keep time: their city's zone, said so, or one chosen by hand; and their clock now. */
function ZoneLine({
  id,
  zone,
  fromCity,
  now,
  onZone,
  typedRef,
}: {
  id: string
  zone: string | null
  fromCity: boolean
  now: Date
  onZone: (zone: string | null) => void
  /** While the box is open: its zone, or undefined for words that name none, said at the box. */
  typedRef: RefObject<TypedZone>
}) {
  const [changing, setChanging] = useState(false)
  const [typed, setTyped] = useState('')
  const [unknown, setUnknown] = useState(false)
  // Close, Enter and leaving the box all keep what was typed: a zone it names, or the
  // first it matches; nothing typed means "from the city"; words matching no zone stay, and say so.
  const commit = (words: string) => {
    const next = zoneFrom(words)
    setUnknown(next === undefined)
    if (next === undefined) return next
    onZone(next)
    setChanging(false)
    return next
  }
  useImperativeHandle<TypedZone, TypedZone>(typedRef, () => (changing ? () => commit(typed) : null))
  return (
    <div
      id={id}
      className="grid grid-cols-[6rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-control bg-hover px-3 py-2 text-ui"
    >
      <span className="text-meta text-muted">Time zone</span>
      {changing ? (
        <ZoneBox
          zone={zone}
          placeholder="From Lives in"
          typed={typed}
          onType={(words) => {
            setUnknown(false)
            setTyped(words)
          }}
          onCancel={() => {
            setUnknown(false)
            setChanging(false)
          }}
          onZone={(next) => {
            onZone(next)
            setChanging(false)
          }}
          onLeave={() => void commit(typed)}
        />
      ) : (
        <span className="flex min-w-0 items-center gap-2">
          {/* A zone's name is words; the time beside it is mono. */}
          <span className="truncate text-ink">{zone ?? 'Not known'}</span>
          {fromCity && <span className="text-meta text-muted">From Lives in</span>}
        </span>
      )}
      <button
        type="button"
        // Close keeps the box's focus, so leaving it does not commit a second time.
        onMouseDown={(e) => changing && e.preventDefault()}
        onClick={() => {
          if (changing) return void commit(typed)
          setTyped(zone ?? '')
          setChanging(true)
        }}
        className={BUTTON.inline}
      >
        {changing ? 'Close' : 'Change'}
      </button>
      {unknown && (
        <p role="alert" className="col-span-2 col-start-2 text-meta text-stop-t">
          No time zone by that name.
        </p>
      )}
      <span className="text-meta text-muted">Their time</span>
      <span className="font-mono text-ink">{zone ? clockTime(now, zone) : '—'}</span>
    </div>
  )
}
