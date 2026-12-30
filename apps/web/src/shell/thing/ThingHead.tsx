import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import type { ValueInPlace } from '../../platform/forms/useValueInPlace'
import { ValueBox } from '../../platform/forms/ValueBox'
import { BUTTON, KEY_ON_INK, PHONE_MAIN } from '../../platform/ui/buttonStyles'
import type { IconComponent } from '../../platform/ui/icons'
import { LAYER } from '../../platform/ui/layers'
import { NotSaved } from '../../platform/ui/NotSaved'
import { usePhone } from '../../platform/ui/phone'
import { useScrolledPast } from '../../platform/ui/useScrolledPast'
import { useIsInPanel, useNarrowName, usePanelMain } from '../inspector'
import { PhoneBar } from '../layout/PhoneBack'
import { Saving } from './Values'

/** What a thing's page is mostly opened to do. */
type MainAction = {
  label: string
  /** As a phone's bar says it: "Log". */
  short: string
  icon: IconComponent
  keys?: string
} & (
  | { run: () => void }
  /** An address of another site, opened in a new tab: "Join". */
  | { href: string }
)

/** The head's one line once the page is scrolled past it, in pixels: `h-14`. */
const LINE = 56

/** Between the chips a finger is taken by the nearest one's area, which lies under the row. */
const FACTS =
  'pointer-events-none flex flex-wrap items-center gap-1.5 empty:hidden *:pointer-events-auto'

/**
 * The head every thing's page has: its mark, its name, which a press renames, and its facts; at the
 * right one main button, then the "…". Scrolled past, one line of it stays, the two buttons where
 * they were. On a phone those are in the bar with the way back, which stays too. In the inspector,
 * whose own bar has the "…", the button is under its facts, on a phone in that bar.
 */
export function ThingHead({
  mark,
  smallMark,
  name,
  needsName,
  beside,
  state,
  main,
  mainMenu,
  before,
  menu,
  under,
  children,
}: {
  mark: ReactNode
  /** Its mark at 24, on the line that stays. */
  smallMark: ReactNode
  name: ValueInPlace<string>
  /** Said when it is emptied, as it keeps the one it had: "A book needs a title." */
  needsName?: string | undefined
  /** Right after the name: how many it holds. */
  beside?: ReactNode
  /** The first of its facts, beside the name on the line that stays. */
  state?: ReactNode
  main?: MainAction | undefined
  /** In place of the main button, one that opens a menu: a project's New. */
  mainMenu?: ReactNode
  /** At the left of the main button: what the page is seen as. Not on a phone. */
  before?: ReactNode
  menu: ReactNode
  /** Between its name and its facts. */
  under?: ReactNode
  /** Its facts, as chips. */
  children?: ReactNode
}) {
  const phone = usePhone()
  const Icon = main?.icon
  const head = useRef<HTMLElement>(null)
  const isPast = useScrolledPast(head, LINE)
  const actions = useRef<HTMLDivElement>(null)
  const room = useWidth(actions)
  const panel = useIsInPanel()
  const panelMain = usePanelMain()
  useNarrowName(name.shown)
  const short = main && Icon && (
    <Main main={main} label={main.label} className={PHONE_MAIN}>
      <Icon size={18} aria-hidden="true" />
      {main.short}
    </Main>
  )
  if (panel)
    return (
      <header className="flex items-start gap-3 px-4 pt-4 pb-3">
        <span className="shrink-0">{mark}</span>
        <div className="taps flex min-w-0 flex-1 flex-col items-start gap-1.5">
          <Name name={name} needs={needsName} small />
          {under}
          <div className={`max-w-full ${FACTS}`}>{children}</div>
          {phone && panelMain && createPortal(mainMenu ?? short, panelMain)}
          {!phone && mainMenu && <div className="mt-1">{mainMenu}</div>}
          {!phone && !mainMenu && main && Icon && (
            <Main main={main} className={`${BUTTON.primary} mt-1`}>
              <Icon size={16} aria-hidden="true" />
              {main.label}
            </Main>
          )}
        </div>
      </header>
    )
  return (
    <>
      {phone ? (
        <PhoneBar>
          {mainMenu ?? short}
          {menu}
        </PhoneBar>
      ) : (
        // Over the head, not above it: nothing moves as the line comes and goes.
        <div
          data-thing-bar
          className={`sticky -top-10 ${LAYER.head} -mx-5 -mt-5 -mb-18 box-content flex h-14 items-center gap-2 border-b px-5 pt-5 ${
            isPast ? 'border-line bg-ground' : 'pointer-events-none border-transparent'
          }`}
        >
          {/* The head says it all to a reader. */}
          <div aria-hidden="true" className="flex min-w-0 flex-1 items-center gap-2.5">
            {isPast && (
              <>
                {smallMark}
                <span className="truncate text-head text-ink">{name.shown}</span>
                {state}
              </>
            )}
          </div>
          <div ref={actions} className="pointer-events-auto flex shrink-0 items-center gap-2">
            {before}
            {mainMenu ??
              (main && Icon && (
                <Main main={main} className={BUTTON.primary}>
                  <Icon size={16} aria-hidden="true" />
                  {main.label}
                  {main.keys && <kbd className={KEY_ON_INK}>{main.keys}</kbd>}
                </Main>
              ))}
            {menu}
          </div>
        </div>
      )}
      <header
        ref={head}
        className="flex items-start gap-4"
        style={phone ? undefined : { paddingRight: room + 16 }}
      >
        <span className="shrink-0">{mark}</span>
        <div className="taps flex min-w-0 flex-1 flex-col gap-1">
          {beside ? (
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5">
              <Name name={name} needs={needsName} />
              {beside}
            </div>
          ) : (
            <Name name={name} needs={needsName} />
          )}
          {under}
          <div className={FACTS}>{children}</div>
        </div>
      </header>
    </>
  )
}

function Main({
  main,
  label,
  className,
  children,
}: {
  main: MainAction
  /** Its whole name, when it is drawn shorter. */
  label?: string
  className: string
  children: ReactNode
}) {
  return 'href' in main ? (
    <a
      href={main.href}
      target="_blank"
      rel="noreferrer noopener"
      aria-label={label}
      className={className}
    >
      {children}
    </a>
  ) : (
    <button type="button" onClick={main.run} aria-label={label} className={className}>
      {children}
    </button>
  )
}

function useWidth(of: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = of.current
    if (!el) return
    const measure = () => setWidth(el.offsetWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  })
  return width
}

function Name({
  name,
  needs,
  small = false,
}: {
  name: ValueInPlace<string>
  needs: string | undefined
  small?: boolean
}) {
  const why = useId()
  // Over the room a chip under it takes for a finger.
  const phone = usePhone()
  const [editing, setEditing] = useState(false)
  const [isEmptied, setIsEmptied] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const back = useRef(false)
  useEffect(() => {
    if (editing || !back.current) return
    back.current = false
    button.current?.focus()
  }, [editing])
  const describedBy = name.notSaved || isEmptied ? why : undefined
  const size = small ? 'text-subject' : 'text-title'
  const place = `-mx-1.5 -my-px min-w-0 rounded-control border px-1.25 ${size}`
  const Heading = small ? 'h2' : 'h1'
  return (
    <>
      <Heading tabIndex={-1} className={`flex max-w-full min-w-0 ${size} focus:outline-none`}>
        {editing ? (
          <ValueBox
            label="Name"
            describedBy={describedBy}
            start={name.start}
            // It has a name: emptied, it keeps the one it had.
            onSave={(text, going) => {
              if (text.trim() !== '') name.save(text.trim(), going)
              else if (needs) setIsEmptied(true)
            }}
            done={(refocus) => {
              back.current = refocus
              setEditing(false)
            }}
            className={`${place} w-full border-line-strong bg-panel`}
          />
        ) : (
          <button
            ref={button}
            type="button"
            onClick={() => {
              setIsEmptied(false)
              setEditing(true)
            }}
            title="Rename"
            aria-describedby={describedBy}
            className={`${place} ${phone ? LAYER.raised : ''} cursor-text border-transparent text-left wrap-anywhere text-ink max-lg:tap hover:not-focus-visible:border-line-strong`}
          >
            {name.shown}
          </button>
        )}
      </Heading>
      <Saving shown={name.saving} />
      {name.notSaved ? (
        <NotSaved id={why} label="Name" {...name.notSaved} />
      ) : (
        isEmptied && (
          <p id={why} role="alert" className="text-ui text-stop-t">
            {needs}
          </p>
        )
      )}
    </>
  )
}
