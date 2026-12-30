import { describe, expect, it } from 'vitest'
import { foldMessages, titleOf } from './threads'

describe('a thread’s title', () => {
  it('is its own, else what it was and who with', () => {
    const acme = { type: 'organisation', id: 'o', name: 'Acme Studio', role: null } as const
    expect(titleOf({ title: 'Onsite dates', titleChannel: 'email' }, acme)).toBe('Onsite dates')
    expect(titleOf({ title: null, titleChannel: 'message' }, acme)).toBe(
      'Messages with Acme Studio',
    )
    expect(titleOf({ title: null, titleChannel: 'email' }, null)).toBe('Email')
  })
})

describe('a thread’s messages, read top to bottom', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `m${i + 1}`)

  it('open the first and the latest; one or two between are a line each', () => {
    expect(foldMessages(ids(1))).toEqual([{ open: 'm1' }])
    expect(foldMessages(ids(2))).toEqual([{ open: 'm1' }, { open: 'm2' }])
    expect(foldMessages(ids(5))).toEqual([
      { open: 'm1' },
      { line: 'm2' },
      { line: 'm3' },
      { line: 'm4' },
      { open: 'm5' },
    ])
  })

  it('fold more than three between into one, but the last two of them', () => {
    expect(foldMessages(ids(9))).toEqual([
      { open: 'm1' },
      { more: ['m2', 'm3', 'm4', 'm5', 'm6'] },
      { line: 'm7' },
      { line: 'm8' },
      { open: 'm9' },
    ])
  })

  it('open one asked for, and fold around it', () => {
    expect(foldMessages(ids(9), new Set(['m4']))).toEqual([
      { open: 'm1' },
      { line: 'm2' },
      { line: 'm3' },
      { open: 'm4' },
      { more: ['m5', 'm6'] },
      { line: 'm7' },
      { line: 'm8' },
      { open: 'm9' },
    ])
  })
})
