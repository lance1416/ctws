import type { ProjectResponse } from '@ctws/contracts'
import type { ValueInPlace } from '../../platform/forms/useValueInPlace'
import type { InBox } from '../../platform/forms/ValueBox'
import { PLACE_ICON, PurposeIcon } from '../../platform/ui/icons'
import { giveBack } from '../../platform/ui/opener'
import { useAccountToday } from '../auth'
import { DayMenu } from '../dates'
import { Values } from '../thing'
import { dayWords, ProjectEnd } from './ProjectEnd'
import { ProjectPurpose, PurposeBox } from './ProjectPurpose'
import type { ProjectValues } from './useProjectValues'

type Value = ValueInPlace<string | null>

/** Under a project's name on a phone: its purpose and its end, or the one row that adds them. */
export function PhoneProjectDetails({
  project,
  values: { purpose, endDate },
}: {
  project: ProjectResponse
  values: Pick<ProjectValues, 'purpose' | 'endDate'>
}) {
  const today = useAccountToday()
  const words = (value: Value, say: (v: string | null) => string) =>
    value.notSaved && { ...value.notSaved, words: say(value.notSaved.words) }
  // Added, it is drawn over the row it was written in: the focus goes on to it there.
  const added = (what: string) =>
    setTimeout(() => giveBack(document.querySelector<HTMLElement>(`[${what}] button`)))
  const empty = [
    ...(purpose.shown === null
      ? [
          {
            id: 'purpose',
            label: 'Purpose',
            icon: PurposeIcon,
            says: null,
            saving: purpose.saving,
            notSaved: words(purpose, (v) => v ?? 'no purpose'),
            box: (box: InBox) => (
              <PurposeBox
                {...box}
                start={purpose.start}
                from={purpose.from}
                onSave={(next, going, from) => {
                  purpose.save(next, going, from)
                  added('data-project-purpose')
                }}
              />
            ),
          },
        ]
      : []),
    ...(endDate.shown === null
      ? [
          {
            id: 'endDate',
            label: 'End date',
            icon: PLACE_ICON.calendar,
            says: null,
            saving: endDate.saving,
            notSaved: words(endDate, (v) => dayWords(v, today)),
            box: (box: InBox) => (
              <DayMenu
                name="End date"
                value={null}
                today={today}
                startOpen
                onClose={() => box.done(true)}
                onChange={(next) => {
                  endDate.save(next?.day ?? null)
                  added('data-project-end')
                }}
              >
                <span className="text-muted">Choose a day</span>
              </DayMenu>
            ),
          },
        ]
      : []),
  ]
  return (
    <>
      {purpose.shown !== null && <ProjectPurpose value={purpose} />}
      {endDate.shown !== null && (
        <ProjectEnd value={endDate} archived={project.archivedAt !== null} />
      )}
      {empty.length > 0 && <Values of={project.name} fields={empty} />}
    </>
  )
}
