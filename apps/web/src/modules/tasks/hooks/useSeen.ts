import type { TaskId, TaskResponse } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useEffect } from 'react'
import { sawTask } from '../api'

/** Opened, a task that another member gave the reader is not new to them any more. */
export function useSeen({ id, isNewToMe }: Pick<TaskResponse, 'id' | 'isNewToMe'>) {
  const { mutate } = useMutation({
    mutationFn: (id: TaskId) => sawTask(id),
    // Not said, it stays new until it is opened again.
    meta: { changes: ['task'], ownsError: true },
  })
  useEffect(() => {
    if (isNewToMe) mutate(id)
  }, [id, isNewToMe, mutate])
}
