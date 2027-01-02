import { resourceLook } from '@ctws/core'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { refusalText } from '../../platform/http/retry'
import { BUTTON, ICON_BUTTON, OFFER } from '../../platform/ui/buttonStyles'
import { textbox } from '../../platform/ui/formStyles'
import { NewIcon } from '../../platform/ui/icons'
import { LAYER } from '../../platform/ui/layers'
import { webLinkKeys, type WebLinkOwner } from './api'
import { useUnsavedText } from '../../platform/ui/unsavedText'
import { PhoneCover } from '../../platform/ui/PhoneCover'
import { AddressLabel, NameLabel } from './LinkFields'
import { WebLinkIcon } from './WebLinkIcon'
import { typedUrl } from './WebLinkForm'

const LABEL = 'Pin a link'

/** Pins an address in a thing's head: a button that opens a small float. */
export function WebLinkAdd({
  owner,
  unavailable = null,
  write,
  first = false,
}: {
  owner: WebLinkOwner
  /** Why it cannot take another now, said on the + it greys out; null when it can. */
  unavailable?: string | null
  write: (webLink: { url: string; name: string | null }) => Promise<unknown>
  /** The first there is: an offer in words, where the next ones need only a "+". */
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
    // A web link is its owner's: what reads the owner (its timeline) reads it too.
    meta: { changes: [owner.type], awaits: [webLinkKeys.of(owner)], ownsError: true },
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
  // Kept while the float is closed, as by a press outside it.
  useUnsavedText(() => (url.trim() || name.trim() ? [url, name] : null))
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
      // On a phone the float hangs from the whole row, so it is on the screen wherever the button is.
      className="lg:relative"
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
        aria-label={LABEL}
        aria-expanded={open}
        title={unavailable ?? (first ? undefined : LABEL)}
        className={first ? OFFER : ICON_BUTTON}
      >
        <NewIcon size={first ? 12 : 16} aria-hidden="true" />
        {first && LABEL}
      </button>
      {open && <PhoneCover onPress={() => setOpen(false)} />}
      {open && (
        <form
          onSubmit={submit}
          // The reason is said under the field, in our words, not by the browser's bubble.
          noValidate
          aria-label={LABEL}
          className={`absolute top-full left-0 ${LAYER.menu} mt-1.5 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-1.5 rounded-container bg-float p-3 shadow-float`}
        >
          <label htmlFor={`${why}-address`} className="flex">
            <AddressLabel />
          </label>
          <input
            id={`${why}-address`}
            ref={address}
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://"
            aria-invalid={save.isError || refused ? true : undefined}
            aria-describedby={save.isError ? failure : refused ? why : undefined}
            className={`w-full bg-panel ${textbox}`}
          />
          {refused && (
            <p id={why} className="text-meta text-stop-t">
              Use a web address, like github.com/acme.
            </p>
          )}
          <label htmlFor={`${why}-name`} className="flex">
            <NameLabel />
          </label>
          <input
            id={`${why}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={recognised?.label}
            className={`w-full bg-panel ${textbox}`}
          />
          <div className="flex items-center gap-2">
            {recognised && (
              <span
                data-recognised
                className="flex min-w-0 items-center gap-1.5 text-meta text-muted"
              >
                <WebLinkIcon url={followed ?? ''} />
                <span className="truncate">{recognised.source || recognised.label}</span>
              </span>
            )}
            <span aria-hidden="true" className="flex-1" />
            <button
              type="submit"
              disabled={!recognised || save.isPending}
              className={`${BUTTON.primary} h-7 px-3 text-meta`}
            >
              Pin
            </button>
          </div>
          {save.isError && (
            <p id={failure} role="alert" className="text-meta text-stop-t">
              {refusalText(save.error) ?? 'Couldn’t pin it. What you typed is still here.'}
            </p>
          )}
        </form>
      )}
    </div>
  )
}
