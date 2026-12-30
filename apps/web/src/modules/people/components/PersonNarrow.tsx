import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { usePeople } from '../hooks/usePeople'
import { PersonPage } from '../pages/PersonPage'

/** A person in the inspector: their page, in one column. */
export function PersonNarrow({ id }: { id: string }) {
  const people = usePeople()
  const person = people.data?.find((p) => p.id === id)
  if (isUnread(people)) return <BlockFailed what="person" onRetry={() => void people.refetch()} />
  if (people.isSuccess && !person)
    return <p className="p-4 text-ui text-muted">This person is not here any more.</p>
  return person ? <PersonPage person={person} /> : null
}
