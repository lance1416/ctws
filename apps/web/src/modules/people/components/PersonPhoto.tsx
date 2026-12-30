import { api, type PersonResponse } from '@ctws/contracts'
import { avatarInitials } from '@ctws/core'
import { useQueryClient } from '@tanstack/react-query'
import { call } from '../../../platform/http/api'
import { Avatar } from '../../../platform/ui/Avatar'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import { CameraIcon } from '../../../platform/ui/icons'
import { useMe } from '../../../shell/auth'
import { usePhotoPicker, type PhotoWrites } from '../../../shell/photos'

/** A person's photo, set, taken off and put back; every list that shows them reads it again. */
function usePersonPhotoWrites(id: PersonResponse['id']): PhotoWrites {
  const qc = useQueryClient()
  // Their photo is on meetings, links and lists of every kind, not only their own page.
  const fresh = () => qc.invalidateQueries()
  const params = { id }
  return {
    set: (file, crop) => call(api.people.setPhoto, { params, query: crop }, { file }).then(fresh),
    remove: () => call(api.people.removePhoto, { params }).then(async (r) => (await fresh(), r)),
    restore: (undoToken) =>
      call(api.people.restorePhoto, { params, body: { undoToken } }).then(fresh),
  }
}

/** Changing a person's photo; null where the server has nowhere to keep one. */
export function usePersonPhoto(person: PersonResponse) {
  const on = useMe().data?.photos ?? false
  const picker = usePhotoPicker(usePersonPhotoWrites(person.id))
  return on ? picker : null
}

/**
 * The photo at the head of a person's page: hovering it offers Change photo, and an image dropped
 * on it is taken too. Without file storage on the server it is only the photo. `removable` adds
 * Remove beside it, as the edit page has.
 */
export function PersonPhoto({
  person,
  picker,
  initials = avatarInitials(person),
  size = 56,
  removable = false,
}: {
  person: PersonResponse
  picker: ReturnType<typeof usePersonPhoto>
  /** The letters while there is no photo, when the page works them out as a name is typed. */
  initials?: string | null
  size?: 40 | 56
  removable?: boolean
}) {
  const avatar = <Avatar initials={initials} photo={person.avatarId} size={size} />
  if (!picker) return avatar
  return (
    <div className="flex shrink-0 items-center gap-3">
      <button
        type="button"
        onClick={picker.choose}
        onDragOver={(e) => e.preventDefault()}
        onDrop={picker.drop}
        aria-label="Change photo"
        className="group/photo relative shrink-0 rounded-full"
      >
        {avatar}
        <span
          aria-hidden="true"
          className="absolute inset-0 hidden flex-col items-center justify-center rounded-full bg-black/50 text-meta leading-tight text-white group-hover/photo:flex group-focus-visible/photo:flex"
        >
          <CameraIcon size={14} />
          {size === 56 && 'Change photo'}
        </span>
      </button>
      {removable && person.avatarId && (
        <button type="button" onClick={() => void picker.remove()} className={BUTTON.secondary}>
          Remove photo
        </button>
      )}
      {picker.problem && (
        <p role="alert" className="text-meta text-stop-t">
          {picker.problem}
        </p>
      )}
      {picker.parts}
    </div>
  )
}
