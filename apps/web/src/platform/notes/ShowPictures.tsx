import { api } from '@ctws/contracts'
import { atMost } from '@ctws/core'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { callForFile } from '../http/api'
import { UNDERLINE } from '../ui/buttonStyles'
import { PhotoIcon } from '../ui/icons'

/** Whether this server fetches pictures from outside. The shell says; without it they stay links. */
export const OutsidePicturesOffered = createContext(false)

/** Whether the pictures of the text being read are shown, and what turns that. */
export const PicturesShown = createContext<{ shown: boolean; toggle: () => void }>({
  shown: false,
  toggle: () => {},
})

/** As many as the server fetches at once for one person: more would hold up the page's others. */
const inPlace = atMost(2)

/** Shows the pictures of one text, and hides them: until it is pressed nothing is asked for. */
export function ShowPictures({ count }: { count: number }) {
  const offered = useContext(OutsidePicturesOffered)
  const { shown, toggle } = useContext(PicturesShown)
  if (!offered) return null
  return (
    <div className="mb-3 flex">
      <button
        type="button"
        aria-expanded={shown}
        onClick={toggle}
        className="inline-flex h-7 items-center gap-2 rounded-control border border-line-strong px-2.5 text-meta font-medium text-ink hover:bg-hover max-lg:h-11 max-lg:px-3 max-lg:text-ui"
      >
        <PhotoIcon size={14} aria-hidden="true" />
        {shown ? 'Hide pictures' : 'Show pictures'}
        <span className="font-normal text-muted tabular-nums">{count}</span>
      </button>
    </div>
  )
}

/** A picture from outside: its link, or once the pictures are shown the picture itself. */
export function OutsidePicture({
  address,
  words,
  link,
}: {
  address: string
  words: string
  link: ReactNode
}) {
  return useContext(PicturesShown).shown ? (
    <Fetched address={address} words={words} link={link} />
  ) : (
    link
  )
}

/** Spans drawn as blocks, as a picture stands inside a paragraph. */
function Fetched({ address, words, link }: { address: string; words: string; link: ReactNode }) {
  const [tries, setTries] = useState(0)
  const [got, setGot] = useState<{ picture: string } | 'failed' | null>(null)
  const box = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const left = new AbortController()
    let picture: string | undefined
    inPlace(left.signal, () =>
      callForFile(api.outside.picture, { query: { url: address } }, left.signal),
    ).then(
      (file) => {
        if (left.signal.aborted || !file) return
        picture = URL.createObjectURL(file)
        setGot({ picture })
      },
      () => {
        if (!left.signal.aborted) setGot('failed')
      },
    )
    return () => {
      left.abort()
      if (picture) URL.revokeObjectURL(picture)
    }
  }, [address, tries])

  const again = () => {
    // The button goes: the focus stays with the picture it was pressed for.
    box.current?.focus({ preventScroll: true })
    setGot(null)
    setTries(tries + 1)
  }

  const isLoading = got === null
  const failed = got === 'failed'
  return (
    <span
      ref={box}
      role="group"
      aria-label={words}
      tabIndex={-1}
      data-ringed
      className="block rounded-control"
    >
      {failed && link}
      <span className={failed ? 'flex flex-wrap items-center gap-x-3 text-meta text-muted' : ''}>
        {/* One element from the first to the last, so that what it comes to say is heard. */}
        <span
          role="status"
          className={
            isLoading
              ? 'flex h-60 items-center justify-center rounded-control bg-hover px-4 text-center text-meta text-muted max-lg:h-50'
              : ''
          }
        >
          {isLoading ? `Loading ${words}` : failed ? 'Couldn’t load this picture.' : null}
        </span>
        {failed && (
          <button
            type="button"
            aria-label={`Try again, ${words}`}
            onClick={again}
            className={`text-ink ${UNDERLINE} max-lg:min-h-11`}
          >
            Try again
          </button>
        )}
      </span>
      {got !== null && got !== 'failed' && (
        <img
          src={got.picture}
          alt={words}
          className="rounded-control"
          // The bytes came, and the browser can draw nothing of them.
          onError={() => setGot('failed')}
        />
      )}
    </span>
  )
}
