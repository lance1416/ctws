# Deploying CTWS

Single server (amd64 or arm64), Docker Compose, Cloudflare Tunnel in front. The image comes from GHCR,
built by the `image` job in `.github/workflows/ci.yml` when a `v*` tag is pushed -- and only once
that commit's own checks and e2e suite have passed, so a tag whose suite is red publishes nothing.

## 1. Env file

Copy `compose.prod.yaml` to the server and create `.env` next to it (compose reads it
automatically):

```
IMAGE=ghcr.io/<owner>/ctws:0.34.2
POSTGRES_PASSWORD=<output of: openssl rand -hex 32>
# optional: where this deploy is reached, for link previews of the front page
# PUBLIC_ORIGIN=https://ctws.example.com
# optional, default false: cards for the links you attach
# LINK_CARDS=true
# optional, default true: false stops every request to other sites
# READING_UNFURL=false
# optional, default ctws
# POSTGRES_USER=ctws
# POSTGRES_DB=ctws
```

`IMAGE` and `POSTGRES_PASSWORD` are required: compose refuses to start without them.
`<owner>` must be lowercase.

`PUBLIC_ORIGIN` is the address people open, scheme and host only, no path. A link to the front
page shared on a chat app or social site previews with an image and an address only when the page
names them in full, and the build cannot know this deploy's address. It is never taken from the
request's Host header, which anyone can set. Without it the page leaves those two tags out and
everything else is the same; with a value that is not a bare `http(s)://host[:port]`, the API
refuses to start and says so.

`LINK_CARDS=true` shows a card for each resource link: the page's title and site name and, with
file storage (below), its icon and picture. **The server itself then visits every linked page**,
and those sites see its address. It never connects to a private, loopback or link-local address,
whatever a name resolves to or a page redirects to. Links already there are read after you turn
it on, five a minute, oldest first, so 300 links take an hour. A page that gives nothing is left
as a plain link and not asked again; "Refresh preview" asks once more. With the setting off (the
default) the server visits none of them. It does not govern the title fetched for a pasted
reading link, nor a picture from another site, which the server fetches only when a person presses
to see it.

`READING_UNFURL=false` stops every request the server makes to other sites: reading titles, link
cards and pictures in messages and notes, which then stay links. With it on (the default), a site whose
picture someone presses to see learns that it was seen, when, and this server's address. It gets no
cookie and not the reader's own address, but a sender can give each message its own picture address,
and so learn that this message was read. The server keeps none of these pictures.

**Use a URL-safe password — `openssl rand -hex 32`, not `-base64`.** Compose assembles
`DATABASE_URL` by interpolating the password into a URL, so `/`, `+`, `=`, `#` and `?` make that
URL invalid (base64 output contains the first three), while `@` and `:` parse but yield a
different password than you set. The API now rejects an unparseable `DATABASE_URL` at startup
with a message saying so; before that check existed, `pg` reported it as a redacted
`ERR_INVALID_URL` thrown from inside a query.

**`POSTGRES_PASSWORD` only takes effect when the volume is first initialised.** Changing it later
does nothing to an existing database — the API will simply fail to authenticate. To change it you
must either `ALTER USER` inside Postgres, or destroy the volume
(`docker compose -f compose.prod.yaml down -v`, which loses all data).

**The package is public, so the server needs no registry credentials** — the repository itself
stays private. Package visibility is a separate setting from repository visibility: making the
repo public does not publish the package, and vice versa. It lives at
`https://github.com/users/<owner>/packages/container/ctws/settings`.

If you ever set the package back to private, the pull fails with `unauthorized` and the server
then needs a personal access token with `read:packages`:

```sh
echo "$GHCR_TOKEN" | docker login ghcr.io -u <owner> --password-stdin
```

The compose file fixes the production app settings: `AUTH_REGISTRATION=closed`,
`COOKIE_SECURE=true`. The one exception is
`AUTH_RATE_LIMIT_MAX` (default `20`), which the compose file passes through from the production env
file. It is how many attempts a minute one email address, one link or, for a change of password, one
account gets; with the Cloudflare Access check on, also how often one sender may register, open or
use a link (section 4). A shared tunnel address does not trip it. Raise it only if many people behind
one address join at the same time.

### First admin

While the user table is empty, registration is allowed regardless of `AUTH_REGISTRATION`, and the
first account created becomes the instance admin. Once any user exists, `closed` applies again
(403 for everyone) and further accounts are created by an admin through `POST /api/v1/admin/users`.

The first-run race: while the user table is empty, whoever reaches the instance first becomes
admin. Do not expose a fresh instance publicly before you have registered. For example, register
through `http://127.0.0.1:3000` on the host before pointing the tunnel at it (section 4).

### Photos (file storage)

Profile photos and contacts' photos are kept in S3-compatible storage. It is optional, and what
people see depends on how it stands:

- **Not set up** (nothing below in `.env`): the upload buttons are greyed out, with a note that
  photos need file storage, which this server doesn't have set up. Everyone shows as initials.
  Everything else works as before. An existing deploy that adds nothing here upgrades into this.
- **Set up and answering**: photos upload, show and go as they should.
- **Set up but not answering** (the container is down, the key is wrong): photos that cannot be
  read show as initials, an upload fails with the usual "couldn't save", and everything else keeps
  working. `/api/v1/health` says `"storage":"unreachable"` (below).
- **In a dump you make** (section 6), and not in the database dump the `backup` service makes.
  After restoring one of those, anyone whose photo file is not in the store shows as initials
  again, and has to upload it again.

**On this server, with Garage** (one extra container, nothing published): add to `.env`

```
COMPOSE_PROFILES=storage
GARAGE_RPC_SECRET=<output of: openssl rand -hex 32>
S3_BUCKET=ctws
S3_ACCESS_KEY_ID=GK<output of: openssl rand -hex 12>
S3_SECRET_ACCESS_KEY=<output of: openssl rand -hex 32>
```

and run the deploy command in section 2. `COMPOSE_PROFILES=storage` makes it start the `storage`
service as well. On its first start Garage makes the key and the bucket from these values, and the
api signs with the same ones, so nothing else needs setting up. Its files live in the
`garage-meta` and `garage-data` volumes.

**Keep the key and the secret once Garage has started.** Garage remembers the key it made, and
with a different secret in `.env` it refuses to start ("is associated with a secret key different
than the one given"). To change them, use the `garage key` commands inside the container.

**Elsewhere, with Cloudflare R2, Backblaze B2 or AWS S3**: leave out `COMPOSE_PROFILES` and
`GARAGE_RPC_SECRET`, create a private bucket and a key limited to it, and set

```
S3_ENDPOINT=https://<account id>.r2.cloudflarestorage.com   # R2; B2: https://s3.<region>.backblazeb2.com; AWS: write S3_ENDPOINT= with nothing after it
S3_REGION=auto                                              # R2; B2 and AWS: the bucket's region
S3_BUCKET=<bucket>
S3_ACCESS_KEY_ID=<key id>
S3_SECRET_ACCESS_KEY=<secret>
# S3_FORCE_PATH_STYLE=false                                 # AWS S3 (virtual-hosted addressing); the default, true, is for Garage
```

Set all of `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`, or none: with only some of
them the api refuses to start and names what is missing. The bucket is never made public. Photos
are read through the api, which checks who is asking.

**Check it**: `curl -s http://127.0.0.1:3000/api/v1/health` says `"storage":"ready"`. `"off"`
means the api has no storage settings, and `"unreachable"` means it has them but the store does
not answer (or refuses the key). With Garage, the files themselves can be counted with
`docker compose -f compose.prod.yaml exec storage /garage bucket info ctws`.

## 2. Deploy

```
docker compose -f compose.prod.yaml pull && docker compose -f compose.prod.yaml up -d
```

## 3. Migrations

Automatic. The container runs `node dist/platform/db/migrate.js` and then starts the server, so a new image
or a fresh volume is migrated before the API listens. If migrations fail the container exits
and restarts; check `docker compose -f compose.prod.yaml logs api`.

A failed upgrade changes nothing: all the migrations still to run share one transaction. The last
lines of the log say what failed and, where there are any, which records. Set `IMAGE` back to the
previous tag and deploy again. If they say the database could not be reached, the image is not at
fault: check that `postgres` is running and the password is the one it was created with.

## 4. Cloudflare Tunnel

Postgres publishes no port. The API's published address comes from `API_BIND`, which defaults to
`127.0.0.1` so nothing is reachable off the box until you say otherwise.

**If cloudflared runs on this same host**, leave `API_BIND` unset and point the tunnel at
`http://127.0.0.1:3000`.

**If cloudflared runs elsewhere** (its own LXC or VM, which is the usual shape when one tunnel
fronts several services), the API must be reachable over the network, so set this host's LAN
address in `.env`:

```
API_BIND=10.0.0.5
```

and point the tunnel at `http://10.0.0.5:3000`. This does expose the API to that network — the
application still requires authentication, but the HTTP endpoint is reachable by anything on the
subnet. Restrict it with a firewall rule allowing only the cloudflared host, or put the two on a
dedicated bridge or VLAN. With the Cloudflare Access check on (`ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`)
do this in any case: the token that the server checks proves who sends, not that the request came
through Cloudflare. Somebody in that network with a valid token can go to the port directly and write
any address as his own, which then stands in the list of sign-ins and has a fresh limit.

Either way, register the first admin through the loopback address from inside this host _before_
pointing the tunnel at it — see the first-run race note in section 1.

Alternative, not set up here: run `cloudflared` as another service in this compose file and point
the tunnel at `http://api:3000`. The `ports:` mapping then becomes unnecessary and nothing is
published at all.

### Worth one rule at the edge: rate limit signing in

The app already bounds what a sign-in flood can spend. Attempts are counted **per email address**
(20/min, `AUTH_RATE_LIMIT_MAX`) so one account under attack cannot lock out the others, and a
**second counter caps the whole instance** (600/min, `AUTH_CEILING`) because verifying a password
costs real CPU even when the address does not exist — deliberately, so that a wrong address and a
wrong password take the same time. Measured: one refused sign-in is about 13ms of CPU, so 600/min
is roughly 13% of one core.

Registering, looking at an invitation or a reset link, joining and setting a new password with a link
have limits of their own on top of the one per email or link. With the Cloudflare Access check on,
each sender may use each of them 20 times a minute (`AUTH_RATE_LIMIT_MAX` again), and then counts
toward the ceiling of the sign-in; a sender is the address that Cloudflare names, or the /64 of an
IPv6 one. Without the check nothing proves that address, so all senders together have a ceiling for
these five, as high as `AUTH_CEILING` and apart from that of the sign-in: a flood on them does not
close the sign-in.

What the application cannot do is stay signable-in _while_ that flood is arriving: the ceiling is
global, so a flood eats the minute's budget and your own sign-in is refused along with it. Keeping
an unauthenticated endpoint usable under a flood is the edge's job, not the app's.

In the Cloudflare dashboard, under **Security → WAF → Rate limiting rules**, with this expression:

```
http.request.uri.path in {"/api/v1/auth/login" "/api/v1/auth/register" "/api/v1/auth/reset" "/api/v1/auth/reset/look" "/api/v1/invitations/look" "/api/v1/invitations/join"}
```

| Field                    | Value                      |
| ------------------------ | -------------------------- |
| Counting characteristics | IP                         |
| Rate                     | 10 requests per 10 seconds |
| Then take action         | Block, for 10 seconds      |

These are values the free plan accepts. Name the six paths rather than everything under
`/api/v1/auth/`: each page load asks `/api/v1/auth/me` who is signed in, so a rule on the whole
prefix counts ordinary use and can block it. The rule covers every hostname in the zone.

10 in 10 seconds per source is far above anything a person does -- a human signing in makes one
request -- and it stops a flood from one address before it reaches the origin, so your own sign-in
still works. A flood from many addresses can still reach the instance ceiling. Leave the
application's own limits where they are: the edge rule is a second layer, and the app must stay
safe if the tunnel is ever bypassed.

To check it, send 20 empty sign-ins. The first ones answer 403 (the app refuses them), and the rest
429 (Cloudflare does):

```sh
for i in $(seq 20); do curl -s -o /dev/null -w '%{http_code} ' -X POST https://ctws.example.com/api/v1/auth/login; done; echo
```

## 5. Roll back

Set `IMAGE` in `.env` to the previous tag and run the deploy command again. Migrations are
forward-only: a rollback does not undo schema changes, so only roll back across releases
without a migration, or restore a database backup.

### 0.33.0: dump the database before you upgrade

After the upgrade to 0.33.0, version 0.32 cannot serve Communication on that database, nor the
history on a person's, organisation's or project's page: those requests fail. Only restoring a
dump made before the upgrade brings them back, and what was written after the dump is lost.

Before you change `IMAGE`, stop the api, so that nothing is written after the dump, and make it:

```sh
docker compose -f compose.prod.yaml stop api
docker compose -f compose.prod.yaml exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > ctws-before-0.33.dump
```

Then deploy (section 2). To go back, set `IMAGE` to the old tag, replace the database with the
dump, and deploy again:

```sh
docker compose -f compose.prod.yaml stop api
docker compose -f compose.prod.yaml exec -T postgres sh -c 'dropdb --force -U "$POSTGRES_USER" "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB" && pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error' < ctws-before-0.33.dump
docker compose -f compose.prod.yaml up -d
```

Without a dump of your own: each deploy command also writes one to the `backups` volume before
the new api starts, named by its time (UTC). Take the last one from before the upgrade:

```sh
docker compose -f compose.prod.yaml run --rm -T --no-deps backup ls /backups
docker compose -f compose.prod.yaml run --rm -T --no-deps backup cat /backups/<name> > ctws-before-0.33.dump
```

## 6. Dump and restore

These commands come with 0.36.0 and later.

One encrypted file with everything in the instance: every account and all its data, and the
stored files (photos and link pictures). Use it to keep a copy somewhere else, or to move to
another server. What was deleted and can still be brought back is in it too. The 30 days go on while
the file is kept: after a restore, what was deleted more than 30 days ago cannot be brought back,
and is removed for good in the first minute. The file itself still holds it. A dump does not hold
`.env`, and it leaves out sessions, so everyone signs in again after a restore. The list of
sign-ins, with network addresses, is in it: of the last 90 days, counted from the restore too.

Give the passphrase once per terminal. This shows no prompt and nothing of what you type: type the
passphrase, then press Enter. Given this way it is in neither the shell's history nor the process
list:

```sh
read -rs DUMP_PASSPHRASE && export DUMP_PASSPHRASE
```

It takes 12 characters or more; `openssl rand -base64 24` makes a good one. **Keep it in a password
manager, not beside the file: without it nobody can open the dump.**

**Dump**, with the api running; people can go on working. The new file takes the place of the last
one only once it is whole:

```sh
docker compose -f compose.prod.yaml exec -T -e DUMP_PASSPHRASE api node dist/data.js dump > ctws.age.new && mv ctws.age.new ctws.age
```

**Check** that a file opens with your passphrase and is complete, and see which instance it is of.
It changes nothing. Do it once after each dump, and give the passphrase again first, from where you
keep it: with the one the dump was made with still set, a mistyped passphrase would not be found.

```sh
read -rs DUMP_PASSPHRASE && export DUMP_PASSPHRASE
```

```sh
docker compose -f compose.prod.yaml exec -T -e DUMP_PASSPHRASE api node dist/data.js check < ctws.age
```

For a script: it exits with 0 when all is well, 1 when the file does not open or is damaged, and 2
when the file is good but a newer version made it, so this one cannot restore it. A later version may
change the format of the file; this one then exits with 1.

**Restore.** To move to another server, first set that one up with sections 1 and 2, with an `IMAGE`
of the same version or a newer one, make no account there, and copy the file to it. Then stop the
api, restore, and start it again. The instance becomes what the dump holds; nothing is merged.
**Restore only a file you made, or whose maker you trust**: a dump is SQL that runs as the
database's superuser, which can run programs on this server.

```sh
docker compose -f compose.prod.yaml stop api
docker compose -f compose.prod.yaml run --rm -T -e DUMP_PASSPHRASE api node dist/data.js restore < ctws.age
docker compose -f compose.prod.yaml up -d
```

- On an instance that already has accounts it stops. It shows that instance beside the dump: the
  e-mail of the first admin, how many accounts, projects, tasks and notes there are, and when it was
  last used, to within an hour. To replace it, add that e-mail: `restore --replace you@example.com`.
  **Everything there now is then deleted.** "Go back" below is the way back.
- A database that holds another app's tables is refused, with `--replace` too.
- It is all or nothing. With a wrong passphrase, a damaged or cut-off file, or an error half way,
  the database stays as it was.
- The dump may come from this version or an older one; an older one is upgraded when the api
  starts. One whose database has changes this version does not know is refused.
- If the dump has photos and this server has no file storage, it stops. Set storage up first
  (section 1), or add `--without-photos`, which leaves out link pictures too. To get them later you
  need to restore again with `--replace`, and that deletes what was changed since.
- A photo changed or removed while the dump was being made may not be in it. The dump command says
  how many are not; whoever it was shows as initials.
- Give a test copy a bucket of its own. Two instances on one bucket can delete each other's photos.
- Photos that were here before and are not in the dump stay in the file storage, unused.

**Go back** after a `restore --replace`. Each `docker compose run api` and `up` first writes the
database as it is then to the `backups` volume, **whole and unencrypted**, named by its time (UTC).
The restore says when it began, written as in those names: `This restore began at
20261231T192301Z`. **The file to go back to is the last one from before that time, not the newest**:
`up` writes one of the new data.

```sh
docker compose -f compose.prod.yaml run --rm -T --no-deps backup ls /backups
docker compose -f compose.prod.yaml run --rm -T --no-deps backup cat /backups/<name> > before-restore.dump
```

Then put it in place of what is there now, which is deleted:

```sh
docker compose -f compose.prod.yaml stop api
docker compose -f compose.prod.yaml exec -T postgres sh -c 'dropdb --force -U "$POSTGRES_USER" "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB" && pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error' < before-restore.dump
docker compose -f compose.prod.yaml up -d
```

When you are done, forget the passphrase in this terminal:

```sh
unset DUMP_PASSPHRASE
```

While a restore runs, `docker inspect` shows its passphrase to anyone who may use Docker on this
server, who can read the database as well.

The file is a gzipped tar in the [age](https://age-encryption.org) format, so it can be opened
without CTWS: `age -d ctws.age | tar xz` gives the database as SQL (`cat database/*`) and the photos.
