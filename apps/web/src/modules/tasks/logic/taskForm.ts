// The forms' schemas are the wire contracts, so they refuse exactly what the server would.
import { createTaskBody } from '@ctws/contracts'
import type { z } from 'zod'

export const createTaskForm = createTaskBody
/** What the form holds (the schema's input) and what the resolver hands over (its output). */
export type CreateTaskForm = z.input<typeof createTaskBody>
export type CreateTaskValues = z.output<typeof createTaskBody>

/** The app's sentence for a title the schema refused, keyed on the issue code. */
export function titleProblem(code: string | undefined): string | null {
  if (code === undefined) return null
  if (code === 'too_big') return 'Title is too long'
  return 'Title is required'
}
