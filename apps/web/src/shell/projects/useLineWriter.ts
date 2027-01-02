import type { ProjectId } from '@ctws/contracts'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { askBeforeGoing, onGoing } from '../../platform/http/leaving'
import { isOffline } from '../../platform/http/online'
import { refusalText } from '../../platform/http/retry'
import { heldForAccount } from '../../platform/ui/drafts'
import { useUndo } from '../../platform/ui/undo'
import { holdsText } from '../../platform/ui/unsavedText'
import { projectKeys, projectLinesQuery, setProjectLine } from './api'
import { type LineHost, type LineState, LineWriter } from './lineWriter'

/** Each line's writer, kept as its field comes and goes: another week, another page. */
const writers = new Map<string, LineWriter>()
heldForAccount(() => {
  for (const writer of writers.values()) writer.forget()
  writers.clear()
})

holdsText(() => {
  const all = [...writers.values()].map((w) => w.unsaved()).filter((w) => w !== null)
  return all.length > 0 ? all : null
})

/** Saves every line being written, waiting at most so long; whether none is left unsaved. */
export const finishLines = async (most: number): Promise<boolean> =>
  (await Promise.all([...writers.values()].map((w) => w.finish(most)))).every(Boolean)

function hostOf(
  qc: QueryClient,
  say: ReturnType<typeof useUndo>,
  id: ProjectId,
  week: string,
): LineHost {
  const { queryKey } = projectLinesQuery(week)
  return {
    line: () => qc.getQueryData(queryKey)?.[id] ?? null,
    send: (next, signal, save) =>
      qc
        .getMutationCache()
        .build(qc, {
          mutationFn: async () => {
            await setProjectLine(id, week, next, { signal, keepalive: true, save })
            // Shown at once: the read after a write waits for the other writes on their way.
            await qc.cancelQueries({ queryKey })
            qc.setQueryData(queryKey, (was) => was && { ...was, [id]: next ?? undefined })
          },
          networkMode: 'always',
          // The project itself carries its latest line.
          meta: { changes: [], awaits: [projectKeys.all], ownsError: true },
        })
        .execute(undefined),
    // Offline, it can be tried again once the connection is back.
    failed: (error, retry) => say.failed(retry, isOffline() ? null : refusalText(error)),
  }
}

/**
 * A new writer. As the page goes, whichever it is by then, its words go too, and the browser asks
 * first for those it would lose.
 */
function writerOf(host: LineHost): LineWriter {
  const writer = new LineWriter(host)
  let stop: (() => void) | null = null
  writer.subscribe(() => {
    const isOpen = writer.state.typed !== null
    if (isOpen && !stop) {
      const stops = [
        askBeforeGoing(() => writer.wouldLose(isOffline())),
        onGoing(() => writer.leave()),
      ]
      stop = () => stops.forEach((s) => s())
    } else if (!isOpen) {
      stop?.()
      stop = null
    }
  })
  return writer
}

/** The writer of a project's line for a week, and what it holds now. */
export function useLineWriter(id: ProjectId, week: string): [LineWriter, LineState] {
  const qc = useQueryClient()
  const say = useUndo()
  const [writer] = useState(() => {
    const key = `${id}/${week}`
    const one = writers.get(key) ?? writerOf(hostOf(qc, say, id, week))
    writers.set(key, one)
    return one
  })
  useEffect(() => writer.show(hostOf(qc, say, id, week)), [writer, qc, say, id, week])
  return [writer, useSyncExternalStore(writer.subscribe, () => writer.state)]
}
