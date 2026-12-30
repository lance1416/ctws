import { useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../../platform/http/gone'
import { shortDay, ymd } from '../../../../platform/time/dates'
import { PushedBackIcon } from '../../../../platform/ui/icons'
import { usePhone } from '../../../../platform/ui/phone'
import { useAccountToday, useTimeZone } from '../../../../shell/auth'
import { pushedQuery } from '../../api'
import { BriefSection, BriefTask } from './BriefSection'

/** The deadlines that went later in the week, each once: from the first day to the last. */
export function PushedBack({ range }: { range: { from: string; to: string } }) {
  const zone = useTimeZone()
  const today = useAccountToday()
  const phone = usePhone()
  const pushed = useQuery(pushedQuery(range))
  const day = (at: string) => shortDay(ymd(new Date(at), zone), today)
  // On a phone, not drawn when there are none; the desk keeps its 0.
  if (phone && pushed.data?.length === 0) return null
  return (
    <BriefSection
      icon={PushedBackIcon}
      tint="bg-warn-bg text-warn-t"
      title="Pushed back"
      count={pushed.data?.length}
      tasks={pushed.data}
      waiting={pushed.isPending}
      failed={
        isUnread(pushed) ? { said: 'Couldn’t load them', retry: () => void pushed.refetch() } : null
      }
    >
      {pushed.data?.map((t) => {
        const days = (
          <span className="shrink-0 font-mono text-meta whitespace-nowrap text-muted">
            {day(t.from)} → {day(t.to)}
          </span>
        )
        return (
          <BriefTask
            key={t.id}
            id={t.id}
            title={t.title}
            projectId={t.projectId}
            under={phone && days}
            className="max-lg:min-h-14"
          >
            {!phone && days}
          </BriefTask>
        )
      })}
    </BriefSection>
  )
}
