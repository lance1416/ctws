import { CHANNEL_KINDS, type ChannelKind } from '@ctws/contracts'
import { linkLabel } from '../../../platform/ui/url'

// How a person's channels look; whether a value is valid is the contract's `channelProblem`.

const ORDER = new Map<ChannelKind, number>(CHANNEL_KINDS.map((k, i) => [k, i]))

/** Grouped by kind in `CHANNEL_KINDS` order, keeping the written order within each kind. */
export function byKind<T extends { kind: ChannelKind }>(channels: readonly T[]): T[] {
  return [...channels].sort((a, b) => ORDER.get(a.kind)! - ORDER.get(b.kind)!)
}

/**
 * The text a row shows. Phone grouping is passed in because its rules load separately; without it
 * a number shows as stored.
 */
export function channelLabel(
  kind: ChannelKind,
  value: string,
  showPhone?: (v: string) => string,
): string {
  if (kind === 'url') return linkLabel(value)
  if (kind === 'phone' && showPhone) return showPhone(value)
  return value
}

/** `url` is called Link on screen: a person says link, not URL. */
export const KIND_LABEL: Record<ChannelKind, string> = {
  email: 'Email',
  phone: 'Phone',
  url: 'Link',
}

/** What a row's value is called over its box. */
export const VALUE_LABEL: Record<ChannelKind, string> = {
  email: 'Email',
  phone: 'Phone number',
  url: 'Address',
}

export const KIND_CHOICES = CHANNEL_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))

/** The link that opens a channel: `mailto:`, `tel:` or the web address. */
export function channelHref(kind: ChannelKind, value: string): string {
  // After a `?` a letter is written for its sender: to whom a copy goes, and what it says.
  if (kind === 'email') return `mailto:${value.replace(/[%?&#]/g, encodeURIComponent)}`
  // Spaces and dashes are how a person writes a number and not how a dialler takes one.
  if (kind === 'phone') return `tel:${value.replace(/[\s-]/g, '')}`
  return /^https?:\/\//i.test(value) ? value : `https://${value}`
}

/** Labels that say where, and not by what: "Work" is an email or a phone. */
const WHERE = new Set(['work', 'home', 'personal', 'private', 'office', 'other'])

/** What a way to reach someone is called beside it: "Work email", "Mobile", "Link". */
export function channelName(kind: ChannelKind, label: string | null | undefined): string {
  if (!label) return KIND_LABEL[kind]
  return kind !== 'url' && WHERE.has(label.toLowerCase())
    ? `${label} ${KIND_LABEL[kind].toLowerCase()}`
    : label
}
