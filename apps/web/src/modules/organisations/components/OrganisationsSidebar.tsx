import type { OrganisationResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { Link, NavLink, useSearchParams } from 'react-router-dom'
import { OneLine } from '../../../platform/ui/OneLine'
import { SidebarWaiting } from '../../../platform/ui/SidebarWaiting'
import { organisationsQuery, overviewQuery } from '../api'
import { isTouched, narrowed, overviewHref } from '../logic/overviewHref'
import { byFile, OTHER, pluralType } from '../logic/types'
import { OrganisationMark } from './OrganisationMark'

const ROW = ({ isActive }: { isActive: boolean }) =>
  `mx-1.5 flex h-7.5 items-center gap-2 rounded-control px-2 text-ui hover:bg-hover ${
    isActive ? 'bg-select font-medium text-ink' : 'text-ink'
  }`

/**
 * The Organisations sidebar's list: every organisation, grouped A to Z, and
 * above it All and every type used, as the overview has them. A type (`?type=`) narrows
 * the list, and the overview's table with it, whose own filter it leaves as it is.
 */
export function OrganisationsSidebar() {
  const organisations = useQuery(organisationsQuery())
  const overview = useQuery(overviewQuery())
  const [params] = useSearchParams()
  const type = params.get('type')
  const touched = isTouched(params)
  const shown = (organisations.data ?? []).filter((o) => ofType(o, type)).sort(byFile)
  const groups = new Map<string, OrganisationResponse[]>()
  for (const o of shown) {
    groups.set(o.sortKey, [...(groups.get(o.sortKey) ?? []), o])
  }
  const offered = [
    ...(overview.data?.types ?? []).map((t) => t.type),
    ...(overview.data?.untyped ? [OTHER] : []),
  ]
  return (
    <nav
      aria-label="Organisations"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-2 *:shrink-0"
    >
      <div role="group" aria-label="Type" className="flex flex-wrap gap-0.5 px-2.5 pb-1.5">
        <TypeTab to={overviewHref(null, touched)} on={type === null}>
          All
        </TypeTab>
        {offered.map((t) => (
          <TypeTab key={t} to={overviewHref(t, touched)} on={type === t}>
            {t === OTHER ? OTHER : pluralType(t)}
          </TypeTab>
        ))}
      </div>
      {organisations.isPending && <SidebarWaiting />}
      {isUnread(organisations) && (
        <BlockFailed what="organisations" onRetry={() => void organisations.refetch()} />
      )}
      {[...groups].map(([letter, filed]) => (
        <section key={letter} aria-label={letter}>
          <h3 className="px-3.5 pt-2.5 pb-1 text-meta text-muted">{letter}</h3>
          <ul className="flex flex-col gap-px">
            {filed.map((o) => (
              <li key={o.id} data-organisation-row={o.id}>
                <NavLink to={`/organisations/${o.id}${narrowed(type, touched)}`} className={ROW}>
                  <OrganisationMark name={o.name} />
                  <OneLine className="flex-1">{o.name}</OneLine>
                </NavLink>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  )
}

/** Whether an organisation is of the type picked; `Other` is those with none. */
export const ofType = (o: OrganisationResponse, type: string | null) =>
  type === null || (type === OTHER ? o.type === null : o.type === type)

function TypeTab({ to, on, children }: { to: string; on: boolean; children: string }) {
  return (
    <Link
      to={to}
      aria-current={on ? 'true' : undefined}
      className={`inline-flex h-7 max-w-full items-center rounded-control px-2.5 text-meta font-medium ${
        on ? 'chosen bg-select text-ink' : 'text-muted hover:bg-hover hover:text-ink'
      }`}
    >
      <OneLine>{children}</OneLine>
    </Link>
  )
}
