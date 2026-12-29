import { BlockFailed } from '../../platform/ui/Block'
import { DetailHead, DetailPane } from '../../platform/ui/DetailPane'

/** The pane of a thing that could not be read: said there, or the press that opened it did nothing. */
export function UnreadPane({
  label,
  what,
  onRetry,
  onClose,
}: {
  /** The pane's own name, as when the thing is in it. */
  label: string
  /** The thing: "meeting". */
  what: string
  onRetry: () => void
  onClose: () => void
}) {
  return (
    <DetailPane label={label} onClose={onClose}>
      <DetailHead kind={null} onClose={onClose} />
      <BlockFailed what={what} onRetry={onRetry} />
    </DetailPane>
  )
}
