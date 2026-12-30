import { OBJECT_TYPES, type RelationId } from '@ctws/contracts'
export type { RelatedObject as Item } from '@ctws/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { problemText } from '../../platform/http/api'
import { LinkDialog } from './LinkDialog'
import { deleteLink, linkKeys, linksQuery, type Endpoint } from './api'

/** Everything one thing is related to, grouped by kind, and the way to relate more. */
export function useLinked(of: Endpoint) {
  const [adding, setAdding] = useState(false)
  const links = useQuery(linksQuery(of))
  const unlink = useMutation({
    mutationFn: (id: RelationId) => deleteLink(id),
    // Both ends showed the relation, and the far one can be any kind of thing.
    meta: { changes: OBJECT_TYPES, awaits: [linkKeys.all], ownsError: true },
  })
  // The picker while its button is pressed, and what an unlink that failed said.
  const picker = (
    <>
      {unlink.isError && (
        <p role="alert" className="px-2 text-ui text-stop-t">
          {problemText(unlink.error)}
        </p>
      )}
      {adding && <LinkDialog of={of} onClose={() => setAdding(false)} />}
    </>
  )
  return { links, groups: links.data ?? [], unlink, onAdd: () => setAdding(true), picker }
}
