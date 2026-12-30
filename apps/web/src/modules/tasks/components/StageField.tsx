import type { ProjectId, StageId, StageResponse } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useMutation } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { useComposing } from '../../../platform/keyboard/composition'
import { boxed } from '../../../platform/ui/formStyles'
import { ExpandIcon, NewIcon } from '../../../platform/ui/icons'
import { MenuTick } from '../../../platform/ui/MenuTick'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { StageLabel } from '../../../platform/ui/StageLabel'
import { putStages } from '../../../shell/projects'
import { projectTasksQuery } from '../api'

/** The stage row's mark: the dot every stage label starts with. */
export function StageDot() {
  return (
    <span className="grid size-4 place-items-center">
      <i className="size-2 rounded-full bg-muted" />
    </span>
  )
}

/**
 * A node's stage, changed where it is read: the project's stages, none, or a new one, which joins
 * the project's and is taken at once.
 */
export function StagePicker({
  projectId,
  stages,
  value,
  onPick,
}: {
  projectId: ProjectId
  stages: readonly StageResponse[]
  value: StageId | null
  onPick: (stage: StageId | null) => void
}) {
  const [naming, setNaming] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const stage = stages.find((s) => s.id === value)
  if (naming)
    return (
      <NewStage
        projectId={projectId}
        stages={stages}
        onMade={(id) => {
          if (id !== value) onPick(id)
        }}
        onClose={() => {
          setNaming(false)
          queueMicrotask(() => trigger.current?.focus())
        }}
      />
    )
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        ref={trigger}
        aria-label={stage && `Stage: ${stage.name}`}
        className="group/stage -mx-1.5 flex h-8 min-w-0 items-center gap-2 rounded-control px-1.5 text-ui hover:bg-hover data-[state=open]:bg-hover max-lg:tap"
      >
        {stage ? (
          <StageLabel name={stage.name} quiet={stage.collapsed} />
        ) : (
          <span className="text-muted">Choose a stage</span>
        )}
        <ExpandIcon
          size={12}
          aria-hidden="true"
          className="shrink-0 text-muted opacity-0 group-hover/stage:opacity-100 group-focus-visible/stage:opacity-100 group-data-[state=open]/stage:opacity-100 [@media(hover:none)]:opacity-100"
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent
          align="start"
          sideOffset={4}
          className={`${MENU_SURFACE} max-w-72`}
          onCloseAutoFocus={(e) => {
            // Into the new stage's box, not back to the button it took the place of.
            if (naming) e.preventDefault()
          }}
        >
          <DropdownMenu.Label className="px-2 pt-1 pb-1.5 text-meta text-muted">
            A step of this project, for example Applied, Interview, Offer
          </DropdownMenu.Label>
          <div className="min-h-0 overflow-y-auto">
            {stages.map((s) => (
              <DropdownMenu.Item
                key={s.id}
                onSelect={() => {
                  if (s.id !== value) onPick(s.id)
                }}
                className={MENU_ITEM}
              >
                <span className="truncate">{s.name}</span>
                {s.id === value && <MenuTick />}
              </DropdownMenu.Item>
            ))}
          </div>
          {stages.length > 0 && <DropdownMenu.Separator className="mx-1 my-1 h-px bg-line" />}
          {stage && (
            <DropdownMenu.Item onSelect={() => onPick(null)} className={`${MENU_ITEM}`}>
              No stage
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Item onSelect={() => setNaming(true)} className={`${MENU_ITEM}`}>
            <NewIcon size={14} aria-hidden="true" className="text-muted" />
            New stage…
          </DropdownMenu.Item>
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** A new stage's name, in the field's place: Enter or leaving it adds the stage, Esc does not. */
function NewStage({
  projectId,
  stages,
  onMade,
  onClose,
}: {
  projectId: ProjectId
  stages: readonly StageResponse[]
  onMade: (stage: StageId) => void
  onClose: () => void
}) {
  const composing = useComposing()
  const [text, setText] = useState('')
  const why = useId()
  const add = useMutation({
    mutationFn: (name: string) =>
      putStages(projectId, {
        stages: [
          ...stages.map((s) => ({ id: s.id, name: s.name, collapsed: s.collapsed })),
          { name },
        ],
      }),
    meta: {
      changes: ['task'],
      awaits: [projectTasksQuery(projectId).queryKey],
      ownsError: true,
    },
  })
  // A stage is one name, whatever its case: "Phone Screen" is "Phone screen".
  const named = (list: readonly StageResponse[], name: string) =>
    list.find((s) => s.name.toLocaleLowerCase() === name.toLocaleLowerCase())
  const commit = async () => {
    const name = text.trim()
    if (add.isPending) return
    if (name === '') return onClose()
    const known = named(stages, name)
    try {
      const made = known ?? named((await add.mutateAsync(name)).stages, name)
      if (made) onMade(made.id)
      onClose()
    } catch {
      // Said under the box (`add.isError`); the name stays there to try again.
    }
  }
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1 py-1">
      <input
        autoFocus
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          if (add.isError) add.reset()
        }}
        onBlur={() => {
          if (!add.isError) void commit()
        }}
        {...composing.bind}
        onKeyDown={(e) => {
          if (composing.composingNow(e)) return
          if (e.key === 'Enter') {
            e.preventDefault()
            void commit()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            onClose()
          }
        }}
        aria-label="New stage"
        aria-invalid={add.isError || undefined}
        aria-describedby={add.isError ? why : undefined}
        placeholder="Stage name"
        className={`max-w-60 ${boxed}`}
      />
      {add.isError && (
        <span id={why} role="alert" className="text-meta text-stop-t">
          Couldn’t add that stage
        </span>
      )}
    </span>
  )
}
