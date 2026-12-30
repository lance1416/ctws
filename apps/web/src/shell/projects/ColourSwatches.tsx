import { type ProjectColor, projectColors } from '@ctws/contracts'
import { useId } from 'react'
import { DoneIcon } from '../../platform/ui/icons'
import { squareClass } from './projectColor'

export const colorName = (color: ProjectColor) => color.charAt(0).toUpperCase() + color.slice(1)

/** The eight colours a project can have, one of them picked. */
export function ColourSwatches({
  color,
  onPick,
}: {
  color: ProjectColor
  onPick: (color: ProjectColor) => void
}) {
  const name = useId()
  return (
    <div className="flex flex-wrap gap-2">
      {projectColors.map((c) => (
        <Swatch key={c} color={c} name={name} checked={c === color} onPick={() => onPick(c)} />
      ))}
    </div>
  )
}

/** One of the eight colours as a radio, named in words so the swatch is not the only sign. */
function Swatch({
  color,
  name,
  checked,
  onPick,
}: {
  color: ProjectColor
  name: string
  checked: boolean
  onPick: () => void
}) {
  const word = colorName(color)
  return (
    <label
      title={word}
      className={`relative grid size-7 cursor-pointer place-items-center rounded-control text-on-project max-lg:tap ${squareClass(color)} has-[:checked]:outline-2 has-[:checked]:outline-offset-2 has-[:checked]:outline-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-task`}
    >
      <input
        type="radio"
        name={name}
        value={color}
        checked={checked}
        onChange={onPick}
        className="sr-only"
      />
      <span className="sr-only">{word}</span>
      {checked && <DoneIcon size={14} aria-hidden="true" />}
    </label>
  )
}
