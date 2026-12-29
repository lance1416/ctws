import type { OrganisationResponse } from '@ctws/contracts'
import { useContext, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { keyLabel } from '../../../platform/keyboard/keys'
import { NoteBody } from '../../../platform/notes/NoteBody'
import { NameAndFact } from '../../../platform/ui/NameAndFact'
import { Avatar } from '../../../platform/ui/Avatar'
import { BUTTON, KEY } from '../../../platform/ui/buttonStyles'
import {
  EditIcon,
  KIND_ICON,
  PlacesIcon,
  TypeIcon,
  type IconComponent,
} from '../../../platform/ui/icons'
import { NewContext } from '../../../shell/creates'
import { useRegistry } from '../../../shell/registry'
import { ResourcesBlock } from '../../../shell/resources'
import { Timeline } from '../../../shell/timeline'
import { MentionedWithoutAt } from '../../../shell/unlinked'
import { OrganisationMark } from '../components/OrganisationMark'
import { useNarrowed } from '../hooks/useNarrowed'
import { ProjectNamed, StageOf } from '../components/Standing'
import { ReminderChip, RemindMore } from '../../../shell/reminders'

const TAG =
  'inline-flex h-5.5 max-w-full min-w-0 items-center gap-1 rounded-control bg-hover px-2 text-meta whitespace-nowrap text-muted'

/** A website as it is read: the host and path, without the scheme or a trailing slash. */
const siteWords = (url: string) => url.replace(/^https?:\/\//i, '').replace(/\/$/, '')

/**
 * Where the website link may go: an http(s) address only. The server refuses any other on write,
 * but a row from before that rule is drawn as words, never as a link that could run script.
 */
function safeHref(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null
  } catch {
    return null
  }
}

/**
 * An organisation's page: what it is and where at the head, with Log a
 * message; down the left what it is, who is there and which projects it is in; beside it the
 * timeline of what was said and done with it.
 */
export function OrganisationPage({ organisation: o }: { organisation: OrganisationResponse }) {
  const profiled =
    Boolean(o.website || o.city || o.note) ||
    o.people.now.length + o.people.before.length > 0 ||
    o.inProjects.length > 0
  return (
    <div className="@container/organisation flex flex-col gap-4">
      <OrganisationHead organisation={o} />
      {/* By the page's own width, as a person's is. */}
      <div
        className={`grid grid-cols-[minmax(0,1fr)] items-start gap-4 ${profiled ? 'lg:@min-[640px]/organisation:grid-cols-[17.5rem_minmax(0,1fr)]' : ''}`}
      >
        {profiled && <Profile organisation={o} />}
        {/* On the page's ground, as a person's is: a timeline is no block. */}
        <div className="flex min-w-0 flex-col gap-4">
          <ResourcesBlock
            owner={{ type: 'organisation', id: o.id }}
            title={o.name}
            projectId={null}
          />
          <Timeline of={{ type: 'organisation', id: o.id }} filters logs />
          <MentionedWithoutAt of={{ type: 'organisation', id: o.id }} />
        </div>
      </div>
    </div>
  )
}

function OrganisationHead({ organisation: o }: { organisation: OrganisationResponse }) {
  const narrowing = useNarrowed()
  const openNew = useContext(NewContext)
  const log = useRegistry().creates.find((c) => c.kind === 'communication')
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 lg:flex-nowrap lg:items-start">
      <OrganisationMark name={o.name} size={56} />
      {/* On a phone the name takes the rest of its line and wraps; the buttons go under, on the
          left. On a desk with no room beside the whole name they go under it, in line with it. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2 max-lg:contents">
        <div className="flex flex-col gap-1 max-lg:min-w-0 max-lg:flex-1 max-lg:basis-[calc(100%-5rem)] lg:min-w-72 lg:flex-auto">
          <h1
            title={o.name}
            tabIndex={-1}
            className="truncate text-title focus:outline-none max-lg:overflow-visible max-lg:whitespace-normal"
          >
            {o.name}
          </h1>
          <div className="flex flex-wrap items-center gap-1.5 empty:hidden lg:w-0 lg:min-w-full">
            {o.type && (
              <span className={TAG}>
                <TypeIcon size={12} aria-hidden="true" />
                <span title={o.type} className="truncate">
                  {o.type}
                </span>
              </span>
            )}
            {o.city && (
              <span className={TAG}>
                <PlacesIcon size={12} aria-hidden="true" />
                <span title={o.city} className="truncate">
                  {o.city}
                </span>
              </span>
            )}
            <ReminderChip thing={{ type: 'organisation', id: o.id, title: o.name }} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 max-sm:gap-x-2">
          {log && (
            <button type="button" onClick={() => openNew(log)} className={BUTTON.secondary}>
              <KIND_ICON.communication size={16} aria-hidden="true" />
              Log a message
              <kbd className={`${KEY} max-lg:hidden`}>{keyLabel('N X')}</kbd>
            </button>
          )}
          <Link to={`/organisations/${o.id}/edit${narrowing}`} className={BUTTON.secondary}>
            <EditIcon size={16} aria-hidden="true" />
            Edit
          </Link>
          <RemindMore thing={{ type: 'organisation', id: o.id, title: o.name }} />
        </div>
      </div>
    </div>
  )
}

/** About, People, In projects and Notes; a section with nothing to say is left out. */
function Profile({ organisation: o }: { organisation: OrganisationResponse }) {
  const personTo = useRegistry().relationFor('person').to
  return (
    <aside
      aria-label="Profile"
      // Over the blocks, two across.
      className="flex flex-col gap-5 rounded-container border border-line bg-panel p-4 lg:@max-[640px]/organisation:grid lg:@max-[640px]/organisation:grid-cols-2 lg:@max-[640px]/organisation:*:last:odd:col-span-2"
    >
      {(o.website || o.city) && (
        <Section title="About" icon={KIND_ICON.organisation}>
          <dl className="grid grid-cols-[4rem_minmax(0,1fr)] gap-x-3 gap-y-2 pl-6 text-ui">
            {o.website && (
              <Fact name="Website">
                <Website url={o.website} />
              </Fact>
            )}
            {o.city && <Fact name="City">{o.city}</Fact>}
          </dl>
        </Section>
      )}
      {o.people.now.length + o.people.before.length > 0 && (
        <Section
          title="People"
          icon={KIND_ICON.person}
          note={o.people.now.length > 0 ? `${o.people.now.length} now` : null}
        >
          <ul className="flex flex-col gap-2 pl-6">
            {o.people.now.map((p) => (
              <Holder key={p.personId} to={personTo(p.personId)} holder={p} />
            ))}
          </ul>
          {o.people.before.length > 0 && (
            <>
              <h3 className="pl-6 text-meta text-muted">Before</h3>
              <ul className="flex flex-col gap-2 pl-6">
                {o.people.before.map((p) => (
                  <Holder key={`${p.personId}-${p.to}`} to={personTo(p.personId)} holder={p} />
                ))}
              </ul>
            </>
          )}
        </Section>
      )}
      {o.inProjects.length > 0 && (
        <Section title="In projects" icon={KIND_ICON.project}>
          <ul className="flex flex-col gap-2 pl-6">
            {o.inProjects.map((s) => (
              <li key={s.projectId} className="min-w-0">
                <NameAndFact name={<ProjectNamed standing={s} />} fact={<StageOf standing={s} />} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      {o.note && (
        <Section title="Notes" icon={KIND_ICON.note}>
          <div className="text-prose">
            <NoteBody source={o.note} />
          </div>
        </Section>
      )}
    </aside>
  )
}

function Section({
  title,
  icon: Icon,
  note = null,
  children,
}: {
  title: string
  icon: IconComponent
  note?: string | null
  children: ReactNode
}) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2.5">
      <h2 className="flex items-center gap-2 text-ui font-medium text-ink">
        <Icon size={16} aria-hidden="true" className="text-muted" />
        {title}
        {note && <span className="text-meta font-normal text-muted">{note}</span>}
      </h2>
      {children}
    </section>
  )
}

/** The website as a link, its host and path; a link only to an http(s) address. */
export function Website({ url }: { url: string }) {
  const href = safeHref(url)
  if (!href) return <span className="block truncate">{url}</span>
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={url}
      className="block truncate text-ink hover:underline"
    >
      {siteWords(url)}
    </a>
  )
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="contents">
      {/* Meta's own line, centred on the value's first by its box (h-5 is that line). */}
      <dt className="flex h-5 items-center text-meta text-muted">{name}</dt>
      <dd className="min-w-0 text-ink">{children}</dd>
    </div>
  )
}

/** Someone who holds or held a role here: avatar, name, and the role under it. */
function Holder({
  to,
  holder,
}: {
  to: string
  holder: OrganisationResponse['people']['now'][number]
}) {
  return (
    <li>
      <Link to={to} className="flex min-w-0 items-center gap-2.5 hover:underline max-lg:min-h-11">
        <Avatar initials={holder.initials} photo={holder.avatarId} />
        <span className="flex min-w-0 flex-col">
          <span title={holder.name} className="truncate text-ui text-ink">
            {holder.name}
          </span>
          {holder.title && (
            <span title={holder.title} className="truncate text-meta text-muted">
              {holder.title}
            </span>
          )}
        </span>
      </Link>
    </li>
  )
}
