import type { HubSource, Mine } from '../../shell/hub'
import { readyTasks, todayTasks } from './lists'
import { givenAt } from './queries'

/** Of a team, the tasks with the person's name; of a private workspace all, which have no person. */
const his = (at: Mine) => (at.isTeam ? at.by : undefined)

/** The tasks of a person's own day. */
export const taskHub: HubSource = {
  today: (q, at) => todayTasks(q, at, his(at)),

  ready: async (q, at) => {
    const rows = await readyTasks(q, at, his(at), at.isTeam)
    const fresh = rows.filter((t) => t.isNewToMe).map((t) => t.id)
    const given = await givenAt(q, at.workspaceId, fresh)
    return rows.map((t) => ({
      ...t,
      newSince: t.isNewToMe ? (given.get(t.id) ?? t.createdAt) : null,
    }))
  },
}
