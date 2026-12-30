import type { PersonResponse } from '@ctws/contracts'
import { CHANNEL_ICON, type IconComponent } from '../../../platform/ui/icons'
import { byKind, channelHref } from '../logic/channels'

/** A phone's Call, Text and Email, at the first number and address there is. */
export function Reach({ person }: { person: PersonResponse }) {
  const channels = byKind(person.channels)
  const phone = channels.find((c) => c.kind === 'phone')?.value
  const email = channels.find((c) => c.kind === 'email')?.value
  return (
    <div className="grid grid-cols-3 gap-2.5">
      <One icon={CHANNEL_ICON.call} label="Call" href={phone && channelHref('phone', phone)} />
      <One
        icon={CHANNEL_ICON.message}
        label="Text"
        href={phone && `sms:${phone.replace(/[\s-]/g, '')}`}
      />
      <One icon={CHANNEL_ICON.email} label="Email" href={email && channelHref('email', email)} />
    </div>
  )
}

/** A big tap; without that way to reach them, greyed. */
function One({
  icon: Icon,
  label,
  href,
}: {
  icon: IconComponent
  label: string
  href: string | undefined
}) {
  const look =
    'flex h-16 flex-col items-center justify-center gap-1 rounded-phone border border-line bg-panel text-ui font-medium'
  const says = (
    <>
      <Icon size={22} aria-hidden="true" />
      {label}
    </>
  )
  return href ? (
    <a href={href} className={`${look} text-task-t`}>
      {says}
    </a>
  ) : (
    <span aria-disabled="true" className={`${look} text-muted opacity-60`}>
      {says}
    </span>
  )
}
