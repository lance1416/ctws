import { type DeletedResponse, OBJECT_TYPES } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { forgetForms } from '../../platform/forms/saves'
import { refusalText } from '../../platform/http/retry'
import { ActionMenu, type Action } from '../../platform/ui/ActionMenu'
import { DeleteConfirm } from '../../platform/ui/DeleteConfirm'
import { CopyLinkIcon, OpenFullIcon, RemindIcon, DeleteIcon } from '../../platform/ui/icons'
import { useUndo } from '../../platform/ui/undo'
import { ABOUT, useActions } from '../actions'
import { useSayDeleted } from '../deletions'
import { useOpenFull } from '../inspector'
import type { Subject } from '../layout/subject'
import { useRegistry } from '../registry'
import { useRemind } from '../reminders'
import { useForgetRecent } from '../search'
import { useCopyLink } from './useCopyLink'

/**
 * The "…" of a thing's page, the same on every kind: a reminder, its link, what the kind has of its
 * own, and deleting it last, which asks first. Search offers the same rows by name.
 */
export function ThingMenu({
  thing,
  to: address,
  own = [],
  ends = [],
  className = '',
  remove,
  remindKey = 'R',
}: {
  thing: Subject
  /** Its address, where it is not its kind's own: one date of a meeting. */
  to?: string
  own?: readonly Action[]
  /** Groups of the kind's own ways to end it, each under a line, before Delete. */
  ends?: readonly (readonly Action[])[]
  className?: string | undefined
  /** None where the page uses R for something else: a thread's Reply. */
  remindKey?: string | undefined | null
  /** Left out where it cannot be deleted, or `ends` has how. */
  remove?: {
    /** What goes and what stays: "Delete Monzo? …"; read as it is asked for where it takes that. */
    question: string | (() => Promise<string>)
    run: () => Promise<DeletedResponse>
    onDeleted: () => void
  }
}) {
  const remind = useRemind()
  const openFull = useOpenFull()
  const copyLink = useCopyLink()
  const navigate = useNavigate()
  const say = useUndo()
  const sayDeleted = useSayDeleted()
  const forget = useForgetRecent()
  const relation = useRegistry().relationFor(thing.type)
  const to = address ?? relation.to(thing.id)
  const [asking, setAsking] = useState<string | null>(null)
  const drop = useMutation({
    mutationFn: async () => (remove ? remove.run() : { undo: null }),
    // Whatever was connected to it shows it no more.
    meta: { changes: OBJECT_TYPES, ownsError: true },
    onSuccess: (answer) => {
      forget(thing.type, thing.id)
      // Not said to be unsaved once there is nothing to save it on.
      forgetForms(`${thing.type}:${thing.id}`)
      forgetForms(`connect:${thing.id}`)
      setAsking(null)
      sayDeleted({ id: thing.id, name: thing.title, answers: [answer] })
      remove?.onDeleted()
    },
    onError: (e) => {
      setAsking(null)
      say.failed(() => drop.mutate(), refusalText(e), `Couldn’t delete ${thing.title}.`)
    },
  })
  const ask = async (question: string | (() => Promise<string>)) => {
    try {
      setAsking(typeof question === 'string' ? question : await question())
    } catch (e) {
      say.failed(() => void ask(question), refusalText(e), 'Couldn’t read what goes with it.')
    }
  }
  const remindMe: Action = {
    label: 'Remind me…',
    icon: RemindIcon,
    ...(remindKey && { keys: remindKey }),
    run: () => remind(thing),
  }
  const groups: (readonly Action[])[] = [
    [
      ...(openFull ? [{ label: 'Open full page', icon: OpenFullIcon, run: openFull }] : []),
      remindMe,
      { label: 'Copy link', icon: CopyLinkIcon, run: () => void copyLink(thing, to) },
      ...own,
    ],
    ...ends,
    remove
      ? [
          {
            label: `Delete ${thing.title}…`,
            icon: DeleteIcon,
            danger: true,
            run: () => void ask(remove.question),
          },
        ]
      : [],
  ]
  useActions(() => ({
    // In the inspector it is of what is open there, not of the page behind.
    at: openFull ? 'selected' : 'page',
    title: openFull ? thing.title : `On this ${ABOUT[thing.type]}`,
    // Remind me is there already, with its key, for whatever is open.
    actions: groups
      .flat()
      .filter((a) => a !== remindMe)
      .map((a) => {
        // Its name is said beside the row, and is not one of the words that find it.
        const label = a.label.replace(` ${thing.title}…`, '…')
        return {
          id: `${thing.type}.more:${label}`,
          label,
          icon: a.icon,
          on: thing.title,
          ...(a.danger && { stop: true }),
          run: 'to' in a ? () => void navigate(a.to) : a.run,
        }
      }),
  }))
  return (
    <>
      <ActionMenu
        label="More"
        className={className}
        about={{ title: thing.title }}
        groups={groups}
      />
      {asking !== null && (
        <DeleteConfirm
          label={`Delete ${thing.title}`}
          message={asking}
          confirm={`Delete ${thing.title}`}
          busy={drop.isPending}
          onConfirm={() => drop.mutate()}
          onCancel={() => setAsking(null)}
        />
      )}
    </>
  )
}
