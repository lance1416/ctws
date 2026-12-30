import type { CommunicationResponse } from '@ctws/contracts'
import { messageName } from '@ctws/core'
import { useEffect, useRef, useState } from 'react'
import { orGone } from '../../../platform/forms/saves'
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
            // A link or a box in it does its own, and words picked out are being copied.
            onClick={(e) => {
              if ((e.target as Element).closest('a, button, input')) return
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
  // What it was as it was opened, which what is typed goes on from.
  const [from] = useState(text.from)
  const now = useRef({ typed, save: text.save })
  now.current = { typed, save: text.save }
  const left = useRef(false)
  const leave = () => {
    if (left.current) return
    left.current = true
    now.current.save(now.current.typed, false, from)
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
  // The page closed or left while it is open: what is typed is sent all the same.
  useEffect(() => {
    const going = () => {
      if (!left.current) now.current.save(now.current.typed, true, from)
    }
    window.addEventListener('pagehide', going)
    return () => {
      window.removeEventListener('pagehide', going)
      going()
    }
  }, [from])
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
        className="min-h-12 text-prose text-ink"
        fallback={{ rows: 4, className: `${standIn} min-h-24` }}
      />
    </div>
  )
}

const excerptOf = (text: string) =>
  text.replace(/\[@([^\]\n]+)\]\([^)]*\)/g, '$1').trim() || 'nothing'
