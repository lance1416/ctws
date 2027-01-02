import { useContext, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { space, spaceKey } from '../../platform/http/space'
import { BlockHead } from '../../platform/ui/Block'
import { ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { CloseIcon, ForwardIcon, KIND_ICON, type Kind } from '../../platform/ui/icons'
import { KIND_ON_TINT, KIND_TINT } from '../../platform/ui/kinds'
import { useMe } from '../auth/useMe'
import { NewContext } from '../creates'
import type { FirstStep } from '../contract'
import { useEveryProject } from '../projects'
import { useRegistry } from '../registry'

/** Kept for each account and workspace in this browser: 'closed', or the kinds made so far. */
const key = (userId: string) => spaceKey(`ctws.start-here.${userId}`)

function read(userId: string): string | null {
  try {
    return localStorage.getItem(key(userId))
  } catch {
    return 'closed'
  }
}

function keep(userId: string, value: string) {
  try {
    localStorage.setItem(key(userId), value)
  } catch {
    // Not kept: it lasts for this visit.
  }
}

/**
 * The first steps of a new account, over the workbench: a row for a project, a task and a person,
 * each until one is made; a team has a meeting in place of the person. It shows only for an
 * account that had none of the three when first seen.
 */
export function StartHere() {
  const me = useMe().data
  const [kept, setKept] = useState(() => (me ? read(me.id) : 'closed'))
  if (!me || kept === 'closed') return null
  return (
    <Steps
      kept={kept === null ? null : kept.split(',').filter(Boolean)}
      onKeep={(value) => {
        keep(me.id, value)
        setKept(value)
      }}
    />
  )
}

function Steps({
  kept,
  onKeep,
}: {
  /** The kinds made before; null where this account has not been seen here yet. */
  kept: string[] | null
  onKeep: (value: string) => void
}) {
  const { firstSteps, creates } = useRegistry()
  const openNew = useContext(NewContext)
  const projects = useEveryProject()
  // The registry's list does not change while the app runs, so the hooks keep their order.
  const any = firstSteps.map((s) => s.useAny())
  const known = projects.isSuccess && any.every((a) => a !== undefined)
  const made = [
    ...new Set([
      ...(kept ?? []),
      ...(projects.data?.some((p) => !p.isInbox) ? ['project'] : []),
      ...firstSteps.filter((_, i) => any[i]).map((s) => s.kind),
    ]),
  ]
  // An account with something in it when first seen is not a new one.
  const over = kept === null ? made.length > 0 : made.length === firstSteps.length + 1
  const next = over ? 'closed' : made.join(',')
  const changed = known && next !== kept?.join(',')
  useEffect(() => {
    if (changed) onKeep(next)
  })
  if (!known || over) return null
  const rows: (Omit<FirstStep, 'useAny' | 'order' | 'kind'> & { kind: Kind })[] = [
    {
      kind: 'project',
      title: 'New project',
      words: space.team ? 'A game, a fair, a trip' : 'A job hunt, a move, a race',
    },
    ...firstSteps,
  ]
  const ROW =
    'flex w-full items-center gap-3 border-t border-line px-4 py-2 text-left hover:bg-hover'
  return (
    <section
      aria-label="Start here"
      className="shrink-0 overflow-hidden rounded-container border border-line bg-panel"
    >
      <BlockHead
        icon={null}
        tint=""
        title="Start here"
        ruled={false}
        actions={
          <button
            type="button"
            onClick={() => onKeep('closed')}
            aria-label="Close “Start here”"
            title="Close"
            className={ICON_BUTTON}
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        }
      />
      <ul>
        {rows
          .filter((r) => !made.includes(r.kind))
          .map((r) => {
            const Icon = KIND_ICON[r.kind]
            const creator = creates.find((c) => c.kind === r.kind)
            const inner = (
              <>
                <span
                  className={`grid size-6 shrink-0 place-items-center rounded-control ${KIND_TINT[r.kind]} ${KIND_ON_TINT[r.kind]}`}
                >
                  <Icon size={14} aria-hidden="true" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-ui font-medium text-ink">{r.title}</span>
                  <span className="text-meta text-muted">{r.words}</span>
                </span>
                <ForwardIcon size={16} aria-hidden="true" className="shrink-0 text-muted" />
              </>
            )
            return (
              <li key={r.kind}>
                {creator ? (
                  <button
                    type="button"
                    onClick={() => openNew(creator, { opens: false })}
                    className={ROW}
                  >
                    {inner}
                  </button>
                ) : (
                  <Link to="/projects/new" className={ROW}>
                    {inner}
                  </Link>
                )}
              </li>
            )
          })}
      </ul>
    </section>
  )
}
