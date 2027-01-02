/** Each says that it is some of those after it, too: the first that fits is the one. */
const BROWSERS: readonly [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\//, 'Edge'],
  [/\b(?:OPR|OPiOS|OPT)\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\b(?:Firefox|FxiOS)\//, 'Firefox'],
  [/\b(?:Headless)?(?:Chrome|CriOS)\//, 'Chrome'],
  [/\bVersion\/[\s\S]*\bSafari\//, 'Safari'],
]
const SYSTEMS: readonly [RegExp, string][] = [
  [/\biPhone\b/, 'iPhone'],
  [/\biPad\b/, 'iPad'],
  [/\bAndroid\b/, 'Android'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bWindows\b/, 'Windows'],
  [/\bMacintosh\b/, 'Mac'],
  [/\bLinux\b/, 'Linux'],
]

/** A browser names itself in far less; whoever sends more is not read further. */
const READ = 512

/**
 * The browser of a `user-agent` header, as "Firefox on Windows", or what is known of it. Only
 * words of the lists above come out, however long the header is and whatever somebody wrote in it.
 */
export function browserOf(header: string | undefined): string | null {
  const said = header?.slice(0, READ) ?? ''
  const first = (of: typeof BROWSERS) => of.find(([pattern]) => pattern.test(said))?.[1]
  return [first(BROWSERS), first(SYSTEMS)].filter(Boolean).join(' on ') || null
}
