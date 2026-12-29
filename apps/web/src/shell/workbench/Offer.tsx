import { useContext } from 'react'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { NewIcon } from '../../platform/ui/icons'
import { NewContext } from '../creates'
import { useRegistry } from '../registry'

/** The button of an empty widget: it opens the New of the kind the widget holds. */
export function Offer({ kind, label }: { kind: string; label: string }) {
  const creator = useRegistry().creates.find((c) => c.kind === kind)
  const openNew = useContext(NewContext)
  if (!creator) return null
  return (
    <button
      type="button"
      onClick={() => openNew(creator, { opens: false })}
      className={`${BUTTON.small} self-start`}
    >
      <NewIcon size={14} aria-hidden="true" />
      {label}
    </button>
  )
}
