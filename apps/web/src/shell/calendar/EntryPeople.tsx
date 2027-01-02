import { space } from '../../platform/http/space'

import { useMe } from '../auth/useMe'
import { PersonMark, personShort } from '../teams'
import type { Placed } from './dayParts'

/** A meeting's marks before the rest are only counted. */
const MARKS = 5

/** In a team: a task has a person, or nobody; a meeting names members when not all of them come. */
const isTask = (entry: Placed) => entry.type === 'task'
export const hasPeople = (entry: Placed) =>
  space.team !== null && (isTask(entry) || (entry.members?.length ?? 0) > 0)

/** Whose an entry of a team's calendar is, on the line under its name. */
export const EntryPeople = (props: { entry: Placed; className: string }) =>
  // Apart, as they read the account, which a private calendar has no need to ask for again.
  hasPeople(props.entry) ? <People {...props} /> : null

function People({ entry, className }: { entry: Placed; className: string }) {
  const me = useMe().data?.id
  const members = entry.members ?? []
  return (
    <span data-entry-people className={`flex max-w-full min-w-0 ${className}`}>
      <span className="sr-only">, </span>
      {/* On its own line box, which a met deadline's strike does not reach. */}
      <span className="inline-flex min-w-0 items-center gap-1.5 text-meta font-normal text-ink">
        {isTask(entry) ? (
          <>
            <PersonMark person={entry.assignee} />
            <span className={`truncate ${entry.assignee ? '' : 'text-muted'}`}>
              {personShort(entry.assignee, me)}
            </span>
          </>
        ) : (
          <>
            {members.slice(0, MARKS).map((m) => (
              <span key={m.id} title={m.name} className="flex">
                <PersonMark person={m} />
              </span>
            ))}
            <span className="sr-only">{members.map((m) => personShort(m, me)).join(', ')}</span>
            {members.length > MARKS && (
              <span
                aria-hidden="true"
                title={members
                  .slice(MARKS)
                  .map((m) => m.name)
                  .join(', ')}
                className="text-muted"
              >
                +{members.length - MARKS}
              </span>
            )}
          </>
        )}
      </span>
    </span>
  )
}
