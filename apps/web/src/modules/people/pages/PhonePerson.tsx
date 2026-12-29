import type { PersonResponse } from '@ctws/contracts'
import { workplaceOf } from '@ctws/core'
import { KeepInTouchRow } from '../components/KeepInTouch'
import { PersonPhoto } from '../components/PersonPhoto'
import { calledBy } from '../logic/calledBy'
import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { NoteBody } from '../../../platform/notes/NoteBody'
import { MONTHS, shortDay, weekdayOf } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import {
  BackIcon,
  CakeIcon,
  CHANNEL_ICON,
  CirclesIcon,
  EditIcon,
  InTouchIcon,
  KIND_ICON,
  MoreIcon,
  TimeZoneIcon,
  type IconComponent,
} from '../../../platform/ui/icons'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { useKindBlocks } from '../../../shell/links'
import { useRegistry } from '../../../shell/registry'
import { Timeline } from '../../../shell/timeline'
import { MentionedWithoutAt } from '../../../shell/unlinked'
import { circlesQuery, personTouchQuery } from '../api'
import { DeletePerson } from '../components/DeletePerson'
import { usePhone as usePhoneNumbers } from '../hooks/usePhone'
import { byKind, channelHref, channelLabel, KIND_LABEL } from '../logic/channels'
import { timeApart } from '../logic/localTime'
import { narrowingOf } from '../logic/narrowing'
import { cityAndCountry } from '../logic/places'
import { OneLine } from '../../../platform/ui/OneLine'
import { ReminderChip, RemindSheetRow } from '../../../shell/reminders'

const monthYear = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`

/** A person on a phone. */
export function PhonePerson({ person }: { person: PersonResponse }) {
  const registry = useRegistry()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [more, setMore] = useState(false)
  const circles = useQuery(circlesQuery())
  const numbers = usePhoneNumbers()
  const region = numbers?.currentRegion()
  const now = useNow()
  const mine = useTimeZone()
  const today = useAccountToday()
  const last = useQuery(personTouchQuery(person.id)).data?.lastInTouch
  const owned = registry.personThings.map((t) => ({ kind: t.kind, ...t.useThings(person.id) }))
  const { blocks, picker } = useKindBlocks({
    of: { type: 'person', id: person.id },
    kinds: (['meeting', 'task', 'reading'] as const).filter((k) =>
      registry.relations.some((r) => r.type === k),
    ),
    owned,
    none: (kind) => `None ${kind === 'reading' ? 'from' : 'with'} ${calledBy(person)} yet`,
    titles: { reading: 'Recommended reading' },
    linkedRows: registry.personLinked,
    creatorFor: (kind) => registry.creates.find((c) => c.kind === kind) ?? null,
    sayAdd: true,
    resources: { title: person.name, projectId: null },
  })
  const working = person.roles.filter((r) => r.to === null)
  const before = person.roles.filter((r) => r.to !== null)
  // Written on them before there were roles: a name, with no page of its own.
  const typed = person.roles.length === 0 ? workplaceOf(person) : null
  const channels = byKind(person.channels)
  const phone = channels.find((c) => c.kind === 'phone')
  const email = channels.find((c) => c.kind === 'email')
  const theirs = person.circleIds.flatMap((id) => circles.data?.find((c) => c.id === id) ?? [])
  const apart = person.timeZone ? timeApart(now, person.timeZone, mine) : null
  const city = person.city ? person.city.split(', ')[0] : null
  const b = person.birthday
  // Every way to reach them past the first number and address, the buttons' (links, others).
  const others = channels.filter((c) => c !== phone && c !== email)
  const moreAbout = Boolean(
    person.city || person.hometown || before.length > 0 || person.note || others.length > 0,
  )
  const called = calledBy(person)
  const say = (value: string) =>
    channelLabel('phone', value, numbers ? (v) => numbers.formatPhone(v, region) : undefined)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex min-h-11 items-center gap-1 lg:hidden">
        <Link
          to="/people"
          className="-ml-1 flex min-h-11 flex-1 items-center gap-1 text-prose text-task-t"
        >
          <BackIcon size={20} aria-hidden="true" />
          People
        </Link>
        <Link
          to={`/people/${person.id}/edit${narrowingOf(params)}`}
          aria-label="Edit"
          className={`${ICON_BUTTON} size-11`}
        >
          <EditIcon size={20} aria-hidden="true" />
        </Link>
        <button
          type="button"
          onClick={() => setMore(true)}
          aria-label="More"
          className={`${ICON_BUTTON} size-11`}
        >
          <MoreIcon size={20} aria-hidden="true" />
        </button>
      </div>

      <header className="flex flex-col gap-2">
        <div className="flex items-center gap-3.5">
          <PersonPhoto person={person} />
          <div className="flex min-w-0 flex-col">
            <h1
              tabIndex={-1}
              title={person.name}
              className="truncate text-title text-ink focus:outline-none"
            >
              {person.name}
            </h1>
            {person.aliases.length > 0 && (
              <span className="truncate text-prose text-muted">
                {person.aliases.map((a) => a.name).join(', ')}
              </span>
            )}
          </div>
        </div>
        {typed && (
          <span className="flex items-center gap-1.5 text-prose text-muted">
            <KIND_ICON.organisation
              size={16}
              aria-hidden="true"
              className="shrink-0 text-organisation"
            />
            <OneLine className="font-medium text-organisation-t">{typed}</OneLine>
          </span>
        )}
        {working.map((r) => (
          <span key={r.organisationId} className="flex items-start gap-1.5 text-prose text-muted">
            <KIND_ICON.organisation
              size={16}
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-organisation"
            />
            {/* Side by side where both fit; else the company goes under the title. */}
            <span className="flex min-w-0 flex-wrap gap-x-1.5">
              {r.title && <span>{r.title}</span>}
              <Link
                to={registry.relationFor('organisation').to(r.organisationId)}
                className="font-medium text-organisation-t max-lg:tap"
              >
                {r.organisationName}
              </Link>
            </span>
          </span>
        ))}
        <ReminderChip
          thing={{ type: 'person', id: person.id, title: person.name }}
          className="self-start"
        />
      </header>

      <div className="grid grid-cols-3 gap-2.5">
        <Reach
          icon={CHANNEL_ICON.call}
          label="Call"
          href={phone ? channelHref('phone', phone.value) : null}
        />
        <Reach
          icon={CHANNEL_ICON.message}
          label="Message"
          href={phone ? `sms:${phone.value.replace(/[\s-]/g, '')}` : null}
        />
        <Reach
          icon={CHANNEL_ICON.email}
          label="Email"
          href={email ? channelHref('email', email.value) : null}
        />
      </div>

      <ul aria-label="Profile" className="rounded-phone border border-line bg-panel py-1">
        {apart && (
          <Line icon={TimeZoneIcon}>
            <span className="text-prose text-ink">
              {apart.clock}
              {city && ` in ${city}`}
            </span>
            <span className="text-ui text-muted">{apart.apart}</span>
          </Line>
        )}
        {b && (
          <Line
            icon={CakeIcon}
            tone="text-person"
            trail={
              <span className="inline-flex h-6 items-center rounded-control bg-person-bg px-2 text-ui font-medium text-person-t">
                {b.next.inDays === 0 ? 'Today' : `in ${b.next.inDays} days`}
              </span>
            }
          >
            <span className="text-prose text-ink">
              {weekdayOf(b.next.day, true)}, {MONTHS[Number(b.next.day.slice(5, 7)) - 1]}{' '}
              {Number(b.next.day.slice(8, 10))}
            </span>
            {b.lunarDate && (
              <span lang="zh-Hans" className="text-ui text-muted">
                {b.lunarDate.replace(/^农历/, '')}
              </span>
            )}
          </Line>
        )}
        {phone && (
          <Line icon={CHANNEL_ICON.call}>
            <a
              href={channelHref('phone', phone.value)}
              className="flex min-h-11 items-center font-mono text-prose text-ink"
            >
              {say(phone.value)}
            </a>
          </Line>
        )}
        <KeepInTouchRow person={person} />
        {last && (
          <Line icon={InTouchIcon}>
            <span className="text-prose text-ink">Last in touch {shortDay(last, today)}</span>
          </Line>
        )}
        {theirs.length > 0 && (
          <Line icon={CirclesIcon}>
            <span className="flex flex-wrap gap-1.5">
              {theirs.map((c) => (
                <span
                  key={c.id}
                  className="inline-flex h-6.5 items-center rounded-control bg-hover px-2.5 text-ui text-muted"
                >
                  {c.name}
                </span>
              ))}
            </span>
          </Line>
        )}
      </ul>

      <Timeline of={{ type: 'person', id: person.id }} filters logs />
      <MentionedWithoutAt of={{ type: 'person', id: person.id }} />

      {moreAbout && (
        <section aria-label={`More about ${called}`} className="flex flex-col gap-1.5">
          <h2 className="px-1 text-ui font-medium text-muted">More about {called}</h2>
          <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-2.5 rounded-phone border border-line bg-panel p-3.5 text-prose">
            {others.map((c, i) => (
              <Fact key={`${c.kind}-${i}`} name={c.label ?? KIND_LABEL[c.kind]}>
                <a
                  href={channelHref(c.kind, c.value)}
                  data-channel={c.kind}
                  title={c.value}
                  className={`block truncate text-ink ${c.kind === 'phone' ? 'font-mono' : ''}`}
                >
                  {c.kind === 'phone' ? say(c.value) : channelLabel(c.kind, c.value)}
                </a>
              </Fact>
            ))}
            {person.city && <Fact name="Lives in">{cityAndCountry(person.city)}</Fact>}
            {person.hometown && <Fact name="Hometown">{cityAndCountry(person.hometown)}</Fact>}
            {before.map((r) => (
              <Fact key={`${r.organisationId}-${r.to}`} name="Before">
                <span>{r.title ? `${r.title}, ${r.organisationName}` : r.organisationName}</span>
                <span className="text-ui text-muted">
                  {r.from ? `${monthYear(r.from)} to ` : 'To '}
                  {monthYear(r.to!)}
                </span>
              </Fact>
            ))}
            {person.note && (
              <Fact name="Notes">
                <NoteBody source={person.note} />
              </Fact>
            )}
          </dl>
        </section>
      )}

      {registry.personBlocks.map((Own, i) => (
        <Own key={`own-${i}`} personId={person.id} name={person.name} />
      ))}
      {blocks.map((block, i) => (
        <div key={i} className="min-w-0">
          {block}
        </div>
      ))}
      {picker}

      {more && (
        <BottomSheet title={person.name} onClose={() => setMore(false)}>
          <RemindSheetRow
            thing={{ type: 'person', id: person.id, title: person.name }}
            onPicked={() => setMore(false)}
          />
          <div className="px-4 pb-4">
            <DeletePerson person={person} onDeleted={() => navigate('/people')} />
          </div>
        </BottomSheet>
      )}
    </div>
  )
}

/** Call, Message, Email: a big tap each; without that way to reach them, greyed. */
function Reach({
  icon: Icon,
  label,
  href,
}: {
  icon: IconComponent
  label: string
  href: string | null
}) {
  const look =
    'flex h-16 flex-col items-center justify-center gap-1 rounded-phone border border-line bg-panel text-ui font-medium'
  return href ? (
    <a href={href} className={`${look} text-task-t`}>
      <Icon size={22} aria-hidden="true" />
      {label}
    </a>
  ) : (
    <span aria-disabled="true" className={`${look} text-muted opacity-60`}>
      <Icon size={22} aria-hidden="true" />
      {label}
    </span>
  )
}

function Line({
  icon: Icon,
  tone = 'text-muted',
  trail,
  children,
}: {
  icon: IconComponent
  tone?: string
  trail?: ReactNode
  children: ReactNode
}) {
  return (
    <li className="flex min-h-14 items-center gap-3 px-3.5 py-2">
      <Icon size={18} aria-hidden="true" className={`shrink-0 ${tone}`} />
      <span className="flex min-w-0 flex-1 flex-col">{children}</span>
      {trail}
    </li>
  )
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-ui text-muted">{name}</dt>
      <dd className="flex min-w-0 flex-col text-ink">{children}</dd>
    </div>
  )
}
