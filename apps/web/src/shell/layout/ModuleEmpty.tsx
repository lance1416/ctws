import { useContext, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BUTTON, KEY_ON_INK } from '../../platform/ui/buttonStyles'
import { KIND_ICON, NewIcon, type Kind } from '../../platform/ui/icons'
import { KIND_TEXT, KIND_TINT } from '../../platform/ui/kinds'
import { NewContext } from '../creates'
import { useRegistry } from '../registry'
import { KIND_WORDS } from '../search/view'

/** What goes in an area, for one that has nothing yet. */
const HOLDS: Partial<Record<Kind, string>> = {
  person: 'Family, friends, colleagues: anyone you want to remember things about.',
  organisation: 'Companies, schools, clinics: any place you deal with.',
  meeting: 'Dates with people, with notes for each.',
  communication: 'Emails, calls and messages you want to keep track of.',
  reading: 'Books and pages you want to read.',
  note: 'Text of your own, on its own or about something.',
  project: 'Work with an end: a move, a job hunt, a race.',
}

/**
 * A module with nothing in it: the kind's badge, what goes here, and the button that fills it. No
 * search, filters or column heads over nothing.
 */
export function ModuleEmpty({
  kind,
  onNew,
  says,
  to,
  also,
}: {
  kind: Kind
  /** What the button does where the module makes things in place rather than in a dialog. */
  onNew?: () => void
  /** The button's words where the kind is not made but written down: "Log a message". */
  says?: string
  /** Where one is made, for a kind the frame's New does not make. */
  to?: string
  /** Another way in beside it, such as bringing things in from files. */
  also?: ReactNode
}) {
  const Icon = KIND_ICON[kind]
  const registry = useRegistry()
  const openNew = useContext(NewContext)
  const creator = registry.creates.find((c) => c.kind === kind)
  return (
    <div className="flex flex-col items-start gap-3 py-6">
      {/* A phone has no top bar to name the page; a desk has, so there only a reader hears it. */}
      <h1 className="text-title text-ink lg:sr-only">{KIND_WORDS[kind].many}</h1>
      <span className={`inline-grid size-10 place-items-center rounded-control ${KIND_TINT[kind]}`}>
        <Icon size={20} aria-hidden="true" className={KIND_TEXT[kind]} />
      </span>
      <div className="flex max-w-md flex-col gap-1">
        <h2 className="text-subject text-ink">
          No {KIND_WORDS[kind].many.toLocaleLowerCase()} yet
        </h2>
        {HOLDS[kind] && <p className="text-ui text-muted">{HOLDS[kind]}</p>}
      </div>
      <div className="flex items-center gap-2">
        {creator && (
          <button
            type="button"
            onClick={() => (onNew ? onNew() : openNew(creator, { opens: true }))}
            className={`${BUTTON.primary} h-7 px-2.5 text-meta`}
          >
            <NewIcon size={14} aria-hidden="true" />
            {says ?? `New ${creator.label.toLocaleLowerCase()}`}
            <kbd className={`${KEY_ON_INK} max-lg:hidden`}>N {creator.key.toUpperCase()}</kbd>
          </button>
        )}
        {to && (
          <Link to={to} className={`${BUTTON.primary} h-7 px-2.5 text-meta`}>
            <NewIcon size={14} aria-hidden="true" />
            New {KIND_WORDS[kind].one.toLocaleLowerCase()}
          </Link>
        )}
        {also}
      </div>
    </div>
  )
}
