import type { OobPacket } from './protocol.js';
import { RateLimiter } from './rate-limiter.js';
import {
  parseCvarBlock,
  parseGametypes,
  parseInstalledMaps,
  parseMapRotation,
  parseMapRotationEntries,
  parseOobPlayerLine,
  parseRconStatusTable,
  plainDisplayName,
  stripColorCodes,
  type RotationEntry,
} from './status-parser.js';
import type { TextEncoding } from './text-encoding.js';
import type {
  CvarMap,
  OobStatusPlayer,
  RconClientOptions,
  ServerStatus,
} from './types.js';
import { sendOobQuery, UdpQueryTimeoutError } from './udp-transport.js';

// Short attempts, many retries — a real busy server drops ~50% of queries in bursts of up to ~5s
// while replying in ~50ms otherwise (docs/PLAN.md §2.4, "Rate limiting"), so a long per-attempt
// wait only wastes time. Worst case before giving up: 8 × 1000ms + 7 × 300ms ≈ 10s.
const DEFAULT_TIMEOUT_MS = 1000;
const DEFAULT_RETRIES = 7;
const DEFAULT_RETRY_DELAY_MS = 300;
const DEFAULT_MULTI_PACKET_WAIT_MS = 150;
const DEFAULT_MIN_SEND_INTERVAL_MS = 100;
// `map` gets one longer attempt instead of retries - see `map()`.
const DEFAULT_MAP_REPLY_TIMEOUT_MS = 3000;
const KICK_FAILURE_PATTERN = /^Usage:|is not on the server/i;
// A build that has no `clientkick` says so; anything else (including an empty
// success, or "client is not active") must not fall through to a name kick.
export const UNKNOWN_COMMAND_PATTERN = /unknown command|unknown cmd/i;
// Quake `Info_Print` pads each userinfo key out to this column, then the value.
const INFO_PRINT_WIDTH = 20;

/** Reply was neither userinfo nor a known miss (`Usage:` / not on the server). */
export class DumpuserReplyError extends Error {
  constructor(reply: string) {
    super(`Unexpected dumpuser reply: "${reply.trim()}"`);
    this.name = 'DumpuserReplyError';
  }
}

function isAsciiName(name: string): boolean {
  for (const char of name) {
    if ((char.codePointAt(0) ?? 0) > 0x7f) {
      return false;
    }
  }
  return true;
}

/** A player name as one console argument: no line breaks, NULs or quotes that could end it. */
function cleanNameArg(name: string): string {
  return name.replace(/[\r\n\0"]/g, '');
}

/** `;` can end a console command, so a name holding one is only ever sent inside quotes. */
function mustQuote(name: string): boolean {
  return name.includes(';');
}

function quotedArg(name: string): string {
  return `"${cleanNameArg(name)}"`;
}

function firstLine(reply: string): string {
  for (const line of reply.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed !== '') {
      return trimmed;
    }
  }
  return '';
}

/** One `Info_Print` row: a cvar key in the first 20 columns and its value after. */
function parseInfoPrintLine(line: string): [string, string] | null {
  if (line.length < INFO_PRINT_WIDTH) {
    return null;
  }
  const key = line.slice(0, INFO_PRINT_WIDTH).trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
    return null;
  }
  return [key, line.slice(INFO_PRINT_WIDTH).trim()];
}

/**
 * A miss is an empty map. A header whose other lines are not cvars throws,
 * so a layout change is not stored as "no userinfo".
 */
function parseDumpuserReply(reply: string): CvarMap {
  const cvars: CvarMap = {};
  let sawHeader = false;
  let sawCvar = false;
  let sawOther = false;
  for (const rawLine of reply.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed === '') {
      continue;
    }
    if (/^userinfo$/i.test(trimmed) || /^-{3,}$/.test(trimmed)) {
      sawHeader = true;
      continue;
    }
    const parsed = parseInfoPrintLine(rawLine.replace(/[ \t]+$/, ''));
    if (!parsed) {
      sawOther = true;
      continue;
    }
    cvars[parsed[0]] = parsed[1];
    sawCvar = true;
  }
  if (!sawCvar && (sawOther || !sawHeader)) {
    throw new DumpuserReplyError(reply);
  }
  return cvars;
}

/**
 * The server matches `dumpuser` without color codes. A reply for a different
 * name (an unquoted high byte split into another player) is a miss.
 */
function userinfoForName(reply: string, requestedName: string): CvarMap {
  const cvars = parseDumpuserReply(reply);
  const returned = stripColorCodes(cvars['name'] ?? '').trim();
  if (returned !== requestedName.trim()) {
    return {};
  }
  return cvars;
}

/**
 * Shortest prefix/suffix a name may share with the other side for `splitNameMatches` to
 * accept it. Genuine repaired halves carry real (full or truncated-by-rendering) names, so
 * they never rely on tiny overlaps — while a nickname-crafting attacker, who sees every name
 * on the scoreboard, trivially wins one-letter collisions like ghost `Z` vs `Zeppelin`
 * (tester finding S4, docs/PLAN.md §2.4). Four characters keeps truncation and color-code
 * rendering tolerance without handing the attacker a free match.
 */
const NAME_FRAGMENT_FLOOR = 4;

/**
 * Name agreement for `status()`'s OOB cross-validation of split-repaired rows (docs/PLAN.md
 * §2.4): both sides are already plain display names; accept equality always, or one side
 * being a prefix or suffix of the other only when that shared piece is at least
 * `NAME_FRAGMENT_FLOOR` characters long. An empty side never matches: `""` is a prefix of
 * everything, and a row whose name survived the split empty could be anything.
 */
function splitNameMatches(statusName: string, oobName: string): boolean {
  if (statusName === '' || oobName === '') {
    return false;
  }
  if (statusName === oobName) {
    return true;
  }
  // When one name contains the other as a prefix/suffix, the shared piece is the shorter
  // name — so the floor applies to its length.
  const [shorter, longer] =
    statusName.length <= oobName.length
      ? [statusName, oobName]
      : [oobName, statusName];
  if (shorter.length < NAME_FRAGMENT_FLOOR) {
    return false;
  }
  return longer.startsWith(shorter) || longer.endsWith(shorter);
}

/**
 * Pure TS client for the Quake3/CoD out-of-band UDP RCON protocol (docs/PLAN.md §2.4/§3.1).
 * No game-specific knowledge beyond parsing `status`/`players` output.
 */
export class RconClient {
  private readonly host: string;
  private readonly port: number;
  private readonly password: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly retryDelayMs: number;
  private readonly multiPacketWaitMs: number;
  private readonly encoding: TextEncoding;
  private readonly rateLimiter: RateLimiter;
  private readonly mapReplyTimeoutMs: number;
  private readonly onDamagedStatus: RconClientOptions['onDamagedStatus'];
  private readonly onSplitRepaired: RconClientOptions['onSplitRepaired'];

  constructor(options: RconClientOptions) {
    this.host = options.host;
    this.port = options.port;
    this.password = options.password;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.retries = options.retries ?? DEFAULT_RETRIES;
    this.retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    this.multiPacketWaitMs =
      options.multiPacketWaitMs ?? DEFAULT_MULTI_PACKET_WAIT_MS;
    this.encoding = options.encoding ?? 'latin1';
    this.rateLimiter = new RateLimiter(
      options.minSendIntervalMs ?? DEFAULT_MIN_SEND_INTERVAL_MS,
    );
    this.onDamagedStatus = options.onDamagedStatus;
    this.onSplitRepaired = options.onSplitRepaired;
    this.mapReplyTimeoutMs =
      options.mapReplyTimeoutMs ?? DEFAULT_MAP_REPLY_TIMEOUT_MS;
  }

  /** Public OOB query — cvars only, no password required, no player IPs. */
  async getInfo(): Promise<CvarMap> {
    const { header, body } = await this.query('getinfo');
    if (header !== 'infoResponse') {
      throw new Error(`Unexpected response header for getinfo: "${header}"`);
    }
    return parseCvarBlock(body.split('\n')[0] ?? '');
  }

  /**
   * Public OOB query — cvars + a minimal player list (score/ping/name, no IP).
   * Each player's `slot` is IMPLIED by the line's position (ascending connected clients,
   * slot numbers never printed): it equals the real slot only while the roster is dense
   * from 0, and any roster gap shifts every later line down — treat it as an approximation
   * (`parseOobPlayerLine`, docs/PLAN.md §2.4).
   */
  async getStatus(): Promise<{ cvars: CvarMap; players: OobStatusPlayer[] }> {
    const { header, body } = await this.query('getstatus');
    if (header !== 'statusResponse') {
      throw new Error(`Unexpected response header for getstatus: "${header}"`);
    }
    const lines = body.split('\n');
    const cvars = parseCvarBlock(lines[0] ?? '');
    const players: OobStatusPlayer[] = [];
    lines.slice(1).forEach((line, idx) => {
      const player = parseOobPlayerLine(line, idx);
      if (player) {
        players.push(player);
      }
    });
    return { cvars, players };
  }

  /** Sends a raw rcon command and returns the server's raw `print` response text. */
  async rcon(command: string): Promise<string> {
    return (await this.rconPacket(command)).body;
  }

  /** `rcon` keeping the packet framing: the merged body plus its print-chunk junctions. */
  private async rconPacket(command: string): Promise<OobPacket> {
    const packet = await this.query(`rcon ${this.password} ${command}`);
    if (packet.header !== 'print') {
      throw new Error(
        `Unexpected response header for rcon "${command}": "${packet.header}"`,
      );
    }
    return packet;
  }

  /** Detailed status/player table via `rcon status` — includes IPs, unlike getStatus(). */
  async status(): Promise<ServerStatus> {
    // A reply can lose or reorder a UDP packet and splice two rows together (a name next to
    // someone else's half-IP), or arrive with the newline between two rows eaten at a print-
    // chunk boundary (docs/PLAN.md §2.4). Ask again a couple of times and keep the attempt
    // with the FEWEST damaged rows (the first one wins ties): that damage is often
    // deterministic — the same reply re-chunks the same way — so a later attempt can repeat
    // or add to the earlier one's, and keeping the last answer would throw away better bytes.
    // Every damaged reply reaches `onDamagedStatus` exactly once, under the number of the
    // attempt it really came from: a reply is reported when a better one overtakes it or when
    // it is discarded (the last attempt used to go unlogged), and the reply that ends up kept
    // is reported last, under its own attempt number — never as a fresh attempt 3.
    // Each parse gets that reply's own print-chunk junctions — the physical evidence the
    // spliced-row repair must have before splitting anything (docs/PLAN.md §2.4) — plus the
    // split-repair audit hook, so every repair the parser accepts is recorded.
    const parseOptions = {
      onSplitRepaired: this.onSplitRepaired,
    };
    const first = await this.rconPacket('status');
    let best = parseRconStatusTable(first.body, {
      ...parseOptions,
      printChunkJunctions: first.bodyJunctions,
    });
    let bestAttempt = 1;
    let last = best;
    for (let attempt = 2; attempt <= 3 && last.damagedRows?.length; attempt++) {
      const next = await this.rconPacket('status');
      last = parseRconStatusTable(next.body, {
        ...parseOptions,
        printChunkJunctions: next.bodyJunctions,
      });
      const lastDamaged = last.damagedRows ?? [];
      const bestDamaged = best.damagedRows ?? [];
      if (lastDamaged.length < bestDamaged.length) {
        this.onDamagedStatus?.(best.raw, bestDamaged, bestAttempt);
        best = last;
        bestAttempt = attempt;
      } else if (lastDamaged.length > 0) {
        this.onDamagedStatus?.(last.raw, lastDamaged, attempt);
      }
    }
    const bestDamaged = best.damagedRows ?? [];
    if (bestDamaged.length > 0) {
      this.onDamagedStatus?.(best.raw, bestDamaged, bestAttempt);
    }
    return this.crossValidateSplitRepaired(best);
  }

  /**
   * OOB cross-validation of split-repaired rows — the gate that closes most of the residual
   * the parser's four gates leave open (docs/PLAN.md §2.4). A crafted nickname can plant
   * status-line garbage whose embedded cut lands within ±16 bytes of a real print-chunk
   * junction (a few percent of snapshots on a busy server, recurring within minutes) and
   * whose fabricated slot ordering happens to pass — producing rows that never existed, one
   * of them possibly wearing an attacker-typed IP. So whenever the kept reply contains any
   * row tagged `splitRepaired`, ask the server itself: one extra OOB `getstatus` (its own
   * retried query — real names, slots implied by line order, nothing the attacker
   * controls). Every flagged row must find an OOB player at the same IMPLIED slot with a
   * compatible plain name: equal, or one a prefix/suffix of the other at least
   * `NAME_FRAGMENT_FLOOR` characters. Rows that don't — above all ghosts at fabricated
   * slots, where no OOB player exists — are dropped. Genuine two-row splices pass exactly:
   * both halves are complete real rows. A long-enough attacker half at his real slot stays
   * (his half-name is a prefix/suffix of his real full name) so admins can still see and
   * moderate the loud attacker.
   *
   * Fail-closed: if `getStatus()` throws or times out, EVERY flagged player is dropped — an
   * unverified split must never leave this client. One real player missing from one display
   * under OOB packet loss is acceptable; a ghost ban is not. Unflagged rows are never
   * touched, and when nothing is flagged this issues zero extra queries.
   *
   * Accepted residuals (documented honestly, docs/PLAN.md §2.4): (1) index-implied-slot
   * false matches — the OOB response never prints slot numbers, so a roster gap shifts the
   * line-index-to-slot alignment and a ghost can collide with the shifted line
   * (engine-dependent; the shift drops real flagged rows more often than it admits ghosts);
   * (2) a ghost at a slot an innocent player really occupies passes IF that player's plain
   * name also clears the prefix floor against the ghost's crafted name — a deliberate
   * collision aimed at a shared 4+ character prefix; (3) the crafted head half at the
   * attacker's own real slot passes (his half-name is a long enough prefix of his own full
   * name) and can carry an IP typed into the nickname. The `onSplitRepaired` audit hook
   * flags every accepted repair as a compensating control.
   */
  private async crossValidateSplitRepaired(
    status: ServerStatus,
  ): Promise<ServerStatus> {
    if (!status.players.some((player) => player.splitRepaired)) {
      return status; // no repaired splits in the kept reply: zero extra queries
    }
    let oobPlayers: OobStatusPlayer[];
    try {
      oobPlayers = (await this.getStatus()).players;
    } catch {
      // Fail closed: unverified splits do not leave the client.
      return {
        ...status,
        players: status.players.filter((player) => !player.splitRepaired),
      };
    }
    // Duplicate-slot drop: a genuine repair can never produce a row squatting on a slot
    // another row of the SAME reply parsed intact and untagged — the split's physical line
    // IS that slot's row. A flagged duplicate is therefore fabricated even when the OOB
    // check passes, which it otherwise can: copying a visible player's EXACT name is
    // attacker-cheap (tester finding C6) and would leave two rows for one slot, the fake
    // one wearing a different IP.
    const intactSlots = new Set(
      status.players
        .filter((player) => !player.splitRepaired)
        .map((player) => player.num),
    );
    const kept = status.players.filter((player) => {
      if (!player.splitRepaired) {
        return true;
      }
      if (intactSlots.has(player.num)) {
        return false;
      }
      const name = plainDisplayName(player.name);
      return oobPlayers.some(
        (oob) =>
          oob.slot === player.num &&
          splitNameMatches(name, plainDisplayName(oob.name)),
      );
    });
    return kept.length === status.players.length
      ? status
      : { ...status, players: kept };
  }

  /**
   * One player's userinfo via `dumpuser <name>` — a name, never a slot.
   *
   * `strippedName` should already have color codes removed with `stripColorCodes`.
   * This strips again so a leftover `^N` still matches the server, which compares
   * names without color codes; the second strip does not re-encode the name.
   * Non-ASCII names are quoted (the server treats bytes above 0x7F as whitespace
   * outside quotes, same as `say`) and are not retried unquoted: that retry
   * would look up only the ASCII prefix. ASCII is sent bare, like `kick`'s
   * name fallback, and a `Usage:` or "is not on the server" reply is retried
   * quoted once. A miss, or userinfo for a different name, is an empty map.
   * `cl_hwid` is whatever the server printed, including a signed integer; `0`
   * stays in the map and is not an identity.
   */
  async dumpuser(strippedName: string): Promise<CvarMap> {
    const name = cleanNameArg(stripColorCodes(strippedName));
    if (name.trim() === '') {
      return {};
    }
    const nonAscii = !isAsciiName(name) || mustQuote(name);
    const first = await this.rcon(
      `dumpuser ${nonAscii ? quotedArg(name) : name}`,
    );
    if (!KICK_FAILURE_PATTERN.test(firstLine(first))) {
      return userinfoForName(first, name);
    }
    if (nonAscii) {
      return {};
    }
    const second = await this.rcon(`dumpuser ${quotedArg(name)}`);
    if (KICK_FAILURE_PATTERN.test(firstLine(second))) {
      return {};
    }
    return userinfoForName(second, name);
  }

  /**
   * Drops a connected player.
   *
   * A numeric argument is the `num` column from `status`, sent as `clientkick`. `kick <slot>`
   * does not work on this game (`Player N is not on the server`), and `kick <name>` only matches
   * the raw name, color codes included. The name `status` parsing keeps has those codes removed,
   * so a colored name is never dropped and a GUID-0 ban (the game will not drop those itself)
   * leaves him in the server. `nameIfSlot` is used only when this build answers that `clientkick`
   * is an unknown command. `slotOnly` returns that reply instead: `kick <slot>` does not drop
   * the player, and after a slow round trip the slot may be someone else. Watch kicks set it.
   *
   * A string argument is a name. Confirmed on a real server: plain ASCII names tokenize unquoted,
   * but a name containing non-ASCII bytes (Cyrillic) only resolves when quoted. The opposite
   * quoting fails a different way for each case (`Usage:` unquoted, "is not on the server"
   * quoted), so retry the other quoting if the first reply looks like one of those.
   */
  async kick(
    clientIdOrName: string | number,
    nameIfSlot?: string,
    options?: { slotOnly?: boolean },
  ): Promise<string> {
    if (typeof clientIdOrName === 'number') {
      const bySlot = await this.rcon(`clientkick ${clientIdOrName}`);
      if (!UNKNOWN_COMMAND_PATTERN.test(bySlot) || options?.slotOnly) {
        return bySlot;
      }
      if (nameIfSlot) {
        return this.kick(nameIfSlot);
      }
      return this.rcon(`kick ${clientIdOrName}`);
    }
    const name = cleanNameArg(clientIdOrName);
    if (mustQuote(name)) {
      return this.rcon(`kick ${quotedArg(name)}`);
    }
    const result = await this.rcon(`kick ${name}`);
    if (KICK_FAILURE_PATTERN.test(result)) {
      return this.rcon(`kick ${quotedArg(name)}`);
    }
    return result;
  }

  /**
   * Bans the client in slot `clientId` by GUID: the game writes `<guid> <name>` to `ban.txt` and
   * drops the client. When it can't, it replies with why and the client stays connected:
   * `Client N is not active`, `This GUID (N) is already banned`, or for a GUID-0 client
   * `Can't ban user, GUID is 0` — see docs/PLAN.md §2.4/§5.7 for the IP fallback callers apply
   * then. There's deliberately no `banUser`: it takes a player *name*, like `kick`, and a slot
   * number sent to it fails with "Player N is not on the server" (confirmed live, §2.4 "ban.txt").
   */
  async banClient(clientId: number): Promise<string> {
    return this.rcon(`banClient ${clientId}`);
  }

  /**
   * Removes every `ban.txt` line for a player **name** and returns how many were removed. The game
   * matches on the name, not the GUID: `unbanUser <guid>` replies "no banned user has name <guid>"
   * (confirmed live, docs/PLAN.md §2.4 "ban.txt"). Always quoted, which works for plain, spaced
   * and color-coded names. Throws on any other reply rather than guess it succeeded.
   */
  async unbanUser(name: string): Promise<number> {
    const result = await this.rcon(`unbanUser "${name.replace(/"/g, '')}"`);
    const removed = /unbanned (\d+) user/i.exec(result);
    if (removed) {
      return Number(removed[1]);
    }
    if (/no banned user has name/i.test(result)) {
      return 0;
    }
    throw new Error(`Unexpected unbanUser reply: "${result.trim()}"`);
  }

  /**
   * Always quoted: the server's command parser treats every byte above 0x7F as whitespace outside
   * quotes, so unquoted Cyrillic (CP1251) text was dropped and `say Вика вас всех забанит!` showed
   * players only "!" (docs/PLAN.md §2.4, "Text encoding"). A `"` in the message would end the
   * quoted string early, so it's removed.
   */
  async say(message: string): Promise<string> {
    return this.rcon(`say "${message.replace(/"/g, '')}"`);
  }

  /**
   * A private message to the player in slot `clientId` — the server console's `tell`. Quoted for
   * the same reason as `say`: unquoted CP1251 text would be dropped.
   */
  async tell(clientId: number, message: string): Promise<string> {
    return this.rcon(`tell ${clientId} "${message.replace(/"/g, '')}"`);
  }

  /**
   * Sent **once**, never retried. The server runs `map` and then loads the level before it gets to
   * its reply, which often doesn't come at all — a retry then starts the load over (seen live on
   * the dev server 2026-10-07: one Mini App map switch reloaded the map three times and still ended
   * in a timeout). So a missing reply is checked instead: `getinfo` (retried as usual, which also
   * waits out the load) says whether the server is on the requested map now. Only if it isn't does
   * this throw the original timeout.
   *
   * With `gametype`, the mode is set first (`g_gametype`, an ordinary cvar set — safe to retry);
   * the server applies it when the map loads, and the `getinfo` check then covers it too.
   */
  async map(mapName: string, gametype?: string): Promise<string> {
    if (gametype !== undefined) {
      await this.rcon(`g_gametype ${gametype}`);
    }
    try {
      const { header, body } = await this.query(
        `rcon ${this.password} map ${mapName}`,
        { retries: 0, timeoutMs: this.mapReplyTimeoutMs },
      );
      if (header !== 'print') {
        throw new Error(
          `Unexpected response header for rcon "map ${mapName}": "${header}"`,
        );
      }
      return body;
    } catch (error) {
      if (!(error instanceof UdpQueryTimeoutError)) {
        throw error;
      }
      const info = await this.getInfo();
      const onMap = info['mapname']?.toLowerCase() === mapName.toLowerCase();
      const inMode =
        gametype === undefined ||
        info['gametype']?.toLowerCase() === gametype.toLowerCase();
      if (onMap && inMode) {
        return '';
      }
      throw error;
    }
  }

  /**
   * `map_restart`, `fast_restart` or `map_rotate`. Sent **once**, for the same reason as `map()`: a
   * retry would start the load over. Returns whether the server answered. Checked on the dev server
   * (2026-11-03): `fast_restart` answers; `map_restart` and `map_rotate` run but never do, as it's
   * loading. A busy server can also drop a command unrun (§2.4 "Rate limiting"), so `false` means
   * "sent, but check the result".
   */
  async levelCommand(
    command: 'map_restart' | 'fast_restart' | 'map_rotate',
  ): Promise<boolean> {
    try {
      await this.query(`rcon ${this.password} ${command}`, {
        retries: 0,
        timeoutMs: this.mapReplyTimeoutMs,
      });
      return true;
    } catch (error) {
      if (error instanceof UdpQueryTimeoutError) {
        return false;
      }
      throw error;
    }
  }

  /** Sets a cvar, value quoted (see `say()` on why). Safe to retry, like any cvar set. */
  async setCvar(name: string, value: string): Promise<void> {
    await this.rcon(`set ${name} "${value.replace(/"/g, '')}"`);
  }

  /** The game mode the server is running (`getinfo`'s `gametype`, e.g. `ctf`), or null if it doesn't say. */
  async getGametype(): Promise<string | null> {
    return (await this.getInfo())['gametype'] ?? null;
  }

  /** The game modes the server has scripts for (stock: ctf, dm, hq, sd, tdm) — see `parseGametypes`. */
  async getGametypes(): Promise<string[]> {
    return parseGametypes(await this.rcon('dir maps/mp/gametypes gsc'));
  }

  /** Map names configured in `sv_mapRotation`, in rotation order — see `parseMapRotation` for why. */
  async getMapRotation(): Promise<string[]> {
    return parseMapRotation(await this.rcon('sv_mapRotation'));
  }

  /** `sv_mapRotation` as map + mode pairs, in order — see `parseMapRotationEntries`. */
  async getMapRotationEntries(): Promise<RotationEntry[]> {
    return parseMapRotationEntries(await this.rcon('sv_mapRotation'));
  }

  /** Every map the server can load (stock and custom), sorted — see `parseInstalledMaps`. */
  async getInstalledMaps(): Promise<string[]> {
    return parseInstalledMaps(await this.rcon('dir maps/mp d3dbsp'));
  }

  private async query(
    payload: string,
    overrides: { retries?: number; timeoutMs?: number } = {},
  ) {
    return sendOobQuery(payload, {
      host: this.host,
      port: this.port,
      timeoutMs: overrides.timeoutMs ?? this.timeoutMs,
      retries: overrides.retries ?? this.retries,
      retryDelayMs: this.retryDelayMs,
      multiPacketWaitMs: this.multiPacketWaitMs,
      beforeAttempt: () => this.rateLimiter.wait(),
      encoding: this.encoding,
    });
  }
}
