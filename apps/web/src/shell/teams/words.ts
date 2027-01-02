import type { TeamRole } from '@ctws/contracts'

export const ROLE: Record<TeamRole, string> = { owner: 'Owner', member: 'Member' }

export const peopleWords = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`

/** Removing somebody ends every open link into the team, which they may have. */
export const removeQuestion = (name: string, team: string, hasOpenLinks: boolean) =>
  `Remove ${name} from ${team}? They cannot open it from now on. ` +
  `What they wrote stays, with their name.${hasOpenLinks ? ' Open invitation links stop working.' : ''}`

export const leaveQuestion = (team: string) =>
  `Leave ${team}? You cannot open it from now on. What you wrote stays, with your name.`
