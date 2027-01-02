import type { HubPart, Mine } from '../../shell/hub'
import { calendarTasks, readyTasks, todayTasks } from './lists'
import { givenAt, listMyWork, listReviewWeeks, listTeamReview } from './queries'

/** Of a team, the tasks with the person's name; of a private workspace all, which have no person. */
const his = (at: Mine) => (at.isTeam ? at.by : undefined)

/** The tasks of a person's own day. */
export const taskHub: HubPart<'today' | 'ready' | 'tasks' | 'work' | 'review' | 'weeks'> = {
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

  tasks: (q, at, range) => calendarTasks(q, at, range, his(at)),

  work: (q, at, range) => listMyWork(q, at.workspaceId, at.zone, range, at.by),

  review: (q, at, range) => listTeamReview(q, at.workspaceId, at.zone, range, at.by, at.now),

  weeks: async (q, at) => {
    const weeks = await listReviewWeeks(q, at.workspaceId, at.zone, at.now, his(at))
    // Newest first. What a team did before the person's first says nothing of them.
    return at.isTeam ? weeks.slice(0, weeks.findLastIndex((w) => w.finished > 0) + 1) : weeks
  },
}
