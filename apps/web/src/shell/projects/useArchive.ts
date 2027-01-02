import type { ProjectId } from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ifStill } from '../../platform/http/ifStill'
import { refusalText } from '../../platform/http/retry'
import { useUndo } from '../../platform/ui/undo'
import { useRegistry } from '../registry'
import { projectKeys, updateProject } from './api'
import { stillRepeats } from './archivedWords'

/**
 * Archives a project, which hides it from the rail and the live lists but keeps everything, or
 * brings it back. Archiving asks nothing: it says it is done, what still repeats, and Undo.
 */
export function useArchive(id: ProjectId, name: string) {
  const qc = useQueryClient()
  const say = useUndo()
  const { projectRepeats } = useRegistry()
  const set = useMutation({
    mutationFn: async ({ archived, isUndo }: { archived: boolean; isUndo?: boolean }) => {
      const [, repeating] = await Promise.all([
        updateProject(id, { archived, ...(isUndo && ifStill({ archived: true })) }),
        archived && projectRepeats ? qc.fetchQuery(projectRepeats.query(id)).catch(() => []) : [],
      ])
      return repeating
    },
    meta: { changes: ['project'], awaits: [projectKeys.all], ownsError: true },
    onSuccess: (repeating, { archived }) => {
      if (!archived) return
      const rest = stillRepeats(repeating)
      say.offer({
        said: rest ? `Archived ${name}. ${rest}` : `Archived ${name}`,
        undo: () => set.mutateAsync({ archived: false, isUndo: true }),
      })
    },
    onError: (e, asked) => say.failed(() => set.mutate(asked), refusalText(e)),
  })
  return { set: (archived: boolean) => set.mutate({ archived }), isPending: set.isPending }
}
