import { useId, useRef, useState } from 'react'
import { field, label as fieldLabel } from './formStyles'
import { OneLine } from './OneLine'
import { BottomSheet } from './BottomSheet'
import { usePhone } from './phone'
import { Button } from './Button'
import { Modal } from './Modal'

/**
 * The one question before destroying, naming what goes and what stays. Cancel takes focus, so a
 * held or repeated Enter backs out instead of destroying; Esc closes. What is too much for one press
 * asks for its name first, and the box for it has the focus.
 */
export function DeleteConfirm({
  label,
  message,
  busy,
  onConfirm,
  onCancel,
  confirm = 'Delete',
  back = 'Cancel',
  also,
  typed,
}: {
  /** The accessible name of the dialog. */
  label: string
  /** The question, naming the thing: "Delete Mira Chen? Her contact details … stay." */
  message: string
  /** True until the owner can say what is lost, and while the delete is in flight. */
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
  /** The destroying button's words, naming the thing: "Delete Stripe", "Cancel meeting". */
  confirm?: string | undefined
  /** The way out's word. "Cancel" beside "Cancel meeting" would mean its opposite. */
  back?: string | undefined
  /** A second way to destroy, beside the first: "Delete and stop" beside "Delete this one". */
  also?: { label: string; onConfirm: () => void } | undefined
  /** A box under the question: the destroying button works once `is` is typed in it. */
  typed?: { label: string; is: string } | undefined
}) {
  const phone = usePhone()
  const cancel = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLInputElement>(null)
  const boxId = useId()
  const [words, setWords] = useState('')
  const isOff = busy || (typed !== undefined && words.trim() !== typed.is.trim())
  const first = typed ? box : cancel
  const asked = (
    <>
      <p className="text-prose text-ink">{message}</p>
      {typed && (
        <div className="flex flex-col gap-1">
          <label htmlFor={boxId} className={fieldLabel}>
            {typed.label}
          </label>
          <input
            ref={box}
            id={boxId}
            data-finds
            value={words}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setWords(e.target.value)}
            className={field}
          />
        </div>
      )}
    </>
  )
  // On a phone the answers sit low where the thumb finds them, the one that acts first, so Cancel
  // is never the one under it.
  if (phone)
    return (
      <BottomSheet title={label} onClose={onCancel} initialFocus={first} head={false}>
        <div role="alertdialog" aria-label={label} className="flex flex-col gap-4 px-4 pt-2 pb-4">
          {asked}
          <div className="flex flex-col gap-2">
            <Button
              look="destructive"
              disabled={isOff}
              onClick={onConfirm}
              className="min-h-12 w-full justify-center"
            >
              <OneLine>{confirm}</OneLine>
            </Button>
            {also && (
              <Button
                look="destructive"
                disabled={isOff}
                onClick={also.onConfirm}
                className="min-h-12 w-full justify-center"
              >
                <OneLine>{also.label}</OneLine>
              </Button>
            )}
            <Button
              ref={cancel}
              look="secondary"
              onClick={onCancel}
              className="min-h-12 w-full justify-center"
            >
              {back}
            </Button>
          </div>
        </div>
      </BottomSheet>
    )
  return (
    <Modal title={label} onClose={onCancel} initialFocus={first} palette narrow>
      <div role="alertdialog" aria-label={label} className="flex flex-col gap-4 px-5 py-5">
        {asked}
        <div className="flex items-center justify-end gap-2">
          <Button ref={cancel} look="secondary" onClick={onCancel}>
            {back}
          </Button>
          {also && (
            <Button
              look="destructive"
              disabled={isOff}
              className="min-w-0"
              onClick={also.onConfirm}
            >
              <OneLine>{also.label}</OneLine>
            </Button>
          )}
          <Button look="destructive" disabled={isOff} className="min-w-0" onClick={onConfirm}>
            <OneLine>{confirm}</OneLine>
          </Button>
        </div>
      </div>
    </Modal>
  )
}
