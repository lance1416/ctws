import type { CommunicationResponse } from '@ctws/contracts'
import { messageName } from '@ctws/core'
import { useEffect, useRef, useState } from 'react'
import { orGone } from '../../../platform/forms/saves'
import { useSaveOnce } from '../../../platform/forms/useSaveOnce'
import { NoteBody } from '../../../platform/notes/NoteBody'
import { standIn } from '../../../platform/ui/formStyles'
import { NotSaved } from '../../../platform/ui/NotSaved'
import { MarkdownField } from '../../../shell/links'
import { inWords, Saving, textOrNone, useThingValue } from '../../../shell/thing'
import { communicationKeys, patchMessage, readMessage } from '../api'

const LABEL = 'What was said'

/**
 * What was said, changed where it is read: a press in it, "Edit" or E opens it, and it is saved as
 * it is left, with Esc or with Ctrl Enter. One changed somewhere else since it was opened is not
 * written over until that has been seen.
 */
export function MessageText({
  m,
  open,
  onOpen,
  onClose,
}: {
  m: CommunicationResponse
  open: boolean
  onOpen: () => void
  onClose: () => void
}) {
  const text = useThingValue<string>({
    thing: { type: 'communication', id: m.id, title: messageName(m) },
    id: 'body',
    is: m.body ?? '',
    says: () => 'Text changed',
    send: (body, how) => patchMessage(m.id, { body: textOrNone(body) }, how),
    read: async () => {
      const now = await orGone(readMessage(m.id))
      return now && { value: now.body ?? '' }
    },
    changes: ['person', 'organisation'],
    awaits: [communicationKeys.all],
  })
  const notSaved = inWords(text, excerptOf)
  return (
    <>
      {open ? (
        <Writing text={text} onClose={onClose} />
      ) : (
        text.shown && (
          <div
            // A link or a box in it does its own, a picture is looked at, and words picked out are
            // being copied.
            onClick={(e) => {
              if ((e.target as Element).closest('a, button, input, img, [role="group"]')) return
              if (window.getSelection()?.toString()) return
              onOpen()
            }}
            className="mt-3 cursor-text pl-9.5 text-prose text-ink max-lg:pl-0"
          >
            <NoteBody source={text.shown} />
          </div>
        )
      )}
      <Saving shown={text.saving} />
      {notSaved && (
        <div className="mt-1 pl-9.5 max-lg:pl-0">
          <NotSaved id={`not-saved-body-${m.id}`} label={LABEL} {...notSaved} />
        </div>
      )}
    </>
  )
}

function Writing({
  text,
  onClose,
}: {
  text: ReturnType<typeof useThingValue<string>>
  onClose: () => void
}) {
  const [typed, setTyped] = useState(text.start)
  // Saved as it is left, as it goes from the page, and as the page itself goes.
  const finish = useSaveOnce({
    now: typed,
    from: text.from,
    isSame: (next, was) => next.trim() === was.trim(),
    onSave: (next, going, was) => text.save(next.trim(), going, was.trim()),
  })
  const leave = () => {
    finish(typed)
    onClose()
  }
  const box = useRef<HTMLDivElement>(null)
  // A press outside leaves it: one on what takes no focus says nothing to the box.
  useEffect(() => {
    const press = (e: MouseEvent) => {
      const at = e.target as Element
      if (!at.isConnected || box.current?.contains(at) || at.closest('[role="listbox"]')) return
      leave()
    }
    document.addEventListener('click', press)
    return () => document.removeEventListener('click', press)
  })
  return (
    <div
      ref={box}
      className="mt-3 pl-9.5 max-lg:pl-0"
      onBlur={(e) => {
        const to = e.relatedTarget
        // To nowhere while the editor takes its stand-in's place; the list an @ opens is its own.
        if (!to || e.currentTarget.contains(to) || to.closest('[role="listbox"]')) return
        leave()
      }}
      onKeyDown={(e) => {
        // The stand-in box leaves Esc to this; the editor takes its own.
        const out = e.key === 'Escape' && !e.defaultPrevented
        if (out || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
          e.preventDefault()
          leave()
        }
      }}
    >
      <MarkdownField
        value={typed}
        onChange={setTyped}
        label={LABEL}
        autoFocus
        onEscape={leave}
        className="text-prose text-ink"
        fallback={{ rows: 1, className: standIn }}
      />
    </div>
  )
}

const excerptOf = (text: string) =>
  text.replace(/\[@([^\]\n]+)\]\([^)]*\)/g, '$1').trim() || 'nothing'
