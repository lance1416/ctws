import { idFrom, readingId, type ReadingItemResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { ChangedElsewhere } from '../../../platform/forms/ChangedElsewhere'
import { useFormGuard } from '../../../platform/forms/useKeptForm'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { DangerZone } from '../../../platform/ui/DangerZone'
import { PageHeadWaiting } from '../../../platform/ui/PageHeadWaiting'
import { UnsavedAsk } from '../../../platform/ui/UnsavedAsk'
import { DeletedNotice } from '../../../shell/detail'
import { useSubjectOf } from '../../../shell/layout'
import { useForgetWhenGone, useRecordRecent } from '../../../shell/search'
import { readingQuery } from '../api'
import { DeleteReading, ReadingForm, useReadingEdit } from '../components/ReadingForm'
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

/** `/reading/:id/edit`: the form, and delete at its foot. */
export function ReadingEdit() {
  const { id, item, gone, unread } = useAddressed()
  if (gone) return <DeletedNotice type="reading" id={id} />
  if (!item) return unread
  return <EditPage key={item.id} item={item} />
}

function EditPage({ item }: { item: ReadingItemResponse }) {
  const navigate = useNavigate()
  const back = () => navigate(`/reading/${item.id}`)
  const edit = useReadingEdit(item, back)
  const guard = useFormGuard(edit.saving)
  return (
    <div className="flex min-h-full max-w-3xl shrink-0 flex-col gap-4">
      <h1 data-form-head tabIndex={-1} className="text-title wrap-anywhere focus:outline-none">
        Edit {readingLabel(item)}
      </h1>
      <UnsavedAsk guard={guard} />
      <ChangedElsewhere form={edit.saving} />
      <div className="rounded-container border border-line bg-panel p-4">
        <ReadingForm item={item} edit={edit} onCancel={() => guard.leave(back)} />
      </div>
      <DangerZone>
        <DeleteReading item={item} onDeleted={() => navigate('/reading')} />
      </DangerZone>
    </div>
  )
}
