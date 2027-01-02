import { api, usernameSchema, type MeResponse } from '@ctws/contracts'
import { avatarInitials, displayName } from '@ctws/core'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { ApiError, call } from '../../platform/http/api'
import { refusalText } from '../../platform/http/retry'
import { Avatar } from '../../platform/ui/Avatar'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { field, label } from '../../platform/ui/formStyles'
import { CameraIcon, InfoIcon, PhotoIcon, SETTINGS_ICON, UploadIcon } from '../../platform/ui/icons'
import { Modal } from '../../platform/ui/Modal'
import { useUnsavedGuard } from '../../platform/ui/unsavedGuard'
import { initialsOf, keepAnswer, useMe, useMyPhotoWrites } from '../auth/useMe'
import { PHOTOS_OFF, usePhotoPicker } from '../photos/Photo'
import { Rows, SaveBar, SettingRow, SettingsBlock, SettingsPage } from './parts'

/** Your photo, your name and your handle. */
export function Profile() {
  const me = useMe().data
  if (!me) return null
  return (
    <SettingsPage title="Profile" about="How you appear in CTWS.">
      <PhotoBlock me={me} />
      {/* Keyed by what was saved, so a save elsewhere starts the fields afresh. */}
      <NameBlock key={`${me.givenName}|${me.middleName}|${me.familyName}|${me.username}`} me={me} />
    </SettingsPage>
  )
}

function PhotoBlock({ me }: { me: MeResponse }) {
  const picker = usePhotoPicker(useMyPhotoWrites())
  const on = me.photos
  return (
    <SettingsBlock icon={PhotoIcon} title="Photo">
      <SettingRow name="Photo" problem={picker.problem} wide>
        <div className="flex items-start gap-4">
          {on ? (
            <button
              type="button"
              onClick={picker.choose}
              onDragOver={(e) => e.preventDefault()}
              onDrop={picker.drop}
              aria-label="Change your photo"
              className="relative shrink-0 rounded-full"
            >
              <Avatar initials={initialsOf(me)} photo={me.avatarId} size={72} />
              <span className="absolute -right-0.5 -bottom-0.5 inline-grid size-6.5 place-items-center rounded-full border border-line-strong bg-panel text-ink">
                <CameraIcon size={14} aria-hidden="true" />
              </span>
            </button>
          ) : (
            <span className="opacity-60">
              <Avatar initials={initialsOf(me)} photo={null} size={72} />
            </span>
          )}
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={on ? picker.choose : undefined}
                aria-disabled={!on}
                aria-describedby={on ? undefined : 'photos-off'}
                className={`${BUTTON.secondary} aria-disabled:cursor-default aria-disabled:opacity-50`}
              >
                <UploadIcon size={16} aria-hidden="true" />
                Upload a photo
              </button>
              {on && me.avatarId && (
                <button
                  type="button"
                  onClick={() => void picker.remove()}
                  className={BUTTON.secondary}
                >
                  Remove
                </button>
              )}
            </div>
            {on ? (
              <p className="text-meta text-muted">
                Click the photo or drop an image on it. JPEG, PNG, WebP or GIF, up to 10 MB.
              </p>
            ) : (
              <p id="photos-off" className="flex items-center gap-1.5 text-meta text-muted">
                <InfoIcon size={12} aria-hidden="true" className="shrink-0" />
                {PHOTOS_OFF}
              </p>
            )}
          </div>
        </div>
      </SettingRow>
      {picker.parts}
    </SettingsBlock>
  )
}

type Fields = { given: string; middle: string; family: string; username: string }

const fieldsOf = (me: MeResponse): Fields => ({
  given: me.givenName ?? '',
  middle: me.middleName ?? '',
  family: me.familyName ?? '',
  username: me.username ?? '',
})

const part = (s: string) => (s.trim() === '' ? null : s.trim())

/** What the username's rule says of it, or null when it keeps it. */
function usernameProblem(typed: string): string | null {
  if (typed.trim() === '') return null
  const checked = usernameSchema.safeParse(typed)
  return checked.success ? null : (checked.error.issues[0]?.message ?? null)
}

function NameBlock({ me }: { me: MeResponse }) {
  const qc = useQueryClient()
  const saved = fieldsOf(me)
  const [f, setF] = useState(saved)
  const [left, setLeft] = useState(new Set<keyof Fields>())
  // A handle refused as taken stays refused until it is changed.
  const [taken, setTaken] = useState<string | null>(null)
  const dirty = (Object.keys(f) as (keyof Fields)[]).some((k) => f[k] !== saved[k])
  const form = useRef<HTMLFormElement>(null)
  const guard = useUnsavedGuard(dirty, form)

  const save = useMutation({
    // Only what changed: a name left empty is not emptied again, which the server refuses.
    mutationFn: () => {
      const changed = (k: keyof Fields) => (f[k] === saved[k] ? undefined : part(f[k]))
      return call(api.auth.updateMe, {
        body: {
          givenName: changed('given'),
          middleName: changed('middle'),
          familyName: changed('family'),
          username: changed('username'),
        },
      })
    },
    meta: { refresh: false, ownsError: true },
    onSuccess: (next) => keepAnswer(qc, next),
    onError: (e) => {
      if (e instanceof ApiError && e.type === 'urn:ctws:problem:username-taken')
        setTaken(f.username)
    },
  })

  const noName = part(f.given) === null && part(f.middle) === null && part(f.family) === null
  const hadName = me.name !== null
  const nameProblem =
    hadName && noName && (left.has('given') || left.has('middle') || left.has('family'))
      ? 'A name needs at least one part.'
      : null
  const handleProblem =
    taken !== null && f.username === taken
      ? 'That username is taken.'
      : left.has('username')
        ? usernameProblem(f.username)
        : null
  const blocked =
    (hadName && noName) || usernameProblem(f.username) !== null || f.username === taken
  // A refusal says the server's reason; only a lost connection or a server fault asks to try again.
  const failed =
    !save.isError ||
    (save.error instanceof ApiError && save.error.type === 'urn:ctws:problem:username-taken')
      ? null
      : (refusalText(save.error) ?? 'Couldn’t save. Try again.')

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!dirty || save.isPending) return
    if (blocked) return setLeft(new Set<keyof Fields>(['given', 'middle', 'family', 'username']))
    save.mutate()
  }
  const leave = (k: keyof Fields) => setLeft(new Set(left).add(k))

  const shown = noName
    ? null
    : displayName({
        givenName: f.given.trim(),
        middleName: part(f.middle),
        familyName: part(f.family),
      })
  const initials = noName
    ? null
    : avatarInitials({ givenName: f.given.trim(), familyName: part(f.family) })

  const namePart = (k: 'given' | 'middle' | 'family', name: string, autoComplete: string) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`name-${k}`} className={label}>
        {name}
      </label>
      <input
        id={`name-${k}`}
        value={f[k]}
        autoComplete={autoComplete}
        aria-invalid={nameProblem ? true : undefined}
        aria-describedby={nameProblem ? 'name-problem' : undefined}
        onChange={(e) => setF({ ...f, [k]: e.target.value })}
        onBlur={() => leave(k)}
        className={field}
      />
    </div>
  )

  return (
    <form
      ref={form}
      aria-label="Name and username"
      data-saved={!dirty || undefined}
      onSubmit={submit}
      noValidate
    >
      <SettingsBlock icon={SETTINGS_ICON.profile} title="Name and username">
        <Rows>
          <SettingRow
            name="Name"
            wide
            problem={nameProblem}
            problemId="name-problem"
            hint={
              shown &&
              `Shown as ${shown}. Your initials, ${initials}, stand in when there is no photo.`
            }
          >
            <div className="grid grid-cols-3 gap-2 max-sm:grid-cols-1">
              {namePart('given', 'First', 'given-name')}
              {namePart('middle', 'Middle', 'additional-name')}
              {namePart('family', 'Last', 'family-name')}
            </div>
          </SettingRow>
          <SettingRow
            name="Username"
            wide
            htmlFor="username"
            problem={handleProblem}
            problemId="username-problem"
            hint="Lowercase letters, numbers and hyphens. Shown under your name in the account menu. You still sign in with your email."
          >
            <label
              data-field
              className={`flex w-full max-w-80 items-center gap-1 ${field} ${handleProblem ? 'border-stop' : ''}`}
            >
              <span aria-hidden="true" className="text-muted">
                @
              </span>
              <input
                id="username"
                value={f.username}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={handleProblem ? true : undefined}
                aria-describedby={handleProblem ? 'username-problem' : undefined}
                // Capitals become lowercase as they are typed: the handle is the same either way.
                onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })}
                onBlur={() => leave('username')}
                className="min-w-0 flex-1 bg-transparent outline-none"
              />
            </label>
          </SettingRow>
        </Rows>
        <SaveBar
          dirty={dirty}
          busy={save.isPending || blocked}
          error={failed}
          onCancel={() => {
            setF(saved)
            setLeft(new Set())
            save.reset()
          }}
        />
      </SettingsBlock>
      {guard.asking && (
        <Modal title="Discard your changes?" onClose={guard.keep} narrow dismissLabel={null}>
          <p className="px-5 py-4 text-ui text-ink">Your name has changes that aren’t saved.</p>
          <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
            <button
              ref={guard.focusOn}
              type="button"
              onClick={guard.keep}
              className={BUTTON.secondary}
            >
              Keep editing
            </button>
            <button type="button" onClick={guard.discard} className={BUTTON.primary}>
              Discard changes
            </button>
          </div>
        </Modal>
      )}
    </form>
  )
}
