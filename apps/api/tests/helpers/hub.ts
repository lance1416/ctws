import type { UserId, WorkspaceId } from '@ctws/contracts'
import { createProject, createTask } from './builders'
import { ok } from './deletions'
import { appWithUser, type Harness, type Opts, secondUser } from './harness'
import { addMember, inTeam, makeTeam } from './teams'
import { onTheWire } from './wire'

type Person = { at: Harness; id: UserId; home: WorkspaceId }

/** Ada and Bo, who are in two teams of Ada's, and Cy, who is in none and has things of his own. */
export async function hubWorld(opts: Opts & { zoneOfBo?: string }) {
  const personOf = async (at: Harness, givenName: string): Promise<Person> => {
    await ok(at, 'PATCH', '/auth/me', { givenName })
    const me = await ok<{ id: UserId; workspaceId: WorkspaceId }>(at, 'GET', '/auth/me')
    return { at, id: me.id, home: me.workspaceId }
  }
  const root = await appWithUser('ada@example.com', {
    ...opts,
    env: { teams: true, ...opts.env },
  })
  const ada = await personOf(root, 'Ada')
  const bo = await personOf(await secondUser(root, 'bo@example.com', opts.zoneOfBo), 'Bo')
  const cy = await personOf(await secondUser(root, 'cy@example.com'), 'Cy')
  const teams = [await makeTeam(root, root, 'First'), await makeTeam(root, root, 'Second')] as const
  // One moment for both, so that they come in the order in which they were made.
  for (const team of teams) await addMember(root, team, bo.at)
  const at = (who: Person, team?: WorkspaceId) => (team ? inTeam(who.at, team) : who.at)
  const projects = new Map<string, Awaited<ReturnType<typeof createProject>>>()
  return {
    root,
    ada,
    bo,
    cy,
    teams,
    at,
    /** A task of a team, or with none of a private workspace, in a project that it shares. */
    task: async (
      who: Person,
      team: WorkspaceId | undefined,
      title: string,
      fields?: Parameters<typeof createTask>[4],
    ) => {
      const key = team ?? who.home
      const project = projects.get(key) ?? (await createProject(at(who, team), 'Project'))
      projects.set(key, project)
      return createTask(at(who, team), project, title, undefined, fields)
    },
    wire: () => onTheWire([ada.home, bo.home, cy.home, ...teams]),
  }
}
export type HubWorld = Awaited<ReturnType<typeof hubWorld>>
