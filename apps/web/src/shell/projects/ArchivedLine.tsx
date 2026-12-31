import type { ProjectResponse } from '@ctws/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { refusalText } from '../../platform/http/retry'
import { shortDay, ymd } from '../../platform/time/dates'
import { useNow } from '../../platform/time/useNow'
import { Button } from '../../platform/ui/Button'
import { DeleteConfirm } from '../../platform/ui/DeleteConfirm'
import { ArchiveIcon } from '../../platform/ui/icons'
import { useUndo } from '../../platform/ui/undo'
import { useAccountToday, useTimeZone } from '../auth'
import type { ProjectContribution, Repeating } from '../contract'
import { useSayDeleted } from '../deletions'
import { useRegistry } from '../registry'
import { endQuestion, stillRepeats, tasksOutOfSight } from './archivedWords'
import { useArchive } from './useArchive'

/** Under an archived project's head: when it was, what that hides and what goes on all the same. */
export function ArchivedLine({ project }: { project: ProjectResponse }) {
  const { projectCount, projectRepeats } = useRegistry()
  const timeZone = useTimeZone()
  const today = useAccountToday()
  const archive = useArchive(project.id, project.name)
  if (!project.archivedAt) return null
  const hidden = tasksOutOfSight(projectCount?.(project) ?? 0)
  return (
    <section
      aria-label="Archived"
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2.5 rounded-container border border-line bg-panel px-3.5 py-2.5"
    >
      <p className="min-w-60 flex-1 text-ui text-ink">
        <span className="font-medium">
          Archived on {shortDay(ymd(new Date(project.archivedAt), timeZone), today)}.
        </span>
        {hidden && ` ${hidden}`}
        {projectRepeats && <StillRepeats project={project} repeats={projectRepeats} />}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {projectRepeats && <EndSeries project={project} repeats={projectRepeats} />}
        <Button
          look="secondary"
          disabled={archive.isPending}
          onClick={() => archive.set(false)}
          className="max-lg:tap"
        >
          <ArchiveIcon size={14} aria-hidden="true" />
          Unarchive
        </Button>
      </div>
    </section>
  )
}

type Part = {
  project: ProjectResponse
  repeats: NonNullable<ProjectContribution['Repeats']>
}

function StillRepeats({ project, repeats }: Part) {
  const said = stillRepeats(useQuery(repeats.query(project.id)).data ?? [], { often: true })
  return said && ` ${said}`
}

/** Ends what still repeats, once asked: the dates to come go, the ones held stay. */
function EndSeries({ project, repeats }: Part) {
  const query = repeats.query(project.id)
  const repeating = useQuery(query).data ?? []
  const [asking, setAsking] = useState(false)
  const say = useUndo()
  const sayDeleted = useSayDeleted()
  const now = useNow()
  const today = useAccountToday()
  const end = useMutation({
    mutationFn: (those: readonly Repeating[]) =>
      repeats.end(
        those.map((r) => r.id),
        now,
      ),
    meta: { changes: ['meeting'], awaits: [query.queryKey], ownsError: true },
    onSuccess: (answers, those) => {
      const name = those.length > 1 ? `${those.length} series` : those[0]!.title
      sayDeleted({ id: those[0]!.id, name, said: `Ended ${name}`, answers })
    },
    onError: (e, those) => say.failed(() => end.mutate(those), refusalText(e)),
  })
  const [one] = repeating
  if (!one) return null
  const several = repeating.length > 1
  const label = several ? `End ${repeating.length} series` : 'End the series'
  return (
    <>
      <Button
        look="secondary"
        disabled={end.isPending}
        onClick={() => setAsking(true)}
        className="max-lg:tap"
      >
        {label}…
      </Button>
      {asking && (
        <DeleteConfirm
          label={label}
          message={endQuestion([one, ...repeating.slice(1)], today)}
          busy={false}
          confirm={label}
          back={several ? 'Keep them' : 'Keep it'}
          onConfirm={() => {
            setAsking(false)
            end.mutate(repeating)
          }}
          onCancel={() => setAsking(false)}
        />
      )}
    </>
  )
}
