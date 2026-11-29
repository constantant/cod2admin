import type {
  CvarMap,
  OobStatusPlayer,
  ServerStatus,
  SplitRepairCut,
  StatusPlayer,
} from './types.js';

/** Strips Quake/CoD `^`-digit color codes (e.g. `^1Player^7One` -> `PlayerOne`). */
export function stripColorCodes(value: string): string {
  return value.replace(/\^[0-9]/g, '');
}

/**
 * A nick as people read it: every `^N` code removed, including the doubled `^^11` form (which one
 * `stripColorCodes` pass turns into `^1`, the way the game writes it to `ban.txt`) and a dangling
 * trailing `^`. Safe to apply to a name `parseRconStatusTable` already stripped once. Use this for
 * display, search and lookup keys; use `stripColorCodes` only to match the name the game itself
 * compares (`kick`, `dumpuser`, `ban.txt`).
 */
export function plainDisplayName(value: string): string {
  let plain = value;
  for (let pass = 0; pass < 8; pass++) {
    const next = stripColorCodes(plain);
    if (next === plain) {
      break;
    }
    plain = next;
  }
  return plain.replace(/\^+$/, '').trim();
}

/** Parses a `\key\value\key\value` cvar block, as returned by `getinfo`/`getstatus`. */
export function parseCvarBlock(block: string): CvarMap {
  const trimmed = block.startsWith('\\') ? block.slice(1) : block;
  if (trimmed === '') {
    return {};
  }
  const tokens = trimmed.split('\\');
  const cvars: CvarMap = {};
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    cvars[tokens[i]] = tokens[i + 1];
  }
  return cvars;
}

const OOB_PLAYER_LINE = /^(-?\d+)\s+(-?\d+)\s+"(.*)"$/;

/**
 * Parses one player line from a `getstatus` OOB response, e.g. `5 42 "PlayerOne"`.
 * `slot` is the slot IMPLIED by the line's position in the response: the engine prints one
 * line per connected client in ascending slot order but never prints the slot number. The
 * index equals the real slot only while occupied slots are dense from 0 — a roster gap
 * shifts every later line down, so the implied slot can point at the wrong player.
 * Consumers must treat it as an approximation whose mis-matches fail safe (dropping real
 * flagged rows rather than admitting ghosts, docs/PLAN.md §2.4). Callers that know better
 * pass their own value; callers that don't (parsing a lone line) leave it off.
 */
export function parseOobPlayerLine(
  line: string,
  slot?: number,
): OobStatusPlayer | null {
  const match = OOB_PLAYER_LINE.exec(line.trim());
  if (!match) {
    return null;
  }
  return {
    score: Number.parseInt(match[1], 10),
    ping: Number.parseInt(match[2], 10),
    name: match[3],
    ...(slot !== undefined ? { slot } : {}),
  };
}

const MAP_ROTATION_VALUE = /is:\s*"([^"]*)"/;
const MAP_ROTATION_ENTRY = /\bmap\s+(\S+)/gi;

/**
 * Extracts map names from a `rcon sv_mapRotation` response, e.g.
 * `"sv_mapRotation" is: "gametype tdm map mp_brecourt gametype ctf map mp_carentan^7" default: "^7"`
 * (confirmed against a real server 2026-09-08) — order-preserved, de-duplicated. This is what the
 * server cycles through; for every map it *has*, see `parseInstalledMaps`.
 */
export function parseMapRotation(raw: string): string[] {
  const value = stripColorCodes(MAP_ROTATION_VALUE.exec(raw)?.[1] ?? '');
  const maps: string[] = [];
  for (const match of value.matchAll(MAP_ROTATION_ENTRY)) {
    if (!maps.includes(match[1])) {
      maps.push(match[1]);
    }
  }
  return maps;
}

const ROTATION_TOKEN = /\b(gametype|map)\s+(\S+)/gi;

/** One `sv_mapRotation` entry: a map and the game mode it's played in. */
export interface RotationEntry {
  map: string;
  /** The `gametype` set before it in the rotation, or null if none was (the server's `g_gametype` then applies). */
  gametype: string | null;
}

/**
 * The `sv_mapRotation` entries in order, each with its game mode — a `gametype X` token applies
 * to every `map` after it until the next one. Unlike `parseMapRotation`, a map listed again under
 * another mode stays: CTF RUSSIA's rotation has `mp_toujane` as both `ctf` and `hq` (2026-10-07).
 */
export function parseMapRotationEntries(raw: string): RotationEntry[] {
  const value = stripColorCodes(MAP_ROTATION_VALUE.exec(raw)?.[1] ?? '');
  const entries: RotationEntry[] = [];
  let gametype: string | null = null;
  for (const [, kind, name] of value.matchAll(ROTATION_TOKEN)) {
    if (kind.toLowerCase() === 'gametype') {
      gametype = name;
    } else if (
      !entries.some(
        (entry) => entry.map === name && entry.gametype === gametype,
      )
    ) {
      entries.push({ map: name, gametype });
    }
  }
  return entries;
}

const GAMETYPE_LINE = /^([A-Za-z0-9-][A-Za-z0-9_-]*)\.gsc$/;

/**
 * Game modes from a `rcon dir maps/mp/gametypes gsc` response: each mode is a script there
 * (`ctf.gsc`), next to shared helpers whose names start with `_` (`_teams.gsc`), which are left
 * out. Read from the server, so a mod's own modes are included. Stock CoD2 1.3 has dm, tdm, sd,
 * hq and ctf (the dev server and CTF RUSSIA, 2026-10-07). Sorted, de-duplicated.
 */
export function parseGametypes(raw: string): string[] {
  const gametypes = new Set<string>();
  for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
    const match = GAMETYPE_LINE.exec(line.trim());
    if (match) {
      gametypes.add(match[1]);
    }
  }
  return [...gametypes].sort((a, b) => a.localeCompare(b));
}

const INSTALLED_MAP_LINE = /^([A-Za-z0-9_-]+)\.d3dbsp$/;

/**
 * Map names from a `rcon dir maps/mp d3dbsp` response — every map the server can load, stock or
 * custom, sorted and de-duplicated. `dir` searches the game's .iwd packs as well as loose files,
 * so the stock maps are listed too (an earlier note here said there was no RCON way to do this;
 * disproved 2026-10-07 on the dev server and on CTF RUSSIA, which lists 24 against 13 in rotation).
 * The reply is a `Directory of maps/mp d3dbsp` header, a `---` line, then one file per line.
 */
export function parseInstalledMaps(raw: string): string[] {
  const maps = new Set<string>();
  for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
    const match = INSTALLED_MAP_LINE.exec(line.trim());
    if (match) {
      maps.add(match[1]);
    }
  }
  return [...maps].sort((a, b) => a.localeCompare(b));
}

interface ColumnBounds {
  start: number;
  end: number;
}

/**
 * Derives column start/end offsets from the `--- ----- ----` separator line under the
 * `status` table header, rather than hardcoding widths — CoD2/Q3-family status tables have
 * historically varied column sets/widths across games and mods.
 *
 * Known limitation: a value wider than its header's dash run (e.g. a long player name) will
 * overflow into the next column's slice. Refine against real fixtures captured per
 * docs/PLAN.md §11.2 once available.
 */
function columnBoundsFromSeparator(separatorLine: string): ColumnBounds[] {
  const bounds: ColumnBounds[] = [];
  const dashRun = /-+/g;
  let match: RegExpExecArray | null;
  while ((match = dashRun.exec(separatorLine)) !== null) {
    bounds.push({ start: match.index, end: match.index + match[0].length });
  }
  return bounds;
}

function toInt(value: string | undefined): number | undefined {
  if (value === undefined || value === '') {
    return undefined;
  }
  const n = Number.parseInt(value, 10);
  return Number.isNaN(n) ? undefined : n;
}

/**
 * The engine prints a UDP port (unsigned 16-bit, 0-65535) through a signed 16-bit formatter,
 * so any port above 32767 comes back as a negative decimal (e.g. `52931` prints as `-12605`;
 * confirmed against a real server, docs/PLAN.md §2.4). Undo that wraparound here rather than
 * exposing the raw signed value to callers.
 */
function unwrapSignedPort(port: number | undefined): number | undefined {
  return port !== undefined && port < 0 ? port + 65536 : port;
}

const ROW_SHAPES: Record<string, RegExp> = {
  num: /^\d+$/,
  score: /^-?\d+$/,
  ping: /^(-?\d+|CNCT|ZMBI)$/,
  guid: /^\d+$/,
  lastmsg: /^\d+$/,
  address: /^(\d{1,3}(\.\d{1,3}){3}:-?\d+|loopback|bot)$/,
  qport: /^-?\d+$/,
  rate: /^\d+$/,
};

/**
 * True when every single-token column of a row has the shape the engine prints. A reply whose UDP
 * packets arrived out of order, or with one missing, joins the start of one row to the end of
 * another (a name beside a stranger's half-IP like `10014.224.155`); such a row fails here.
 */
function rowLooksIntact(fields: Record<string, string>): boolean {
  return Object.entries(fields).every(([column, value]) => {
    const shape = ROW_SHAPES[column];
    return shape === undefined || shape.test(value);
  });
}

/**
 * The anchored per-row parse for a table with a `name` column (the 2026-10-04 fix, quirk (a)
 * and its note in docs/PLAN.md §2.4): `name` is the only column that can contain whitespace, so
 * the columns before it are the line's first tokens, the columns after it its last tokens, and
 * the name is the text between them, embedded spaces and all. Returns null when the line is too
 * short to be a row. Split out of `parseRconStatusTable` so `splitSplicedStatusLine` can
 * validate a repaired row with the exact logic the main loop parses it with.
 */
function anchoredFields(
  line: string,
  before: readonly string[],
  after: readonly string[],
): Record<string, string> | null {
  const tokens = [...line.matchAll(/\S+/g)];
  if (tokens.length < before.length + after.length) {
    return null; // not a player row (truncated or malformed)
  }
  const fields: Record<string, string> = {};
  before.forEach((columnName, idx) => {
    fields[columnName] = tokens[idx][0];
  });
  const afterTokens = tokens.slice(tokens.length - after.length);
  after.forEach((columnName, idx) => {
    fields[columnName] = afterTokens[idx][0];
  });
  const lastBefore = tokens[before.length - 1];
  const nameStart = lastBefore ? lastBefore.index + lastBefore[0].length : 0;
  const nameEnd = afterTokens.length > 0 ? afterTokens[0].index : line.length;
  fields['name'] = line.slice(nameStart, nameEnd).trim();
  // A GUID is all digits, but a row can print the name right against it (`750895vit^7`, seen
  // on a live server): no space, so the whole thing parses as the GUID and the name as empty.
  // Split the digits off; the rest is where the name begins. (A name that itself starts with
  // digits, glued on, can't be told apart — that stays as it was.)
  const glued = /^(\d+)(\D.*)$/s.exec(fields['guid'] ?? '');
  if (glued) {
    fields['guid'] = glued[1];
    fields['name'] = `${glued[2]}${line.slice(nameStart, nameEnd)}`.trim();
  }
  return fields;
}

/**
 * How far (in characters of the decoded reply — equal to bytes under single-byte CP1251/latin1)
 * a repaired splice's cut may sit from a reported print-chunk junction to count as physically
 * explained. The genuine drift is small: the eaten separator is `\n` (cut lands right at the
 * junction), or a `\r\n` pair loses only its `\n` (±1, the `\r` survives), and the junction may
 * sit a space or two before the next row's first token. 16 gives ~8x margin over that, while
 * staying tiny against the ~1293-byte spacing of real junctions (1303-byte datagrams minus the
 * 4-byte OOB prefix and `print\n` header, docs/PLAN.md §2.4) — a wider window would only hand
 * a nickname-crafting attacker a larger aiming band for free.
 */
const PRINT_CHUNK_CUT_TOLERANCE_BYTES = 16;

/**
 * Two rows can arrive as one physical line: the engine prints `status` through UDP-sized
 * print chunks, and when the newline between two rows falls exactly on a chunk boundary it is
 * sometimes eaten (or survives as a lone `\r`, which the line splitting above keeps inside the
 * line). Both rows are individually well-formed and every token anchor still lines up — the
 * first row's head, the second row's tail — so `rowLooksIntact` sees nothing wrong: one
 * poisoned row (the first player wearing a fragment of the raw reply as its name and the next
 * player's IP) and the next player silently missing from the list, which is how the original
 * 2026-11-28 bug recorded bans against the wrong IP.
 *
 * But splitting is not safe on suspicion alone: a crafted nickname (`X 9 1.2.3.4:80 7 7 5 6 7
 * 0 Z`) turns ONE intact line into two fully-valid-looking players — a ghost whose IP is the
 * address written into the name (attacker-chosen) plus a row with a fabricated slot that
 * shadows real players in the list. So a split must pass three independent gates; failing any
 * one returns null and the caller routes the whole line to the damage path:
 *
 *  1. POSITIONAL SHAPE — address candidates are counted POSITIONALLY: a token counts only
 *     where the address column can legally sit (numeric `lastmsg` before it, numeric
 *     `qport`/`rate` after, room for a row head before the run; the bots' `loopback`/`bot`
 *     forms pass the same check). A healthy row has one candidate; two or more mean a possible
 *     splice. Counting the shapes anywhere instead false-positives on healthy names like
 *     `bot hunter` and would drop that player on every retry.
 *  2. VALID, NAMED HALVES — every piece must parse as a complete row under the normal per-row
 *     logic AND keep a non-empty player name after color-strip/trim; a nameless half proves
 *     the cut landed inside the first row's name.
 *  3. PHYSICAL EVIDENCE — every cut must land within `PRINT_CHUNK_CUT_TOLERANCE_BYTES` of a
 *     print-chunk junction reported by the transport (`mergePackets`). A cut with no junction
 *     at its position cannot have been made by the engine's chunker — it is either a crafted
 *     nickname or a fragment parsed without junction evidence, and neither may be split.
 *
 * Slot ordering is checked separately by the caller (`splitSlotsPlausible`) because it needs
 * the next physical line. Residual risk (honest): a crafted nickname longer than any real
 * one, visible in the player list as status-line garbage, can still split if its embedded cut
 * happens to land within tolerance of a real chunk junction (a few percent of snapshots on a
 * busy server) AND the fabricated slot ordering happens to allow it — the head half then wears
 * the IP written in the name. `RconClient#status()` closes most of the gap afterwards by
 * cross-validating every split-repaired row against the OOB `getstatus` query: the whole
 * roster must line up with it (same player count, names agreeing slot rank by slot rank),
 * so a fabricated-slot ghost makes the roster one row too long and every flagged row is
 * dropped. What survives is documented at that call site.
 *
 * Returns `{parts: [line], cuts: []}` when the line is not a splice (parse it as-is), the
 * separate row texts plus their cuts when every gate checks out, and null when the line looks
 * spliced but any gate fails.
 */
function splitSplicedStatusLine(
  line: string,
  before: readonly string[],
  after: readonly string[],
  lineOffset: number,
  junctions: readonly number[],
): { parts: string[]; cuts: SplitRepairCut[] } | null {
  const addressAt = after.indexOf('address');
  if (addressAt === -1) {
    return { parts: [line], cuts: [] }; // no address column to anchor on: nothing to detect
  }
  const tokens = [...line.matchAll(/\S+/g)];
  const candidates: number[] = [];
  for (let idx = before.length + addressAt; idx < tokens.length; idx++) {
    if (rowTailAt(tokens, idx, after, addressAt)) {
      candidates.push(idx);
    }
  }
  if (candidates.length < 2) {
    return { parts: [line], cuts: [] }; // one legal address (or none): an ordinary row
  }
  // Row 1's tail is the `after`-shaped run around the first candidate.
  const tailStart = candidates[0] - addressAt;
  const tailEnd = candidates[0] + (after.length - 1 - addressAt);
  if (tailStart < before.length || tailEnd + 1 >= tokens.length) {
    return null; // row 1's tail has no room for its head or runs off the end
  }
  const row2Start = tokens[tailEnd + 1].index;
  // Physical evidence first: only the engine's chunker may cut a line, and where it cut is
  // recorded. No junction here (including the no-junctions case: single-packet reply, or a
  // caller parsing a fragment) → never split, route to damagedRows.
  const cutOffset = lineOffset + row2Start;
  const junctionDistance = nearestJunctionDistance(cutOffset, junctions);
  if (
    junctionDistance === null ||
    junctionDistance > PRINT_CHUNK_CUT_TOLERANCE_BYTES
  ) {
    return null;
  }
  const cut: SplitRepairCut = { cutOffset, junctionDistance };
  const row1 = line.slice(0, row2Start);
  if (!splitRowIsValid(row1, before, after)) {
    return null;
  }
  const rest = line.slice(row2Start);
  if (candidates.length > 2) {
    // Further splice in the remainder: same repair, one candidate fewer each time; its own
    // cut gets its own junction check at the shifted offset.
    const further = splitSplicedStatusLine(
      rest,
      before,
      after,
      lineOffset + row2Start,
      junctions,
    );
    return further === null
      ? null
      : { parts: [row1, ...further.parts], cuts: [cut, ...further.cuts] };
  }
  if (!splitRowIsValid(rest, before, after)) {
    return null; // the second row doesn't check out — don't mis-split
  }
  return { parts: [row1, rest], cuts: [cut] };
}

/**
 * Distance in bytes from `cutOffset` (into the full reply) to the nearest print-chunk
 * junction, or null when there are no junctions at all. The caller's tolerance check on this
 * distance is gate 3 of `splitSplicedStatusLine`; the distance itself also feeds the
 * `onSplitRepaired` audit record.
 */
function nearestJunctionDistance(
  cutOffset: number,
  junctions: readonly number[],
): number | null {
  let best: number | null = null;
  for (const junction of junctions) {
    const distance = Math.abs(cutOffset - junction);
    if (best === null || distance < best) {
      best = distance;
    }
  }
  return best;
}

/**
 * True when the columns after `name` line up as a row tail with `tokens[addressIndex]` in the
 * address column: numeric `lastmsg` immediately before, numeric `qport`/`rate` after, every
 * column's shape matching the token at its offset. This positional check is what keeps a
 * name-level `bot` from counting as an address — its neighbours are words, not the numeric
 * columns a real address is flanked by.
 */
function rowTailAt(
  tokens: RegExpMatchArray[],
  addressIndex: number,
  after: readonly string[],
  addressAt: number,
): boolean {
  const start = addressIndex - addressAt;
  const end = addressIndex + (after.length - 1 - addressAt);
  if (start < 0 || end >= tokens.length) {
    return false;
  }
  return after.every((columnName, offset) => {
    const shape = ROW_SHAPES[columnName];
    return shape === undefined || shape.test(tokens[start + offset][0]);
  });
}

/**
 * True when one text of a repaired split parses as a whole intact row under the normal per-row
 * logic AND still has a player name after color-strip/trim — gate 2 of `splitSplicedStatusLine`.
 * A nameless half proves the cut shredded the first row's name (e.g. `aa 1 bot 7 77 8 9 123
 * 456` would split into a ghost named `aa` plus a nameless row). Note this gate alone is not
 * enough: a crafted nickname can leave both halves named, so the physical-evidence gate and
 * the caller's slot-order check stand alongside it.
 */
function splitRowIsValid(
  line: string,
  before: readonly string[],
  after: readonly string[],
): boolean {
  const fields = anchoredFields(line, before, after);
  if (fields === null || !rowLooksIntact(fields)) {
    return false;
  }
  return stripColorCodes(fields['name'] ?? '').trim() !== '';
}

function fieldsToPlayer(fields: Record<string, string>): StatusPlayer | null {
  const num = toInt(fields['num']);
  if (num === undefined) {
    return null;
  }
  const address = fields['address'] ?? '';
  const lastColon = address.lastIndexOf(':');
  const ip =
    lastColon > -1 ? address.slice(0, lastColon) : address || undefined;
  const port =
    lastColon > -1
      ? unwrapSignedPort(toInt(address.slice(lastColon + 1)))
      : undefined;

  return {
    num,
    score: toInt(fields['score']) ?? 0,
    ping: toInt(fields['ping']) ?? 0,
    name: stripColorCodes(fields['name'] ?? '').trim(),
    guid: fields['guid'] || undefined,
    lastmsg: toInt(fields['lastmsg']),
    ip,
    port,
    qport: toInt(fields['qport']),
    rate: toInt(fields['rate']),
  };
}

export interface StatusParseOptions {
  /**
   * Offsets into `raw` where each subsequent UDP print packet's body begins — the print-chunk
   * boundaries of the reply, as reported by `mergePackets` (`OobPacket.bodyJunctions`). A
   * spliced row's missing separator can only be a chunk boundary, so without this evidence a
   * detected splice is never repaired (docs/PLAN.md §2.4): pass it only when `raw` is the
   * full body of one multi-packet reply, in the very string these offsets refer to.
   */
  printChunkJunctions?: readonly number[];
  /**
   * Audit hook fired once per ACCEPTED spliced-line repair, with the raw physical line and
   * every cut made in it (offset into `raw` + distance to the nearest junction). Never fires
   * for refused or damaged splits — see `RconClientOptions.onSplitRepaired`.
   */
  onSplitRepaired?: (line: string, cuts: SplitRepairCut[]) => void;
}

/**
 * Parses the text response of `rcon status` — the detailed player table (with IPs) used for
 * report enrichment (docs/PLAN.md §5.3), as opposed to the public OOB `getstatus` query.
 * Pass `printChunkJunctions` (from the transport) to allow spliced-row repair; callers that
 * parse fragments or replies without junction evidence get the pre-fix-safe behavior: a
 * detected splice is routed to `damagedRows`, never split.
 */
export function parseRconStatusTable(
  raw: string,
  options?: StatusParseOptions,
): ServerStatus {
  const junctions = options?.printChunkJunctions ?? [];
  // Split lines keeping each line's original offset in `raw`, so a split point's position can
  // be compared against the transport's chunk junctions. Content is exactly what
  // `raw.replace(/\r\n/g, '\n').split('\n')` produced: `\r\n` pairs act as separators, a lone
  // `\r` stays inside its line. Offsets stay in `raw`'s coordinate space — single-byte
  // CP1251/latin1 means char offsets equal byte offsets, and junctions come from the same
  // decoded string anyway (see `OobPacket.bodyJunctions`).
  const lines: string[] = [];
  const lineStarts: number[] = [];
  let cursor = 0;
  const lineBreak = /\r\n|\n/g;
  let breakMatch: RegExpExecArray | null;
  while ((breakMatch = lineBreak.exec(raw)) !== null) {
    lines.push(raw.slice(cursor, breakMatch.index));
    lineStarts.push(cursor);
    cursor = breakMatch.index + breakMatch[0].length;
  }
  lines.push(raw.slice(cursor));
  lineStarts.push(cursor);

  let mapName: string | undefined;
  let hostname: string | undefined;
  let separatorIndex = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const mapMatch = /^map:\s*(.+)$/i.exec(line);
    if (mapMatch) {
      mapName = mapMatch[1].trim();
    }
    const hostMatch = /^hostname:\s*(.+)$/i.exec(line);
    if (hostMatch) {
      hostname = hostMatch[1].trim();
    }
    if (i > 0 && /^-{2,}(\s+-{2,})*\s*$/.test(line.trim())) {
      separatorIndex = i;
      break;
    }
  }

  if (separatorIndex === -1) {
    return { raw, mapName, hostname, players: [] };
  }

  const headerLine = lines[separatorIndex - 1];
  const columns = columnBoundsFromSeparator(lines[separatorIndex]);
  const columnNames = columns.map(({ start, end }) =>
    headerLine.slice(start, end).trim().toLowerCase(),
  );
  // Column widths can't be trusted for any data row (docs/PLAN.md §2.4, quirk (a) and the
  // 2026-10-04 note): some builds print rows a character or more off from their own header, and a
  // name longer than its column — common once color codes count, e.g. `^^20Persian^^51Gulf^7` —
  // pushes everything after it to the right. But `name` is the only column that can contain
  // whitespace; every other value is a single token. So the columns before `name` are the first
  // tokens of the line, the columns after it are the last tokens, and the name is exactly the
  // text between them, embedded spaces and all.
  const nameIndex = columnNames.indexOf('name');

  const players: StatusPlayer[] = [];
  const damagedRows: string[] = [];
  for (let i = separatorIndex + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') {
      continue;
    }
    if (nameIndex === -1) {
      // No name column to anchor on: fall back to the header's fixed widths.
      const fields: Record<string, string> = {};
      columns.forEach(({ start, end }, idx) => {
        const isLastColumn = idx === columns.length - 1;
        fields[columnNames[idx]] = (
          isLastColumn ? line.slice(start) : line.slice(start, end)
        ).trim();
      });
      const player = fieldsToPlayer(fields);
      if (player) {
        players.push(player);
      }
      continue;
    }
    const before = columnNames.slice(0, nameIndex);
    const after = columnNames.slice(nameIndex + 1);
    // Two legal address candidates in one line mean two rows arrived spliced into one physical
    // line (docs/PLAN.md §2.4). The split must pass every gate inside `splitSplicedStatusLine`
    // — positional shape, non-empty names, and print-chunk-boundary evidence (needs the
    // line's offset in the full reply + the transport's junctions) — otherwise the line goes
    // to the damage path (drop + retry + onDamagedStatus) rather than risk a fabricated row.
    const split = splitSplicedStatusLine(
      line,
      before,
      after,
      lineStarts[i] ?? 0,
      junctions,
    );
    if (split === null) {
      damagedRows.push(line);
      continue;
    }
    const { parts, cuts } = split;
    const rowPlayers: StatusPlayer[] = [];
    let damaged = false;
    for (const part of parts) {
      const fields = anchoredFields(part, before, after);
      if (fields === null) {
        continue; // not a player row (truncated or malformed)
      }
      if (!rowLooksIntact(fields)) {
        damaged = true;
        break;
      }
      const player = fieldsToPlayer(fields);
      if (player) {
        rowPlayers.push(player);
      }
    }
    // Slot-order gate: CoD2 prints status rows in ascending slot order, so a repair may not
    // produce descending slots — neither within the split, nor against the next physical
    // line's slot when that line parses a row at all. (This is what stops a crafted
    // nickname's fabricated middle row from shadowing a real player's slot.)
    if (
      !damaged &&
      parts.length > 1 &&
      !splitSlotsPlausible(rowPlayers, lines[i + 1], before, after)
    ) {
      damaged = true;
    }
    if (damaged) {
      damagedRows.push(line);
    } else {
      if (parts.length > 1) {
        // Provenance: mark every player produced from a repaired splice so `status()` can
        // cross-validate them against the OOB `getstatus` query before returning (see there).
        for (const player of rowPlayers) {
          player.splitRepaired = true;
        }
        // Audit: record the accepted repair — raw line plus every cut — never for refused
        // or damaged splits. This fires per ACCEPTED PARSE: `status()` parses up to three
        // replies, so one real field condition can log several times, including inside
        // replies that are later discarded for having more damage. Known audit noise —
        // informational only; callers mask the line (the gateway applies `maskAddress`).
        options?.onSplitRepaired?.(line, cuts);
      }
      players.push(...rowPlayers);
    }
  }

  return { raw, mapName, hostname, players, damagedRows };
}

/**
 * Slot-order invariant for a repaired split: the split's own slots must ascend, and the last
 * one must stay below the slot of the NEXT physical line whenever that line looks like a row
 * (first token shaped like `num` and the token count parses). The engine prints slots
 * ascending, so any descending pair proves one side fabricated — a crafted nickname's ghost
 * row (docs/PLAN.md §2.4) almost always breaks here. A next line that doesn't parse at all
 * (blank, or mid-line packet damage with a non-numeric head) imposes no constraint.
 */
function splitSlotsPlausible(
  players: readonly StatusPlayer[],
  nextLine: string | undefined,
  before: readonly string[],
  after: readonly string[],
): boolean {
  for (let i = 1; i < players.length; i++) {
    if ((players[i - 1]?.num ?? 0) >= (players[i]?.num ?? 0)) {
      return false;
    }
  }
  if (nextLine === undefined || nextLine.trim() === '') {
    return true;
  }
  const nextFields = anchoredFields(nextLine, before, after);
  if (nextFields === null) {
    return true;
  }
  const nextNum = ROW_SHAPES['num'].test(nextFields['num'] ?? '')
    ? toInt(nextFields['num'])
    : undefined;
  const last = players[players.length - 1];
  if (nextNum !== undefined && last !== undefined && last.num >= nextNum) {
    return false;
  }
  return true;
}
