import type { ProjectResponse, Who } from '@ctws/contracts'
import { space } from '../../../platform/http/space'
import { PickOne } from '../../../platform/ui/inline'
import { MemberPicker } from '../../../shell/teams'

/** What to do with the picked rows; shown only while something is selected. */
export function SelectionBar({
  count,
  projects,
  currentProjectId,
  onFinish,
  onAssign,
  onMove,
  onClear,
  busy,
}: {
  count: number
  projects: ProjectResponse[]
  currentProjectId: string
  onFinish: () => void
  onAssign: (to: Who | null) => void
  onMove: (project: ProjectResponse) => void
  onClear: () => void
  busy: boolean
}) {
  if (count === 0) return null
  return (
    <div
      role="group"
      aria-label="Selected tasks"
      data-selection-bar
      className="mb-1 ml-3 flex w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 rounded-control border border-line-strong bg-panel px-3 py-2"
    >
      <span className="text-ui text-ink">{count} selected</span>
      <button
        type="button"
        onClick={onFinish}
        disabled={busy}
        className="h-8 rounded-control border border-line-strong px-2.5 text-ui text-ink hover:bg-hover disabled:opacity-50"
      >
        Mark done
      </button>
      {space.team && (
        <span className="flex items-center gap-1.5 text-ui text-muted">
          Person
          <MemberPicker
            look="act"
            value={undefined}
            placeholder="Choose a person…"
            disabled={busy}
            onPick={onAssign}
          />
        </span>
      )}
      <span className="flex items-center gap-1.5 text-ui text-muted">
        Move to
        {/* Not a native `<select>`, whose OS-drawn popup ignores this palette. It holds no value:
            picking is the act. */}
        <PickOne
          label="Move to…"
          value={null}
          disabled={busy}
          placeholder="Choose a project…"
          choices={projects
            .filter((p) => p.id !== currentProjectId)
            .map((p) => ({ value: p.id, label: p.name }))}
          onPick={(id) => {
            const to = projects.find((p) => p.id === id)
            if (to) onMove(to)
          }}
        />
      </span>
      <button
        type="button"
        onClick={onClear}
        className="ml-auto h-8 rounded-control px-2 text-ui text-muted hover:bg-hover hover:text-ink"
      >
        Clear selection
      </button>
    </div>
  )
}
