import { communicationId, idFrom } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import { isGone } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { Waiting } from '../../../platform/ui/Waiting'
import { DeletedNotice } from '../../../shell/detail'
import { messageQuery } from '../api'

/**
 * `/communication/:id`, one message's address (search, the calendar, links in notes): its thread,
 * at that message. `?edit=1` opens it to edit there.
 */
export function MessageAt() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const parsed = communicationId.safeParse(id)
  const message = useQuery({
    ...messageQuery(idFrom(communicationId, parsed.success ? parsed.data : id)),
    enabled: parsed.success,
  })
  if (!parsed.success || isGone(message.error))
    return <DeletedNotice type="communication" id={id} />
  if (!message.data && message.isError)
    return <BlockFailed what="message" onRetry={() => void message.refetch()} />
  if (!message.data) return <Waiting />
  const m = message.data
  const edit = params.get('edit') === '1' ? `?edit=${m.id}` : ''
  return (
    <Navigate
      replace
      to={`/communication/threads/${m.threadId}${edit}#message-${m.id}`}
      state={{ title: m.subject ?? undefined }}
    />
  )
}
