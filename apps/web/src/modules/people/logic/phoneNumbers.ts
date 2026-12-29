import {
  AsYouType,
  getCountries,
  getCountryCallingCode,
  isSupportedCountry,
  Metadata,
  parsePhoneNumberFromString,
  validatePhoneNumberLength,
  type CountryCode,
} from 'libphonenumber-js/min'

const TYPEABLE = /^\+?[\d\s()-]+$/
const digitsIn = (v: string) => (v.match(/\d/g) ?? []).length
const known = (country: string | undefined): country is CountryCode =>
  country !== undefined && isSupportedCountry(country)

/** A calling code several countries share is read as the first here: +1 as the United States. */
const FIRST_OF: Record<string, CountryCode> = {
  1: 'US',
  7: 'RU',
  39: 'IT',
  44: 'GB',
  47: 'NO',
  61: 'AU',
  212: 'MA',
  262: 'RE',
  358: 'FI',
  590: 'GP',
  599: 'CW',
}
const countryOf = (code: string): CountryCode | undefined =>
  FIRST_OF[code] ?? getCountries().find((c) => getCountryCallingCode(c) === code)

/** The region in a locale tag; none for a bare `zh`, since a guess would be wrong half the time. */
export function regionFromLocale(locale: string): string | undefined {
  const region = /^[a-z]{2,3}[-_]([A-Za-z]{2})\b/.exec(locale)?.[1]
  return region?.toUpperCase()
}

/** The browser's own region, from its languages. */
export function currentRegion(): string | undefined {
  if (typeof navigator === 'undefined') return undefined
  return browserLocales().map(regionFromLocale).find(known)
}

export const browserLocales = (): readonly string[] => [navigator.language, ...navigator.languages]

/** A zone's own name for itself, so an old one (Asia/Calcutta) and a new one compare. */
const settledZone = (zone: string) => {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone
  } catch {
    return zone
  }
}

/** The country a time zone is in; none for UTC, or where the browser cannot say. */
export function countryOfZone(zone: string): string | undefined {
  const asked = settledZone(zone)
  return getCountries().find((country) => {
    try {
      const region: Intl.Locale & { getTimeZones?: () => string[] | undefined } = new Intl.Locale(
        'und',
        { region: country },
      )
      return region.getTimeZones?.()?.some((z) => settledZone(z) === asked) ?? false
    } catch {
      return false
    }
  })
}

/** The countries of these stored numbers, the most used first. */
export function countriesUsed(numbers: readonly string[]): string[] {
  const times = new Map<string, number>()
  for (const n of numbers) {
    const country = n.trim().startsWith('+') ? withCode(n)?.country : undefined
    if (country) times.set(country, (times.get(country) ?? 0) + 1)
  }
  return [...times].sort((a, b) => b[1] - a[1]).map(([country]) => country)
}

/** The country a new number starts in: the most used, else the account's, else the browser's. */
export function startCountry(
  used: readonly string[],
  zone: string,
  locales: readonly string[],
): string | undefined {
  return [used[0], countryOfZone(zone), ...locales.map(regionFromLocale)].find(known)
}

const names = new Intl.DisplayNames('en', { type: 'region' })
export const countryName = (country: string): string => names.of(country) ?? country
/** `+44`. */
export const callingCode = (country: string): string =>
  known(country) ? `+${getCountryCallingCode(country)}` : ''

/** Every country with numbers of its own, by name. */
export const allCountries = (): string[] =>
  [...getCountries()].sort((a, b) => countryName(a).localeCompare(countryName(b), 'en'))

/**
 * A number written with its country's code, as the form's two boxes hold it: the country, and the
 * rest as that country writes it. Null until the code can be told ("+4").
 */
export function withCode(value: string): { country: string; value: string } | null {
  const raw = value.trim()
  if (!raw.startsWith('+') || !TYPEABLE.test(raw)) return null
  const typed = new AsYouType()
  typed.input(raw)
  const code = typed.getCallingCode()
  if (!code) return null
  const number = parsePhoneNumberFromString(raw)
  const country = number?.country ?? typed.getCountry() ?? countryOf(code)
  return country ? { country, value: number?.formatNational() ?? '' } : null
}

/** A number as typed in its country's box, as E.164; what cannot be read is kept as written. */
export function toE164(value: string, country: string): string {
  const raw = value.trim()
  if (!TYPEABLE.test(raw) || !known(country)) return raw
  return parsePhoneNumberFromString(raw, country)?.number ?? raw
}

/**
 * Lays out a number as it is typed, grouped the way its country writes it. Anything it cannot make
 * sense of (an extension, letters) is left as written.
 */
export function formatPhone(value: string, country?: string): string {
  const raw = value.trim()
  if (!TYPEABLE.test(raw)) return raw
  const typed = new AsYouType(raw.startsWith('+') || !known(country) ? undefined : country)
  return typed.input(raw) || raw
}

/**
 * The boxes after a keystroke or a paste. A number with a country's code in front moves the country.
 * A deleted separator is let stand: reformatting would put the space straight back, and the key
 * would look broken.
 */
export function retype(
  previous: string,
  next: string,
  country: string,
): { country: string; value: string } {
  const coded = withCode(next)
  if (coded) return coded
  if (next.trim().startsWith('+')) return { country, value: next }
  if (next.length < previous.length && digitsIn(next) === digitsIn(previous))
    return { country, value: next }
  return { country, value: formatPhone(next, country) }
}

/** Whether the country has a number of these digits, by the pattern of all of its numbers. */
function patternOf(country: CountryCode): RegExp {
  const numbers = new Metadata()
  numbers.selectNumberingPlan(country)
  // Its types leave this one out.
  const plan = numbers.numberingPlan as unknown as { nationalNumberPattern: () => string }
  return new RegExp(`^(?:${plan.nationalNumberPattern()})$`)
}

/** "the United Kingdom", "China": a country inside a sentence. */
const inSentence = (country: string) => {
  const name = countryName(country)
  return /^(United|Netherlands|Philippines|Bahamas|Gambia|Maldives|Comoros|Seychelles|Dominican)|Islands$|Republic$/.test(
    name,
  )
    ? `the ${name}`
    : name
}

/** What is wrong with a number in its country's box, in a sentence; null when nothing is. */
export function phoneProblem(value: string, country: string): string | null {
  const raw = value.trim()
  if (!TYPEABLE.test(raw)) return 'Use only digits, spaces, dashes and brackets.'
  if (!known(country)) return null
  const length = validatePhoneNumberLength(raw, country)
  if (length === 'TOO_LONG') return `Too long for a number in ${inSentence(country)}.`
  const digits = parsePhoneNumberFromString(raw, country)?.nationalNumber ?? ''
  const has = patternOf(country)
  // A length that only other numbers have (0800 1111) is too short where these digits go on.
  const goesOn = () => [1, 2, 3, 4, 5, 6, 7].some((n) => has.test(digits + '0'.repeat(n)))
  const short = length !== undefined || (!has.test(digits) && goesOn())
  return short ? `Too short for a number in ${inSentence(country)}.` : null
}
