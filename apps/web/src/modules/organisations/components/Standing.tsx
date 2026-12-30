import type { ProjectStanding } from '@ctws/contracts'
import { Link } from 'react-router-dom'
import { LINK, UNDERLINE } from '../../../platform/ui/buttonStyles'
import { LAYER } from '../../../platform/ui/layers'
import { usePhone } from '../../../platform/ui/phone'
import { StageLabel } from '../../../platform/ui/StageLabel'
import { ThingName } from '../../../shell/inspector'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'

/** A project in a list's row, by its square and name, opening it; on a phone the row is one press. */
export function ProjectNamed({ standing }: { standing: ProjectStanding }) {
  const project = useEveryProject().data?.find((p) => p.id === standing.projectId)
  const phone = usePhone()
  const said = (
    <>
      {/* On the narrowest phone the name has its room. */}
      {project && (
        <span className="flex shrink-0 max-[340px]:hidden">
          <ProjectSquare project={project} />
        </span>
      )}
      <span title={standing.projectName} className={`truncate ${phone ? '' : UNDERLINE}`}>
        {standing.projectName}
      </span>
    </>
  )
  const look = 'inline-flex min-w-0 items-center gap-2 text-ui text-ink'
  if (phone) return <span className={look}>{said}</span>
  return (
    <Link to={`/projects/${standing.projectId}`} className={`relative ${LAYER.raised} ${look}`}>
      {said}
    </Link>
  )
}

/** A project named on a timeline line: its square and name, opening it. */
export function ProjectById({ id, name }: { id: string | null; name: string }) {
  const project = useEveryProject().data?.find((p) => p.id === id)
  if (!project) return <span>{name}</span>
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <ProjectSquare project={project} />
      <ThingName
        type="project"
        id={project.id}
        title={name}
        className={`truncate ${LINK} max-lg:tap`}
      >
        {name}
      </ThingName>
    </span>
  )
}

/** The stage of the node there related to it, or nothing when it has none. */
export function StageOf({ standing }: { standing: ProjectStanding | null }) {
  return standing?.stage ? <StageLabel name={standing.stage} quiet={false} /> : null
}
