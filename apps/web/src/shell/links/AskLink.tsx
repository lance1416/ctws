import { useState, type FormEvent } from 'react'
import type { AskedLink } from '../../platform/editor/askedLink'
import { DialogFooter } from '../../platform/ui/DialogFooter'
import { Modal } from '../../platform/ui/Modal'
import { LinkFields } from '../webLinks/LinkFields'
import { NOT_AN_ADDRESS, typedUrl } from '../webLinks/WebLinkForm'

/** What was typed as an address a note's link can open: a web address, or one to write to. */
function typedAddress(text: string): string | null {
  const t = text.trim()
  const mail = /^(?:mailto:)?([^\s:/@]+@[^\s:/@]+\.[^\s:/@]+)$/i.exec(t)
  return mail ? `mailto:${mail[1]}` : (typedUrl(t)?.replace(/\s/g, '%20') ?? null)
}

/** A link for the text being written in: its address, and the words it is read by. */
export function AskLink({
  known,
  onAnswer,
  onClose,
}: {
  /** The words picked, or the link the cursor is in. */
  known: AskedLink
  onAnswer: (link: AskedLink) => void
  onClose: () => void
}) {
  const [address, setAddress] = useState(known.address)
  const [name, setName] = useState(known.name)
  const [refused, setRefused] = useState(false)
  const title = known.address ? 'Edit link' : 'Add a link'
  const submit = (e: FormEvent) => {
    e.preventDefault()
    // The text may be in a form of its own.
    e.stopPropagation()
    // A place in the app or in the note stays as it was.
    const isKept = address === known.address && /^[/#]/.test(address)
    const followed = isKept ? address : typedAddress(address)
    if (!followed) return setRefused(true)
    onAnswer({ name: name.trim(), address: followed })
    onClose()
  }
  return (
    <Modal title={title} onClose={onClose} picker>
      <form
        onSubmit={submit}
        noValidate
        aria-label={title}
        className="flex flex-col gap-2.5 p-3 [--foot:--spacing(3)]"
      >
        <LinkFields
          title={title}
          url={address}
          setUrl={(next) => {
            setAddress(next)
            setRefused(false)
          }}
          name={name}
          setName={setName}
          refused={refused ? NOT_AN_ADDRESS : null}
        />
        <DialogFooter
          title={title}
          submit={known.address ? 'Save' : 'Add'}
          disabled={address.trim() === ''}
          onCancel={onClose}
        />
      </form>
    </Modal>
  )
}
