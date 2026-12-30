import type { PersonResponse } from '@ctws/contracts'
import { problemText } from '../../../platform/http/api'
import { DangerAction } from '../../../platform/ui/DangerZone'
import { useDestroy } from '../../../shell/detail'
import { useGoes } from '../../../shell/links'
import { deletePerson, peopleKeys } from '../api'
import { deleteQuestion } from '../logic/deleteQuestion'

/** Deletes a person, saying first what goes with them and what stays. */
export function DeletePerson({
  person,
  onDeleted,
}: {
  person: PersonResponse
  onDeleted: () => void
}) {
  const drop = useDestroy({
    type: 'person',
    id: person.id,
    remove: () => deletePerson(person.id),
    awaits: [peopleKeys.all],
    onDone: onDeleted,
  })
  const taken = useGoes('person')
  return (
    <>
      <DangerAction
        label={`Delete ${person.name}`}
        confirmLabel={`Delete ${person.name}`}
        message={taken.goes === null ? null : deleteQuestion(person, taken.goes)}
        onAsk={() => taken.ask(person.id)}
        confirm={`Delete ${person.name}`}
        busy={drop.isPending}
        onConfirm={() => drop.mutate()}
      />
      {drop.isError && (
        <p role="alert" className="text-ui text-stop-t">
          {problemText(drop.error)}
        </p>
      )}
    </>
  )
}
