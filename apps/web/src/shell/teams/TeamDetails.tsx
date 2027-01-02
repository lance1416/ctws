import type { ProjectColor, Team } from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useValueInPlace } from '../../platform/forms/useValueInPlace'
import { ValueBox } from '../../platform/forms/ValueBox'
import { useLeaving } from '../../platform/http/leaving'
import { Block } from '../../platform/ui/Block'
import { TeamDetailsIcon } from '../../platform/ui/icons'
import { NotSaved } from '../../platform/ui/NotSaved'
import { useUndo } from '../../platform/ui/undo'
import { meKey } from '../auth'
import { ColourSwatches, colorName } from '../projects/ColourSwatches'
import { Saving } from '../thing'
import { ValueRow } from '../thing/Values'
import { updateTeam } from './api'
import { useTeamOver } from './useTeamOver'

/** What a team is called, and its colour, each changed where it is read and saved at once. */
export function TeamDetails({ team }: { team: Team }) {
  const name = useTeamValue(team, 'name', 'Renamed')
  const color = useTeamValue(team, 'color', 'Colour changed')
  const resting = useRestingChoice<ProjectColor>(color.save)
  const [isEditing, setEditing] = useState(false)
  const [isNameless, setNameless] = useState(false)
  // Its box gone by the keyboard, the focus goes back to the name.
  const row = useRef<HTMLDivElement>(null)
  const goesBack = useRef(false)
  useEffect(() => {
    if (isEditing || !goesBack.current) return
    goesBack.current = false
    row.current?.querySelector<HTMLElement>('[data-change]')?.focus()
  }, [isEditing])
  return (
    <Block
      badge={{ icon: TeamDetailsIcon, tint: 'text-muted' }}
      title="Team"
      className="max-lg:rounded-phone"
    >
      <div className="divide-y divide-line lg:[--value-label:8.5rem]">
        <div ref={row} className="py-1.5 pr-1.5 pl-3">
          <ValueRow
            field={{
              id: 'name',
              label: 'Name',
              icon: TeamDetailsIcon,
              says: name.shown,
              saving: name.saving,
              notSaved: name.notSaved,
              box: (box) => (
                <ValueBox
                  {...box}
                  start={name.start}
                  // It has a name: emptied, it keeps the one it had.
                  onSave={(text, going) => {
                    const next = text.trim()
                    setNameless(next === '')
                    if (next !== '') name.save(next, going)
                  }}
                />
              ),
            }}
            isEditing={isEditing}
            onEdit={() => {
              setNameless(false)
              setEditing(true)
            }}
            onDone={(refocus) => {
              goesBack.current = refocus
              setEditing(false)
            }}
          />
          {isNameless && (
            <p role="alert" className="text-meta text-stop-t">
              Give the team a name.
            </p>
          )}
        </div>
        <div className="grid items-center gap-x-1 gap-y-2 px-3 py-2 lg:grid-cols-[var(--value-label)_minmax(0,1fr)] max-lg:py-3">
          <span aria-hidden="true" className="text-meta text-muted">
            Colour
          </span>
          <div className="flex flex-wrap items-center gap-2 lg:pl-2.5">
            <fieldset
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) resting.settle()
              }}
            >
              <legend className="sr-only">Colour</legend>
              <ColourSwatches color={resting.at ?? color.shown} onPick={resting.pick} />
            </fieldset>
            <Saving shown={color.saving} />
          </div>
          {color.notSaved && (
            <div className="lg:col-start-2 lg:pl-2.5">
              <NotSaved
                label="Colour"
                {...color.notSaved}
                words={colorName(color.notSaved.words)}
              />
            </div>
          )}
        </div>
      </div>
    </Block>
  )
}

/** How long a choice stays where it is before it is meant. */
const RESTS_MS = 500

/**
 * The arrow keys pass over every choice on the way to one: it is shown at each and saved once,
 * where they stop, or where they are when it is left.
 */
function useRestingChoice<T>(save: (choice: T, going: boolean) => void) {
  const [at, setAt] = useState<T | null>(null)
  const settle = (going = false) => {
    if (at === null) return
    setAt(null)
    save(at, going)
  }
  useLeaving(settle)
  const rested = useEffectEvent(settle)
  useEffect(() => {
    if (at === null) return
    const timer = setTimeout(() => rested(), RESTS_MS)
    return () => clearTimeout(timer)
  }, [at])
  useEffect(() => () => rested(), [])
  return { at, pick: (choice: T) => setAt(() => choice), settle }
}

/** One value of a team, saved at once, and said at the foot with Undo. */
function useTeamValue<K extends 'name' | 'color'>(team: Team, key: K, said: string) {
  const qc = useQueryClient()
  const say = useUndo()
  const { isOver } = useTeamOver(team)
  /** Answers whether it was saved: not when the team is over, and nothing of it is left to save. */
  const send = async (value: Team[K], init?: { keepalive: true }): Promise<boolean> => {
    try {
      await updateTeam(qc, team.id, { [key]: value } as Pick<Team, K>, init)
      return true
    } catch (e) {
      if (await isOver(e)) return false
      throw e
    }
  }
  const takeBack = useMutation({
    mutationFn: (was: Team[K]) => send(was),
    meta: { changes: [], awaits: [meKey], ownsError: true },
  })
  return useValueInPlace<Team[K]>({
    key: `team:${team.id}:${key}`,
    name: team.name,
    is: team[key],
    isPicked: key === 'color',
    write: async (next, going, was) => {
      const isSaved = await send(next, going ? { keepalive: true } : undefined)
      if (isSaved) say.offer({ said, undo: () => takeBack.mutateAsync(was) })
    },
    meta: { changes: [], awaits: [meKey] },
  })
}
