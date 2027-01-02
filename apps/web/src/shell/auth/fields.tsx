import { useState } from 'react'
import { ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { textbox } from '../../platform/ui/formStyles'
import { AlertIcon, HideIcon, ShowIcon } from '../../platform/ui/icons'

/** Something, an @, something, a dot, something: enough to catch a slip, as the server's is the rule. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** What is wrong with an email as typed, or undefined. */
export function emailProblem(typed: string): string | undefined {
  if (typed.trim() === '') return 'Enter your email.'
  return EMAIL.test(typed.trim()) ? undefined : 'That doesn’t look like an email address.'
}

/** The account's rule, said before asking: a new password is twelve or more. */
export function newPasswordProblem(typed: string): string | undefined {
  if (typed === '') return 'Enter your password.'
  return typed.length < 12 ? 'Use at least 12 characters.' : undefined
}

type Field = {
  id: string
  label: string
  value: string
  onChange: (next: string) => void
  /** Its own problem, said under it. */
  wrong: string | undefined
}

/** A line of a form before the sign-in. */
export function TextField({
  id,
  label,
  type,
  autoComplete,
  value,
  onChange,
  wrong,
  about,
}: Field & {
  type: 'text' | 'email'
  autoComplete: 'name' | 'username'
  /** The id of what is said about it elsewhere. */
  about?: string
}) {
  return (
    <div>
      <Label id={id}>{label}</Label>
      <input
        id={id}
        type={type}
        autoComplete={autoComplete}
        className={`mt-1.5 w-full bg-panel ${textbox}`}
        value={value}
        aria-invalid={wrong ? true : undefined}
        aria-describedby={wrong ? `${id}-wrong` : about}
        onChange={(e) => onChange(e.target.value)}
      />
      <Wrong id={id}>{wrong}</Wrong>
    </div>
  )
}

/** A password, shown while the eye is pressed. With `rule`, how long a new one is stands under it. */
export function PasswordField({
  id,
  label,
  autoComplete,
  value,
  onChange,
  wrong,
  rule = false,
}: Field & { autoComplete: 'current-password' | 'new-password'; rule?: boolean }) {
  const [shown, setShown] = useState(false)
  const hint = rule && !wrong
  return (
    <div>
      <Label id={id}>{label}</Label>
      <div className="relative mt-1.5">
        <input
          id={id}
          type={shown ? 'text' : 'password'}
          autoComplete={autoComplete}
          className={`w-full bg-panel pr-10 max-lg:pr-12 ${textbox}`}
          value={value}
          aria-invalid={wrong ? true : undefined}
          aria-describedby={wrong ? `${id}-wrong` : hint ? `${id}-rule` : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          aria-label="Show password"
          aria-pressed={shown}
          onClick={() => setShown(!shown)}
          className={`${ICON_BUTTON} absolute top-1/2 right-0.5 -translate-y-1/2`}
        >
          {shown ? (
            <HideIcon size={16} aria-hidden="true" />
          ) : (
            <ShowIcon size={16} aria-hidden="true" />
          )}
        </button>
      </div>
      {hint && (
        <p id={`${id}-rule`} className="mt-1.5 text-meta text-muted">
          At least 12 characters.
        </p>
      )}
      <Wrong id={id}>{wrong}</Wrong>
    </div>
  )
}

function Label({ id, children }: { id: string; children: string }) {
  return (
    <label htmlFor={id} className="block text-meta text-muted">
      {children}
    </label>
  )
}

function Wrong({ id, children }: { id: string; children: string | undefined }) {
  if (!children) return null
  return (
    <p
      id={`${id}-wrong`}
      role="alert"
      className="mt-1.5 flex items-center gap-1 text-meta text-stop-t"
    >
      <AlertIcon size={12} aria-hidden="true" className="shrink-0" />
      {children}
    </p>
  )
}
