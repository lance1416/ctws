import { OBJECT_TYPES } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { forgetForms } from '../../platform/forms/saves'
import { refusalText } from '../../platform/http/retry'
import { ActionMenu, type Action } from '../../platform/ui/ActionMenu'
import { copyText } from '../../platform/ui/copyText'
import { DeleteConfirm } from '../../platform/ui/DeleteConfirm'
import { CopyLinkIcon, OpenFullIcon, RemindIcon, RemoveIcon } from '../../platform/ui/icons'
import { useUndo } from '../../platform/ui/undo'
import { useOpenFull } from '../inspector'
import type { Subject } from '../layout/subject'
import { useRegistry } from '../registry'
import { useRemind } from '../reminders'
import { useForgetRecent } from '../search'

/**
 * The "…" of a thing's page, the same on every kind: a reminder, its link, what the kind has of its
 * own, and deleting it last, which asks first.
 */
export function ThingMenu({
  thing,
  own = [],
  className = '',
  remove,
}: {
  thing: Subject
  own?: readonly Action[]
  className?: string | undefined
  remove: {
    /** What goes and what stays: "Delete Monzo? …". */
    question: string
    run: () => Promise<unknown>
    onDeleted: () => void
  }
}) {
  const remind = useRemind()
  const openFull = useOpenFull()
  const say = useUndo()
  const forget = useForgetRecent()
  const to = useRegistry().relationFor(thing.type).to(thing.id)
  const [asking, setAsking] = useState(false)
  const drop = useMutation({
    mutationFn: remove.run,
    // Whatever was connected to it shows it no more.
    meta: { changes: OBJECT_TYPES, ownsError: true },
    onSuccess: () => {
      forget(thing.type, thing.id)
      // Not said to be unsaved once there is nothing to save it on.
      forgetForms(`${thing.type}:${thing.id}`)
      forgetForms(`connect:${thing.id}`)
      setAsking(false)
      remove.onDeleted()
      say.note(`Deleted ${thing.title}`)
    },
    onError: (e) => {
      setAsking(false)
      say.failed(() => drop.mutate(), refusalText(e))
    },
  })
  const copy = async () => {
    const copied = await copyText(new URL(to, window.location.origin).href)
    say.note(copied ? 'Link copied' : 'Couldn’t copy the link')
  }
  return (
    <>
      <ActionMenu
        label="More"
        className={className}
        about={{ title: thing.title }}
        groups={[
          [
            ...(openFull ? [{ label: 'Open full page', icon: OpenFullIcon, run: openFull }] : []),
            { label: 'Remind me…', icon: RemindIcon, keys: 'R', run: () => remind(thing) },
            { label: 'Copy link', icon: CopyLinkIcon, run: () => void copy() },
            ...own,
          ],
          [
            {
              label: `Delete ${thing.title}…`,
              icon: RemoveIcon,
              danger: true,
              run: () => setAsking(true),
            },
          ],
        ]}
      />
      {asking && (
        <DeleteConfirm
          label={`Delete ${thing.title}`}
          message={remove.question}
          confirm={`Delete ${thing.title}`}
          busy={drop.isPending}
          onConfirm={() => drop.mutate()}
          onCancel={() => setAsking(false)}
        />
      )}
    </>
  )
}
