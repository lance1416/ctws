import type { LinkCandidate, ObjectType } from '@ctws/contracts'
import { useState } from 'react'
import { Modal } from '../../platform/ui/Modal'
import { ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { CloseIcon } from '../../platform/ui/icons'
import type { Subject } from '../layout/subject'
import { ChooseThing } from './ChooseThing'
import { SayHow } from './SayHow'

/** The other end: a thing there is, or one to be made with this name. */
export type Chosen = {
  type: ObjectType
  id: string | null
  title: string
  /** As it was found, for its mark. */
  thing?: LinkCandidate | undefined
}

/** Connects two things in two steps: which one, found or made here, then why, if you like. */
export function ConnectWindow({
  of,
  to,
  onClose,
}: {
  of: Subject
  to: Subject | null
  onClose: () => void
}) {
  const [chosen, setChosen] = useState<Chosen | null>(to)
  // What was looked for stays, for Change.
  const [looked, setLooked] = useState<{ typed: string; kind: ObjectType | null }>({
    typed: '',
    kind: null,
  })
  const title = `Connect to ${of.title}`
  return (
    <Modal title={title} steps onClose={onClose}>
      <div className="flex min-h-13 shrink-0 items-center gap-2 pr-2 pl-5 max-lg:flex-row-reverse max-lg:border-b max-lg:border-line max-lg:pr-4 max-lg:pl-1">
        <p aria-hidden="true" title={title} className="min-w-0 flex-1 truncate text-head text-ink">
          {title}
        </p>
        <button type="button" aria-label="Close" onClick={onClose} className={ICON_BUTTON}>
          <CloseIcon size={16} aria-hidden="true" />
        </button>
      </div>
      {chosen ? (
        <SayHow of={of} chosen={chosen} onChange={() => setChosen(null)} onClose={onClose} />
      ) : (
        <ChooseThing
          of={of}
          looked={looked}
          onLook={setLooked}
          onChoose={setChosen}
          onClose={onClose}
        />
      )}
    </Modal>
  )
}
