import { createContext, useContext } from 'react'

/** Signing out, as the frame does it: an open form with unsaved edits asks first. */
export const SignOutContext = createContext<() => void>(() => {})

export const useSignOut = () => useContext(SignOutContext)

/** A way out of everything that is open on the page: signing out, another workspace. */
export type WayOut = {
  /** Once all that was written is saved. */
  go: () => void
  /** What is asked when something could not be saved, and what goes all the same. */
  unsaved: { label: string; message: string; confirm: string; go: () => void }
  /** Whether it waits for the values written in place too. */
  withValues?: boolean
}

/** Takes a way out as the frame does: saves first, and asks about what could not be saved. */
export const LeaveByContext = createContext<(way: WayOut) => Promise<void>>(() => Promise.resolve())

export const useLeaveBy = () => useContext(LeaveByContext)
