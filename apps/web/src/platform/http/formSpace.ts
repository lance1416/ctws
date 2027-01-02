import type { WorkspaceId } from '@ctws/contracts'
import { createContext, useContext } from 'react'
import { space } from './space'

/**
 * Around what a form asks for: the team that the new thing goes to. The pickers in it then offer
 * what that team has, in place of what the page's own workspace has.
 */
export const FormSpace = createContext<WorkspaceId | null>(null)

/** The team whose things a picker offers; null for the person's own workspace. */
export const useFormSpace = (): WorkspaceId | null => useContext(FormSpace) ?? space.team
