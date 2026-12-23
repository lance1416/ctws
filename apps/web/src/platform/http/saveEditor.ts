/**
 * A name for one writer of a text, sent with the number of each of its saves so the server keeps
 * them in the order made. Not `randomUUID`, which a page served over plain HTTP does not have.
 */
export const newEditor = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
