import { useId, useRef } from 'react'
import { BottomSheet } from '../../platform/ui/BottomSheet'
import { Button } from '../../platform/ui/Button'
import { CopyLinkIcon } from '../../platform/ui/icons'
import { Modal } from '../../platform/ui/Modal'
import { usePhone } from '../../platform/ui/phone'
import { useCopyAddress } from '../thing'

/**
 * A link that works once, for somebody else: shown here to be copied, and nowhere again, since the
 * server keeps no more than its hash. Whoever opens this lets go of it on `onClose`.
 */
export function LinkOnce({
  title,
  says,
  address,
  onClose,
}: {
  title: string
  /** What to do with it, and until when it works. */
  says: string
  /** Its path in this app, with the token. */
  address: string
  onClose: () => void
}) {
  const phone = usePhone()
  const copy = useCopyAddress()
  const aboutId = useId()
  // Not Close: an Enter held since the button that made the link would throw it away.
  const first = useRef<HTMLButtonElement>(null)
  const whole = `${window.location.origin}${address}`

  const copyButton = (
    <Button
      key="copy"
      ref={first}
      look="primary"
      aria-describedby={aboutId}
      onClick={() => void copy(whole)}
      className="max-lg:min-h-12 max-lg:justify-center"
    >
      <CopyLinkIcon size={16} aria-hidden="true" />
      Copy link
    </Button>
  )
  const closeButton = (
    <Button
      key="close"
      look="secondary"
      onClick={onClose}
      className="max-lg:min-h-12 max-lg:justify-center"
    >
      Close
    </Button>
  )
  const body = (
    <div className="flex flex-col gap-4 p-5 max-lg:px-4 max-lg:pt-0 max-lg:pb-5">
      <div className="flex flex-col gap-2">
        {!phone && (
          // The window has this name for a reader already.
          <p aria-hidden="true" className="text-subject wrap-anywhere text-ink">
            {title}
          </p>
        )}
        <p id={aboutId} className="text-prose text-ink">
          {says}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <input
          readOnly
          aria-label="Link"
          value={whole}
          // Chosen whole, for who copies it by hand.
          onFocus={(e) => e.target.select()}
          className="h-9 w-full truncate rounded-control border border-line-strong bg-panel px-2.5 font-mono text-meta text-ink max-lg:h-11"
        />
        <p className="text-meta text-muted">The link shows only now.</p>
      </div>
      <div className="flex gap-2 max-lg:flex-col lg:justify-end">
        {phone ? [copyButton, closeButton] : [closeButton, copyButton]}
      </div>
    </div>
  )
  return phone ? (
    <BottomSheet title={title} close={false} initialFocus={first} onClose={onClose}>
      {body}
    </BottomSheet>
  ) : (
    <Modal title={title} palette narrow initialFocus={first} onClose={onClose}>
      {body}
    </Modal>
  )
}
