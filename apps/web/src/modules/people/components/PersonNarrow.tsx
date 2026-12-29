import { avatarInitials, workplaceOf } from '@ctws/core'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { OneLine } from '../../../platform/ui/OneLine'
import { calledBy } from '../logic/calledBy'
import { useNow } from '../../../platform/time/useNow'
import { Avatar } from '../../../platform/ui/Avatar'
import {
  CakeIcon,
  ContactIcon,
  DurationIcon,
  KeepInTouchIcon,
  KIND_ICON,
  PlacesIcon,
} from '../../../platform/ui/icons'
import { useTimeZone } from '../../../shell/auth'
import {
  InspectLink,
  NarrowBlocks,
  NarrowHead,
  useListAct,
  PropRow,
  PropRows,
  useNarrowKindBlocks,
} from '../../../shell/inspector'
import { useRegistry } from '../../../shell/registry'
import { Timeline } from '../../../shell/timeline'
import { usePeople } from '../hooks/usePeople'
import { byKind, channelHref, channelLabel } from '../logic/channels'
import { PEOPLE_ID } from '../logic/id'
import { theirTime } from '../logic/localTime'
import { cityAndCountry } from '../logic/places'
import { FACTS } from './Fact'
import { KeepInTouchFacts, LastInTouch } from './KeepInTouch'
import { ReminderChip } from '../../../shell/reminders'

/** A birthday this near is a tag under the name, as on the full page. */
const SOON_DAYS = 30
const TAG = 'inline-flex h-5.5 max-w-full items-center gap-1 rounded-small px-2 font-medium'

/** A person in the inspector. */
export function PersonNarrow({ id }: { id: string }) {
  const people = usePeople()
  const registry = useRegistry()
  const now = useNow()
  const mine = useTimeZone()
  const person = people.data?.find((p) => p.id === id)
  const owned = registry.personThings.map((t) => ({ kind: t.kind, ...t.useThings(id as never) }))
  const page = `/${PEOPLE_ID}/${id}`
  const blocks = useNarrowKindBlocks({
    of: { type: 'person', id },
    kinds: (['meeting', 'task', 'reading'] as const).filter((k) =>
      registry.relations.some((r) => r.type === k),
    ),
    owned,
    fullPage: page,
    titles: { reading: 'Reading' },
    none: (kind) => (kind === 'reading' ? 'None from them yet' : 'None with them yet'),
    linkedRows: registry.personLinked,
  })
  const act = useListAct()
  if (people.isSuccess && !person)
    return <p className="p-4 text-ui text-muted">This person is not here any more.</p>
  if (!person)
    return isUnread(people) ? (
      <BlockFailed what="person" onRetry={() => void people.refetch()} />
    ) : null
  const work = person.roles.filter((r) => r.to === null)
  // Written on them before there were roles: a name, with no page of its own.
  const typed = person.roles.length === 0 ? workplaceOf(person) : null
  const email = byKind(person.channels).find((c) => c.kind === 'email')
  const soon = person.birthday && person.birthday.next.inDays <= SOON_DAYS ? person.birthday : null
  return (
    <>
      <NarrowHead
        mark={<Avatar initials={avatarInitials(person)} photo={person.avatarId} size={40} />}
        title={person.name}
        tags={
          <>
            {work.map((r) => (
              <span
                key={r.organisationId}
                className="flex max-w-full flex-wrap items-center gap-1.5 text-muted *:min-w-0"
              >
                {r.title && <span>{r.title}</span>}
                <InspectLink
                  thing={{ type: 'organisation', id: r.organisationId }}
                  to={`/organisations/${r.organisationId}`}
                  className={`${TAG} bg-organisation-bg text-organisation-t hover:underline max-lg:tap`}
                >
                  <KIND_ICON.organisation size={12} className="shrink-0" aria-hidden="true" />
                  <OneLine>{r.organisationName}</OneLine>
                </InspectLink>
              </span>
            ))}
            {typed && (
              <span className={`${TAG} bg-organisation-bg text-organisation-t`}>
                <KIND_ICON.organisation size={12} className="shrink-0" aria-hidden="true" />
                <OneLine>{typed}</OneLine>
              </span>
            )}
            {soon && (
              <span className={`${TAG} bg-person-bg text-person-t`}>
                <CakeIcon size={12} aria-hidden="true" />
                {soon.next.inDays === 0 ? 'Today' : `In ${soon.next.inDays} days`}
              </span>
            )}
            <LastInTouch personId={person.id} />
            <ReminderChip thing={{ type: 'person', id, title: person.name }} />
          </>
        }
      />
      <PropRows>
        <PropRow icon={ContactIcon} label="Email">
          {email && (
            <a
              href={channelHref(email.kind, email.value)}
              title={email.value}
              className="hover:underline max-lg:tap"
            >
              {channelLabel(email.kind, email.value)}
            </a>
          )}
        </PropRow>
        <PropRow icon={PlacesIcon} label="Lives in">
          {person.city && cityAndCountry(person.city)}
        </PropRow>
        <PropRow icon={DurationIcon} label="Local time">
          {person.timeZone && (
            <span className="font-mono tabular-nums">{theirTime(now, person.timeZone, mine)}</span>
          )}
        </PropRow>
      </PropRows>
      <section
        aria-label="Keep in touch"
        className="flex flex-col gap-2.5 border-t border-line px-4 py-3"
      >
        <h3 className="flex items-center gap-2 text-ui font-medium text-ink">
          <KeepInTouchIcon size={16} aria-hidden="true" className="text-muted" />
          Keep in touch
        </h3>
        <dl className={FACTS}>
          <KeepInTouchFacts person={person} />
        </dl>
      </section>
      <NarrowBlocks
        blocks={[
          ...blocks,
          {
            key: 'timeline',
            title: 'Timeline',
            last: true,
            body: (
              <Timeline
                of={{ type: 'person', id }}
                last={5}
                everything={{ label: `Everything with ${calledBy(person)}`, to: page }}
              />
            ),
          },
        ]}
      />
      {/* What the block it was opened from offers, such as Remove from Job hunt. */}
      {act && <div className="px-4 pt-2 pb-4">{act}</div>}
    </>
  )
}
