import {
  AlertIcon,
  AwaitingIcon,
  CHANNEL_ICON,
  type IconComponent,
  ReplyIcon,
} from '../../platform/ui/icons'
import type { TurnState } from './turnState'

const LOOK: Record<TurnState['kind'], { icon: IconComponent; tint: string }> = {
  late: { icon: AlertIcon, tint: 'bg-stop-bg text-stop-t' },
  awaiting: { icon: AwaitingIcon, tint: 'bg-communication-bg text-communication-t' },
  yourTurn: { icon: ReplyIcon, tint: 'bg-hover text-ink' },
  callBack: { icon: CHANNEL_ICON.call, tint: 'bg-hover text-ink' },
}

/** How a thread stands, as a chip: late, awaiting a reply, or mine to answer. */
export function TurnChip({ state, low = false }: { state: TurnState; low?: boolean }) {
  const { icon: Icon, tint } = LOOK[state.kind]
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-control px-2 text-meta font-medium whitespace-nowrap ${low ? 'h-5.5' : 'h-6'} ${tint}`}
    >
      <Icon size={12} aria-hidden="true" className="shrink-0" />
      {state.words}
    </span>
  )
}
