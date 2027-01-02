import type { ComponentType, ReactNode } from 'react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { space } from '../../platform/http/space'
import { Avatar } from '../../platform/ui/Avatar'
import {
  ForwardIcon,
  InboxIcon,
  KIND_ICON,
  PLACE_ICON,
  RemindIcon,
  SETTINGS_ICON,
  WrapUpIcon,
  type IconComponent,
} from '../../platform/ui/icons'
import { KIND_TEXT } from '../../platform/ui/kinds'
import { initialsOf, useAccountToday, useMe } from '../auth/useMe'
import { ProjectSquare, useProjects } from '../projects'
import { OpensBeside } from '../inspector'
import { useRegistry } from '../registry'
import { RemindersCount, remindersList } from '../reminders/RemindersToday'
import { SearchDialog } from '../search/SearchDialog'
import { useSearchWords } from '../search/where'
import { SETTINGS_PATH, settingsPath } from '../settings/paths'
import { INSPECT } from './inspectorAddress'
import { PhoneHead } from './PhoneHead'
import { BuildVersion } from './StatusBar'
import { PLACES } from './places'

/**
 * Everything a phone has no tab for; last, which release this is, as a phone has no status bar.
 */
export function More() {
  const registry = useRegistry()
  const [searching, setSearching] = useState(false)
  const searchWords = useSearchWords()
  const all = useProjects().data ?? []
  const inbox = all.find((p) => p.isInbox)
  const projects = all.filter((p) => !p.isInbox)
  const waiting = inbox ? (registry.projectCount?.(inbox) ?? 0) : 0
  const me = useMe().data
  const today = useAccountToday()
  const review = registry.pinned.find((p) => p.to === '/review')
  // In the icon bar's order; People have a tab of their own.
  const at = (to: string) => PLACES.findIndex((p) => p.to === to)
  const kinds = registry.kinds
    .filter((k) => k.to !== '/people')
    .toSorted((a, b) => at(a.to) - at(b.to))
  const iconOf = (label: string) => {
    const relation = registry.relations.find((r) => r.plural === label)
    return relation
      ? { icon: KIND_ICON[relation.type as keyof typeof KIND_ICON], type: relation.type }
      : null
  }
  return (
    <div className="flex flex-col gap-4">
      <PhoneHead title="More" />
      {me && (
        <Group label="Profile">
          <li>
            <Link to={settingsPath('profile')} className={`${ROW} min-h-16`}>
              <Avatar initials={initialsOf(me)} photo={me.avatarId} size={40} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">{me.name ?? me.email}</span>
                {me.username && (
                  <span className="truncate text-meta text-muted">@{me.username}</span>
                )}
              </span>
              <ForwardIcon size={16} aria-hidden="true" className="text-muted" />
            </Link>
          </li>
        </Group>
      )}
      <button
        type="button"
        onClick={() => setSearching(true)}
        className="flex h-11 items-center gap-2.5 rounded-container bg-hover px-3 text-left text-prose text-muted"
      >
        <PLACE_ICON.search size={18} aria-hidden="true" className="shrink-0" />
        <span className="truncate">{searchWords.title}</span>
      </button>

      <Group title="Pages">
        <Row to="/" icon={PLACE_ICON.workbench} label="Workbench" />
        {review && (
          <Row
            to={review.moreTo?.(today) ?? review.to}
            icon={PLACE_ICON.review}
            label={review.label}
            Count={review.MoreCount}
          />
        )}
        {/* A reminder is its maker's alone, and a team's pages show what every member has. */}
        {!space.team && (
          <li>
            <OpensBeside
              thing={{ type: 'list', id: remindersList.name }}
              to={`?${INSPECT}=list:${remindersList.name}`}
              className={ROW}
            >
              <RemindIcon size={20} aria-hidden="true" className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate">Reminders</span>
              <span className="text-ui text-muted tabular-nums">
                <RemindersCount />
              </span>
              <ForwardIcon size={16} aria-hidden="true" className="text-muted" />
            </OpensBeside>
          </li>
        )}
        {registry.wrapUp && (
          <Row to={registry.wrapUp.to()} icon={WrapUpIcon} label="Wrap up the day" />
        )}
      </Group>

      <Group title="Lists">
        {kinds.map((k) => {
          const look = iconOf(k.label)
          return (
            <Row
              key={k.to}
              to={k.to}
              icon={look?.icon ?? KIND_ICON.project}
              tone={
                look
                  ? (KIND_TEXT[look.type as keyof typeof KIND_TEXT] ?? 'text-muted')
                  : 'text-muted'
              }
              label={k.label}
              Count={k.MoreCount ?? k.Count}
            />
          )
        })}
      </Group>

      <Group title="Projects">
        <li>
          {/* There before the projects are read; until then it leads to where the Inbox heads. */}
          <Link
            to={inbox ? `/projects/${inbox.id}` : '/projects'}
            aria-label={waiting > 0 ? `Inbox, ${waiting} open` : undefined}
            className={ROW}
          >
            {/* In a project square's place, so the names line up. */}
            <span className="grid size-5 shrink-0 place-items-center">
              <InboxIcon size={18} aria-hidden="true" className="text-muted" />
            </span>
            <span className="min-w-0 flex-1 truncate">Inbox</span>
            {waiting > 0 && <span className="text-ui text-muted tabular-nums">{waiting}</span>}
            <ForwardIcon size={16} aria-hidden="true" className="text-muted" />
          </Link>
        </li>
        {projects.map((p) => (
          <li key={p.id}>
            <Link to={`/projects/${p.id}`} className={ROW}>
              <ProjectSquare project={p} />
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              {registry.projectCount && (
                <span className="text-ui text-muted tabular-nums">{registry.projectCount(p)}</span>
              )}
              <ForwardIcon size={16} aria-hidden="true" className="text-muted" />
            </Link>
          </li>
        ))}
      </Group>

      <Group label="Settings">
        <li>
          <Link to={SETTINGS_PATH} className={ROW}>
            <SETTINGS_ICON.preferences size={18} aria-hidden="true" className="text-muted" />
            <span className="min-w-0 flex-1 truncate">Settings</span>
            <ForwardIcon size={16} aria-hidden="true" className="text-muted" />
          </Link>
        </li>
      </Group>

      <p className="py-4 text-center text-meta text-muted tabular-nums">
        <BuildVersion />
      </p>

      {searching && <SearchDialog onClose={() => setSearching(false)} />}
    </div>
  )
}

const ROW =
  'flex min-h-12 items-center gap-3 border-b border-line px-3.5 text-row text-ink last:border-b-0 hover:bg-hover'

/** Rows under a heading, or with only a name for a screen reader when they need no heading. */
function Group({
  title,
  label,
  children,
}: {
  title?: string
  label?: string
  children: ReactNode
}) {
  return (
    <section aria-label={title ?? label} className="flex flex-col gap-1.5">
      {title && <h2 className="px-1 text-ui font-medium text-muted">{title}</h2>}
      <ul className="overflow-hidden rounded-phone border border-line bg-panel [&>li:last-child>a]:border-b-0">
        {children}
      </ul>
    </section>
  )
}

function Row({
  to,
  icon: Icon,
  tone = 'text-muted',
  label,
  Count,
}: {
  to: string
  icon: IconComponent
  tone?: string
  label: string
  Count?: ComponentType | undefined
}) {
  return (
    <li>
      <Link to={to} className={ROW}>
        <Icon size={20} aria-hidden="true" className={`shrink-0 ${tone}`} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {Count && (
          <span className="text-ui text-muted tabular-nums">
            <Count />
          </span>
        )}
        <ForwardIcon size={16} aria-hidden="true" className="text-muted" />
      </Link>
    </li>
  )
}
