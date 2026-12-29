import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { ValueInPlace } from '../../platform/forms/useValueInPlace'
import type { InBox } from '../../platform/forms/ValueBox'
import { isStillIn } from '../../platform/forms/useSaveOnce'
import { BottomSheet } from '../../platform/ui/BottomSheet'
import { ICON_BUTTON, LINK } from '../../platform/ui/buttonStyles'
import { EditIcon, ForwardIcon, NewIcon, type IconComponent } from '../../platform/ui/icons'
import { NotSaved } from '../../platform/ui/NotSaved'
import { usePhone } from '../../platform/ui/phone'
import { useIsInPanel } from '../inspector'

type InWords = Omit<NonNullable<ValueInPlace<unknown>['notSaved']>, 'words'> & { words: string }

/** One value a thing's page shows and changes where it is read. */
export type ValueField = {
  id: string
  /** "Website": its row's name, and what is added when it has none. */
  label: string
  /** Beside its name in a phone's list of what can be added. */
  icon: IconComponent
  /** As it reads; null when there is none. */
  says: string | null
  /** A value that is an address opens on a press; the pencil at the row's end changes it. */
  href?: string | null
  saving: boolean
  /** What was written and is not saved, in words. */
  notSaved: InWords | null
  box: (box: InBox) => ReactNode
}

/** A part of the values as wide as they are, with a head of its own: the notes. */
export type ValueSection = {
  id: string
  label: string
  icon: IconComponent
  /** It has something to show; until then it is offered with the empty values. */
  isFilled: boolean
  /** `opened`: just asked for, the cursor goes in it. */
  body: (opened: boolean) => ReactNode
}

/**
 * What a thing is: each value with its name, changed where it is read, and what it has no value for
 * yet offered under them. On a phone those are one row, which opens the list of them.
 */
export function Values({
  of,
  fields,
  section,
}: {
  /** The thing's name. */
  of: string
  fields: readonly ValueField[]
  section?: ValueSection
}) {
  const phone = usePhone()
  const panel = useIsInPanel()
  const card = useRef<HTMLElement>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [choosing, setChoosing] = useState(false)
  const chosen = useRef(false)
  // Its box gone by the keyboard, the focus goes back to the value, or to where it is added.
  const back = useRef<string | null>(null)
  useEffect(() => {
    const id = back.current
    if (editing !== null || id === null) return
    back.current = null
    const at = (what: string) => card.current?.querySelector<HTMLElement>(what)
    ;(at(`[data-change="${id}"]`) ?? at(`[data-add="${id}"]`) ?? at('[data-add]'))?.focus()
  })
  // Notes emptied while they are written stay until they are left.
  const [writing, setWriting] = useState(false)
  const isIn = useRef(false)
  const leaveSection = () => {
    isIn.current = false
    // A moment later: the focus may be on its way to another part of them, or to their full screen.
    setTimeout(() => {
      if (isIn.current) return
      setWriting(false)
      setEditing((now) => (now === section?.id ? null : now))
    })
  }
  const hasRow = (f: ValueField) => f.says !== null || f.notSaved !== null || editing === f.id
  const rows = fields.filter(hasRow)
  const showsSection = section && (section.isFilled || writing || editing === section.id)
  const empty = [
    ...fields.filter((f) => !hasRow(f)),
    ...(section && !showsSection ? [section] : []),
  ].map((f) => ({ id: f.id, label: f.label, icon: f.icon }))
  return (
    <section
      ref={card}
      aria-label="Details"
      className={`flex min-w-0 flex-col ${panel ? 'border-t border-line' : 'rounded-container border border-line bg-panel'}`}
    >
      {rows.length > 0 && (
        <div className="flex flex-col gap-0.5 py-2 pr-1.5 pl-4">
          {rows.map((f) => (
            <ValueRow
              key={f.id}
              field={f}
              isEditing={editing === f.id}
              onEdit={() => setEditing(f.id)}
              onDone={(refocus) => {
                if (refocus) back.current = f.id
                // Another value may have been pressed: its box is the one open now.
                setEditing((now) => (now === f.id ? null : now))
              }}
            />
          ))}
        </div>
      )}
      {section && showsSection && (
        <div
          data-thing-notes
          onFocus={() => {
            isIn.current = true
            setWriting(true)
          }}
          onBlur={(e) => {
            if (!isStillIn(e.target)) leaveSection()
          }}
          className="border-t border-line px-4 py-3 first:border-t-0"
        >
          {section.body(editing === section.id)}
        </div>
      )}
      {empty.length > 0 &&
        (phone ? (
          <button
            type="button"
            data-add
            aria-haspopup="dialog"
            onClick={() => {
              chosen.current = false
              setChoosing(true)
            }}
            className="flex min-h-11 items-center gap-3 border-t border-line px-4 py-2 text-left first:border-t-0 active:bg-hover"
          >
            <NewIcon size={16} aria-hidden="true" className="shrink-0 text-muted" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-ui font-medium text-ink">Add a detail</span>
              <span className="truncate text-meta text-muted">
                {namesOf(empty.map((f) => f.label))}
              </span>
            </span>
            <ForwardIcon size={16} aria-hidden="true" className="shrink-0 text-muted" />
          </button>
        ) : (
          <div className="flex flex-wrap gap-1.5 border-t border-line px-4 py-3 first:border-t-0">
            {empty.map((f) => (
              <button
                key={f.id}
                type="button"
                data-add={f.id}
                aria-label={`Add ${f.label.toLocaleLowerCase()}`}
                onClick={() => setEditing(f.id)}
                className="inline-flex h-7 items-center gap-1.5 rounded-control border border-dashed border-line-strong px-2 text-meta font-medium text-muted hover:bg-hover hover:text-ink"
              >
                <NewIcon size={12} aria-hidden="true" />
                {f.label}
              </button>
            ))}
          </div>
        ))}
      {choosing && (
        <BottomSheet
          title="Add a detail"
          about={of}
          aboutBeside
          onClose={() => setChoosing(false)}
          // A value was chosen: its box takes the focus, which the notes' editor does as it arrives.
          onClosed={() => chosen.current}
        >
          <ul className="pb-2">
            {empty.map(({ icon: Icon, ...f }) => (
              <li key={f.id}>
                <button
                  type="button"
                  onClick={() => {
                    chosen.current = true
                    setChoosing(false)
                    setEditing(f.id)
                  }}
                  className="flex min-h-11 w-full items-center gap-3 px-4 text-left text-prose text-ink active:bg-hover"
                >
                  <Icon size={18} aria-hidden="true" className="shrink-0 text-muted" />
                  {f.label}
                </button>
              </li>
            ))}
          </ul>
        </BottomSheet>
      )}
    </section>
  )
}

/** "Website, City and Notes", or the first three and how many more. */
function namesOf(labels: readonly string[]): string {
  if (labels.length > 4) return `${labels.slice(0, 3).join(', ')} and ${labels.length - 3} more`
  return new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(labels)
}

function ValueRow({
  field: { id, label, says, href, saving, notSaved, box },
  isEditing,
  onEdit,
  onDone,
}: {
  field: ValueField
  isEditing: boolean
  onEdit: () => void
  onDone: (refocus: boolean) => void
}) {
  const why = useId()
  const change = `Change ${label.toLocaleLowerCase()}`
  const describedBy = notSaved ? why : undefined
  return (
    <div
      role="group"
      aria-label={label}
      className="grid grid-cols-[5.25rem_minmax(0,1fr)] items-start gap-x-1"
    >
      <span className="flex min-h-8 items-center text-meta text-muted max-lg:min-h-11">
        {label}
      </span>
      {isEditing ? (
        <span className="flex min-h-8 min-w-0 items-center pr-1.5 max-lg:min-h-11">
          {box({ label, describedBy, done: onDone })}
        </span>
      ) : href && says ? (
        <span className="flex min-w-0 items-center gap-1">
          <span className="flex min-h-8 min-w-0 flex-1 items-center gap-2 px-2.5 text-ui max-lg:min-h-11">
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              title={href}
              className={`wrap-anywhere max-lg:tap ${LINK}`}
            >
              {says}
            </a>
            <Saving shown={saving} />
          </span>
          <button
            type="button"
            data-change={id}
            aria-label={change}
            aria-describedby={describedBy}
            title={change}
            onClick={onEdit}
            className={ICON_BUTTON}
          >
            <EditIcon size={14} aria-hidden="true" />
          </button>
        </span>
      ) : (
        <button
          type="button"
          data-change={id}
          aria-label={says === null ? `Add ${label.toLocaleLowerCase()}` : `${label}: ${says}`}
          aria-describedby={describedBy}
          title={change}
          onClick={onEdit}
          className="mr-1.5 flex min-h-8 min-w-0 cursor-text items-center gap-2 rounded-control border border-transparent px-2.5 py-1 text-left text-ui text-ink hover:not-focus-visible:border-line-strong max-lg:min-h-11"
        >
          {says === null ? (
            <span className="text-muted">None</span>
          ) : (
            <span className="min-w-0 wrap-anywhere">{says}</span>
          )}
          <Saving shown={saving} />
        </button>
      )}
      {notSaved && (
        <div className="col-start-2 mt-1 min-w-0 pl-2.5">
          <NotSaved id={why} label={label} {...notSaved} />
        </div>
      )}
    </div>
  )
}

/** After a value that is slow to be saved. */
export function Saving({ shown }: { shown: boolean }) {
  return shown ? <span className="shrink-0 text-meta text-muted">Saving…</span> : null
}
