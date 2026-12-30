import { idFrom, readingId } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { readingQuery } from '../api'
import { ReadingPage } from '../pages/ReadingPage'

/** A reading item in the inspector: its page, in one column. */
export function ReadingNarrow({ id }: { id: string }) {
  const items = useQuery(readingQuery())
  const item = items.data?.find((i) => i.id === idFrom(readingId, id))
  if (isUnread(items)) return <BlockFailed what="item" onRetry={() => void items.refetch()} />
  if (items.isSuccess && !item)
    return <p className="p-4 text-ui text-muted">This item is not here any more.</p>
  return item ? <ReadingPage item={item} /> : null
}
