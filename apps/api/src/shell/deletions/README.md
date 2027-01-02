# What was deleted, and how it comes back

A delete writes one row in `deletions`: what went, where it was, and `kept`, a copy of every row it
takes. The copy is made inside the database, in the transaction of the delete. A restore puts the
rows back under their old ids. The last moment for that (`until`) is the end of the day 30 days
later, in the zone of whoever deleted; the sweep then removes the copy and the names.

## How a kind takes part

`modules/tasks` is the example: `deleteTask` in `service.ts`, and `restorable.ts`.

1. **Its delete.** `lockDeletions` is the first statement of the transaction, before any other
   lock; every delete that a person asks for takes it already. Then give `bury` an `entry`:
   - `rows`: the kind's own tables, in the order they go back. A child table is copied too, also
     when the database deletes it by cascade. `t` is the table in `where`.
   - `changed`: columns that the delete empties or moves in rows that stay, with the values it
     gives them. They are set back only where they still have those values. `edited: true` when the
     delete also moves `updated_at`.
   - `made`: what this delete has just made.
   - `facts`: what the list says of it.

   `bury` copies the shell's own tables itself: the log, relations, web links, reminder, save
   marks, dismissed mentions, and the notes that hung on it. It answers with `undo`; the route
   answers with that. `bury` comes before the first `delete` of a row.

2. **Its restore.** A `Restorable`, given in the module's `restorables`:
   - `lock`: the locks its own writes take, and that of the task tree when tasks come back with it.
   - `links`: its tables that join two things. When the other thing is deleted too, the row goes
     to that thing's copy and comes back with it. `checkLinks` then takes out what cannot be now:
     a dependency that would close a loop with one made since.
   - `place`: before the rows go in. Changes them in `kept` for what is not there any more: the
     parent, the project, a taken name, a taken rank.
   - `settle`: after they are in: what is worked out from them, and what the delete had made.
   - `present`: the thing as it is now, for the answer.

   `place` and `settle` answer only with what is not as it was. A foreign key to a row that is
   gone needs no code: it is emptied, or its row left out, as the key says for a delete; and when
   that row comes back itself, the emptied one points at it again. Three things do need code in
   `place`:
   - an owner named by type and id, which has no foreign key: a note's anchor, a message's
     parties, a web link's owner. `takeOwnChanges` first puts into the row what
     other copies would set back in it, and `handChanges` then has the place kept for it until the
     owner is back; the `now` of such a change names every column that must still be empty;
   - a value that only one row can have and another may have now: a folder's name, a note's day, a
     project's pinned key. The insert fails on it, on purpose, and the restore with it;
   - after a merge, two rows that have become the same: two parties of one message.

3. **The promise.** Add the kind to `RESTORABLE` in the contracts in the same commit. A test holds
   the two together. Until then its delete answers `undo: null`, and it is in no list.
4. **A saved copy.** Add the kind to `MAKE` in `tests/shell/deletion-copies.test.ts`, with a row in
   each of its tables, and save the copy with the command given there.

A team is unlike the others: it stays where it is, closed (`deleted_until`), and its copy is empty.
Its entry is in the private workspace of its owner. `place` opens it, and `sweepTeams` in
`shell/teams` removes it, by its own date and not by the entry.

A kind with a text that can mention things must be in `TEXTS` in `mentions.ts`, and a kind of thing
in `THINGS` in `things.ts`.

Two folders deleted, one in the other, and the inner one restored first: its notes stay in the
outer one, and the answer says so in `leftElsewhere`. Newest first, all is as it was.

## A migration that changes a kept table

Copies from before it are still waiting. When it renames, drops, splits or tightens a column of a
kept table, or changes what a value means, add its step to `UPGRADES` in `upgrades.ts`. Without the
step a restore of an older copy is refused, and the saved copies in `tests/fixtures/deletions` fail.
No test sees a value that only means something else: that one is yours to remember.
A new column needs a default and a new saved copy, and no step.

The rows of `reminders` and `member_reminders` are in a second place too: `parts` of a reminder has them as they were on
other things, in the table and in the copies. The migration changes those in the table as well, and
the step those in the copies.

## What a thing is held for

Of a thread or a series, a part that is deleted gives what a person put on it to one that stays:
its web links, its connections and its reminder (`handOver`). That one may be deleted next, and
they are given on. So nothing notes where they went:

- A web link or a connection that is the thing's own is in `changed` with `held: true`. Its restore
  takes it back from whatever has it, a thing that is there or the copy of a later delete
  (`held.ts`). One that it only held for another is not its own, and not in the list. A web link
  that a person deleted by itself since stays deleted, and comes back where it was deleted.
- A reminder that was given others has all of them as its `parts`, each with the thing it is of. A
  restore takes its own part out and the rest is summed again (`reminders/lent.ts`). A reminder that
  a person changes has no parts any more: it is of the thing it is on. A part that did not show
  then goes home, into the copy of its own thing (`partWithHidden`).
- In a team a reminder is of a member, in `member_reminders` (`reminders/mine.ts` has the choice). A
  delete and a restore are for those of all members, each summed with that person's own only. One of
  somebody who has left the team does not come back.
- What is deleted for ever, or after 30 days, takes nothing of others with it (`handOnHeld`), and
  leaves what it lent to those that have it. Only a reminder is one a thing: where the one that has
  it is deleted too, that one's own comes back, not the lent one (`keepLent`).
