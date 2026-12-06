# CoD2 Admin — Telegram Mini App Server Manager

Status: Phases M1–M5 and the installer HTTPS step implemented (M5: 2026-11-03, see §0) ·
Owner: kk · Last updated: 2026-12-06

See also `docs/PLAN-custom-functions.md` — owner-defined custom commands and settings for mods
(planned, not implemented).

## 0. Implementation status (2026-10-07)

Built and tested locally; **not yet opened from a real Telegram client** (that needs a public
HTTPS URL — see "Not verified yet" below).

- **M1 — foundations.** `apps/miniapp-web` (Angular 22, standalone + zoneless, Angular Material 3
  via `mat.theme()`; Telegram's `--tg-theme-*` colours mapped onto the M3 system tokens) and
  `apps/gateway/src/miniapp/` (Fastify + `@fastify/websocket` + `@fastify/static`).
  `initData` HMAC validation (`init-data.ts`, 24h max age) → a row in `admins` (`auth.ts`); a
  Telegram user who is not staff gets a 403 naming their ID, never a read-only session.
  Off unless `MINIAPP_PORT` is set; `MINIAPP_URL` makes the bot set its menu button to the app;
  `/app` sends the button in a private chat. The gateway serves the built app itself (shipped
  in the release tarball as `miniapp/`), so the app and its API are one origin — no CORS.
- **M2 — RCON management.** Live player table (country/city, provider, VPN flag, GUID), per-player
  sheet with kick / temp ban (duration chips) / ban / private message, all through
  `executeModerationAction` with audit `source: 'miniapp'` (new enum value, migration
  `0004_audit_source_miniapp`). Actions name the player the admin saw: if the slot changed hands,
  the gateway answers 409 instead of acting on someone else. Map page (rotation + other installed
  maps, custom-map confirmation), raw console for the `rcon` permission.
- **M3 — live chat.** `ChatFeed` subscribes to the `GameLogTailer` that `!report` uses (now
  started for every server with a log path, not only ones with a bound chat), backfills from the
  log's tail (`GameLogTailer.readRecentChat`), and records admin-sent lines (the game doesn't log
  console `say`). Pushed over `/api/ws`; `say` and a new `RconClient.tell()` for whispers.
- **M4 — ban management.** `ban-store` gained `searchBans`/`searchIpBans` (name/GUID or IP/reason,
  lifted bans optional, paged), `getBan`/`getIpBan`, `updateBan`/`updateIpBan`. UI: browse,
  search, edit reason/expiry, bulk unban (through `liftBan`, extracted from `/unban` so both run
  the same `ban.txt` logic), add an IP or GUID ban for someone offline. Making a permanent GUID
  ban temporary also removes it from the issuing server's `ban.txt` (it would never expire there).
- **Ops — installer HTTPS step** (`installer/lib/miniapp.sh`): own domain or `<ip>.sslip.io`,
  Caddy from the distro package (Debian 12+/Ubuntu 22.04+/Alpine), site in its own
  `/etc/caddy/cod2admin.caddy` imported from the `Caddyfile` (an admin's own sites are kept).
  Steps aside when 80/443 are taken (prints an nginx rule) or the host is behind NAT (points at
  the Cloudflare Tunnel section of `installer/README.md`). Tested in Debian 12 and Alpine
  containers; the certificate itself can only be tested on a public host.

**Decided while building:**

- Fastify, for its `inject()`/`injectWS()` test harness — `server.spec.ts` drives every route with
  real `initData` signatures.
- One status poll per server, shared by every open app and only while one is open
  (`StatusWatcher`, 5s), plus a per-user action limit (20 per 10s) on top of rcon-client's own.
- The Telegram SDK is bundled (`@twa-dev/sdk`, which wraps the official script) instead of
  loaded from `telegram.org` — blocked in Russia even when the Telegram app itself works through
  a proxy. Icons are inline SVG and fonts the system's, so the app loads from the bot alone.
- The API takes the server alias in every path, so the M5 server switcher came for free: the top
  bar shows one when the bot manages more than one server. Bans are global, as in chat.
- The API contract (`apps/gateway/src/miniapp/api-types.ts`) is one file both apps compile
  (tsconfig path in `miniapp-web`). `miniapp-web` sits outside the TS project-reference graph —
  Angular doesn't support it — and has its own `tsc --noEmit` typecheck target.
- Default port 18090 (8090 collided with a desktop app on kk's machine).

**Not verified yet:** opening it from a real Telegram client (needs a public HTTPS URL: an
adopter's box, or a tunnel to the NAS — §10's open question), and `tell` against a real CoD2
server (the console command exists in CoD2 1.3, but its quoting was only tested against a fake).
Local verification used a harness running the Mini App server with real Postgres stores, a real
`GameLogTailer` and `RconClient` against a fake UDP RCON server, driven in a mobile-sized browser.

**M5 and chat-command parity (2026-11-03), built and tested locally, not yet released:**

- **Navigation:** Home, Players, Chat, Reports (with a badge) and More, which lists the rest this
  person has permissions for. Maps, Bans and Console moved under More.
- **Dashboard:** live state plus 24h/7d/30d history (peak, average, uptime, most-played maps).
  `server_snapshots` gets one public `getstatus` per server per minute, 30 days kept. The poller only
  runs when the Mini App is on, so other installs send the server no extra queries.
- **Report queue:** `reports` table, written by `report-queue.ts` from `report-tailers.ts`. A report
  is now saved even with no bound chat, or when Telegram can't be reached. Closing a report in either
  place closes it in the other (Telegram cards until the bot restarts: the card registry is in
  memory). Open apps get new reports over `/api/ws`, as a badge, a snackbar and a haptic buzz.
- **Notes and watchlist:** `player_notes`, on a GUID, IP or name. Players are marked live, and a
  watched player joining alerts whoever has the app open. The author, or anyone with `notes.manage`, can edit a note.
  The player sheet shows notes, bans and past actions.
- **Presets:** one-tap reasons, temp-ban lengths and chat lines (settings key `miniapp.presets`).
- **Management:** audit log search, admins, servers (`/addserver`, `/removeserver`, `/setdefault`,
  `/findlog`), VPN rules, game-chat lines, Telegram routes and self-update. `/claim` and `/bindserver` stay in chat:
  the first runs before anyone is staff, the second binds the chat it's sent in.
- **Beyond the chat bot:** next map, map restart, round restart (`RconClient.levelCommand`, sent
  once for the same reason as `map()`), rotation editor, and server cvars (`cvars.read` to view,
  `cvars.write` to change; `rcon_password` is refused, since it would cut the bot off).

**Decided while building M5:**

- Managing staff (updated 2026-11-07, permissions replaced the role ladder): someone with
  `admins.manage` may replace the set of anyone except the owner and themselves, and only with
  permissions they hold. `rcon` and `update` stay with the owner to give or take; holding them
  does not let you pass them on. One rule (`lib/admin-rules.ts`) for the app and for
  `/removeadmin` and `/permit`.
- A rotation is read back after it's set; if the server didn't take all of it, the old one goes back.
  It lives in a cvar, so a server restart undoes it, and the UI says so.
- `map_restart` and `map_rotate` never answer on a real server (it's loading), and a busy one can
  drop a command unrun (`PLAN.md` §2.4), so after silence the gateway asks `getinfo`: that waits the
  load out, and a rotate compares the map before and after.

**Verified on the dev CoD2 server (2026-11-03), RCON only:** `fast_restart` (answers), `map_restart`
and `map_rotate` (run, no answer; the rotate went to the rotation's first map), setting
`sv_mapRotation` and clearing `sv_mapRotationCurrent`. A rotation over about 1 KB is cut short by the
server (64 entries, 1218 characters: 50 kept), which is what the read-back catches. A `map_rotate`
fills `sv_mapRotationCurrent` with the rest of the list.

**Custom functions (2026-11-18):** the owner can define RCON command templates and cvar settings for
a mod from the Mini App (More → Custom functions) and import/export them as packs. Planned and built
in `docs/PLAN-custom-functions.md`.

**Not verified:** the app's pages on a real server. M5's pages were tested with real Postgres and
the built app in a browser, against a fake UDP game server. Still not opened from a real Telegram
client (above).

**Russian UI (2026-11-03):** the language follows the Telegram user's setting, with a switch under
More. English is the catalogue's key (`shared/i18n-ru.ts`): templates use the `t` pipe, and dialogs,
snackbars and the gateway's messages go through the same lookup, with patterns for variable text. So
the gateway keeps writing English, which the audit log and chat rely on, and an untranslated text
shows in English rather than breaking. `i18n.spec.ts` fails if a template string has no translation.
Still English: the long `/findlog` advice (`log-access-help.ts`) and the default preset reasons, which
go into game chat and are the owner's to change.

**Not built:** a Telegram message when a watched player joins (the alert needs the app open).

## 1. Goal

A Telegram **Mini App** (the in-Telegram web surface, opened via a button/menu item, not a
separate bot) that gives admins a classic, full-screen "server manager" UI instead of chat
commands — built with **Angular** + **Angular Material 3**. It sits _alongside_ the existing
chat-command bot from `docs/PLAN.md`, not instead of it: both talk to the same `apps/gateway`
process and the same Postgres data (`admin-store`, `ban-store`), so an action taken from either
surface is consistent and shows up in the same audit log.

Scope for v1:

1. Full RCON management (status, players, kick/ban/unban/tempban, map control) with a real UI
   instead of one command per action.
2. Live in-game chat: watch the chat feed and post into it, without alt-tabbing to a console.
3. Ban data management: players and IPs, temp vs permanent, expiry, reasons — browse/search/
   edit, not just add-by-command.
4. See §6 for additional features worth adding while we're building a real UI anyway.

## 2. Relationship to `docs/PLAN.md`

This is a companion plan, not a replacement. Reused as-is:

- `packages/rcon-client` — same RCON connections, same rate-limiting/backoff.
- `packages/admin-store` / `packages/ban-store` — same staff and permissions, same ban records, same audit log
  table (Mini App actions get their own `source` tag in the audit log — see §7).
- `packages/log-tailer` — already tails `games_mp.log` for the `!report` trigger (PLAN.md §5);
  the Mini App's live chat view (§6.2) is a second consumer of the same parsed event stream,
  not a second log-tailing implementation. It only exists when the bot runs on the game host
  with `COD2_LOG_PATH` set; an RCON-only install (PLAN.md §3) has no chat feed to show.
- `apps/gateway` — per the hosting-placement decision below (§3.1), the Mini App's backend is
  a module _inside_ this same process, not a new deployable.

One deliberate deviation from `docs/PLAN.md` §10: that plan resolved "no public HTTPS endpoint
needed" specifically because the chat bot uses Telegram long-polling. A Mini App **cannot** work
that way — Telegram loads it as a web page and requires the URL to be **HTTPS with a
publicly-trusted certificate** (self-signed doesn't work, and there's no polling equivalent for
serving a web page). §3 works through what that costs and the options for paying it. This
exposure is scoped to the Mini App's HTTP(S) surface only — it does not change anything about how
RCON talks to the game server (still local/UDP, still not internet-facing).

**Important framing for §3**: like the rest of `apps/gateway`, this is distributed, installed
software (`docs/PLAN.md` §12–§13's `install.sh`/self-update model) — there is no single
"production" box kk controls or deploys to. Any real deployment is a third-party CoD2 server
owner running the installer on _their own_ rented game-hosting box, which kk typically has no
access to (e.g. `185.158.113.146` is one such adopter's server, used here only as a concrete
example). The user's own QNAP NAS started as the test/dev rig for this project. Its home-NAT
networking is _not_ representative of what a typical adopter's box looks like, and shouldn't be
optimized for as if it were.

**Update (2026-10-06):** two things above no longer hold everywhere.

- `185.158.113.146` (CTF RUSSIA) is now a live deployment, but its bot doesn't run on that
  box: it runs on kk's NAS and manages the server over RCON only (`PLAN.md` §3). So for that
  server, the Mini App would be served from the NAS, the NAT'd case in the table below, not
  the public-IP case.
- The NAS now hosts that real bot, so it isn't purely a test rig any more.

Both are worth settling before Phase M1's hosting work. A Russian-hosted box also brings
`PLAN-russia-access.md`'s problem: admins there need a VPN to open Telegram, and so the Mini App,
at all.

## 3. Hosting & HTTPS — feasibility and options

**Feasibility: yes.** A Telegram Mini App is a web page rendered inside Telegram's own WebView.
Requirements imposed by Telegram, not by us:

- The app's URL must be HTTPS with a certificate a normal browser trust store accepts.
- The exact URL is registered with **@BotFather** (`/newapp`, or attached to the bot's menu
  button / an attachment-menu entry).
- Auth is **not** a login screen: Telegram injects a signed `initData` string (HMAC-SHA256 over
  the user's Telegram identity, keyed with the bot token) into the page at launch. The backend
  validates that signature server-side on every request and maps the resulting Telegram user ID
  onto an existing `admins` row (§8) — nobody who is not already staff gets a functioning session,
  regardless of what the Mini App UI shows them.

**Since this is per-adopter, self-installed software, the hosting story needs to work as a
generic installer step, not a one-off choice made once.** The good news: `docs/PLAN.md` §10
already requires gateway to be co-located with the game server it manages, and a CoD2 dedicated
server is only useful to players if its host has a **public IP** — that's the normal case for
any rented/self-hosted game server. RCON and game traffic share a single UDP port (`28960`,
PLAN.md §11.1), so on a real deployment that port is necessarily reachable from the internet the moment players can
connect — the same source-IP firewalling PLAN.md §2.4/§8 recommends for RCON specifically doesn't
change the fact that the _host itself_ already has a public IP. So the typical adopter is in the
_easy_ case for Mini App hosting: their box is already publicly reachable, no NAT/port-forwarding
problem to solve.
The NAS's home-NAT situation is the atypical case — true for kk's personal test rig, not for a
real adopter's rented box.

| Adopter's situation                                                                                                 | Option                                                                     | How it works                                                                                                                                                                                                                                                                                                                                                                                                  | Pros                                                                                                                                                                                       | Cons                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Typical: box has a public IP** (the normal case, e.g. an adopter like the one at `185.158.113.146`)               | **Direct HTTPS via Caddy** (or nginx+certbot), installer-managed           | `install.sh` runs Caddy (or configures the adopter's existing reverse proxy) with automatic Let's Encrypt, reverse-proxying to the gateway's `miniapp/` HTTP port. Needs a hostname — either a domain the adopter already owns, or a **free wildcard DNS** service (e.g. `nip.io`/`sslip.io`, which resolves `185-158-113-146.nip.io` straight to that IP with zero setup) so no domain purchase is required. | Simplest path, no third-party tunnel account, matches the project's existing "no config-file editing" self-service philosophy (PLAN.md §1) — this can be a fully automated installer step. | The origin IP is directly exposed on port 443 too (already true for the game/RCON ports on every real deployment).                                                       |
| Same, optional hardening                                                                                            | **Cloudflare DNS, proxied ("orange cloud")**                               | Same as above, but the adopter's domain is proxied through Cloudflare instead of pointing at the IP directly.                                                                                                                                                                                                                                                                                                 | Free; hides the origin IP for the _web_ surface, adds WAF/DDoS absorption for HTTP(S)/WS traffic.                                                                                          | Requires the adopter to have a domain in a Cloudflare account (not compatible with the zero-domain nip.io fallback); doesn't protect the game/RCON UDP ports either way. |
| **Atypical: box has no public IP** (home NAT — e.g. kk's own NAS test rig, or an adopter self-hosting the same way) | **Cloudflare Tunnel** (`cloudflared`) — **manual/doc-only, decided (§10)** | Sidecar process/container, outbound-only connection to Cloudflare's edge — no inbound port ever opens on the router. Documented as a manual setup path (e.g. in `installer/README.md`), not automated by `install.sh` itself.                                                                                                                                                                                 | No port-forwarding/DDNS; free; automatic cert; proxies WebSocket cleanly (§6.2). This is how kk's own NAS rig should get HTTPS for dev/testing (§11), since it _is_ NAT'd.                 | Extra third-party dependency; minority case, so `install.sh` doesn't build a guided flow for it — the adopter follows the doc themselves.                                |
| Either case, dev-only                                                                                               | **ngrok / Cloudflare quick tunnel**                                        | Temporary public URL for testing against a real Telegram client.                                                                                                                                                                                                                                                                                                                                              | Zero setup.                                                                                                                                                                                | URL rotates on free tier — not viable as the stable URL registered with BotFather. Fine for §11's dev loop only.                                                         |

**Decided (§10):** the installer defaults to direct HTTPS via Caddy, using the adopter's own
domain if they supply one and falling back automatically to a free wildcard-DNS hostname
(nip.io/sslip.io) if not — zero manual DNS/cert work for the typical "public-IP game server"
adopter, the same self-service bar the rest of the project already holds itself to. Cloudflare
Tunnel stays a documented manual path for the NAT'd minority case, not an `install.sh`-automated
choice — that case is rare enough among real adopters that a guided installer flow for it isn't
worth building. None of this has to land before starting Phase M1 (§9): the Angular app and the
gateway's new HTTP module can be built and tested locally first (§11), with the installer's HTTPS
step as an independent, later track.

### 3.1 Where the backend lives (decided)

The Mini App's REST/WebSocket API is a **module inside `apps/gateway`**, not a separate app —
same rationale `docs/PLAN.md` §2.1 already used for the chat bot itself ("the gateway process
holds the rcon secret, clients are thin"): the process already owns the RCON connections, the
Postgres pool, and the `log-tailer` event stream, so a second process would either duplicate all
three or add an internal RPC hop for no benefit. Concretely: `apps/gateway/src/miniapp/` adds an
HTTP server (routes below) and a WebSocket endpoint for live chat/status push, run alongside the
existing grammy long-polling loop in the same Node process.

## 4. Architecture

```
┌────────────────────┐                          ┌──────────────────────────────────┐
│  CoD2 Dedicated      │  games_mp.log tail /     │        Admin Gateway service      │
│  Server(s)            │◀───── RCON UDP ────────▶│        (apps/gateway, Node.js)    │
└────────────────────┘                          │  ┌────────────────────────────┐  │
                                                  │  │ rcon-client / log-tailer /  │  │
                                                  │  │ report-pipeline / ban-store /│  │
                                                  │  │ admin-store                 │  │
                                                  │  └────────────────────────────┘  │
                                                  │           │              │        │
                                                  │  Telegram Bot API   miniapp/*     │
                                                  │  (long-polling,     (HTTP + WS,    │
                                                  │   existing)          new)          │
                                                  └───────────┼──────────────┼────────┘
                                                              │              │
                                                  Telegram group/channel   TLS-terminating
                                                  (existing chat bot UI)   tunnel/proxy (§3)
                                                                             │
                                                                    Telegram Mini App
                                                                    (Angular + Material 3,
                                                                     opened from bot menu button)
```

Both surfaces (chat bot, Mini App) are thin clients over the same in-process gateway logic and
the same `admin-store`/`ban-store` tables — an action from one is immediately visible from the
other, and both write to the same audit log (tagged by `source`, §8).

## 5. Tech stack

- **Frontend**: Angular (standalone components, current LTS) + **Angular Material 3** (the
  MDC-based Material you get from `ng add @angular/material` today, themed via M3's
  `mat.theme()` API). New Nx app, generated the normal way (`nx-generate` skill,
  `@nx/angular:application`) as `apps/miniapp-web` when Phase M1 starts.
- **Telegram Mini App SDK**: official `telegram-web-app.js` (or the community
  `@telegram-apps/sdk` wrapper around it) for `initData`, theme params (`theme_changed` →
  drives Angular Material's light/dark M3 tokens), `MainButton`/`BackButton`, haptic feedback,
  and viewport events. Loaded once at app bootstrap.
- **Backend**: a small HTTP framework (Fastify or Express — pick whichever has less friction
  alongside grammy's own HTTP client usage; not yet decided, doesn't block planning) plus `ws`
  for the WebSocket endpoint, both mounted inside `apps/gateway` (§3.1).
- **Auth**: no session/password. Every request carries the raw Telegram `initData` (per
  Telegram's own recommended `Authorization: tma <initData>` pattern); a gateway middleware
  validates the HMAC signature and freshness (reject stale `auth_date`), then looks up the
  Telegram user ID in `admin-store` for a staff row and its permissions — the same check as the chat bot (§8).
- **Real-time transport**: WebSocket, for two things — pushing new chat lines as `log-tailer`
  parses them (§6.2), and pushing live player-count/status changes to an open dashboard (§6.4)
  without polling. Cloudflare Tunnel and Caddy both proxy WebSocket natively, so this doesn't
  narrow the §3 hosting choice.

## 6. Features

### 6.1 Full RCON management

- Live status/players table (reuses `rcon-client#status()`), sortable, with ping/score/team
  where the game exposes them.
- One-tap kick / ban / unban / tempban per player row, reusing the exact same gateway logic the
  chat bot's inline buttons already call (PLAN.md §5, §6) — same GUID-0/IP-fallback handling
  (PLAN.md §2.4, §5.6), same in-game broadcast on action (PLAN.md §5 step 6).
- Bulk actions (2026-12-06): **Select** on the player list ticks rows (a "select all" box covers
  whatever the filter shows), and **Act…** opens a sheet with kick, temp ban, mute, private message
  and ban for all of them, with the same presets and permission checks as one player's sheet; ban
  asks first. Client side only (`pages/players/bulk-sheet.ts`): it calls the per-player endpoints one
  at a time, so each player keeps the "slot still holds this name" check and their own audit entry.
  The selection is keyed by slot and name, so someone who left or whose slot changed hands drops out.
  Whoever fails is listed with the server's reason; otherwise one "Kick: N of N done." snackbar. No
  bulk "mark as known" or custom functions. Not tried in a real Telegram client yet.
- Map control: current map display, map list, one-tap map change.
- Raw RCON console (the `rcon` permission) for anything not covered by a dedicated control — same
  trust boundary as `/rcon` in the chat bot.

### 6.2 In-game chat

- Live chat view fed by the same `log-tailer` parser already tailing `games_mp.log` for
  `!report` (PLAN.md §5.3) — the Mini App becomes a second subscriber to that event stream, not
  a second log-tailing implementation (§2). On open, backfill the last N lines by reading the
  tail of the current log file; live lines arrive over the WebSocket after that.
  Note the empty-`name`-on-first-lines quirk already documented in PLAN.md §2.4 — the UI must
  handle a chat line with no name yet, same as the report pipeline does.
- Posting: admin types a message in the Mini App → gateway sends it via the existing `say()`
  wrapper (broadcast) for public messages. Per-player whisper (`tell`) has no dedicated wrapper
  in `rcon-client` today (only `getInfo/getStatus/status/kick/banClient/unbanUser/say/
map/getMapRotation` are implemented) — it would go through the raw `rcon()` passthrough, or a
  small `tell()` wrapper added alongside it. No new _game-side_ integration needed either way,
  just a small `rcon-client` addition.

### 6.3 Ban data management

- Browse/search bans and IP bans (`ban-store`) by name, GUID, or IP — not just add-by-command.
- Edit reason/expiry on an existing ban, manually clear an expiry, bulk-unban.
- Surfaces the GUID-0/IP-ban distinction from PLAN.md §2.4/§5.6/§7 explicitly in the UI (e.g. a
  visible "IP ban (no GUID)" badge) rather than leaving it implicit the way chat-command output
  does.

### 6.3.1 Chat mutes (issue #7, 2026-11-05)

A player's sheet has **Mute** (moderator and up, only on a server with a chat feed), **More → Muted
players** lists and lifts them. Mutes live in `ban-store`'s `mutes` table and apply on every server
with a chat feed, matched by real GUID or IP like bans. The game can't block chat, so
`apps/gateway/src/lib/mute-enforcer.ts` reacts to the log: a private warning for the first message,
a kick for each later one (audit action `mute_kick`). `!report` and quick messages don't count (they're logged as
chat, as `QUICKMESSAGE_...`, per the dev server's `games_mp.log`). Not tried on a real server yet.

### 6.3.2 Time left on the map (2026-11-21)

The map banner (player list and dashboard) shows `~N min left` when the map has a time limit. The game
doesn't report its clock, so it's an estimate: limit (`scr_<mode>_timelimit`, modes ctf/ctfb/hq/tdm/dm
only; read over rcon, since the public status reply omits it) minus the time since the map **first showed up** (`miniapp/map-clock.ts`): the first per-minute dashboard
snapshot on it (these run without anyone watching and survive restarts), or a change the poll saw itself.
A map the history begins on has no start, so no countdown until the next map.
Off by warm-up/ready-up time; a same-map restart isn't noticed (the chip goes after 10 minutes past
the limit). Not logged-in-start based: reading `InitGame` from `games_mp.log` would be more exact
and is the next step if this drifts. Not tried on a real server yet.

### 6.4 Suggested additions (not asked for, worth considering for later phases)

- **Server dashboard**: current map, uptime, player-count history — needs a lightweight
  snapshot table (a new small table, e.g. `server_snapshots(server_id, ts, player_count, map)`,
  populated by the self-poll PLAN.md §3/§5.7 already runs for ban enforcement. That poll skips
  `status` while there are no active bans, so it would need to run unconditionally, at least
  for snapshots).
  _All of §6.4 was built in M5 (see §0) except where §0 says otherwise; kept as the original reasoning._

- **Report queue view**: the `!report` cards report-pipeline already assembles (PLAN.md §5) are
  currently Telegram-message-only, and — checked against the real schema — **nothing persists
  them today**: PLAN.md §7 only sketches a `reports` table, and no `packages/*/src/lib/schema.ts`
  actually defines one. A Mini App report queue therefore needs a real `reports` table built and
  wired into `report-pipeline`'s write path first, not just a read-only UI over existing data.
- **Audit log viewer**: `admin-store`'s audit log already exists (PLAN.md §7) but is only
  queryable via `/auditlog` in chat — a searchable/filterable table view (by admin, action type,
  date range, server) is a natural Mini App feature with zero new backend data model.
- **Staff permissions UI**: visual equivalent of `/addadmin`/`/permit`/`/listadmins`, plus
  a multi-server switcher (tab per server bound via `/bindserver`) instead of one bot chat per
  server.
- **Player watchlist / moderator notes**: free-text notes attached to a GUID/IP/name, separate
  from bans — for tracking a suspicious player before there's enough to ban them. New small
  table, no game-side integration.
- **Quick-action presets**: saved common kick/ban reasons and tempban durations as one-tap
  buttons instead of retyping.
- **Push-style alerts while the app is open**: use Telegram's `HapticFeedback`/`MainButton` for
  in-app signals (e.g. a haptic buzz when a new `!report` arrives) — the existing Telegram
  message notification still covers the closed-app case.

None of §6.4 blocks v1 (§6.1–§6.3) — listed here so hosting/auth/data-model decisions in this
doc account for them if you want to fold any in early.

## 7. Data model additions

Everything in §6.1–§6.3 needs **no new tables** — it's a UI over `rcon-client`, `admin-store`,
`ban-store`, and `log-tailer`'s existing event stream. The audit log already has a `source`
column (`packages/admin-store/src/lib/schema.ts`'s `auditSourceEnum`, currently
`telegram_button` / `telegram_command` / `auto`) — adding Mini App actions needs a migration
adding a `miniapp` value to that existing enum, not a new column.

New tables only needed for §6.4 items, and only if/when those are built: `server_snapshots`
(dashboard history), a `reports` table (report queue view — see §6.4, not yet built despite being
sketched in PLAN.md §7), and a `player_notes`/watchlist table. None are needed for v1. All three
exist since M5 (`admin-store` migration `0005_reports_notes_snapshots`).

## 8. Security notes

- **Auth boundary**: `initData` HMAC validation (§5) is the _only_ gate — no separate
  username/password, no long-lived tokens to leak. Reject any request with a missing/invalid/
  stale (`auth_date` too old) signature before it reaches any handler.
- **Authorization**: the same permissions as the chat bot (`admin-store`, PLAN.md §4). A Telegram
  user with no row in `admins` gets a 403, never a session. Each route asks for one permission id
  (or only that the caller is staff, for live reads).
- **Exposure surface**: only the Mini App's HTTP(S)/WS port is internet-facing, via whichever
  tunnel/proxy §3 lands on. RCON stays UDP/local-only exactly as in `docs/PLAN.md` §8 — the Mini
  App backend talks to `rcon-client` in-process, never proxies raw RCON traffic to the browser.
- **Rate limiting**: the Mini App gives admins a much lower-friction way to fire RCON commands
  than typing chat commands — reuse/extend the same outgoing-packet rate limiter `rcon-client`
  already has (PLAN.md §3.1) so a UI double-tap or a buggy client can't flood the game server.

## 9. Phased delivery plan

**Scope (decided, §10): Phases M1–M4 target a single server**, matching how the chat bot itself
started single-admin/single-server (PLAN.md Phase 1) before multi-server landed later (PLAN.md
Phase 2). The multi-server switcher is a Phase M5 item, not built in from the start.

- **Phase M1 — foundations**: `apps/miniapp-web` skeleton (Angular + Material 3 shell, theme
  wired to Telegram's `theme_changed`), `apps/gateway/src/miniapp/` HTTP module with `initData`
  validation middleware and a single read-only `GET /status` route (single server, hardcoded/
  env-selected — no server switcher yet). Goal: prove the Telegram-launch → auth → real gateway
  data round-trip end to end, before building out features.
- **Phase M2 — RCON management UI** (§6.1): player table, kick/ban/unban/tempban, map control,
  raw console for the `rcon` permission. Still single-server.
- **Phase M3 — live chat** (§6.2): WebSocket push from `log-tailer`, chat view + say/tell.
- **Phase M4 — ban management UI** (§6.3): browse/search/edit bans and IP bans.
- **Phase M5 — nice-to-haves** (§6.4): multi-server switcher (tab per server bound via
  `/bindserver`, matching the chat bot's existing multi-server support) plus pick from dashboard,
  report queue view, audit log viewer, staff permissions UI, watchlist, quick-action presets —
  independently orderable, none blocks the others.
- **Ops — installer HTTPS step** (§3): add the Caddy + domain/nip.io automation to `install.sh`
  (mirroring how PLAN.md §13's self-update tooling was added as an independent installer track),
  plus a Cloudflare Tunnel setup on kk's own NAS test rig for dev/testing (§11). Independent
  track; can happen any time after M1 has something worth exposing, doesn't block M2–M5
  development (which can proceed against a local `ng serve` + a temporary dev tunnel, §11).

## 10. Open questions for the user

- ~~Installer HTTPS step~~ — **resolved (§3)**: `install.sh` defaults to fully automated Caddy +
  nip.io/sslip.io (zero domain, zero manual DNS) when the adopter doesn't supply their own domain,
  rather than always prompting. Cloudflare Tunnel stays a manual/doc-only path for NAT'd installs
  — not an `install.sh`-automated choice.
- ~~Single-server vs multi-server Mini App scope~~ — **resolved (§9)**: Phases M1–M4 target a
  single server; the multi-server switcher is a Phase M5 item, not built in from the start.
- **kk's own dev/test hosting** — the NAS test rig is NAT'd, so it needs Cloudflare Tunnel (or
  similar) regardless of what the installer defaults to for real adopters (§11). Not blocking,
  just worth setting up once Phase M1 has something to expose.

All decision-shaped open questions are resolved — remaining work is implementation, starting
with Phase M1 (§9).

## 11. Testing & dev environment

- **Non-Telegram dev loop**: `nx serve miniapp-web` against a local gateway with `initData`
  validation stubbed/bypassed behind a dev-only flag — fastest loop for UI work, but doesn't
  exercise real Telegram auth or the WebView environment's quirks.
- **Real-device dev loop**: BotFather's Mini App URL can point at a temporary tunnel (ngrok or a
  Cloudflare quick tunnel, §3's table) during development. Since kk's own NAS test rig is NAT'd
  (§3), a standing Cloudflare Tunnel there is worth setting up once Phase M1 has something to
  expose — this is kk's dev/test hosting, not a stand-in for how a real adopter's installer-driven
  setup (§3, §9) will work.
- Everything in `docs/PLAN.md` §11 (local CoD2 server + Postgres via docker-compose) is reused
  unchanged — the Mini App backend is a module in the same `apps/gateway` process that stack
  already runs.
