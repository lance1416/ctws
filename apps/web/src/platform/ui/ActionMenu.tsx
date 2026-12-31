import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { createContext, Fragment, useContext, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BottomSheet } from './BottomSheet'
import { ICON_BUTTON, KEY } from './buttonStyles'
import { MoreIcon, type IconComponent } from './icons'
import { MenuContent } from './MenuContent'
import { MENU_ITEM, MENU_SURFACE } from './menuSurface'
import { usePhone } from './phone'

/** One row of a "…": what it does, or where it goes. */
export type Action = {
  label: string
  icon: IconComponent
  /** Its key, shown where there is a keyboard. */
  keys?: string
  /** Deletes: in red. */
  danger?: boolean
} & ({ run: () => void } | { to: string })

/** A row's "…" that its list opens too: by a key, or a right click. */
export type HeldMenu = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Closed on a desk: prevented, the focus has gone back where the list wants it. */
  onClosed?: (e: Event) => void
}

/** What a "…" inside this ends with, whatever else it has: a phone's sheet, its Close. */
export const MenuEndContext = createContext<Action | null>(null)

/**
 * The "…" of a thing or a row, always on show: a menu on a desk, a sheet from the foot on a phone.
 * `groups` are parted by a line.
 */
export function ActionMenu({
  label,
  about,
  groups,
  className = '',
  inTree = false,
  held,
}: {
  /** The button's name: "More for Priya Nair". */
  label: string
  /** Over a phone's rows: what they are about, whole, with its mark. */
  about: { mark?: ReactNode; title: string; says?: string | null }
  groups: readonly (readonly Action[])[]
  className?: string
  /** In a list whose rows are one tab stop: on a desk Tab passes it by. */
  inTree?: boolean
  /** Opened by a key on its row, or a right click, too. */
  held?: HeldMenu | undefined
}) {
  const phone = usePhone()
  const [own, setOwn] = useState(false)
  const [open, setOpen] = held ? [held.open, held.onOpenChange] : [own, setOwn]
  const end = useContext(MenuEndContext)
  const shown = [...groups, end ? [end] : []].filter((g) => g.length > 0)
  const button = `${ICON_BUTTON} ${className}`
  if (phone)
    return (
      <>
        <button
          type="button"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className={button}
        >
          <MoreIcon size={20} aria-hidden="true" />
        </button>
        {open && <ActionSheet about={about} groups={shown} onClose={() => setOpen(false)} />}
      </>
    )
  return (
    <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger
        aria-label={label}
        title="More"
        className={button}
        {...(inTree && { tabIndex: -1 })}
      >
        <MoreIcon size={16} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent
          align="end"
          sideOffset={4}
          className={`${MENU_SURFACE} max-w-80`}
          {...(held?.onClosed && { onCloseAutoFocus: held.onClosed })}
        >
          {shown.map((group, i) => (
            <Fragment key={i}>
              {i > 0 && <DropdownMenu.Separator className="my-1 h-px bg-line" />}
              {group.map((a) =>
                'to' in a ? (
                  <DropdownMenu.Item key={a.label} asChild className={MENU_ITEM}>
                    <Link to={a.to}>
                      <Words action={a} />
                    </Link>
                  </DropdownMenu.Item>
                ) : (
                  <DropdownMenu.Item
                    key={a.label}
                    onSelect={a.run}
                    className={`${MENU_ITEM} ${a.danger ? 'text-stop-t' : ''}`}
                  >
                    <Words action={a} />
                  </DropdownMenu.Item>
                ),
              )}
            </Fragment>
          ))}
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** What a phone shows for a "…", or for a row that is itself the way to its actions. */
export function ActionSheet({
  about,
  groups,
  onClose,
}: {
  about: { mark?: ReactNode; title: string; says?: string | null }
  groups: readonly (readonly Action[])[]
  onClose: () => void
}) {
  return (
    <BottomSheet title={about.title} head={false} onClose={onClose}>
      <div className="flex items-center gap-3 border-b border-line px-4 pt-1 pb-3">
        {about.mark}
        <span className="flex min-w-0 flex-col">
          <span className="text-prose font-medium wrap-anywhere text-ink">{about.title}</span>
          {about.says && (
            <span className="text-ui wrap-anywhere whitespace-pre-line text-muted">
              {about.says}
            </span>
          )}
        </span>
      </div>
      {groups.map((group, i) => (
        <div key={i} className={`py-1 ${i > 0 ? 'border-t border-line' : ''}`}>
          {group.map((a) => (
            <SheetRow key={a.label} action={a} close={onClose} />
          ))}
        </div>
      ))}
    </BottomSheet>
  )
}

function Words({ action: { icon: Icon, label, keys, danger } }: { action: Action }) {
  return (
    <>
      <Icon size={14} aria-hidden="true" className={`shrink-0 ${danger ? '' : 'text-muted'}`} />
      <span title={label} className="min-w-0 flex-1 truncate">
        {label}
      </span>
      {keys && <kbd className={KEY}>{keys}</kbd>}
    </>
  )
}

function SheetRow({ action, close }: { action: Action; close: () => void }) {
  const { icon: Icon, label, danger } = action
  const className = `flex min-h-12 w-full items-center gap-3 px-4 text-left text-prose active:bg-hover ${
    danger ? 'text-stop-t' : 'text-ink'
  }`
  const words = (
    <>
      <Icon size={18} aria-hidden="true" className={`shrink-0 ${danger ? '' : 'text-muted'}`} />
      <span className="min-w-0 wrap-anywhere">{label}</span>
    </>
  )
  if ('to' in action)
    return (
      <Link to={action.to} onClick={close} className={className}>
        {words}
      </Link>
    )
  return (
    <button
      type="button"
      onClick={() => {
        close()
        action.run()
      }}
      className={className}
    >
      {words}
    </button>
  )
}
