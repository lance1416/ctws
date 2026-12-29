import { resourceLook } from '@ctws/core'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { refusalText } from '../../platform/http/retry'
import { BUTTON, ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { textbox } from '../../platform/ui/formStyles'
import { NewIcon } from '../../platform/ui/icons'
import { LAYER } from '../../platform/ui/layers'
import { resourceKeys, type ResourceOwner } from './api'
import { PhoneCover } from '../../platform/ui/PhoneCover'
import { ResourceIcon } from './ResourceIcon'
import { typedUrl } from './ResourceForm'

/**
 * Hang an address on a thing: a "+" that opens a small float, as the capture box is drawn. `verb`
 * names its button: Pin in a project's head, Add in a thing's Resources.
 */
export function ResourceAdd({
  owner,
  verb,
  label,
  unavailable = null,
  write,
  first = false,
}: {
  owner: ResourceOwner
  verb: 'Pin' | 'Add'
  /** The + button's name, and the form's. */
  label: string
  /** Why it cannot take another now, said on the + it greys out; null when it can. */
  unavailable?: string | null
  write: (resource: { url: string; name: string | null }) => Promise<unknown>
  /**
   * First in its row: the + gives its own inset back to the left, so what shows of it starts on
   * the content's edge, not the button's.
   */
  first?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const address = useRef<HTMLInputElement>(null)
  const failure = useId()
  const save = useMutation({
    mutationFn: (followed: string) => write({ url: followed, name: name.trim() || null }),
    // A resource is its owner's: what reads the owner (its timeline) reads it too.
    meta: { changes: [owner.type], awaits: [resourceKeys.of(owner)], ownsError: true },
    onSuccess: () => {
      setOpen(false)
      setUrl('')
      setName('')
    },
  })
  useEffect(() => {
    if (open) address.current?.focus()
  }, [open])
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])
  const typed = url.trim()
  const followed = typedUrl(typed)
  const recognised = followed ? resourceLook(followed) : null
  // Said as soon as what is typed cannot become a web address, not when Pin is pressed:
  // "javascript:" and "ftp://" are not followed; "example.com" is, as https.
  const refused =
    /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(typed) &&
    !/^https?:\/\//i.test(typed) &&
    !['https://', 'http://'].some((scheme) => scheme.startsWith(typed.toLowerCase()))
  const why = useId()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (followed) save.mutate(followed)
  }
  return (
    <div
      ref={box}
      className={`relative ${first ? '-ml-2' : ''}`}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
      }}
    >
      <button
        type="button"
        onClick={() => setOpen(!open)}
        disabled={unavailable !== null}
        aria-label={label}
        aria-expanded={open}
        title={unavailable ?? label}
        className={ICON_BUTTON}
      >
        <NewIcon size={16} aria-hidden="true" />
      </button>
      {open && <PhoneCover onPress={() => setOpen(false)} />}
      {open && (
        <form
          onSubmit={submit}
          // The reason is said under the field, in our words, not by the browser's bubble.
          noValidate
          aria-label={label}
          className={`absolute top-full ${verb === 'Pin' ? 'left-0' : 'right-0'} ${LAYER.menu} mt-1.5 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2.5 rounded-container bg-float p-3 shadow-float`}
        >
          <input
            ref={address}
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://"
            aria-label="Address"
            aria-invalid={save.isError || refused ? true : undefined}
            aria-describedby={save.isError ? failure : refused ? why : undefined}
            className={`w-full bg-panel ${textbox}`}
          />
          {refused && (
            <p id={why} className="-mt-1 text-meta text-stop-t">
              Use a web address, like github.com/acme.
            </p>
          )}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={recognised ? recognised.label : 'Name (optional)'}
            aria-label="Name (optional)"
            className={`w-full bg-panel ${textbox}`}
          />
          <div className="flex items-center gap-2">
            {recognised && (
              <span
                data-recognised
                className="flex min-w-0 items-center gap-1.5 text-meta text-muted"
              >
                <ResourceIcon url={followed ?? ''} />
                <span className="truncate">{recognised.source || recognised.label}</span>
              </span>
            )}
            <span aria-hidden="true" className="flex-1" />
            <button
              type="submit"
              disabled={!recognised || save.isPending}
              className={`${BUTTON.primary} h-7 px-3 text-meta`}
            >
              {verb}
            </button>
          </div>
          {save.isError && (
            <p id={failure} role="alert" className="text-meta text-stop-t">
              {refusalText(save.error) ??
                `Couldn’t ${verb.toLocaleLowerCase()} it. What you typed is still here.`}
            </p>
          )}
        </form>
      )}
    </div>
  )
}
