/**
 * A name for one writer of a text, sent with the number of each of its saves so the server keeps
 * them in the order made. Not `randomUUID`, which a page served over plain HTTP does not have.
 */
export const newEditor = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')

/**
 * A random uuid, for a thing the page names before the server has it: a create sent twice then
 * makes one. Built here, as `newEditor` is, for a page served over plain HTTP.
 */
export function newUuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')
}
