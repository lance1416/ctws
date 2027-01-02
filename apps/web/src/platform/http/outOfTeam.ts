import { type Team, type WorkspaceId, workspaceId } from '@ctws/contracts'
import { z } from 'zod'
import { space } from './space'

/** The team that was closed to the person; no name when the page never had it. */
const left = z.object({ id: workspaceId, name: z.string().nullable() })
type LeftTeam = z.infer<typeof left>

/** Under the account: the next to sign in in this tab may be somebody else. */
const keyOf = (account: string) => `ctws.left-team.${account}`

/** Whose page this is, their private workspace, and what they call the page's team. */
let page: { account: string; home: WorkspaceId; name: string | null } | null = null
let listener: (() => void) | null = null
let told = false

/** This page is closed to the person; the next one is on its way, which can take a while. */
export const isClosed = () => told

/**
 * Closes the page. A browser can keep it whole and show it again on Back, with nothing in it that
 * would ask its team for anything: it then leaves once more.
 */
function close(): void {
  if (told) return
  told = true
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) window.location.replace('/')
  })
}

type Account = { id: string; workspaceId: WorkspaceId; teams?: readonly Team[] }

/**
 * Who reads this page, as the server last said. Of somebody who was taken out it names the team no
 * more, so the name from before is kept. A page that asks its team for nothing ends here too. The
 * answer to a sign-in does not have the teams.
 */
export function teamPageIs({ id, workspaceId: home, teams }: Account): void {
  const team = teams?.find((t) => t.id === space.team)
  page = { account: id, home, name: team?.name ?? (page?.account === id ? page.name : null) }
  if (space.team && teams && !team) outOfTeam()
}

/**
 * The page's own team refused it: told once, whatever number of requests was refused. Without a
 * listener the private workspace is loaded.
 */
export function onOutOfTeam(next: () => void): () => void {
  listener = next
  return () => {
    if (listener === next) listener = null
  }
}

/** Tells that the page is closed to the person, once in its life. */
export function outOfTeam(): void {
  if (told) return
  close()
  // The address of their private workspace, written as a team's: no team was closed to them.
  const isHome = space.team === page?.home
  if (listener) listener()
  else leaveTeamPage(space.team && !isHome ? { id: space.team, name: page?.name ?? null } : null)
}

/**
 * Loads the private workspace, which says so once: the team goes through sessionStorage, under the
 * account. Also for "Leave", from any page.
 */
export function leaveTeamPage(team: LeftTeam | null): void {
  close()
  try {
    if (page && team) {
      // Back, or an old address of it, opens a page that has no name: the line keeps the one it had.
      const before = leftTeam(page.account)
      const name = team.name ?? (before?.id === team.id ? before.name : null)
      window.sessionStorage.setItem(keyOf(page.account), JSON.stringify({ id: team.id, name }))
    }
  } catch {
    // Refused: the workspace opens without the line.
  }
  window.location.replace('/')
}

/** The team that this tab closed to the account, until the person has closed the line about it. */
export function leftTeam(account: string): LeftTeam | null {
  try {
    const kept = window.sessionStorage.getItem(keyOf(account))
    return kept ? (left.safeParse(JSON.parse(kept)).data ?? null) : null
  } catch {
    return null
  }
}

export function forgetLeftTeam(account: string): void {
  try {
    window.sessionStorage.removeItem(keyOf(account))
  } catch {
    // Refused: nothing was kept.
  }
}
