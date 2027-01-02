import { idFrom, type MeResponse, type ProjectColor, workspaceId } from '@ctws/contracts'
import { leastUsedColor } from '@ctws/core'
import { cityOf } from '@ctws/core/clock'
import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useFormSave, useOpenedForm } from '../../platform/forms/useKeptForm'
import { useWrongFields } from '../../platform/forms/useWrongFields'
import { BottomSheet } from '../../platform/ui/BottomSheet'
import { Button } from '../../platform/ui/Button'
import { pageTitle } from '../../platform/ui/focusAfter'
import { field, label } from '../../platform/ui/formStyles'
import { Modal } from '../../platform/ui/Modal'
import { usePhone } from '../../platform/ui/phone'
import { meKey } from '../auth'
import { ColourSwatches } from '../projects/ColourSwatches'
import { settingsPath } from '../settings/paths'
import { createTeam, updateTeam } from './api'

const TITLE = 'New team'

/** The colour is the one the account has least of until one is picked (`null`). */
type Draft = { name: string; yourName: string; color: ProjectColor | null }
const EMPTY: Draft = { name: '', yourName: '', color: null }

/**
 * A new team: its name and its colour, and the person's own name while the account has none, which
 * the others are to see. Made, its page opens.
 */
export function NewTeam({ me, onClose }: { me: MeResponse; onClose: () => void }) {
  const phone = usePhone()
  const navigate = useNavigate()
  const ids = useId()
  const qc = useQueryClient()
  const kept = useOpenedForm('team:new', EMPTY)
  const [draft, setDraft] = useState(kept.values)
  const set = (part: Partial<Draft>) => setDraft((was) => ({ ...was, ...part }))
  const { name, yourName } = draft
  // Once: a press whose answer was lost may have made the team, which counts from then on.
  const [chosen] = useState(() => leastUsedColor(me.teams.map((t) => t.color)))
  const color = draft.color ?? chosen
  const asksYourName = me.name === null
  const first = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)

  const isNameless = name.trim() === ''
  const areYouNameless = asksYourName && yourName.trim() === ''
  const wrong = useWrongFields(form, [
    ...(isNameless ? [{ label: 'Name', at: `${ids}-name` }] : []),
    ...(areYouNameless ? [{ label: 'Your name', at: `${ids}-yours` }] : []),
  ])

  const saving = useFormSave(kept, {
    values: draft,
    dirty: name !== '' || yourName !== '',
    name: 'the new team',
    back: { draw: (close) => <NewTeam me={me} onClose={close} /> },
    write: ({ make }) => {
      const team = { name: name.trim(), color }
      const you = asksYourName ? { yourName: yourName.trim() } : {}
      return make(
        'team',
        (id) => createTeam(qc, { id: idFrom(workspaceId, id), ...team, ...you }),
        (made) => updateTeam(qc, made.id, team),
      )
    },
    meta: { changes: [], awaits: [meKey] },
    saved: async (team) => {
      onClose()
      await navigate(`${settingsPath('teams')}/${team.id}`)
      // The button that opened this is on the page before.
      setTimeout(() => pageTitle()?.focus())
    },
  })

  const submit = (
    <Button
      key="create"
      type="submit"
      look="primary"
      disabled={saving.busy}
      className="max-lg:min-h-12 max-lg:justify-center"
    >
      Create
    </Button>
  )
  const cancel = (
    <Button
      key="cancel"
      look="secondary"
      onClick={() => {
        // One on its way goes on, and the foot says if it fails.
        if (!saving.busy) saving.forget()
        onClose()
      }}
      className="max-lg:min-h-12 max-lg:justify-center"
    >
      Cancel
    </Button>
  )
  const body = (
    <form
      ref={form}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (!saving.busy && !wrong.refuse()) saving.send()
      }}
      className="flex flex-col gap-4 p-5 max-lg:px-4 max-lg:pt-1 max-lg:pb-5"
    >
      {!phone && (
        // The window has this name for a reader already.
        <p aria-hidden="true" className="text-subject text-ink">
          {TITLE}
        </p>
      )}
      <TextField
        id={`${ids}-name`}
        name="Name"
        box={first}
        value={name}
        onChange={(next) => set({ name: next })}
        problem={wrong.asked && isNameless ? 'Give the team a name.' : null}
      />
      <fieldset>
        <legend className={`${label} mb-1.5`}>Colour</legend>
        <ColourSwatches color={color} onPick={(next) => set({ color: next })} />
      </fieldset>
      {asksYourName && (
        <TextField
          id={`${ids}-yours`}
          name="Your name"
          autoComplete="name"
          value={yourName}
          onChange={(next) => set({ yourName: next })}
          problem={wrong.asked && areYouNameless ? 'Give your name.' : null}
          hint={`The team sees your name and your time zone, ${cityOf(me.timezone)}.`}
        />
      )}
      {saving.error && (
        <p role="alert" className="text-ui text-stop-t">
          {saving.error}
        </p>
      )}
      {/* On a phone the one that acts is first, so Cancel is never under the thumb. */}
      <div className="flex gap-2 max-lg:flex-col lg:justify-end">
        {phone ? [submit, cancel] : [cancel, submit]}
      </div>
    </form>
  )
  return phone ? (
    <BottomSheet title={TITLE} close={false} initialFocus={first} onClose={onClose}>
      {body}
    </BottomSheet>
  ) : (
    <Modal title={TITLE} palette narrow initialFocus={first} onClose={onClose}>
      {body}
    </Modal>
  )
}

function TextField({
  id,
  name,
  box,
  value,
  onChange,
  problem,
  hint,
  autoComplete = 'off',
}: {
  id: string
  name: string
  box?: React.Ref<HTMLInputElement>
  value: string
  onChange: (next: string) => void
  problem: string | null
  hint?: ReactNode
  autoComplete?: string
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={label}>
        {name}
      </label>
      <input
        ref={box}
        id={id}
        value={value}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem || hint ? `${id}-about` : undefined}
        className={field}
      />
      {(problem || hint) && (
        <div id={`${id}-about`} className="text-meta text-muted">
          {problem && <p className="text-stop-t">{problem}</p>}
          {hint && <p>{hint}</p>}
        </div>
      )}
    </div>
  )
}
