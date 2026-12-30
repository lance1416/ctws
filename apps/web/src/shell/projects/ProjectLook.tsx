import type { ProjectResponse } from '@ctws/contracts'
import { initialsOf } from '@ctws/core'
import { useEffect, useId, useRef, useState } from 'react'
import type { ValueInPlace } from '../../platform/forms/useValueInPlace'
import { boxed, label } from '../../platform/ui/formStyles'
import { NotSaved } from '../../platform/ui/NotSaved'
import { SetWindow } from '../../platform/ui/SetWindow'
import { ColourSwatches, colorName } from './ColourSwatches'
import { ProjectSquare } from './ProjectSquare'
import type { Look } from './useProjectValues'

const TITLE = 'Colour and initials'

/** A project's square at the head of its page: a press changes its colour and its initials. */
export function ProjectLook({
  project,
  look,
}: {
  project: ProjectResponse
  look: ValueInPlace<Look>
}) {
  const ids = useId()
  const [draft, setDraft] = useState<Look | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  // The window goes with the button it hangs from: the focus is given to the one that is there.
  useEffect(() => {
    if (wasOpen.current && !draft) button.current?.focus()
    wasOpen.current = draft !== null
  }, [draft])
  const shown = draft ?? look.shown
  const square = (
    <button
      ref={button}
      type="button"
      title={`Change the ${TITLE.toLocaleLowerCase()}`}
      aria-label={`Change the ${TITLE.toLocaleLowerCase()} of ${project.name}`}
      onClick={() => setDraft(look.start)}
      className="flex rounded-container hover:ring-2 hover:ring-line-strong"
    >
      <ProjectSquare
        project={{ ...project, ...shown, initials: shown.initials.toLocaleUpperCase() }}
        size={56}
      />
    </button>
  )
  if (!draft) return square
  return (
    <SetWindow
      title={TITLE}
      trigger={square}
      first="input:checked"
      onSet={() =>
        look.save({
          color: draft.color,
          // Cleared, they are the name's again.
          initials: draft.initials.trim().toLocaleUpperCase() || initialsOf(project.name),
        })
      }
      onClose={() => setDraft(null)}
    >
      <fieldset>
        <legend className={`${label} mb-1.5`}>Colour</legend>
        <ColourSwatches color={draft.color} onPick={(color) => setDraft({ ...draft, color })} />
      </fieldset>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${ids}-initials`} className={label}>
          Initials
        </label>
        <div className="flex items-center gap-3">
          <input
            id={`${ids}-initials`}
            value={draft.initials}
            maxLength={2}
            onChange={(e) => setDraft({ ...draft, initials: e.target.value })}
            aria-describedby={`${ids}-from`}
            className={`${boxed} w-16 font-medium uppercase`}
          />
          <span id={`${ids}-from`} className="text-meta text-muted">
            One or two characters
          </span>
        </div>
      </div>
    </SetWindow>
  )
}

/** Under the head: the colour and initials that are not saved. */
export function LookNotSaved({ look }: { look: ValueInPlace<Look> }) {
  if (!look.notSaved) return null
  const { color, initials } = look.notSaved.words
  return <NotSaved label={TITLE} {...look.notSaved} words={`${colorName(color)}, ${initials}`} />
}
