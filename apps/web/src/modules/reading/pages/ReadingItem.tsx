import { idFrom, readingId } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { Navigate, useParams } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { PageHeadWaiting } from '../../../platform/ui/PageHeadWaiting'
import { DeletedNotice } from '../../../shell/detail'
import { useSubjectOf } from '../../../shell/layout'
import { useForgetWhenGone, useRecordRecent } from '../../../shell/search'
import { readingQuery } from '../api'
import { readingLabel, recentEntry } from '../logic/item'
import { ReadingPage } from './ReadingPage'

/** The item the address names, or that there is none. */
function useAddressed() {
  const { id = '' } = useParams()
  const items = useQuery(readingQuery())
  const item = items.data?.find((i) => i.id === idFrom(readingId, id))
  return {
    id,
    item,
    gone: items.isSuccess && !item,
    reading: items.isPending,
    unread: isUnread(items) ? (
      <BlockFailed what="item" onRetry={() => void items.refetch()} />
    ) : null,
  }
}

/** `/reading/:id`: one item's page, or what happened to it. */
export function ReadingItem() {
  const { id, item, gone, reading, unread } = useAddressed()
  useForgetWhenGone('reading', id, gone)
  useSubjectOf(item ? { type: 'reading', id: item.id, title: readingLabel(item) } : null)
  useRecordRecent(item ? recentEntry(item) : null)
  if (gone) return <DeletedNotice type="reading" id={id} />
  if (!item) return reading ? <PageHeadWaiting line={28} /> : unread
  return <ReadingPage key={item.id} item={item} />
}

/** `/reading/:id/edit`, where there was a form once: it is changed on its page. */
export function ReadingEdit() {
  const { id } = useParams()
  return <Navigate to={`/reading/${id}`} replace />
}
