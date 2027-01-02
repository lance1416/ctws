import type { TaskResponse, Who } from '@ctws/contracts'
import { space } from '../../../platform/http/space'
import type { Action } from '../../../platform/ui/ActionMenu'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import { label } from '../../../platform/ui/formStyles'
import { AssignToMeIcon, KIND_ICON } from '../../../platform/ui/icons'
import { useMe } from '../../../shell/auth'
import {
  MemberPicker,
  PersonMark,
  personName,
  useMyself,
  usePersonShort,
} from '../../../shell/teams'
import { useTaskActions } from '../hooks/useTaskActions'
import { Field } from './InspectorField'

type Of = { task: Pick<TaskResponse, 'id' | 'title' | 'assignee'> }
/** Given by what has it already: a private page has these parts too, and needs none of it. */
export type Assign = { assign: ReturnType<typeof useTaskActions>['assign'] }

/** Whose a task of a team is, among its fields: who has none is one press from the reader. */
export function PersonField({ task, assign }: Of & Assign) {
  const me = useMyself()
  if (!space.team) return null
  return (
    <Field icon={<KIND_ICON.person size={16} aria-hidden="true" />} name="Person">
      <MemberPicker value={task.assignee} onPick={(to) => assign(task.id, to)} />
      {task.assignee === null && me && (
        <button
          type="button"
          onClick={() => assign(task.id, me)}
          className={`${BUTTON.small} ml-1.5 max-h-7 shrink-0`}
        >
          Assign to me
        </button>
      )}
    </Field>
  )
}

/** Whose a new task is to be. */
export function NewPerson({
  value,
  onPick,
}: {
  value: Who | null
  onPick: (person: Who | null) => void
}) {
  const me = useMyself()
  return (
    <div>
      <span aria-hidden="true" className={label}>
        Person
      </span>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <MemberPicker look="box" value={value} onPick={onPick} />
        {value === null && me && (
          <button
            type="button"
            onClick={() => onPick(me)}
            className={`${BUTTON.small} max-lg:min-h-11`}
          >
            Assign to me
          </button>
        )}
      </div>
    </div>
  )
}

/** The same on a row: a press lists the members. */
export function PersonCell({ task }: Of) {
  const actions = useTaskActions()
  return (
    <MemberPicker
      look="row"
      of={task.title}
      value={task.assignee}
      onPick={(to) => actions.assign(task.id, to)}
    />
  )
}

/** Whose it is where the row is itself one button, or its page opens by a press: only said. */
export const PersonTag = ({ person }: { person: Who | null }) =>
  // Apart, as it reads the account, which a private page's rows have no need to ask for again.
  space.team ? <TeamTag person={person} /> : null

function TeamTag({ person }: { person: Who | null }) {
  const me = useMe().data?.id
  const short = usePersonShort()
  return (
    <span
      data-task-person
      title={person?.name}
      className={`inline-flex min-w-0 items-center gap-1.5 text-meta whitespace-nowrap ${person ? 'text-ink' : 'text-muted'}`}
    >
      <PersonMark person={person} />
      {person && <span className="sr-only">Person: {personName(person, me)}</span>}
      <span aria-hidden={person !== null || undefined} className="truncate">
        {short(person)}
      </span>
    </span>
  )
}

/** Before the title of one that another member gave the reader, until they have looked at it. */
export function NewTag({ task }: { task: Pick<TaskResponse, 'isNewToMe'> }) {
  if (!task.isNewToMe) return null
  return (
    <span
      data-new-to-me
      className="mr-2 inline-flex h-5 items-center rounded-small bg-task-bg px-1.5 align-[1px] text-meta font-medium text-task-t no-underline"
    >
      New
    </span>
  )
}

/** Takes a task that is not the reader's; null where there is nothing to take. */
export function useAssignToMe({ task, assign }: Of & Assign) {
  const me = useMyself()
  if (!space.team || !me || task.assignee?.id === me.id) return null
  return {
    label: 'Assign to me',
    icon: AssignToMeIcon,
    run: () => assign(task.id, me),
  }
}

/** What the "…" of a task does about whose it is; nothing in a private workspace. */
export function usePersonActs(
  of: Of & Assign,
  onChoose: () => void,
): (Action & { run: () => void })[] {
  const toMe = useAssignToMe(of)
  if (!space.team) return []
  return [...(toMe ? [toMe] : []), { label: 'Person…', icon: KIND_ICON.person, run: onChoose }]
}

/** The members' list under a row's "…", which asked for it; `onClose` has it gone. */
export function PersonOfMenu({ task, onClose }: Of & { onClose: () => void }) {
  const actions = useTaskActions()
  return (
    <MemberPicker
      look="hidden"
      startOpen
      of={task.title}
      value={task.assignee}
      onPick={(to) => actions.assign(task.id, to)}
      onClose={onClose}
    />
  )
}
