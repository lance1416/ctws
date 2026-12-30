import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DUE_CHIP, DUE_TEXT, DUE_VALUE, dueTone } from './dueTone'

const TODAY = '2026-10-22'
const SRC = join(import.meta.dirname, '../..')

describe('the colour of a due day', () => {
  it('is red once late, amber today and tomorrow, grey later', () => {
    expect(dueTone('2025-12-31', TODAY)).toBe('late')
    expect(dueTone('2026-10-21', TODAY)).toBe('late')
    expect(dueTone('2026-10-22', TODAY)).toBe('soon')
    expect(dueTone('2026-10-23', TODAY)).toBe('soon')
    expect(dueTone('2026-10-24', TODAY)).toBe('quiet')
    expect(dueTone('2027-01-08', TODAY)).toBe('quiet')
    expect(dueTone('2027-01-01', '2026-12-31')).toBe('soon')
  })

  it('is grey for what is over, however long ago', () => {
    expect(dueTone('2026-10-01', TODAY, true)).toBe('quiet')
    expect(dueTone(TODAY, TODAY, true)).toBe('quiet')
  })

  it('has each colour in light and in dark', () => {
    const css = readFileSync(join(SRC, 'styles/styles.css'), 'utf8')
    for (const look of [
      ...Object.values(DUE_CHIP),
      ...Object.values(DUE_TEXT),
      ...Object.values(DUE_VALUE),
    ])
      for (const name of look.split(' ').map((c) => c.replace(/^(bg|text)-/, '')))
        expect(css, name).toMatch(new RegExp(`--(color-)?${name}:\\s*light-dark\\(`))
  })

  it('is written down once', () => {
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) =>
      /(?<!\.test)\.tsx?$/.test(f),
    )
    expect(files.length).toBeGreaterThan(100)
    // A table or a choice of its own that has both the red and the amber chip.
    const own = files.filter((f) => {
      const text = readFileSync(join(SRC, f), 'utf8')
      return /\blate\b[^\n]*bg-stop-bg/.test(text) && /\b(soon|today)\b[^\n]*bg-warn-bg/.test(text)
    })
    expect(own).toEqual(['platform/time/dueTone.ts'])
  })
})
