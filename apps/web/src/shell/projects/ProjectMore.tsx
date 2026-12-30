import type { ProjectResponse } from '@ctws/contracts'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ArchiveIcon } from '../../platform/ui/icons'
import { useActions } from '../actions'
import { goesWith, goesWords } from '../links'
import { useRegistry, type Registry } from '../registry'
import { ThingMenu } from '../thing'
import { archivedProjectsQuery, deleteProject, projectsQuery } from './api'
import { useArchive } from './useArchive'

/**
 * The "…" of a project: its stages, and archiving, which hides it from the live lists but keeps
 * everything and is undone here too. The inbox has neither, and is never deleted: capture lands
 * there.
 */
export function ProjectMore({
  project: p,
  onDeleted,
}: {
  project: ProjectResponse
  onDeleted: () => void
}) {
  const qc = useQueryClient()
  const registry = useRegistry()
  const parts = p.isInbox ? [] : (registry.projectMain?.more ?? [])
  const [sheet, setSheet] = useState<number | null>(null)
  const Sheet = sheet === null ? null : (parts[sheet]?.Sheet ?? null)
  const archive = useArchive(p.id, p.name)
  const isArchived = p.archivedAt !== null
  const own = [
    ...parts.map((m, i) => ({ label: m.label, icon: m.icon, run: () => setSheet(i) })),
    ...(p.isInbox
      ? []
      : [
          {
            label: isArchived ? 'Unarchive' : 'Archive',
            icon: ArchiveIcon,
            run: () => {
              if (!archive.isPending) archive.set(!isArchived)
            },
          },
        ]),
  ]
  useActions(() => ({
    at: 'page',
    title: 'On this project',
    actions: own.map((a) => ({ id: `project.more:${a.label}`, on: p.name, ...a })),
  }))
  return (
    <>
      <ThingMenu
        thing={{ type: 'project', id: p.id, title: p.name }}
        own={own}
        {...(!p.isInbox && {
          remove: {
            question: () => deleteQuestion(qc, registry, p),
            run: () => deleteProject(p.id),
            onDeleted: () => {
              onDeleted()
              for (const { queryKey } of [projectsQuery(), archivedProjectsQuery()])
                qc.setQueryData<ProjectResponse[]>(queryKey, (all) =>
                  all?.filter((x) => x.id !== p.id),
                )
            },
          },
        })}
      />
      {Sheet && <Sheet projectId={p.id} onClose={() => setSheet(null)} />}
    </>
  )
}

/**
 * What goes with a project, live or archived, asked of the modules as the question opens; then what
 * stays. Where one of them could not say, everything in it goes.
 */
export async function deleteQuestion(
  qc: QueryClient,
  registry: Registry,
  p: ProjectResponse,
): Promise<string> {
  const taken = await goesWith(qc, { type: 'project', id: p.id })
  let goes: string
  let tasks = false
  try {
    const asked = await Promise.all(registry.projectContents.map((c) => c(qc, p.id)))
    const parts = asked.filter((x): x is string => x !== null)
    const [first] = parts
    tasks = first !== undefined
    goes =
      first === undefined
        ? ''
        : ` Its ${parts.join(' and ')} ${parts.length === 1 && first.startsWith('1 ') ? 'goes' : 'go'}.`
  } catch {
    goes = ' Everything in it goes.'
  }
  // With tasks to go, what goes with them is counted here too.
  const also = goesWords(taken, tasks ? { on: 'it and its tasks' } : {})
  return `Delete ${p.name}?${goes}${also} Its meetings, notes, people and reading stay, outside any project. This cannot be undone.`
}
