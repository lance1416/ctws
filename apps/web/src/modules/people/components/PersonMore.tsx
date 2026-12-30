import type { PersonResponse } from '@ctws/contracts'
import { displayName } from '@ctws/core'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { DialogFooter } from '../../../platform/ui/DialogFooter'
import { field, label } from '../../../platform/ui/formStyles'
import { CloseIcon, EditIcon } from '../../../platform/ui/icons'
import { Modal } from '../../../platform/ui/Modal'
import { useCloseInspector } from '../../../shell/inspector'
import { goesWith } from '../../../shell/links'
import { useNoteDrafts } from '../../../shell/notes'
import { ThingMenu } from '../../../shell/thing'
import { deletePerson } from '../api'
import { usePeople } from '../hooks/usePeople'
import { useSortKey } from '../hooks/useSortKey'
import { forgetNotes } from '../hooks/usePersonNotes'
import { usePersonName } from '../hooks/usePersonValues'
import { deleteQuestion } from '../logic/deleteQuestion'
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
          { label: 'First and last name…', icon: EditIcon, run: () => setNaming(true) },
          ...(photo && p.avatarId
            ? [{ label: 'Remove photo', icon: CloseIcon, run: () => void photo.remove() }]
            : []),
        ]}
        remove={{
          question: async () => deleteQuestion(p, await goesWith(qc, { type: 'person', id: p.id })),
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
  const [given, setGiven] = useState(parts.start.givenName)
  const [middle, setMiddle] = useState(parts.start.middleName ?? '')
  const [family, setFamily] = useState(parts.start.familyName ?? '')
  const boxes = [
    ['Given name', given, setGiven],
    ['Middle name', middle, setMiddle],
    ['Family name', family, setFamily],
  ] as const
  // A family name alone is the name they go by.
  const next = given.trim()
    ? { givenName: given.trim(), middleName: textOrNull(middle), familyName: textOrNull(family) }
    : { givenName: family.trim(), middleName: null, familyName: null }
  const sortKey = useSortKey()
  return (
    <Modal title="First and last name" narrow dismissLabel={null} onClose={onClose}>
      <form
        aria-label="First and last name"
        className="flex flex-col gap-4 p-5 [--foot:--spacing(5)]"
        onSubmit={(e) => {
          e.preventDefault()
          if (!next.givenName) return
          parts.save(next)
          onClose()
        }}
      >
        {boxes.map(([name, value, set]) => (
          <label key={name} className="flex flex-col gap-1">
            <span className={label}>{name}</span>
            <input value={value} onChange={(e) => set(e.target.value)} className={field} />
          </label>
        ))}
        <p data-name-preview className="text-meta text-muted">
          {next.givenName
            ? `Shown as ${displayName(next)}.${sortKey ? ` Sorted under ${sortKey(next)}.` : ''}`
            : 'Give them a name.'}
        </p>
        <DialogFooter submit="Save" disabled={!next.givenName} onCancel={onClose} />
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
