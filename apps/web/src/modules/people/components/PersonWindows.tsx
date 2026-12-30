import {
  type CircleId,
  idFrom,
  organisationId,
  type PersonAlias,
  type PersonChannel,
  type PersonId,
  roleId,
} from '@ctws/contracts'
import { type ComponentProps, useRef, useState } from 'react'
import { newUuid } from '../../../platform/http/saveEditor'
import type { InBox } from '../../../platform/forms/ValueBox'
import { useUndo } from '../../../platform/ui/undo'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import { boxed, label as labelLook } from '../../../platform/ui/formStyles'
import { AlertIcon, NewIcon } from '../../../platform/ui/icons'
import { SetWindow } from '../../../platform/ui/SetWindow'
import { ZoneBox, zoneFrom } from '../../../platform/ui/ZoneBox'
import { useAccountToday } from '../../../shell/auth'
import type { BirthdayDraft } from '../api'
import { BirthdayEditor } from '../birthday/BirthdayEditor'
import type { ChannelRow } from '../logic/channelRows'
import { KIND_LABEL, VALUE_LABEL } from '../logic/channels'
import type { Job } from '../logic/jobs'
import { nextKey, type Role, roleProblem, textOrNull } from '../logic/personForm'
import { KindButton, useChannelRows } from './ChannelsEditor'
import { Circles, type TypedCircle } from './Circles'
import { CountryPick } from './CountryPick'
import { Remove } from './Remove'
import { RoleRow } from './RoleRow'

/** A window over the page, under the value it changes, which reads as it did. */
function ValueWindow({
  box: { label, describedBy, reads },
  ...window
}: { box: InBox } & Omit<ComponentProps<typeof SetWindow>, 'trigger'>) {
  return (
    <span className="relative flex min-h-8 min-w-0 flex-1 items-center px-2.5 py-1 text-ui text-ink max-lg:min-h-11">
      {reads}
      <SetWindow
        {...window}
        trigger={
          <button
            type="button"
            aria-label={label}
            aria-describedby={describedBy}
            className="absolute inset-0"
          />
        }
      />
    </span>
  )
}

/** Takes the value away, beside Set and Cancel, which leave it. */
function TakeAway({ children, onPress }: { children: string; onPress: () => void }) {
  return (
    <button type="button" onClick={onPress} className={`${BUTTON.inline} -ml-2 self-start`}>
      {children}
    </button>
  )
}

/** One job: where, as what, and between which months. */
export function JobWindow({
  box,
  job,
  named = '',
  onSave,
}: {
  box: InBox
  says: string | null
  /** Null for one more. */
  job: Job | null
  /** An organisation written on them as a name only. */
  named?: string
  /** Null takes it away. */
  onSave: (next: Job | null) => void
}) {
  const today = useAccountToday()
  const [role, setRole] = useState<Role>({
    key: 1,
    organisationId: job?.organisationId ?? null,
    organisationName: job?.organisationName ?? named,
    title: job?.title ?? '',
    from: job?.from ?? null,
    to: job?.to ?? null,
  })
  const wrong = roleProblem(role)
  const name = role.organisationName.trim()
  const close = () => box.done(true)
  return (
    <ValueWindow
      box={box}
      title={job ? 'Job' : box.label}
      canSet={name !== '' && wrong === null}
      first={job ? 'input' : '[role="combobox"]'}
      onSet={() =>
        onSave({
          id: job?.id ?? idFrom(roleId, newUuid()),
          ...(role.organisationId
            ? { organisationId: role.organisationId }
            : { organisationId: idFrom(organisationId, newUuid()), isNew: true as const }),
          organisationName: name,
          title: textOrNull(role.title),
          from: role.from,
          to: role.to,
        })
      }
      onClose={close}
    >
      <RoleRow
        ids="job"
        at={1}
        role={role}
        asked={wrong?.box === 'To'}
        fresh={job === null}
        today={today}
        onChange={(patch) => setRole((was) => ({ ...was, ...patch }))}
      />
      {job && (
        <TakeAway
          onPress={() => {
            onSave(null)
            close()
          }}
        >
          Remove the job
        </TakeAway>
      )}
    </ValueWindow>
  )
}

/** A way to reach someone, as it is kept. */
export type Way = PersonChannel & { id: string }

/** One way to reach someone: what it is, the address or number, and a label. */
export function WayWindow({
  box,
  way,
  person,
  onSave,
}: {
  box: InBox
  says: string | null
  way: Way | null
  person: PersonId
  onSave: (next: Way | null) => void
}) {
  const [rows, setRows] = useState<ChannelRow[]>([way ?? { kind: 'email', value: '', label: null }])
  const channels = useChannelRows(rows, setRows, person)
  const row = channels.rows[0]!
  const problem = channels.problems[0]
  const [ready] = channels.save(rows)
  const why = row.touched ? problem : null
  const close = () => box.done(true)
  return (
    <ValueWindow
      box={box}
      title={way ? KIND_LABEL[row.kind] : box.label}
      canSet={ready !== undefined && problem === null}
      first="input"
      onSet={() => {
        if (!ready) return
        const { kind, value, label = null } = ready
        onSave({ id: way?.id ?? newUuid(), kind, value, label })
      }}
      onClose={close}
    >
      <div className="flex gap-2">
        <div className="flex flex-col gap-1">
          <span className={labelLook}>Type</span>
          <KindButton kind={row.kind} onPick={(kind) => channels.setKind(0, kind)} />
        </div>
        {row.kind === 'phone' && (
          <div className="flex flex-col gap-1">
            <span className={labelLook}>Country</span>
            <CountryPick
              value={row.country ?? ''}
              used={channels.used}
              onPick={(country) => channels.setCountry(0, country)}
            />
          </div>
        )}
      </div>
      <label className="flex flex-col gap-1">
        <span className={labelLook}>{VALUE_LABEL[row.kind]}</span>
        <input
          value={row.value}
          type={row.kind === 'phone' ? 'tel' : 'text'}
          inputMode={row.kind === 'phone' ? 'tel' : row.kind === 'url' ? 'url' : 'email'}
          autoComplete="off"
          aria-invalid={why ? true : undefined}
          aria-describedby={why ? 'way-why' : undefined}
          onChange={(e) => channels.type(0, e.target.value)}
          // Judged on leaving: `077` is not yet a number, and unfinished is not wrong.
          onBlur={() => channels.leave(0)}
          className={`${boxed} w-full min-w-0 ${row.kind === 'phone' ? 'tabular-nums' : ''}`}
        />
      </label>
      {why && (
        <p id="way-why" role="alert" className="flex items-start gap-1 text-meta text-stop-t">
          <AlertIcon size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
          {why}
        </p>
      )}
      <label className="flex flex-col gap-1">
        <span className={labelLook}>Label</span>
        <input
          value={row.label ?? ''}
          placeholder="Home, work"
          onChange={(e) => channels.setLabel(0, e.target.value)}
          className={`${boxed} w-full min-w-0`}
        />
      </label>
      {way && (
        <TakeAway
          onPress={() => {
            onSave(null)
            close()
          }}
        >
          {`Remove the ${KIND_LABEL[way.kind].toLowerCase()}`}
        </TakeAway>
      )}
    </ValueWindow>
  )
}

/** The circles they are in, a new one among them. */
export function CirclesWindow({
  box,
  start,
  onSave,
}: {
  box: InBox
  says: string | null
  start: readonly CircleId[]
  onSave: (next: CircleId[]) => void
}) {
  const say = useUndo()
  const [picked, setPicked] = useState([...start])
  const typed = useRef<TypedCircle>(null)
  // A circle still being named is theirs too, and is made first.
  const set = async (make: TypedCircle) => {
    const all = make ? await make() : picked
    if (all) onSave(all)
    else say.failed(() => void set(make), null, 'Couldn’t add the circle.')
  }
  return (
    <ValueWindow
      box={box}
      title="Circles"
      onSet={() => void set(typed.current)}
      onClose={() => box.done(true)}
    >
      <Circles picked={picked} onPick={setPicked} typedRef={typed} />
    </ValueWindow>
  )
}

/** A birthday, in either calendar, and when to be told of it. */
export function BirthdayWindow({
  box,
  start,
  onSave,
}: {
  box: InBox
  says: string | null
  start: BirthdayDraft | null
  onSave: (next: BirthdayDraft | null) => void
}) {
  const [draft, setDraft] = useState(start)
  const [isRefused, setRefused] = useState(false)
  const close = () => box.done(true)
  return (
    <ValueWindow
      box={box}
      title="Birthday"
      canSet={draft !== null && !isRefused}
      onSet={() => onSave(draft)}
      onClose={close}
      className="w-104"
    >
      <BirthdayEditor
        birthday={start}
        onChange={(next, refused) => {
          setDraft(next)
          setRefused(refused)
        }}
      />
      {start && (
        <TakeAway
          onPress={() => {
            onSave(null)
            close()
          }}
        >
          Remove the birthday
        </TakeAway>
      )}
    </ValueWindow>
  )
}

/** The other names they go by, each with a label of its own. */
export function OtherNamesWindow({
  box,
  start,
  onSave,
}: {
  box: InBox
  says: string | null
  start: readonly PersonAlias[]
  onSave: (next: PersonAlias[]) => void
}) {
  const [rows, setRows] = useState(() =>
    (start.length > 0 ? start : [{ name: '', label: null }]).map((a: PersonAlias, i) => ({
      key: i,
      id: a.id,
      name: a.name,
      label: a.label ?? '',
    })),
  )
  const [added, setAdded] = useState<number | null>(null)
  const change = (key: number, patch: { name?: string; label?: string }) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  return (
    <ValueWindow
      box={box}
      title="Other names"
      first="input"
      onSet={() =>
        onSave(
          rows.flatMap((r) =>
            r.name.trim()
              ? [{ ...(r.id && { id: r.id }), name: r.name.trim(), label: textOrNull(r.label) }]
              : [],
          ),
        )
      }
      onClose={() => box.done(true)}
    >
      <ul className="flex flex-col gap-2">
        {rows.map((r, i) => (
          <li key={r.key} className="flex items-center gap-2">
            <input
              aria-label={`Other name ${i + 1}`}
              placeholder="Name"
              autoFocus={r.key === added}
              value={r.name}
              onChange={(e) => change(r.key, { name: e.target.value })}
              className={`${boxed} min-w-0 flex-1`}
            />
            <input
              aria-label={`Label of other name ${i + 1}`}
              placeholder="Label"
              value={r.label}
              onChange={(e) => change(r.key, { label: e.target.value })}
              className={`${boxed} w-24 shrink-0`}
            />
            <Remove
              what={`other name ${i + 1}`}
              onRemove={() => setRows((all) => all.filter((x) => x.key !== r.key))}
            />
          </li>
        ))}
      </ul>
      {/* As many as the server keeps. */}
      {rows.length < 10 && (
        <button
          type="button"
          onClick={() => {
            const key = nextKey(rows)
            setAdded(key)
            setRows([...rows, { key, id: undefined, name: '', label: '' }])
          }}
          className={`${BUTTON.inline} -ml-2 inline-flex items-center gap-1.5 self-start`}
        >
          <NewIcon size={14} aria-hidden="true" />
          Another name
        </button>
      )}
    </ValueWindow>
  )
}

/** A time zone while it is chosen; emptied, it is their city's again. */
export function ZoneInPlace({
  box,
  zone,
  onSave,
}: {
  box: InBox
  zone: string | null
  onSave: (zone: string | null) => void
}) {
  const [typed, setTyped] = useState(zone ?? '')
  const [isUnknown, setUnknown] = useState(false)
  const at = useRef<HTMLSpanElement>(null)
  const leave = () => {
    const next = zoneFrom(typed)
    // Words that name no zone stay to be put right; Esc lets them go.
    if (next === undefined) return setUnknown(true)
    if (typed !== (zone ?? '')) onSave(next)
    // Enter leaves it with the focus still here; a press elsewhere has taken that along.
    box.done(at.current?.contains(document.activeElement) ?? false)
  }
  return (
    <span
      ref={at}
      // Its Esc is its own: what it is in stays open.
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.stopPropagation()
      }}
      className="flex min-w-0 flex-1 flex-col gap-1"
    >
      <ZoneBox
        zone={zone}
        placeholder="From Lives in"
        typed={typed}
        onType={(words) => {
          setUnknown(false)
          setTyped(words)
        }}
        onZone={(next) => {
          if (next !== zone) onSave(next)
          box.done(true)
        }}
        onLeave={leave}
        onCancel={() => box.done(true)}
      />
      {isUnknown && (
        <span role="alert" className="text-meta text-stop-t">
          No time zone by that name.
        </span>
      )}
    </span>
  )
}
