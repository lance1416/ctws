import { describe, expect, it } from 'vitest'
import {
  allCountries,
  callingCode,
  countriesUsed,
  countryOfZone,
  formatPhone,
  phoneProblem,
  regionFromLocale,
  retype,
  startCountry,
  toE164,
  withCode,
} from './phoneNumbers'

/** What the box holds after each key, from empty. */
const typed = (text: string, country: string) =>
  [...text].reduce((was, key) => retype(was.value, was.value + key, was.country), {
    country,
    value: '',
  })

describe('a number typed in its country’s box', () => {
  it('is laid out as that country writes it', () => {
    expect(typed('07700900123', 'GB')).toEqual({ country: 'GB', value: '07700 900123' })
    expect(typed('13900001234', 'CN')).toEqual({ country: 'CN', value: '139 0000 1234' })
  })

  it('moves the country when it starts with a code, typed or pasted', () => {
    expect(typed('+447700900123', 'US')).toEqual({ country: 'GB', value: '7700900123' })
    expect(retype('', '+44 (0)20 7946 0958', 'CN')).toEqual({
      country: 'GB',
      value: '020 7946 0958',
    })
    expect(retype('', '+4', 'CN')).toEqual({ country: 'CN', value: '+4' })
  })

  it('lets a deleted space stay deleted instead of putting it straight back', () => {
    expect(retype('139 0000 1234', '1390000 1234', 'CN').value).toBe('1390000 1234')
  })

  it('leaves what is no number as written', () => {
    expect(retype('分机 801', '分机 8012', 'CN').value).toBe('分机 8012')
  })
})

describe('toE164', () => {
  it('takes the first 0 or leaves it out', () => {
    expect(toE164('07700 900123', 'GB')).toBe('+447700900123')
    expect(toE164('7700 900123', 'GB')).toBe('+447700900123')
    expect(toE164('139 0000 1234', 'CN')).toBe('+8613900001234')
    expect(toE164('(730) 197-4443', 'US')).toBe('+17301974443')
  })

  it('keeps what it cannot read as written', () => {
    expect(toE164('分机 8012', 'CN')).toBe('分机 8012')
  })
})

describe('withCode', () => {
  it('reads a stored number into its country and the rest, and back again', () => {
    for (const [stored, country, value] of [
      ['+447700900123', 'GB', '07700 900123'],
      ['+17301974443', 'US', '(730) 197-4443'],
      ['+33142685300', 'FR', '01 42 68 53 00'],
      ['+8613800000000', 'CN', '138 0000 0000'],
    ] as const) {
      expect(withCode(stored)).toEqual({ country, value })
      expect(toE164(value, country)).toBe(stored)
    }
  })

  it('has nothing to say without a code', () => {
    expect(withCode('07700 900123')).toBeNull()
    expect(withCode('分机 8012')).toBeNull()
  })
})

describe('the country a new number starts in', () => {
  const used = countriesUsed(['+8613800000000', '+447700900123', '+442079460958', '分机 8012'])

  it('is the one most used, then the account’s, then the browser’s', () => {
    expect(used).toEqual(['GB', 'CN'])
    expect(startCountry(used, 'Asia/Tokyo', ['en-US'])).toBe('GB')
    expect(startCountry([], 'Asia/Tokyo', ['en-US'])).toBe('JP')
    expect(startCountry([], 'UTC', ['zh', 'en-US'])).toBe('US')
    expect(startCountry([], 'UTC', ['zh'])).toBeUndefined()
  })

  it('reads a zone by its old name and its new one', () => {
    expect(countryOfZone('Asia/Kolkata')).toBe('IN')
    expect(countryOfZone('Asia/Calcutta')).toBe('IN')
  })

  it('takes the region from a language tag, and does not guess one', () => {
    expect(regionFromLocale('en-GB')).toBe('GB')
    expect(regionFromLocale('zh')).toBeUndefined()
  })
})

it('lists every country by name, with its code', () => {
  const all = allCountries()
  expect(all.slice(0, 2)).toEqual(['AF', 'AX'])
  expect(all.length).toBeGreaterThan(200)
  expect(callingCode('GB')).toBe('+44')
})

describe('phoneProblem', () => {
  it('says too short or too long, and for which country', () => {
    expect(phoneProblem('07700 900', 'GB')).toBe('Too short for a number in the United Kingdom.')
    expect(phoneProblem('1', 'GB')).toBe('Too short for a number in the United Kingdom.')
    expect(phoneProblem('07700 9001234', 'GB')).toBe('Too long for a number in the United Kingdom.')
    expect(phoneProblem('139 00', 'CN')).toBe('Too short for a number in China.')
  })

  it('has nothing against a whole number, a short one the country has among them', () => {
    expect(phoneProblem('07700 900123', 'GB')).toBeNull()
    expect(phoneProblem('7700900123', 'GB')).toBeNull()
    expect(phoneProblem('0800 1111', 'GB')).toBeNull()
    expect(phoneProblem('(730) 197-4443', 'US')).toBeNull()
  })

  it('says what a number is written with', () => {
    expect(phoneProblem('07700900123+44', 'GB')).toMatch(/^Use only digits/)
    expect(phoneProblem('分机 8012', 'CN')).toMatch(/^Use only digits/)
  })
})

describe('formatPhone', () => {
  it('lays out a stored number in readable international form', () => {
    expect(formatPhone('+8613800000000')).toBe('+86 138 0000 0000')
    expect(formatPhone('+17301974443')).toBe('+1 730 197 4443')
    expect(formatPhone('02079460958', 'GB')).toBe('020 7946 0958')
  })

  it('shows what it cannot lay out as stored, so old data does not vanish', () => {
    expect(formatPhone('分机 8012')).toBe('分机 8012')
    expect(formatPhone('')).toBe('')
  })
})
