import { KIND_ICON } from '../../platform/ui/icons'
import { FilterChoices, FilterPop } from '../lists'
import { useEveryProject } from './api'
import { ProjectSquare } from './ProjectSquare'

type ProjectPick = { current: string | null; onPick: (id: string | null) => void }

/** The projects a list can be narrowed to: the live ones, and the one chosen though archived. */
export function ProjectChoices({ current, onPick }: ProjectPick) {
  const projects = (useEveryProject().data ?? []).filter((p) => !p.archivedAt || p.id === current)
  return (
    <FilterChoices
      current={current}
      choices={projects.map((p) => ({
        value: p.id as string,
        label: p.name,
        mark: <ProjectSquare project={p} />,
      }))}
      onPick={onPick}
    />
  )
}

/** A list's Project filter. */
export function ProjectFilter({ current, onPick }: ProjectPick) {
  const chosen = useEveryProject().data?.find((p) => p.id === current)
  return (
    <FilterPop
      icon={KIND_ICON.project}
      name="Project"
      value={current === null ? null : (chosen?.name ?? 'A project')}
      onRemove={() => onPick(null)}
    >
      {(close) => (
        <ProjectChoices
          current={current}
          onPick={(id) => {
            onPick(id)
            close()
          }}
        />
      )}
    </FilterPop>
  )
}
