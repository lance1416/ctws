import { randomBytes } from 'node:crypto'

/**
 * The SQL of a dump as psql is given it. psql runs what it reads, so what comes from the file is
 * hemmed in: after `\restrict` psql takes no command of its own (`\!`, `\q`, `\copy`) until it is
 * told a key the file cannot know, and the transaction commits only for `finish`.
 *
 * It is not a sandbox. The file's SQL runs with all the rights of this database's user.
 */
export function restoreScript() {
  const key = randomBytes(24).toString('hex')
  const token = randomBytes(24).toString('hex')

  const start = `\\restrict ${key}
begin;
set local client_min_messages = warning;
set local lock_timeout = '10s';
create temp table ctws_restore as select pg_current_xact_id() as xact;
create function pg_temp.ctws_restore_whole() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('ctws.restored', true), '') <> '${token}' then
    raise exception 'the dump ends the transaction it is read in';
  end if;
  return null;
end $$;
create constraint trigger whole after insert on ctws_restore deferrable initially deferred
  for each row execute function pg_temp.ctws_restore_whole();
insert into ctws_restore select pg_current_xact_id();
drop schema if exists public cascade;
drop schema if exists drizzle cascade;
create schema public;
`
  const finish = `
do $$
begin
  if not exists (select 1 from pg_temp.ctws_restore where xact = pg_current_xact_id()) then
    raise exception 'the dump ended the transaction it is read in';
  end if;
end $$;
set local ctws.restored = '${token}';
commit;
select '${token}';
`
  return {
    start,
    finish,
    /** Whether psql's output says that the transaction `start` opened is the one committed. */
    committed: (output: string) => output.includes(token),
  }
}

/** Longer than pg_dump's last lines, which hold its `\unrestrict`. */
const TAIL = 1024

/**
 * Takes pg_dump's own `\restrict` and `\unrestrict` out of a dump given in pieces: one at the
 * head and one at the very end, by the same key. Any others stay, and psql stops at them.
 */
export function withoutOwnRestrict() {
  let held: Buffer | null = null
  let key: string | undefined
  return {
    push(piece: Buffer): Buffer {
      let all = held ? Buffer.concat([held, piece]) : piece
      if (!held) {
        const own = /^\\restrict ([A-Za-z0-9]+)\n/m.exec(all.subarray(0, TAIL).toString('latin1'))
        if (own) {
          key = own[1]
          const after = own.index + own[0].length
          all = Buffer.concat([all.subarray(0, own.index), all.subarray(after)])
        }
      }
      held = all.subarray(Math.max(0, all.length - TAIL))
      return all.subarray(0, all.length - held.length)
    },
    end(): Buffer {
      const rest = (held ?? Buffer.alloc(0)).toString('latin1')
      return Buffer.from(key ? rest.replace(`\n\\unrestrict ${key}\n`, '\n') : rest, 'latin1')
    },
  }
}
