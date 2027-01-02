import { type WorkspaceId, workspaceId } from '@ctws/contracts'

/**
 * Which workspace a page shows, by its address alone: `/t/<id>/…` is a team's, any other the
 * person's own. `base` is what the router takes off, so the rest of the address is the same in both.
 */
export type Space = { team: WorkspaceId | null; base: string }

export function spaceOf(pathname: string): Space {
  const [, first, second] = pathname.split('/')
  const id = workspaceId.safeParse(first === 't' ? second : undefined)
  return id.success ? { team: id.data, base: `/t/${id.data}` } : { team: null, base: '/' }
}

/** An address's path as the router knows it, without the workspace. */
export function pathIn(pathname: string): string {
  const { team, base } = spaceOf(pathname)
  return team ? pathname.slice(base.length) || '/' : pathname
}

const pathname = () => (typeof window === 'undefined' ? '/' : window.location.pathname)

/**
 * The workspace of this page. Another one is another page load, so nothing that is held in memory
 * can go from one to the other.
 */
export const space: Space = spaceOf(pathname())

/** Where the browser is now, as the router knows it: at once, before the page is drawn again. */
export const pathNow = (): string => pathIn(pathname())

/** The address of a page of a workspace, from the path that the router knows. */
export const addressIn = (team: WorkspaceId | null, path: string): string =>
  team ? `/t/${team}${path}` : path

/**
 * The name under which the browser keeps something that says what is in a workspace, so that one
 * never shows it in another. A private page's is `key` itself.
 */
export const spaceKey = (key: string, team = space.team): string =>
  team ? `t/${team}:${key}` : key

/** What a query of another workspace is kept under, beside the page's own of the same name. */
export const keyIn = (team: WorkspaceId | null, key: readonly unknown[]): readonly unknown[] =>
  isElsewhere(team) ? [...key, 'of', team] : key

/** Whether it is another workspace than the one of the page. */
export const isElsewhere = (team: WorkspaceId | null): team is WorkspaceId =>
  team !== null && team !== space.team
