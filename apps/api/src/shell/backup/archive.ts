import { Readable, type Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import { createGunzip, createGzip } from 'node:zlib'
import { Decrypter, Encrypter } from 'age-encryption'
import { extract, pack } from 'tar-stream'
import { z } from 'zod'
import { isFileKey } from '../files/keys'
import { DumpError } from './errors'
import { factsSchema, shown } from './facts'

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
  version: shown,
  commit: shown.nullable(),
  /** The last migration the database had, by the time drizzle files it under. */
  migration: z.number().int(),
  files: z.number().int().nonnegative(),
  /**
   * The instance it was made of. Released versions read this: a change that they could not read
   * takes the next `format`.
   */
  instance: factsSchema,
})
export type Manifest = z.infer<typeof manifestSchema>

const MANIFEST = 'manifest.json'
const DATABASE = 'database/'
const FILES = 'files/'
const PART_BYTES = 4 * 1024 * 1024

/**
 * The most an entry may hold. Each is in memory whole, and a small file can unpack to anything,
 * so a bigger one is refused before it is read.
 */
const MOST = {
  manifest: 64 * 1024,
  // A part ends with the piece of pg_dump's output that filled it.
  database: 2 * PART_BYTES,
  file: 32 * 1024 * 1024,
}

/** What goes into an archive, called in this order. */
type ArchiveWriter = {
  manifest(manifest: Manifest): Promise<void>
  database(sql: AsyncIterable<Buffer>): Promise<void>
  file(key: string, body: Buffer): Promise<void>
}

/**
 * Writes an archive to `out`. When `fill` fails, `out` is cut off before the end that age marks,
 * so what was written can never pass for a whole dump. When the archive cannot go on, `stopped`
 * tells `fill` to stop what it has running.
 */
export async function writeArchive(
  out: Writable,
  passphrase: string,
  fill: (archive: ArchiveWriter, stopped: AbortSignal) => Promise<void>,
): Promise<void> {
  const stopped = new AbortController()
  // Why `out` could not be written to, when that is what went wrong first.
  let unwritten: Error | undefined
  let isFillFailed = false
  out.once('error', (error) => {
    if (!isFillFailed) unwritten = error
  })
  const tar = pack()
  const gzip = createGzip()
  const age = new Encrypter()
  age.setPassphrase(passphrase)
  const sealed = Readable.fromWeb(
    (await age.encrypt(
      Readable.toWeb(gzip) as globalThis.ReadableStream<Uint8Array>,
    )) as ReadableStream,
  )

  const entry = (name: string, body: Buffer) =>
    new Promise<void>((resolve, reject) => {
      const sink = tar.entry({ name, size: body.length, mode: 0o600 }, (e) =>
        e ? reject(e) : resolve(),
      )
      // Given up with the tar while it waits to be taken, the entry says why as well, and an error
      // nobody listens for ends the process. The callback has it already.
      sink.on('error', () => undefined)
      sink.end(body)
    })

  const filled = (async () => {
    try {
      const archive: ArchiveWriter = {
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
        async file(key, body) {
          // What a restore would refuse must not get into a dump that looks good.
          if (!isFileKey(key) || body.length > MOST.file) {
            throw new DumpError(`The stored file ${key} cannot be put in a dump.`)
          }
          await entry(`${FILES}${key}`, body)
        },
      }
      await fill(archive, stopped.signal)
      tar.finalize()
    } catch (error) {
      isFillFailed = true
      tar.destroy(error instanceof Error ? error : new Error(String(error)))
      throw error
    }
  })()
  // The first to fail is the reason; the others fail after it, and because of it.
  try {
    await Promise.all([
      filled,
      pipeline(tar, gzip),
      pipeline(sealed, out).catch((error: Error) => {
        // Nowhere to write to: stop `fill` as well, which would wait for room for ever.
        tar.destroy(error)
        throw error
      }),
    ])
  } catch (error) {
    stopped.abort()
    if (!unwritten) throw error
    throw new DumpError(`The dump could not be written: ${unwritten.message}`, { cause: unwritten })
  }
}

export type ArchivePart =
  { kind: 'database'; body: Buffer } | { kind: 'file'; key: string; body: Buffer }

const damaged = () =>
  new DumpError(
    'The file is damaged or incomplete. Copy it again from where it was made, or use another dump.',
  )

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
        : 'This is not a file that the dump command made, or it is damaged. Use another one. ' +
            'A .dump file goes back another way: DEPLOY.md section 5.',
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
  const manifest = manifestSchema.safeParse(jsonOf(await bytesOf(first.value, MOST.manifest)))
  if (!manifest.success) {
    throw new DumpError('This dump was made by a newer CTWS. Restore it with that version.')
  }

  return {
    manifest: manifest.data,
    parts: {
      async *[Symbol.asyncIterator]() {
        for (let got = await next(); !got.done; got = await next()) {
          const { name } = got.value.header
          const key = name.slice(FILES.length)
          if (name.startsWith(DATABASE)) {
            yield { kind: 'database', body: await bytesOf(got.value, MOST.database) }
          } else if (name.startsWith(FILES) && isFileKey(key)) {
            yield { kind: 'file', key, body: await bytesOf(got.value, MOST.file) }
          } else throw damaged()
        }
      },
    },
  }
}

/** A tar entry being read. */
type Entry = AsyncIterable<unknown> & { header: { size?: number | undefined } }

/** All of an entry, unless it says it is bigger than it may be. */
async function bytesOf(entry: Entry, most: number): Promise<Buffer> {
  if ((entry.header.size ?? 0) > most) throw damaged()
  const chunks: Buffer[] = []
  try {
    for await (const chunk of entry) chunks.push(chunk as Buffer)
  } catch {
    throw damaged()
  }
  return Buffer.concat(chunks)
}

function jsonOf(text: Buffer): unknown {
  try {
    return JSON.parse(text.toString())
  } catch {
    throw damaged()
  }
}
