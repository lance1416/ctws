import type { ProjectColor, Team } from '@ctws/contracts'
import { useFormSpace } from '../../platform/http/formSpace'
import { TeamIcon } from '../../platform/ui/icons'
import { useMe } from '../auth'

/** A lookup, not a template: Tailwind only emits classes it can see. */
export const TEAM_TINT: Record<ProjectColor, string> = {
  blue: 'border-project-blue/30 bg-project-blue/12 text-project-blue',
  amber: 'border-project-amber/30 bg-project-amber/12 text-project-amber',
  green: 'border-project-green/30 bg-project-green/12 text-project-green',
  violet: 'border-project-violet/30 bg-project-violet/12 text-project-violet',
  red: 'border-project-red/30 bg-project-red/12 text-project-red',
  olive: 'border-project-olive/30 bg-project-olive/12 text-project-olive',
  teal: 'border-project-teal/30 bg-project-teal/12 text-project-teal',
  pink: 'border-project-pink/30 bg-project-pink/12 text-project-pink',
}

/** The colour alone, for the icon without its box. */
export const TEAM_TEXT: Record<ProjectColor, string> = {
  blue: 'text-project-blue',
  amber: 'text-project-amber',
  green: 'text-project-green',
  violet: 'text-project-violet',
  red: 'text-project-red',
  olive: 'text-project-olive',
  teal: 'text-project-teal',
  pink: 'text-project-pink',
}

const SIZE = {
  24: { box: 'size-6', round: 'rounded-control', icon: 14 },
  32: { box: 'size-8', round: 'rounded-control', icon: 16 },
  40: { box: 'size-10', round: 'rounded-container', icon: 22 },
  48: { box: 'size-12', round: 'rounded-container', icon: 26 },
}

/** A team's mark: its colour behind the same icon, where a project has its initials. */
export function TeamMark({ color, size }: { color: ProjectColor; size: keyof typeof SIZE }) {
  const { box, round, icon } = SIZE[size]
  return (
    // The tint lets through what is under it: on the page's ground it looks as it does on a card.
    <span aria-hidden="true" className={`inline-flex shrink-0 bg-panel ${round}`}>
      <span className={`grid place-items-center border ${box} ${round} ${TEAM_TINT[color]}`}>
        <TeamIcon size={icon} />
      </span>
    </span>
  )
}

/** A team by its name, in its colour: which one a page is of. */
export function TeamTag({ team: { name, color } }: { team: Pick<Team, 'name' | 'color'> }) {
  return (
    <span
      className={`inline-flex h-5 max-w-full items-center gap-1 rounded-control border px-1.5 text-meta font-medium ${TEAM_TINT[color]}`}
    >
      <TeamIcon size={12} aria-hidden="true" className="shrink-0" />
      <span title={name} className="truncate text-ink">
        {name}
      </span>
    </span>
  )
}

/** The icon of the page's own team, or of the one a form goes to, in its colour. */
export function ThisTeamIcon() {
  const id = useFormSpace()
  const team = useMe().data?.teams.find((t) => t.id === id)
  return (
    <TeamIcon
      size={16}
      aria-hidden="true"
      className={`shrink-0 ${team ? TEAM_TEXT[team.color] : 'text-muted'}`}
    />
  )
}
