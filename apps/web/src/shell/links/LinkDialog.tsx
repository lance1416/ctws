import { type LinkCandidate, OBJECT_TYPES } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useUndo } from '../../platform/ui/undo'
import { useNameOf } from '../layout/subject'
import { SearchDialog } from '../search/SearchDialog'
import { createLink, linkKeys, type Endpoint } from './api'

/**
 * Link, one action on anything. The picker is the search box, scoped with `/`; the chosen row stays lit while one line of why is written at its foot, which
 * Enter skips.
 */
export function LinkDialog({
  of,
  onClose,
}: {
  of: Endpoint & { title?: string }
  onClose: () => void
}) {
  // The button knows only the endpoint; the page or the inspector knows its name.
  const named = useNameOf(of)
  const title = of.title ?? named
  const { note } = useUndo()
  const make = useMutation({
    mutationFn: async ({ to, why }: { to: LinkCandidate; why: string | null }) =>
      createLink({
        from: { type: of.type, id: of.id },
        to: { type: to.type, id: to.id },
        ...(why ? { note: why } : {}),
      }),
    // Both ends show the relation, and the far one can be any kind of thing.
    meta: { changes: OBJECT_TYPES, awaits: [linkKeys.all], ownsError: true },
    onSuccess: (_, { to }) => {
      onClose()
      note(`Connected to “${to.title}”`)
    },
  })
  return (
    <SearchDialog
      onClose={onClose}
      pick={{
        // The endpoint only: the query is strict, and the subject carries its title too.
        of: { type: of.type, id: of.id },
        title: title ? `Connect to ${title}` : 'Connect to',
        onPick: (to, why) => make.mutate({ to, why }),
        busy: make.isPending,
        // Never the server's own words: they name fields, not what happened.
        error: make.isError ? 'Couldn’t connect those. Try again.' : null,
      }}
    />
  )
}
