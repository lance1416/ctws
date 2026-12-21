import type { TaskResponse } from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../../platform/http/api'
import { forgetDraft, keepDraft, keptDraft } from '../../../platform/ui/drafts'
import { useUndo } from '../../../platform/ui/undo'
import { patchTask, taskKeys } from '../api'

/** How long the text rests before what is typed is saved, as on a note's page. */
const SAVE_AFTER_MS = 800

/**
 * A task's notes as they are written, saved as they rest. What the server does not have yet is kept
 * for the tab: a save that fails, a pane closed or a page reloaded loses no words, and they are sent
 * again when the task is next opened. Saves go one at a time, so an older text never lands last.
 */
export function useTaskNotes(task: TaskResponse) {
  const qc = useQueryClient()
  const say = useUndo()
  const draft = `task:notes:${task.id}`
  const [text, setText] = useState(() => keptDraft<string>(draft) ?? task.notes ?? '')
  // What the server has, as far as this pane knows.
  const saved = useRef(task.notes ?? '')
  const latest = useRef(text)
  // The text that could not be sent: it waits for the next words, Retry or the network.
  const refused = useRef<string | null>(null)
  const sending = useRef(false)
  const here = useRef(true)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')

  const save = useMutation({
    mutationFn: ({ notes, outlive }: { notes: string; outlive: boolean }) =>
      // Empty notes are none: a PATCH clearing them says null.
      patchTask(task.id, { notes: notes.trim() === '' ? null : notes }, { outlive }),
    meta: { changes: ['task'], ownsError: true },
  })
  const send = async (outlive = false): Promise<void> => {
    const notes = latest.current
    if (sending.current || notes === saved.current) return
    sending.current = true
    setState('saving')
    try {
      const answer = await save.mutateAsync({ notes, outlive })
      saved.current = notes
      refused.current = null
      if (latest.current === notes) forgetDraft(draft)
      qc.setQueryData(taskKeys.one(task.id), answer)
      setState('saved')
    } catch (e) {
      // Deleted while its last words were still resting: there is nothing left to write them to.
      if (e instanceof ApiError && e.status === 404) return forgetDraft(draft)
      refused.current = notes
      setState('failed')
      // Closed since: the page it was typed on is gone, so the foot of the window says it.
      if (!here.current) say.failed(() => void send())
      return
    } finally {
      sending.current = false
    }
    // Typed on while it was going out.
    if (!here.current) await send()
  }
  const sendNow = useRef(send)
  sendNow.current = send

  const change = (next: string) => {
    latest.current = next
    setText(next)
    if (next === saved.current) forgetDraft(draft)
    else keepDraft(draft, next)
  }
  // `state` too: words typed while a save was out are sent once it is back.
  useEffect(() => {
    if (text === saved.current || text === refused.current || state === 'saving') return
    const t = setTimeout(() => void sendNow.current(), SAVE_AFTER_MS)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a save per pause in the typing.
  }, [text, state === 'saving'])

  // Changed elsewhere (a mention renamed, another tab): taken when nothing is being written here.
  useEffect(() => {
    const theirs = task.notes ?? ''
    if (sending.current || latest.current !== saved.current || theirs === saved.current) return
    saved.current = theirs
    latest.current = theirs
    setText(theirs)
  }, [task.notes])

  // Leaving with the last words still resting: sent on the way out. A page that closes or reloads
  // unmounts nothing, so it is heard for itself.
  useEffect(() => {
    here.current = true
    const go = () => void sendNow.current(true)
    window.addEventListener('pagehide', go)
    // Back on the network, what could not be sent goes.
    const online = () => void sendNow.current()
    window.addEventListener('online', online)
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('pagehide', go)
      here.current = false
      void sendNow.current()
    }
  }, [])

  return { text, change, state, retry: () => void send() }
}
