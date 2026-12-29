import type { PersonResponse } from '@ctws/contracts'
import { problemText } from '../../../platform/http/api'
import { DangerAction } from '../../../platform/ui/DangerZone'
import { useDestroy } from '../../../shell/detail'
import { useLinksLost } from '../../../shell/links'
import { deletePerson, peopleKeys } from '../api'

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
  const links = useLinksLost('person', 'Their')
  return (
    <>
      <DangerAction
        label={`Delete ${person.name}`}
        confirmLabel={`Delete ${person.name}`}
        message={
          links.lost === null
            ? null
            : `Delete ${person.name}? Their contact details, birthday and profile notes go.${links.lost} Notes about them, messages with them, and the meetings and tasks linked to them stay.`
        }
        onAsk={() => links.ask(person.id)}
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
