import type { PersonResponse } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { DialogFooter } from '../../../platform/ui/DialogFooter'
import { field, label } from '../../../platform/ui/formStyles'
import { CloseIcon, EditIcon } from '../../../platform/ui/icons'
import { Modal } from '../../../platform/ui/Modal'
import { useCloseInspector } from '../../../shell/inspector'
import { linksLost } from '../../../shell/links'
import { useNoteDrafts } from '../../../shell/notes'
import { ThingMenu } from '../../../shell/thing'
import { deletePerson } from '../api'
import { usePeople } from '../hooks/usePeople'
import { forgetNotes } from '../hooks/usePersonNotes'
import { usePersonName } from '../hooks/usePersonValues'
import { textOrNull } from '../logic/personForm'
import { usePersonPhoto } from './PersonPhoto'

/** The "…" of a person. */
export function PersonMore({
  person: p,
  onDeleted,
  className,
}: {
  person: PersonResponse
  onDeleted: () => void
  className?: string | undefined
}) {
  const qc = useQueryClient()
  const drafts = useNoteDrafts()
  const photo = usePersonPhoto(p)
  const [naming, setNaming] = useState(false)
  return (
    <>
      <ThingMenu
        thing={{ type: 'person', id: p.id, title: p.name }}
        className={className}
        own={[
          { label: 'Name in parts…', icon: EditIcon, run: () => setNaming(true) },
          ...(photo && p.avatarId
            ? [{ label: 'Remove photo', icon: CloseIcon, run: () => void photo.remove() }]
            : []),
        ]}
        remove={{
          question: async () =>
            `Delete ${p.name}? Their contact details, birthday and profile notes go.${await linksLost(qc, { type: 'person', id: p.id }, 'Their')} Notes about them, messages with them, and the meetings and tasks linked to them stay. This cannot be undone.`,
          run: () => deletePerson(p.id),
          onDeleted: () => {
            forgetNotes(drafts, p.id)
            onDeleted()
          },
        }}
      />
      {naming && <NameParts person={p} onClose={() => setNaming(false)} />}
    </>
  )
}

/** Their name's three parts, for one that a line of text would split wrongly. */
function NameParts({ person, onClose }: { person: PersonResponse; onClose: () => void }) {
  const { parts } = usePersonName(person)
  const [given, setGiven] = useState(parts.shown.givenName)
  const [middle, setMiddle] = useState(parts.shown.middleName ?? '')
  const [family, setFamily] = useState(parts.shown.familyName ?? '')
  const boxes = [
    ['Given name', given, setGiven],
    ['Middle name', middle, setMiddle],
    ['Family name', family, setFamily],
  ] as const
  return (
    <Modal title="Name in parts" narrow dismissLabel={null} onClose={onClose}>
      <form
        aria-label="Name in parts"
        className="flex flex-col gap-4 p-5"
        onSubmit={(e) => {
          e.preventDefault()
          if (!given.trim()) return
          parts.save({
            givenName: given.trim(),
            middleName: textOrNull(middle),
            familyName: textOrNull(family),
          })
          onClose()
        }}
      >
        {boxes.map(([name, value, set]) => (
          <label key={name} className="flex flex-col gap-1">
            <span className={label}>{name}</span>
            <input value={value} onChange={(e) => set(e.target.value)} className={field} />
          </label>
        ))}
        <DialogFooter submit="Save" disabled={!given.trim()} onCancel={onClose} />
      </form>
    </Modal>
  )
}

/** The same in the inspector, whose head has it. */
export function PersonPanelMore({ id, className }: { id: string; className?: string | undefined }) {
  const close = useCloseInspector()
  const p = usePeople().data?.find((x) => x.id === id)
  return p ? <PersonMore person={p} onDeleted={close} className={className} /> : null
}
