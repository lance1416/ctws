import { useQueryClient } from '@tanstack/react-query'
import { forgetDrafts } from '../../platform/ui/drafts'
import { useNoteDrafts } from '../notes/NoteDraftsProvider'
import { meKey } from './useMe'

/**
 * Lets go of all that the page holds of an account that is signed out: every cache, not just the
 * session, as the next sign-in may be someone else.
 */
export function useForgetAccount(): () => void {
  const qc = useQueryClient()
  const drafts = useNoteDrafts()
  return () => {
    qc.clear()
    qc.setQueryData(meKey, null)
    forgetDrafts()
    drafts.forget()
  }
}
