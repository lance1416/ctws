import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { ApiError } from '../../platform/http/api'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { field, label } from '../../platform/ui/formStyles'
import { EmailIcon, LockIcon, SignOutIcon } from '../../platform/ui/icons'
import { changePassword } from '../account/api'
import { meKey, useDayOf, useMe } from '../auth/useMe'
import { useSignOut } from '../layout/signOut'
import { SAVE_GREY, SettingRow, SettingsBlock, SettingsPage } from './parts'

/** The shortest password the server takes (`newPassword`). */
const SHORTEST = 12

/** How you sign in: the email, shown only; the password, changed in place; signing out. */
export function AccountSection() {
  const me = useMe().data
  const signOut = useSignOut()
  const [changing, setChanging] = useState(false)
  if (!me) return null
  const changedAt = me.passwordChangedAt
  return (
    <SettingsPage title="Account" about="How you sign in.">
      <SettingsBlock icon={EmailIcon} title="Email">
        <SettingRow name="Email" hint="You sign in with this email. It can’t be changed here.">
          <span className="truncate pt-1.5 text-ui text-ink">{me.email}</span>
        </SettingRow>
      </SettingsBlock>
      <SettingsBlock icon={LockIcon} title="Password">
        {changing ? (
          <ChangePassword changedAt={changedAt} onClose={() => setChanging(false)} />
        ) : (
          <SettingRow name="Password">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-ui text-ink">
                <ChangedOn at={changedAt} />
              </span>
              <button type="button" onClick={() => setChanging(true)} className={BUTTON.secondary}>
                Change password
              </button>
            </div>
          </SettingRow>
        )}
      </SettingsBlock>
      <SettingsBlock icon={SignOutIcon} title="Sign out">
        <SettingRow name="This browser">
          <div className="flex flex-wrap items-center gap-3">
            {/* Nothing is lost by it, so it asks nothing. */}
            <button type="button" onClick={signOut} className={BUTTON.secondary}>
              Sign out
            </button>
            <span className="text-meta text-muted">Takes you to the sign-in page.</span>
          </div>
        </SettingRow>
      </SettingsBlock>
    </SettingsPage>
  )
}

function ChangedOn({ at }: { at: string | null }) {
  const dayOf = useDayOf()
  return at ? `Changed ${dayOf(at)}` : 'Set'
}

type Fields = { current: string; next: string; again: string }

/** What is wrong with a field, said when it is left. */
function problemsOf(f: Fields, left: Set<keyof Fields>) {
  return {
    next:
      left.has('next') && f.next.length > 0 && f.next.length < SHORTEST
        ? `At least ${SHORTEST} characters.`
        : null,
    again:
      left.has('again') && f.again.length > 0 && f.again !== f.next
        ? 'This is not the same as the new password.'
        : null,
  }
}

/** The three fields under the password's date; the button lights once all three are filled. */
function ChangePassword({ changedAt, onClose }: { changedAt: string | null; onClose: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState<Fields>({ current: '', next: '', again: '' })
  const [left, setLeft] = useState(new Set<keyof Fields>())
  const problems = problemsOf(f, left)
  const save = useMutation({
    mutationFn: () => changePassword(f.current, f.next),
    // It reads what it changed again itself.
    meta: { refresh: false, ownsError: true },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: meKey })
      onClose()
    },
  })
  const wrongCurrent =
    save.error instanceof ApiError && save.error.type === 'urn:ctws:problem:wrong-password'
  const filled = f.current.length > 0 && f.next.length > 0 && f.again.length > 0
  const ready = filled && f.next.length >= SHORTEST && f.again === f.next && !save.isPending
  const submit = (e: FormEvent) => {
    e.preventDefault()
    // Said why on the fields it is not ready for, as leaving them would.
    if (!ready) setLeft(new Set<keyof Fields>(['current', 'next', 'again']))
    else save.mutate()
  }
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key === 'Escape') onClose()
  }
  const input = (key: keyof Fields, name: string, problem: string | null, autoFocus = false) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`password-${key}`} className={label}>
        {name}
      </label>
      <input
        id={`password-${key}`}
        type="password"
        autoFocus={autoFocus}
        autoComplete={key === 'current' ? 'current-password' : 'new-password'}
        value={f[key]}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `password-${key}-problem` : undefined}
        onChange={(e) => setF({ ...f, [key]: e.target.value })}
        onBlur={() => setLeft(new Set(left).add(key))}
        className={`${field} max-w-60`}
      />
      {problem && (
        <p id={`password-${key}-problem`} className="text-meta text-stop-t">
          {problem}
        </p>
      )}
    </div>
  )
  return (
    <form aria-label="Change password" onSubmit={submit} onKeyDown={onKeyDown} noValidate>
      <SettingRow
        name="Password"
        wide
        problem={
          save.isError && !wrongCurrent ? 'Couldn’t change it. Your password is as it was.' : null
        }
      >
        <span className="pt-1.5 text-ui text-ink">
          <ChangedOn at={changedAt} />
        </span>
        {input(
          'current',
          'Current password',
          wrongCurrent ? 'That is not your current password.' : null,
          true,
        )}
        {input('next', 'New password', problems.next)}
        {input('again', 'Repeat the new password', problems.again)}
      </SettingRow>
      <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-2.5">
        <button type="button" onClick={onClose} className={BUTTON.secondary}>
          Cancel
        </button>
        <button type="submit" aria-disabled={!ready} className={`${BUTTON.primary} ${SAVE_GREY}`}>
          Change password
        </button>
      </div>
    </form>
  )
}
