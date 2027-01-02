import { expect, it } from 'vitest'
import { decoded } from './url'

it('reads an address’s part with its signs decoded, but for those that turn the writing round', () => {
  expect(decoded('letter%20%E4%BF%A1.pdf')).toBe('letter 信.pdf')
  expect(decoded('letter%E2%80%AEfdp.exe')).toBe('letter%E2%80%AEfdp.exe')
})
