import type { ServerConfig } from '@cod2admin/admin-store';
import {
  plainDisplayName,
  stripColorCodes,
  type RconClient,
  type StatusPlayer,
} from '@cod2admin/rcon-client';
import { parseCvarReply } from '../lib/custom-functions.js';
import {
  MapStartTracker,
  mapStartFromSnapshots,
  parseTimeLimit,
  timeLimitCvar,
} from './map-clock.js';
import type { GatewayDeps } from '../lib/deps.js';
import type { PlayerDto, StatusResponse } from './api-types.js';
import type { ChatFeed } from './chat-feed.js';
import { toPlayerDto } from './dto.js';
import { StatusWatcher } from './status-watcher.js';

function teamMark(
  team: number | undefined,
): { team: 'axis' | 'allies' | 'spectator' } | undefined {
  if (team === 1) return { team: 'axis' };
  if (team === 2) return { team: 'allies' };
  if (team === 3) return { team: 'spectator' };
  return undefined;
}

/** Per-user cap on actions that reach a game server or the database (docs/PLAN-miniapp.md §8). */
export const ACTION_LIMIT = { max: 20, windowMs: 10_000 };

/**
 * A fixed-window counter per Telegram user — on top of rcon-client's own outgoing-packet limiter,
 * so a double-tapping or buggy client gets told to slow down instead of queueing a pile of RCON
 * commands.
 */
export class ActionLimiter {
  private readonly windows = new Map<
    number,
    { start: number; count: number }
  >();

  constructor(
    private readonly limit = ACTION_LIMIT,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts one action; `false` once the user is over the limit for the current window. */
  take(telegramId: number): boolean {
    const now = this.now();
    const window = this.windows.get(telegramId);
    if (!window || now - window.start >= this.limit.windowMs) {
      this.windows.set(telegramId, { start: now, count: 1 });
      return true;
    }
    window.count++;
    return window.count <= this.limit.max;
  }
}

/** How much of the note list the live player marks look at — far more than any server has. */
const MAX_INDEXED_NOTES = 5000;
/** How long a server's game mode is trusted for while the map stays the same. */
/** How far back the snapshots are read for a map's start, and how often a failed lookup is retried. */
const SNAPSHOT_LOOKBACK_MS = 3 * 3_600_000;
const SNAPSHOT_RETRY_MS = 30_000;
const GAMETYPE_MAX_AGE_MS = 5 * 60_000;

/** What notes are filed under for a name: lower case, no colour codes. */
export function noteNameKey(name: string): string {
  return plainDisplayName(name).toLowerCase();
}

/** Things only `main.ts` has — the bot and the text encoding. Absent in tests that don't need them. */
export interface MiniAppIntegrations {
  /** Starts reading a server's log (`startReportTailer`). */
  startTailer?(server: ServerConfig): void;
  decode?(bytes: Buffer): string;
  /** Closes a report's Telegram card, if it has one. */
  closeReportCard?(reportId: number, text: string): Promise<void>;
}

/**
 * What the Mini App keeps while the bot runs: one chat feed and one status watcher per server,
 * made on first use — servers come and go with `/addserver`/`/removeserver`.
 */
export class MiniAppState {
  private readonly statusWatchers = new Map<string, StatusWatcher>();
  readonly limiter = new ActionLimiter();
  /** Why the last update from the app failed, until the next try. */
  updateProblem: string | null = null;
  /** The update this process is downloading or applying, for the app's progress bar. */
  updateProgress: {
    tag: string;
    phase: 'downloading' | 'applying';
    received: number;
    total: number | null;
    attempt: number;
    attempts: number;
    retrying: boolean;
  } | null = null;
  /**
   * The game mode per server: it only changes with the map, so it's read once per map (and again
   * after a while, in case an admin changed it some other way) instead of on every status poll.
   */
  private readonly gametypes = new Map<
    string,
    {
      map: string | null;
      gametype: string | null;
      timeLimit: number | undefined;
      at: number;
    }
  >();
  private readonly mapStarts = new MapStartTracker();
  /** Per server, what each slot looked like on the last poll — to notice a name that changes alone. */
  private readonly lastSeen = new Map<
    string,
    Map<number, { name: string; ip: string | undefined }>
  >();
  private readonly snapshotStarts = new Map<
    string,
    { map: string; startedAt: number | undefined; at: number }
  >();
  /** `kind:value` → on the watchlist, for marking players live. Reloaded after any note change. */
  private noteIndex: Promise<Map<string, boolean>> | undefined;

  constructor(
    private readonly deps: GatewayDeps,
    readonly integrations: MiniAppIntegrations = {},
  ) {}

  invalidateNotes(): void {
    this.noteIndex = undefined;
  }

  private notes(): Promise<Map<string, boolean>> {
    this.noteIndex ??= this.deps.adminStore
      .searchPlayerNotes({ limit: MAX_INDEXED_NOTES })
      .then((notes) => {
        const index = new Map<string, boolean>();
        for (const { kind, value, watch } of notes) {
          const key = `${kind}:${value}`;
          index.set(key, watch || index.get(key) === true);
        }
        return index;
      })
      .catch((error: unknown) => {
        // Marks are a convenience: the player list must not fail over them.
        console.error('Mini App: loading player notes failed:', error);
        this.noteIndex = undefined;
        return new Map<string, boolean>();
      });
    return this.noteIndex;
  }

  private noteMarks(
    player: StatusPlayer,
    index: Map<string, boolean>,
  ): { noted?: true; watched?: true } {
    const keys = [`name:${noteNameKey(player.name)}`];
    if (player.guid && player.guid !== '0') {
      keys.push(`guid:${player.guid}`);
    }
    if (player.ip) {
      keys.push(`ip:${player.ip}`);
    }
    const found = keys.filter((key) => index.has(key));
    if (found.length === 0) {
      return {};
    }
    return {
      noted: true,
      ...(found.some((key) => index.get(key)) ? { watched: true } : {}),
    };
  }

  rcon(alias: string): RconClient | undefined {
    return this.deps.rconClients.get(alias);
  }

  /** `undefined` when the bot doesn't read this server's log — an RCON-only install has no chat. */
  chatFeed(alias: string): ChatFeed | undefined {
    return this.deps.chatFeeds.get(alias);
  }

  statusWatcher(alias: string): StatusWatcher {
    let watcher = this.statusWatchers.get(alias);
    if (!watcher) {
      watcher = new StatusWatcher(() => this.fetchStatus(alias));
      this.statusWatchers.set(alias, watcher);
    }
    return watcher;
  }

  /**
   * Plain name of the connected spectator, or null when the bot is off.
   * A lookup failure leaves the list unmarked instead of failing the status.
   */
  private async gameBotName(alias: string): Promise<string | null> {
    try {
      const watch = (await this.deps.adminStore.getServer(alias))?.watch;
      if (!watch?.enabled) return null;
      const name = stripColorCodes(watch.spectatorName).trim();
      return name.length > 0 ? name : null;
    } catch (error: unknown) {
      console.error('Mini App: loading the game bot name failed:', error);
      return null;
    }
  }

  /**
   * Players as the app shows them: IP details, marks from notes and the
   * watchlist, and `[bot]` when this server's spectator is on and the name
   * matches.
   */
  async playerDtos(
    players: readonly StatusPlayer[],
    alias?: string,
  ): Promise<PlayerDto[]> {
    const [notes, botName] = await Promise.all([
      this.notes(),
      alias ? this.gameBotName(alias) : Promise.resolve(null),
    ]);
    const teams =
      alias && botName !== null
        ? this.deps.watchSupervisor?.playerTeams(alias)
        : undefined;
    return players.map((player) => ({
      ...toPlayerDto(player, this.deps),
      ...this.noteMarks(player, notes),
      ...(botName !== null && stripColorCodes(player.name).trim() === botName
        ? { bot: true as const }
        : {}),
      ...teamMark(teams?.get(player.num)),
    }));
  }

  /** The mode and time limit now; read once per map like the mode (see `gametypes`). */
  async modeInfo(
    alias: string,
    rcon: RconClient,
    map: string | null,
  ): Promise<{ gametype: string | null; timeLimit: number | undefined }> {
    const known = this.gametypes.get(alias);
    if (
      known &&
      known.map === map &&
      Date.now() - known.at < GAMETYPE_MAX_AGE_MS
    ) {
      return known;
    }
    try {
      const cvars = (await rcon.getStatus()).cvars;
      const gametype = cvars['g_gametype'] ?? cvars['gametype'] ?? null;
      // The limit isn't in the public status reply, so it's asked for over rcon.
      const cvar = timeLimitCvar(gametype);
      const timeLimit = cvar
        ? await rcon
            .rcon(cvar)
            .then((reply) => parseTimeLimit(parseCvarReply(reply, cvar)))
            .catch(() => undefined)
        : undefined;
      this.gametypes.set(alias, { map, gametype, timeLimit, at: Date.now() });
      return { gametype, timeLimit };
    } catch {
      // The mode is a nicety on the player list: not worth failing the list over.
      return known?.map === map
        ? known
        : { gametype: null, timeLimit: undefined };
    }
  }

  /**
   * What the app needs to count down the map: its time limit, and when we saw it start. Both are
   * left out when the map is unlimited, the mode has no per-map clock, or the start is unknown.
   */
  async mapClock(
    alias: string,
    map: string | null,
    timeLimit: number | undefined,
  ): Promise<{ timeLimitMinutes?: number; mapStartedAt?: string }> {
    if (timeLimit === undefined || map === null) {
      return {};
    }
    const startedAt =
      this.mapStarts.observe(alias, map) ??
      (await this.snapshotStart(alias, map));
    return startedAt !== undefined
      ? {
          timeLimitMinutes: timeLimit,
          mapStartedAt: new Date(startedAt).toISOString(),
        }
      : {};
  }

  /** The start from the saved snapshots; an unknown one is looked up again only every so often. */
  private async snapshotStart(
    alias: string,
    map: string,
  ): Promise<number | undefined> {
    const known = this.snapshotStarts.get(alias);
    if (
      known?.map === map &&
      (known.startedAt !== undefined ||
        Date.now() - known.at < SNAPSHOT_RETRY_MS)
    ) {
      return known.startedAt;
    }
    let startedAt: number | undefined;
    try {
      const since = new Date(Date.now() - SNAPSHOT_LOOKBACK_MS);
      startedAt = mapStartFromSnapshots(
        await this.deps.adminStore.listServerSnapshots(alias, since),
        map,
      );
    } catch {
      startedAt = undefined; // the countdown is a nicety: no history, no countdown
    }
    this.snapshotStarts.set(alias, { map, startedAt, at: Date.now() });
    return startedAt;
  }

  /**
   * Logs the raw `status` row of a slot whose name changed while its IP stayed the same. That's
   * a rename — or a damaged reply (a table split over several UDP packets, a neighbour's odd
   * name), which only the raw row can tell apart. The address is left out of the log.
   */
  private noteNameChanges(
    alias: string,
    status: { raw: string; players: readonly StatusPlayer[] },
  ): void {
    const before = this.lastSeen.get(alias);
    const now = new Map<number, { name: string; ip: string | undefined }>();
    for (const player of status.players) {
      const ip = player.ip;
      const old = before?.get(player.num);
      if (
        old &&
        old.name !== player.name &&
        old.ip !== undefined &&
        old.ip === ip
      ) {
        // Spliced rows (docs/PLAN.md §2.4) and crafted nicknames can carry more than one
        // address-shaped token in a physical row, so mask EVERY IPv4 occurrence — `ip:port`
        // (as one token) and bare IPv4 too — not just the first `ip:port`. The lookarounds
        // keep partial digits of longer numbers out of the mask.
        const row =
          status.raw
            .split(/\r?\n/)
            .find((line) => new RegExp(`^\\s*${player.num}\\s`).test(line))
            ?.replace(
              /(?<!\d)\d{1,3}(?:\.\d{1,3}){3}(?::\-?\d+)?(?!-?\d)/g,
              '<address>',
            ) ?? '';
        console.warn(
          `Mini App: slot ${player.num} on "${alias}" changed name "${old.name}" -> "${player.name}" with the same IP; raw row: ${JSON.stringify(row)}`,
        );
      }
      now.set(player.num, { name: player.name, ip });
    }
    this.lastSeen.set(alias, now);
  }

  async fetchStatus(alias: string): Promise<StatusResponse> {
    const rcon = this.rcon(alias);
    if (!rcon) {
      throw new Error(`Server "${alias}" is no longer configured.`);
    }
    const status = await rcon.status();
    const mapName = status.mapName ?? null;
    this.noteNameChanges(alias, status);
    const { gametype, timeLimit } = await this.modeInfo(alias, rcon, mapName);
    return {
      server: alias,
      hostname: status.hostname ?? null,
      mapName,
      gametype,
      ...(await this.mapClock(alias, mapName, timeLimit)),
      players: await this.playerDtos(status.players, alias),
      fetchedAt: new Date().toISOString(),
    };
  }
}
