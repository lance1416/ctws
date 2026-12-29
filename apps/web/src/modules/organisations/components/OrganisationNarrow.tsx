import { useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { OneLine } from '../../../platform/ui/OneLine'
import { Avatar } from '../../../platform/ui/Avatar'
import { KIND_ICON, PlacesIcon, TypeIcon } from '../../../platform/ui/icons'
import { NarrowBlocks, NarrowHead, NarrowRow, PropRow, PropRows } from '../../../shell/inspector'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { Timeline } from '../../../shell/timeline'
import { organisationsQuery } from '../api'
import { useNarrowed } from '../hooks/useNarrowed'
import { ORGANISATIONS_ID } from '../logic/id'
import { Website } from '../pages/OrganisationPage'
import { Merged } from './Merged'
import { OrganisationMark } from './OrganisationMark'
import { StageOf } from './Standing'
import { ReminderChip } from '../../../shell/reminders'

const TAG = 'inline-flex h-5.5 max-w-full items-center gap-1 rounded-small bg-hover px-2 text-muted'

/** An organisation in the inspector. */
export function OrganisationNarrow({ id }: { id: string }) {
  const organisations = useQuery(organisationsQuery())
  const projects = useEveryProject()
  const narrowing = useNarrowed()
  const o = organisations.data?.find((x) => x.id === id)
  if (organisations.isSuccess && !o)
    return (
      <Merged
        id={id}
        otherwise={
          <p className="p-4 text-ui text-muted">This organisation is not here any more.</p>
        }
      >
        {(kept) => <OrganisationNarrow id={kept.id} />}
      </Merged>
    )
  if (!o)
    return isUnread(organisations) ? (
      <BlockFailed what="organisation" onRetry={() => void organisations.refetch()} />
    ) : null
  const page = `/${ORGANISATIONS_ID}/${o.id}${narrowing}`
  return (
    <>
      <NarrowHead
        mark={<OrganisationMark name={o.name} size={40} />}
        title={o.name}
        tags={
          <>
            {o.type && (
              <span className={TAG}>
                <TypeIcon size={12} className="shrink-0" aria-hidden="true" />
                <OneLine>{o.type}</OneLine>
              </span>
            )}
            {o.city && (
              <span className={TAG}>
                <PlacesIcon size={12} className="shrink-0" aria-hidden="true" />
                <OneLine>{o.city}</OneLine>
              </span>
            )}
            <ReminderChip thing={{ type: 'organisation', id, title: o.name }} />
          </>
        }
      />
      <PropRows>
        <PropRow icon={KIND_ICON.organisation} label="Website">
          {o.website && <Website url={o.website} />}
        </PropRow>
      </PropRows>
      <NarrowBlocks
        blocks={[
          {
            key: 'people',
            title: 'People',
            count: `${o.people.now.length} now`,
            empty: o.people.now.length === 0 ? 'Nobody there now' : null,
            all: o.people.now.length > 5 ? { label: `All ${o.people.now.length}`, to: page } : null,
            body: (
              <ul className="flex flex-col">
                {o.people.now.slice(0, 5).map((p) => (
                  <NarrowRow
                    key={p.personId}
                    mark={<Avatar initials={p.initials} photo={p.avatarId} />}
                    thing={{ type: 'person', id: p.personId }}
                    to={`/people/${p.personId}`}
                    title={p.name}
                    fact={p.title}
                  />
                ))}
              </ul>
            ),
          },
          {
            key: 'projects',
            title: 'In projects',
            count: o.inProjects.length,
            all: o.inProjects.length > 5 ? { label: `All ${o.inProjects.length}`, to: page } : null,
            empty: o.inProjects.length === 0 ? 'In no project' : null,
            body: (
              <ul className="flex flex-col">
                {o.inProjects.slice(0, 5).map((s) => {
                  const project = projects.data?.find((p) => p.id === s.projectId)
                  return (
                    <NarrowRow
                      key={s.projectId}
                      mark={project && <ProjectSquare project={project} />}
                      thing={{ type: 'project', id: s.projectId }}
                      to={`/projects/${s.projectId}`}
                      title={project?.name ?? ''}
                      fact={<StageOf standing={s} />}
                    />
                  )
                })}
              </ul>
            ),
          },
          {
            key: 'timeline',
            title: 'Timeline',
            last: true,
            body: (
              <Timeline
                of={{ type: 'organisation', id: o.id }}
                last={5}
                everything={{ label: `Everything with ${o.name}`, to: page }}
              />
            ),
          },
        ]}
      />
    </>
  )
}
