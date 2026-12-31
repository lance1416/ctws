import { Readable, type Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import { createGunzip, createGzip } from 'node:zlib'
import { Decrypter, Encrypter } from 'age-encryption'
import { extract, pack } from 'tar-stream'
import { z } from 'zod'
import { DumpError } from './errors'

/**
 * A dump is a gzipped tar, encrypted with a passphrase in the age format (age-encryption.org), so
 * `age -d ctws.age | tar xz` opens one without CTWS. In it, in this order:
 *
 *   manifest.json      what it is, and what it was made by
 *   database/000001…   the database as SQL, cut in parts: a tar entry's size is said before its bytes
 *   files/<key>        each stored file, under its key in the store
 *
 * It is written and read as one stream. Nothing of it is ever on disk unencrypted.
 */
const manifestSchema = z.object({
  format: z.literal(1),
  createdAt: z.iso.datetime(),
  version: z.string(),
  commit: z.string().nullable(),
  /** The last migration the database had, by the time drizzle files it under. */
  migration: z.number().int(),
  files: z.number().int().nonnegative(),
})
export type Manifest = z.infer<typeof manifestSchema>

const MANIFEST = 'manifest.json'
const DATABASE = 'database/'
const FILES = 'files/'
const CONTENT_TYPE = 'CTWS.contentType'
const PART_BYTES = 4 * 1024 * 1024

/** What goes into an archive, called in this order. */
type ArchiveWriter = {
  manifest(manifest: Manifest): Promise<void>
  database(sql: AsyncIterable<Buffer>): Promise<void>
  file(key: string, body: Buffer, contentType: string): Promise<void>
}

/**
 * Writes an archive to `out`. When `fill` fails, `out` is cut off before the end that age marks,
 * so what was written can never pass for a whole dump.
 */
export async function writeArchive(
  out: Writable,
  passphrase: string,
  fill: (archive: ArchiveWriter) => Promise<void>,
): Promise<void> {
  const tar = pack()
  const gzip = createGzip()
  const age = new Encrypter()
  age.setPassphrase(passphrase)
  const sealed = Readable.fromWeb(
    (await age.encrypt(
      Readable.toWeb(gzip) as globalThis.ReadableStream<Uint8Array>,
    )) as ReadableStream,
  )

  const entry = (name: string, body: Buffer, pax?: Record<string, string>) =>
    new Promise<void>((resolve, reject) => {
      const sink = tar.entry(
        { name, size: body.length, mode: 0o600, ...(pax ? { pax } : {}) },
        (e) => (e ? reject(e) : resolve()),
      )
      sink.end(body)
    })

  const filled = (async () => {
    try {
      await fill({
        manifest: (m) => entry(MANIFEST, Buffer.from(JSON.stringify(m, null, 2))),
        async database(sql) {
          let n = 0
          const write = (parts: Buffer[]) =>
            entry(`${DATABASE}${String(++n).padStart(6, '0')}`, Buffer.concat(parts))
          let parts: Buffer[] = []
          let size = 0
          for await (const chunk of sql) {
            parts.push(chunk)
            size += chunk.length
            if (size < PART_BYTES) continue
            await write(parts)
            parts = []
            size = 0
          }
          if (size > 0) await write(parts)
        },
        file: (key, body, contentType) =>
          entry(`${FILES}${key}`, body, { [CONTENT_TYPE]: contentType }),
      })
      tar.finalize()
    } catch (error) {
      tar.destroy(error instanceof Error ? error : new Error(String(error)))
      throw error
    }
  })()
  // The first to fail is the reason; the others fail after it, and because of it.
  await Promise.all([
    filled,
    pipeline(tar, gzip),
    pipeline(sealed, out).catch((error: Error) => {
      // Nowhere to write to: stop `fill` as well, which would wait for room for ever.
      tar.destroy(error)
      throw error
    }),
  ])
}

export type ArchivePart =
  | { kind: 'database'; body: Readable }
  | { kind: 'file'; key: string; contentType: string; body: Readable }

const damaged = () => new DumpError('The file is damaged or incomplete.')

/**
 * Opens an archive: its manifest at once, then the rest in order. Every byte is authenticated
 * before it is handed over, but that the file is whole is known only when `parts` ends: until then
 * nothing done with them may be final.
 */
export async function openArchive(
  input: Readable,
  passphrase: string,
): Promise<{ manifest: Manifest; parts: AsyncIterable<ArchivePart> }> {
  const age = new Decrypter()
  age.addPassphrase(passphrase)
  let plain: Readable
  try {
    plain = Readable.fromWeb(
      (await age.decrypt(
        Readable.toWeb(input) as globalThis.ReadableStream<Uint8Array>,
      )) as ReadableStream,
    )
  } catch (error) {
    // age's own words for a passphrase that opens nothing.
    const wrong = error instanceof Error && error.message.startsWith('no identity matched')
    throw new DumpError(
      wrong
        ? 'The passphrase does not open this file.'
        : 'This is not a CTWS dump, or it is damaged.',
    )
  }
  const tar = extract()
  const read = pipeline(plain, createGunzip(), tar)
  read.catch(() => undefined)
  const entries = tar[Symbol.asyncIterator]()
  const next = async () => {
    try {
      const got = await entries.next()
      if (got.done) await read
      return got
    } catch {
      throw damaged()
    }
  }

  const first = await next()
  if (first.done || first.value.header.name !== MANIFEST) throw damaged()
  const text = (await bytesOf(first.value as unknown as Readable)).toString()
  const manifest = manifestSchema.safeParse(JSON.parse(text))
  if (!manifest.success) {
    throw new DumpError('This dump was made by a newer CTWS. Restore it with that version.')
  }

  return {
    manifest: manifest.data,
    parts: {
      async *[Symbol.asyncIterator]() {
        for (let got = await next(); !got.done; got = await next()) {
          const { name } = got.value.header
          const pax = new Map<string, string>(Object.entries(got.value.header.pax ?? {}))
          const body = got.value as unknown as Readable
          if (name.startsWith(DATABASE)) yield { kind: 'database', body }
          else if (name.startsWith(FILES)) {
            const contentType = pax.get(CONTENT_TYPE) ?? 'application/octet-stream'
            yield { kind: 'file', key: name.slice(FILES.length), contentType, body }
          } else throw damaged()
        }
      },
    },
  }
}

/** All of a part's bytes. */
export async function bytesOf(body: Readable): Promise<Buffer> {
  const chunks: Buffer[] = []
  try {
    for await (const chunk of body) chunks.push(chunk as Buffer)
  } catch {
    throw damaged()
  }
  return Buffer.concat(chunks)
}
