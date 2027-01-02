import type { ObjectType, ProjectId } from '@ctws/contracts'
import { useEffect, useRef } from 'react'
import type { MakeTask } from '../../platform/editor/lineToTask'
import { isOffline, OFFLINE_WHY } from '../../platform/http/online'
import { refusalText } from '../../platform/http/retry'
import { useUndo } from '../../platform/ui/undo'
import { connect } from '../connections'
import type { CaptureTarget } from '../contract'
import { useProjects } from '../projects'
import { useRegistry } from '../registry'

/** Where a line made a task goes. */
export type LineTasks = {
  /** Without one, the Inbox. */
  projectId: ProjectId | null
  /** What the notes are of, when the task is connected to it (a meeting). */
  from?: { type: ObjectType; id: string }
}

/**
 * What makes a line of the text a task. The foot says where it went and opens it. Asked before
 * the place to put one is known, it waits for it; null when there is none.
 */
export function useLineTask(
  { projectId, from }: LineTasks,
  open: (id: string) => void,
): MakeTask | null {
  const say = useUndo()
  const projects = useProjects().data
  // Fixed as the app starts, so the hook's order is too.
  const { target, missing, unavailable } = useRegistry()
    .captures.find((c) => c.capture.kind === 'task')
    ?.capture.useTarget() ?? { target: null, missing: 'No tasks' }
  const isLate = !target && !missing && !unavailable
  // As they are by the time a task is made, which may be after it was asked for.
  const now = useRef({ target, projects, isLate })
  now.current = { target, projects, isLate }
  const waiting = useRef<(() => void)[]>([])
  useEffect(() => {
    if (!isLate) for (const attempt of waiting.current.splice(0)) attempt()
  }, [isLate])
  if (!target && !isLate) return null
  return ({ id, title }, done) => {
    // Sent again after a failure, both writes find what they did before.
    const make = async (target: CaptureTarget) => {
      await target.submit(title, { projectId, date: null }, (_, create) => create(id))
      if (from) await connect({ from: { type: 'task', id }, to: from })
    }
    const failed = (why: string | null) => {
      done(false)
      say.failed(attempt, why)
    }
    const attempt = () => {
      if (isOffline()) return failed(OFFLINE_WHY)
      const { target, projects, isLate } = now.current
      if (isLate) return void waiting.current.push(attempt)
      if (!target) return failed(null)
      const place = projects?.find((p) => p.id === projectId)?.name ?? target.name
      void make(target).then(
        () => {
          done(true)
          say.tell(`Task added to ${place}`, { label: 'Open', onPress: () => open(id) })
        },
        (error: unknown) => failed(refusalText(error)),
      )
    }
    attempt()
  }
}
