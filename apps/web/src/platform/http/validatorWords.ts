/** Where a validator's sentence starts, as Fastify joins them: "body/title Too big…, body/url …". */
const PLACE = /^(?:body|querystring|params|headers)(?:\/\S*)?\s+/
const NEXT = /, (?=(?:body|querystring|params|headers)[/ ])/

/** What a refused form says when the validator's words are about the program, not the form. */
const NOT_READ = 'Something typed here can’t be saved. Check it and try again.'

/**
 * A request the server's validator refused, as a person would say it: the first thing wrong, with
 * no path and no type. Anything else is a sentence already, and stays as it is.
 */
export function validatorWords(said: string): string {
  if (!PLACE.test(said)) return said
  const all = said.split(NEXT).map((s) => s.replace(PLACE, ''))
  for (const s of all) {
    const words = /^Too big: expected string to have <=(\d+) characters$/.exec(s)
    if (words) return `Too long: ${Number(words[1]).toLocaleString('en')} characters at most.`
    const items = /^Too big: expected array to have <=(\d+) items$/.exec(s)
    if (items) return `Too many: ${items[1]} at most.`
    if (/^Invalid URL$|http\(s\)/i.test(s)) return 'Use a web address, like github.com/acme.'
    if (/^Invalid email/i.test(s)) return 'That doesn’t look like an email address.'
  }
  // The contract's own rules are written for people; the validator's own start "Invalid", "Too".
  const rule = all[0]!
  if (/^(?:Invalid|Too|Unrecognized|expected)\b|[<>=`]/i.test(rule)) return NOT_READ
  return `${rule[0]!.toUpperCase()}${rule.slice(1).replace(/\.$/, '')}.`
}
