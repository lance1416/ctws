import type { Who } from '@ctws/contracts'
import { avatarInitials, splitName } from '@ctws/core'
import { Avatar } from '../../platform/ui/Avatar'
import { NoPersonIcon } from '../../platform/ui/icons'

/** A member by their photo or initials; the dashed circle of nobody. Its words stand beside it. */
export function PersonMark({
  person,
  size = 20,
}: {
  person: Pick<Who, 'name' | 'avatarId'> | null
  size?: 20 | 24
}) {
  if (person)
    return (
      <Avatar
        initials={avatarInitials(splitName(person.name))}
        photo={person.avatarId}
        size={size}
      />
    )
  return (
    <span
      aria-hidden="true"
      className={`inline-grid shrink-0 place-items-center text-muted ${size === 20 ? 'size-5' : 'size-6'}`}
    >
      <NoPersonIcon size={size === 20 ? 16 : 18} />
    </span>
  )
}
