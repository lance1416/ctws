import type { Invitation, InvitationId, Team } from '@ctws/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { ApiError } from '../../platform/http/api'
import { refusalText } from '../../platform/http/retry'
import { nearDay, shortDay, ymd } from '../../platform/time/dates'
import { Block, BlockFailed, SkeletonRows } from '../../platform/ui/Block'
import { Button } from '../../platform/ui/Button'
import { GATED } from '../../platform/ui/buttonStyles'
import { focusAfterSaved } from '../../platform/ui/focusAfter'
import { InfoIcon, LinkIcon, NewIcon } from '../../platform/ui/icons'
import { useUndo } from '../../platform/ui/undo'
import { useAccountToday, useTimeZone } from '../auth'
import { invitationsQuery, invite, teamKeys, withdrawInvitation } from './api'
import { LinkOnce } from './LinkOnce'
import { useMakeLink } from './useMakeLink'
import { useTeamOver } from './useTeamOver'
import { untilWords } from './words'

/** The links into a team, open and used. One is made here, shown once, and can be withdrawn. */
export function InvitationLinks({ team }: { team: Team }) {
  const links = useQuery(invitationsQuery(team.id))
  const zone = useTimeZone()
  const today = useAccountToday()
  const say = useUndo()
  const { isOver } = useTeamOver(team)
  const qc = useQueryClient()
  const list = useRef<HTMLUListElement>(null)

  const making = useMakeLink(() => invite(team.id), {
    readAgain: () => void qc.invalidateQueries({ queryKey: teamKeys.invitations(team.id) }),
    isOver,
  })
  const withdraw = useMutation({
    mutationFn: ({ id }: { id: InvitationId; then: () => void }) => withdrawInvitation(team.id, id),
    // The members too: one that is not open any more may have let somebody in.
    meta: { changes: [], awaits: [teamKeys.of(team.id)], ownsError: true },
    onSuccess: (_, { then }) => {
      say.note('Link withdrawn')
      // Once the row is gone.
      setTimeout(then)
    },
    onError: async (e, asked) => {
      if (e instanceof ApiError && e.status === 404)
        return say.note('The link was not open any more.')
      if (await isOver(e)) return
      say.failed(() => withdraw.mutate(asked), refusalText(e), 'Couldn’t withdraw the link.')
    },
  })

  return (
    <>
      <Block
        badge={{ icon: LinkIcon, tint: 'text-muted' }}
        title="Invitation links"
        count={links.data?.length}
        empty={links.data?.length === 0 ? 'None yet' : null}
        actions={
          <Button
            look="small"
            aria-disabled={making.busy}
            onClick={() => making.ask(undefined)}
            className={`lg:h-7 lg:px-2.5 ${GATED}`}
          >
            <NewIcon size={14} aria-hidden="true" />
            Make a link
          </Button>
        }
        className="max-lg:rounded-phone"
      >
        {links.data ? (
          <>
            <ul ref={list} className="divide-y divide-line">
              {links.data.map((link) => (
                <LinkRow
                  key={link.id}
                  link={link}
                  busy={withdraw.isPending}
                  onWithdraw={() => {
                    const row = list.current?.querySelector<HTMLElement>(
                      `[data-invitation="${link.id}"]`,
                    )
                    withdraw.mutate({ id: link.id, then: focusAfterSaved(row ?? null, 'button') })
                  }}
                />
              ))}
            </ul>
            <p className="flex gap-2 border-t border-line px-3 py-2.5 text-meta text-muted">
              <InfoIcon size={14} aria-hidden="true" className="mt-0.5 shrink-0" />A link works once
              and for 7 days. First add your friend’s email address in Cloudflare Access.
            </p>
          </>
        ) : links.isError ? (
          <BlockFailed what="invitation links" onRetry={() => void links.refetch()} />
        ) : (
          <SkeletonRows rows={1} />
        )}
      </Block>
      {/* Not in the block, which draws nothing of its own while there is no link yet. */}
      {making.made && (
        <LinkOnce
          title={`Invitation to ${team.name}`}
          says={`Send it to your friend. It works once, until ${untilWords(making.made.expiresAt, zone, today)}. First add their email address in Cloudflare Access.`}
          address={`/join/${making.made.token}`}
          onClose={making.letGo}
        />
      )}
    </>
  )
}

function LinkRow({
  link,
  busy,
  onWithdraw,
}: {
  link: Invitation
  busy: boolean
  onWithdraw: () => void
}) {
  const zone = useTimeZone()
  const today = useAccountToday()
  const isOpen = link.usedBy === null
  const says = isOpen ? 'Open' : `Used by ${link.usedBy}`
  /** "Made today", "Made Jan 8". */
  const day = (at: string) => {
    const on = ymd(new Date(at), zone)
    return nearDay(on, today)?.toLowerCase() ?? shortDay(on, today)
  }
  const made = `Made ${day(link.madeAt)}`
  return (
    <li
      data-invitation={link.id}
      className="grid min-h-11 items-center gap-x-3 px-3 text-ui text-muted max-lg:py-2 max-lg:text-meta lg:grid-cols-[minmax(0,1fr)_6.25rem_13rem_5.5rem]"
    >
      <span
        title={says}
        className={`truncate text-ui max-lg:text-row ${isOpen ? 'font-medium text-ink' : ''}`}
      >
        {says}
      </span>
      <div className="flex gap-x-3.5 lg:contents">
        <span>{made}</span>
        {isOpen && <span>Until {day(link.expiresAt)}</span>}
      </div>
      {isOpen && (
        <Button
          look="small"
          aria-label={`Withdraw the link ${made.toLowerCase()}`}
          aria-disabled={busy}
          onClick={() => {
            if (!busy) onWithdraw()
          }}
          className={`justify-self-end lg:h-7 lg:px-2.5 max-lg:min-h-11 ${GATED}`}
        >
          Withdraw
        </Button>
      )}
    </li>
  )
}
