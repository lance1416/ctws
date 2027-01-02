import { useEffect, useRef } from 'react'
import { useBlocker } from 'react-router-dom'
import { askBeforeGoing, goUnasked } from '../http/leaving'
import { leaveTeamPage, useOutOfTeam } from '../http/outOfTeam'
import { AccessEnded } from './AccessEnded'
import { Button } from './Button'
import { copyText } from './copyText'
import { CopyTextIcon, WarnIcon } from './icons'
import { useUndo } from './undo'
import { isTextUnsaved, unsavedText } from './unsavedText'

/**
 * On a page that stays for a text which its team does not take any more: why, the text for the
 * clipboard, and the way on. Once more as a box inside whatever covers the page with such a text.
 * In the same places, when that is not so: that the person is signed out in front of the server.
 */
function OutOfTeam({ isBox }: { isBox: boolean }) {
  const out = useOutOfTeam()
  const say = useUndo()
  const line = useRef<HTMLDivElement>(null)
  // Put in over a form that may be scrolled past its top.
  useEffect(() => {
    if (isBox && out) line.current?.scrollIntoView({ block: 'nearest' })
  }, [isBox, out])
  if (!out) return <AccessEnded isBox={isBox} />
  const { team } = out
  const copy = async () =>
    say.note(
      (await copyText(unsavedText()))
        ? 'Text copied'
        : 'Your browser did not copy it. Select the text and copy it yourself.',
    )
  return (
    <div
      ref={line}
      data-out-of-team
      className={`flex shrink-0 gap-2 text-ui text-warn-t ${
        isBox
          ? 'scroll-mt-20 flex-col rounded-control bg-warn-bg p-3'
          : 'items-center justify-center gap-x-4 border-b border-line bg-ground bg-linear-to-r from-warn-bg to-warn-bg px-4 py-1.5 max-lg:flex-col max-lg:items-stretch max-lg:border-b-0 max-lg:py-3'
      }`}
    >
      <p role="alert" className="flex min-w-0 items-start gap-2">
        <WarnIcon size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
        <span className="min-w-0 wrap-anywhere">
          You are not in {team?.name ?? 'this team'} any more. This text is not saved.
        </span>
      </p>
      <div className="flex gap-2 max-lg:*:flex-auto max-lg:*:justify-center max-lg:*:px-2">
        <Button look="secondary" className="bg-panel whitespace-nowrap" onClick={() => void copy()}>
          <CopyTextIcon size={14} aria-hidden="true" />
          Copy the text
        </Button>
        <Button
          look="primary"
          data-way-on
          className="whitespace-nowrap"
          onClick={() => goUnasked(() => leaveTeamPage(team))}
        >
          Go to your private workspace
        </Button>
      </div>
    </div>
  )
}

/** Along the top of the page. */
export const OutOfTeamLine = () => <OutOfTeam isBox={false} />

/** Inside what covers the page: a form, a sheet, full-screen writing. */
export const OutOfTeamBox = () => <OutOfTeam isBox />

/** Holds the page where it is: nothing in the app goes to another one, and the browser asks first. */
export function StaysForText() {
  const held = useBlocker(true)
  useEffect(() => askBeforeGoing(isTextUnsaved), [])
  useEffect(() => {
    if (held.state !== 'blocked') return
    held.reset()
    // What can be done is where the focus is, so the press that did nothing is answered.
    document.querySelector<HTMLElement>('[data-way-on]')?.focus()
  }, [held])
  return null
}
