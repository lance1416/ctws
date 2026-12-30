import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Block } from '../../platform/ui/Block'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { AddressIcon, ExpandIcon, KIND_ICON } from '../../platform/ui/icons'
import { KIND_ON_TINT, KIND_TEXT, KIND_TINT } from '../../platform/ui/kinds'
import { useUndo } from '../../platform/ui/undo'
import { EntryTitle, plainWords } from '../timeline'
import { letPlaceBe, linkPlace, unlinkedKeys, unlinkedQuery, unlinkPlace } from './api'
import type { Named, Place } from './api'

const keyOf = (p: Place) => `${p.source.type}:${p.source.id}:${p.start}:${p.excerpt}`

/** The places that name `of` in words alone: each made a mention, or let be. Gone when none. */
export function MentionedWithoutAt({ of }: { of: Named }) {
  const [all, setAll] = useState(false)
  const places = useQuery(unlinkedQuery(of, all))
  const items = places.data?.items ?? []
  const more = (places.data?.total ?? 0) - items.length
  if (items.length === 0) return null
  return (
    <Block
      badge={{ icon: AddressIcon, tint: `${KIND_TINT[of.type]} ${KIND_ON_TINT[of.type]}` }}
      title="Mentioned without @"
      count={places.data?.total}
    >
      <ul>
        {items.map((p) => (
          <PlaceRow key={keyOf(p)} of={of} place={p} />
        ))}
      </ul>
      {more > 0 && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="flex h-9 items-center gap-2 border-t border-line px-3 text-meta font-medium text-muted hover:bg-hover hover:text-ink max-lg:h-11"
        >
          <ExpandIcon size={12} aria-hidden="true" />
          {more} more
        </button>
      )}
    </Block>
  )
}

function PlaceRow({ of, place: p }: { of: Named; place: Place }) {
  const say = useUndo()
  const back = useMutation({
    mutationFn: () => unlinkPlace(of, p),
    meta: { changes: [p.source.type], awaits: [unlinkedKeys.all], ownsError: true },
  })
  const link = useMutation({
    mutationFn: () => linkPlace(of, p),
    meta: { changes: [p.source.type], awaits: [unlinkedKeys.all] },
    onSuccess: () =>
      say.offer({ said: `Mentioned in ${p.source.title}`, undo: () => back.mutateAsync() }),
  })
  const letBe = useMutation({
    mutationFn: () => letPlaceBe(of, p),
    meta: { changes: [], awaits: [unlinkedKeys.all] },
  })
  const busy = link.isPending || letBe.isPending
  const Icon = KIND_ICON[p.source.type]
  const name = p.excerpt.slice(p.start, p.end)
  return (
    <li
      data-unlinked={p.source.id}
      className="relative flex flex-col gap-1.5 border-b border-line px-3 py-2.5 last:border-b-0 hover:bg-hover"
    >
      <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted">
        <Icon size={12} aria-hidden="true" className={`shrink-0 ${KIND_TEXT[p.source.type]}`} />
        <EntryTitle type={p.source.type} id={p.source.id}>
          {p.source.title}
        </EntryTitle>
      </span>
      <p className="text-ui wrap-anywhere text-ink max-lg:text-prose">
        {plainWords(p.excerpt.slice(0, p.start).replace(LINE_MARK, ''))}
        <mark
          className={`rounded-small px-0.5 underline decoration-[1.5px] underline-offset-[3px] ${KIND_TINT[of.type]} ${KIND_ON_TINT[of.type]}`}
        >
          {name}
        </mark>
        {plainWords(p.excerpt.slice(p.end))}
      </p>
      <span className="relative flex justify-end gap-2">
        <button type="button" disabled={busy} onClick={() => letBe.mutate()} className={SMALL}>
          Not this one
        </button>
        <button type="button" disabled={busy} onClick={() => link.mutate()} className={SMALL}>
          <AddressIcon size={12} aria-hidden="true" className="max-lg:hidden" />
          Mention
        </button>
      </span>
    </li>
  )
}

/** What makes a line a heading, a quote or an item, where the sentence starts with it. */
const LINE_MARK = /^(?:#{1,6}\s+|>\s*|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)+/

const SMALL = `${BUTTON.small} max-lg:h-9`
