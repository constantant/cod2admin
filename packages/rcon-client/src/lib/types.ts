import type { TextEncoding } from './text-encoding.js';

export interface RconClientOptions {
  host: string;
  port: number;
  password: string;
  /** Time one attempt waits for the first reply packet before retrying/giving up, in ms. Default 1000. */
  timeoutMs?: number;
  /** Retries on timeout before rejecting (UDP packets can be silently dropped). Default 7. */
  retries?: number;
  /** Pause between a timed-out attempt and the next, in ms. Default 300. */
  retryDelayMs?: number;
  /** How long to wait for further packets of a multi-packet reply, in ms. Default 150. */
  multiPacketWaitMs?: number;
  /**
   * Encoding of text sent (commands, `say` text) and received (player names, output) — see
   * text-encoding.ts. Default `latin1`, which passes bytes through unchanged.
   */
  encoding?: TextEncoding;
  /** Minimum delay enforced between outgoing packets, in ms — see §8 of docs/PLAN.md. Default 100. */
  minSendIntervalMs?: number;
  /** How long `map()`'s single attempt waits for a reply before checking `getinfo`, in ms. Default 3000. */
  mapReplyTimeoutMs?: number;
  /** Called with the raw reply and bad rows whenever a `status` table came back damaged. */
  onDamagedStatus?: (
    raw: string,
    damagedRows: string[],
    attempt: number,
  ) => void;
  /**
   * Audit hook: fires once per ACCEPTED spliced-line repair with the raw physical line and
   * every cut that was made in it (offset into the reply + distance to the nearest print-chunk
   * junction). Refused or damaged splits never fire it. Splits are rare and evidence-backed,
   * so this is meant for logging/monitoring the repair machinery in the field (docs/PLAN.md
   * §2.4) — every repaired row still has to pass `status()`'s OOB cross-validation.
   */
  onSplitRepaired?: (line: string, cuts: SplitRepairCut[]) => void;
}

/** One cut made when repairing a spliced `status` line (see `RconClientOptions.onSplitRepaired`). */
export interface SplitRepairCut {
  /** Offset of the cut into the full raw reply — `bodyJunctions`' coordinate space. */
  cutOffset: number;
  /** Bytes from the cut to the nearest print-chunk junction (always within tolerance). */
  junctionDistance: number;
}

export type CvarMap = Record<string, string>;

/** Player entry from the public OOB `getstatus` query — no IP (protocol never exposes it here). */
export interface OobStatusPlayer {
  score: number;
  ping: number;
  name: string;
  /**
   * Client slot IMPLIED by the line's position in the `getstatus` response — the engine
   * prints connected clients in ascending slot order but never prints the slot itself. The
   * index equals the real slot only while occupied slots are dense from 0; a roster gap
   * shifts every later line, so this is an approximation whose mis-matches fail safe
   * (docs/PLAN.md §2.4). Only present when the caller parsed the line with its position
   * (`parseOobPlayerLine(line, slot)`).
   */
  slot?: number;
}

/** Player entry from `rcon status` — includes IP, used for report enrichment (docs/PLAN.md §5.3). */
export interface StatusPlayer {
  num: number;
  score: number;
  ping: number;
  name: string;
  /**
   * Not present on every server/build — docs/PLAN.md §2.4 originally assumed this was only
   * obtainable via log-tailing, but at least one real server config exposes it directly here.
   * `'0'` means no valid GUID (masterserver-unavailable — §2.4), same as the log-tailer case.
   */
  guid?: string;
  lastmsg?: number;
  ip?: string;
  port?: number;
  qport?: number;
  rate?: number;
  /**
   * Set only on players produced by repairing a spliced physical line (docs/PLAN.md §2.4):
   * the newline between rows was eaten at a print-chunk boundary and the repair passed all
   * parser gates. `RconClient#status()` cross-checks flagged players against the OOB
   * `getstatus` query before returning them; normal rows never carry this field.
   */
  splitRepaired?: true;
}

export interface ServerStatus {
  raw: string;
  mapName?: string;
  hostname?: string;
  players: StatusPlayer[];
  /** Table rows that failed the shape check (a damaged reply) and were left out of `players`. */
  damagedRows?: string[];
}
