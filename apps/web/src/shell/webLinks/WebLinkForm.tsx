import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '../../platform/ui/Button'
import { textbox } from '../../platform/ui/formStyles'
import { AlertIcon } from '../../platform/ui/icons'
import { AddressLabel, NameLabel } from './LinkFields'

/** Said of words that are no address, wherever one is typed. */
export const NOT_AN_ADDRESS = 'Use a web address, like github.com/acme.'

/**
 * What was typed as the address to follow, as the server will keep it: one without a scheme is
 * https ("github.com/acme" is meant as a web address); another scheme than http(s) is none.
 */
export function typedUrl(text: string): string | null {
  const t = text.trim()
  if (t === '') return null
  let url = t
  if (!/^https?:\/\//i.test(t)) {
    // "mailto:", "javascript:"; "localhost:3000" is a host and its port, not a scheme.
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t)) return null
    url = `https://${t.replace(/^\/\//, '')}`
  }
  try {
    const host = new URL(url).hostname
    return host.includes('.') || host === 'localhost' ? url : null
  } catch {
    return null
  }
}

/**
 * The two fields of a web link, opened in its block: to add one at the top, or to change one in
 * its row. The name is the page's own when left empty.
 */
export function WebLinkForm({
  label,
  verb,
  url: givenUrl = '',
  name: givenName = '',
  busy,
  failed,
  notice,
  onTyped,
  onSave,
  onCancel,
}: {
  /** The form's name, for a reader: "Add a web link", "Edit Repository". */
  label: string
  verb: 'Add' | 'Save'
  url?: string
  name?: string
  busy: boolean
  /** Why the last save was not taken, said under the fields. */
  failed: string | null
  /** A word under the fields that is not a failure: that the address is already there. */
  notice?: ReactNode
  /** Anything typed: what was said about the last try no longer holds. */
  onTyped?: () => void
  onSave: (webLink: { url: string; name: string | null }) => void
  onCancel: () => void
}) {
  const [url, setUrl] = useState(givenUrl)
  const [name, setName] = useState(givenName)
  const [refused, setRefused] = useState(false)
  const why = useId()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const followed = typedUrl(url)
    if (!followed) return setRefused(true)
    onSave({ url: followed, name: name.trim() || null })
  }
  const said = refused ? NOT_AN_ADDRESS : failed
  return (
    <form
      aria-label={label}
      onSubmit={submit}
      noValidate
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        onCancel()
      }}
      className="flex flex-col gap-2 px-3 py-2.5"
    >
      <label className="flex flex-col gap-1.5">
        <AddressLabel />
        <input
          autoFocus
          type="url"
          inputMode="url"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value)
            setRefused(false)
            onTyped?.()
          }}
          placeholder="https://"
          aria-invalid={said ? true : undefined}
          aria-describedby={said || notice ? why : undefined}
          className={`w-full bg-panel ${textbox}`}
        />
      </label>
      <div className="flex items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1.5">
          <NameLabel />
          <input
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              onTyped?.()
            }}
            className={`w-full bg-panel ${textbox}`}
          />
        </label>
        <Button look="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button look="primary" type="submit" disabled={busy || url.trim() === ''}>
          {verb}
        </Button>
      </div>
      {(said || notice) && (
        <p
          id={why}
          role={said ? 'alert' : 'status'}
          className={`flex items-start gap-1.5 text-meta ${said ? 'text-stop-t' : 'text-warn-t'}`}
        >
          <AlertIcon size={12} aria-hidden="true" className="mt-[0.2em] shrink-0" />
          <span>{said ?? notice}</span>
        </p>
      )}
    </form>
  )
}
