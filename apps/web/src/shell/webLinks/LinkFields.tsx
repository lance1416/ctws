import { useId, type ReactNode } from 'react'
import { textbox } from '../../platform/ui/formStyles'

const LABEL = 'text-ui font-medium text-ink'

/** The words over a link's two boxes, wherever it is asked for. */
export const AddressLabel = () => <span className={LABEL}>Web address</span>
export const NameLabel = () => (
  <span className={LABEL}>
    Name <span className="font-normal text-muted">(optional)</span>
  </span>
)

/** A link's window: its title, then its address and its name, each under its label. */
export function LinkFields({
  title,
  about,
  url,
  setUrl,
  name,
  setName,
  called = '',
  mark,
  refused = null,
}: {
  title: string
  /** A line under the title: what the link goes on. */
  about?: ReactNode
  url: string
  setUrl: (url: string) => void
  name: string
  setName: (name: string) => void
  /** What it is called when it is given no name. */
  called?: string
  /** The service the address is known as, at the head of its box. */
  mark?: ReactNode
  /** Why the address was not taken. */
  refused?: string | null
}) {
  const why = useId()
  return (
    <>
      {/* A phone has it in its bar. */}
      <p aria-hidden="true" className="text-head text-ink max-lg:hidden">
        {title}
      </p>
      {about}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${why}-url`} className="flex">
          <AddressLabel />
        </label>
        <div className="relative">
          {mark}
          <input
            id={`${why}-url`}
            type="url"
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://"
            aria-invalid={refused ? true : undefined}
            aria-describedby={refused ? why : undefined}
            className={`w-full bg-panel ${textbox} ${mark ? 'pl-8' : ''}`}
          />
        </div>
        {refused && (
          <p id={why} role="alert" className="text-meta text-stop-t">
            {refused}
          </p>
        )}
      </div>
      <label className="flex flex-col gap-1.5">
        <NameLabel />
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={called}
          className={`w-full bg-panel ${textbox}`}
        />
      </label>
    </>
  )
}
