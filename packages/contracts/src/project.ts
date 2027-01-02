import { z } from 'zod'
import { projectId, stageId, workspaceId } from './id'
import { calendarDate, instant, nameText, ifStillOf, patchOf, replacedOf } from './common'
import { LIST_PAGE, pageInfo, pageQuery } from './page'

/**
 * A project's colour is one of eight names, each a `--color-project-<name>`
 * token; the square is a solid fill with the initials in white, the same hex in light and dark.
 */
export const projectColors = [
  'blue',
  'amber',
  'green',
  'violet',
  'red',
  'olive',
  'teal',
  'pink',
] as const
export const projectColor = z.enum(projectColors)
export type ProjectColor = z.infer<typeof projectColor>

/** One or two characters on the square; taken from the name unless given. */
const initials = z.string().trim().min(1).max(2)

export const projectParams = z.object({ id: projectId }).strict()

export const createProjectBody = z
  .object({
    /** Named by the page: a create sent again with it makes no other. */
    id: projectId.optional(),
    name: nameText,
    /** A colour not yet used is chosen when left out. */
    color: projectColor.optional(),
    initials: initials.optional(),
  })
  .strict()

const projectValues = {
  name: nameText,
  color: projectColor,
  initials,
  /** What it is for; null takes it away. */
  purpose: z.string().trim().min(1).max(500).nullable(),
  /** The day it should end by; null takes it away. */
  endDate: calendarDate.nullable(),
  archived: z.boolean(),
}
export const updateProjectBody = patchOf({ ...projectValues, ifStill: ifStillOf(projectValues) })

/** One of a project's stages, with how many live tasks are at it. */
export const stageResponse = z.object({
  id: stageId,
  name: z.string(),
  collapsed: z.boolean(),
  count: z.number().int().nonnegative(),
})
export type StageResponse = z.infer<typeof stageResponse>

const stageName = z.string().trim().min(1).max(60)

/**
 * A project's stages as a whole list: the order given is the order; an entry with an
 * `id` renames that stage, one without is new, a stage left out is removed (only an unused one
 * may be). `mergeInto` moves this stage's tasks into another and drops it.
 */
export const putStagesBody = z
  .object({
    stages: z
      .array(
        z
          .object({
            id: stageId.optional(),
            name: stageName,
            collapsed: z.boolean().optional(),
            mergeInto: stageId.optional(),
          })
          .strict()
          .refine((s) => s.mergeInto === undefined || s.id !== undefined, {
            message: 'only an existing stage can be merged into another',
            path: ['mergeInto'],
          }),
      )
      .max(50),
  })
  .strict()
export type PutStagesBody = z.infer<typeof putStagesBody>

export const stagesResponse = z.object({ stages: z.array(stageResponse) })
export type StagesResponse = z.infer<typeof stagesResponse>

/** A project, with the counts modules add to it, each under the name its module registered. */
export const projectResponse = z.object({
  id: projectId,
  workspaceId,
  name: z.string(),
  color: projectColor,
  initials: z.string(),
  purpose: z.string().nullable(),
  endDate: calendarDate.nullable(),
  isInbox: z.boolean(),
  rank: z.string(),
  archivedAt: instant.nullable(),
  createdAt: instant,
  columns: z.record(z.string(), z.number().int().nonnegative()),
  /** In the project's order; empty when nothing in it has a stage. */
  stages: z.array(stageResponse),
  /** The latest week's line on how it is going, for the head: "Week of Oct 12". */
  latestLine: z.object({ week: calendarDate, line: z.string() }).nullable(),
})

const { name, purpose, endDate } = projectResponse.shape
export const changedProjectResponse = projectResponse.extend(
  replacedOf({
    name,
    color: projectColor,
    initials: z.string(),
    purpose,
    endDate,
    archived: z.boolean(),
  }),
)

/** A week, by its Monday: the review's weeks start there. */
const monday = calendarDate.refine((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 1, {
  message: 'a week is named by its Monday',
})

export const projectWeekParams = z.object({ id: projectId, week: monday }).strict()

/** A week's line on how a project is going; null takes it away. */
export const projectLineBody = z
  .object({ line: z.string().trim().min(1).max(300).nullable() })
  .strict()

export const projectLinesQuery = z.object({ week: monday }).strict()

/** Each project's line for a week, where it has one. */
export const projectLinesResponse = z.object({
  lines: z.array(z.object({ projectId, line: z.string() })),
})

export const projectListQuery = z
  .object({ archived: z.enum(['true', 'false']).optional(), ...pageQuery(LIST_PAGE) })
  .strict()

export const projectListResponse = z.object({
  projects: z.array(projectResponse),
  page: pageInfo,
})

export type CreateProjectBody = z.infer<typeof createProjectBody>
export type UpdateProjectBody = z.infer<typeof updateProjectBody>
export type ProjectResponse = z.infer<typeof projectResponse>
