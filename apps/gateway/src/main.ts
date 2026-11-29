import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { InputFile } from 'grammy';
import {
  createAdminStore,
  createMcpRepository,
  migrate as migrateAdminStore,
} from '@cod2admin/admin-store';
import {
  createBanStore,
  migrate as migrateBanStore,
} from '@cod2admin/ban-store';
import type { GameLogTailer } from '@cod2admin/log-tailer';
import { decodeText, RconClient } from '@cod2admin/rcon-client';
import { ReportAntiSpam } from '@cod2admin/report-pipeline';
import type { SessionLookup } from '@cod2admin/report-pipeline';
import { createBot } from './lib/bot.js';
import { loadConfig } from './lib/config.js';
import type { GatewayDeps, UpdateFeatureConfig } from './lib/deps.js';
import { startExpiryPoller } from './lib/expiry-poller.js';
import { MapChangeTimeouts } from './lib/map-change-timeouts.js';
import {
  ChatTemplates,
  CHAT_TEMPLATES_SETTING_KEY,
  parseChatTemplates,
} from './lib/chat-templates.js';
import {
  KNOWN_PLAYERS_SETTING_KEY,
  KnownPlayers,
  parseKnownEnabled,
} from './lib/known-players.js';
import {
  parseVpnKickSettings,
  VPN_KICK_SETTING_KEY,
  VpnKicker,
} from './lib/vpn-kick.js';
import {
  AsnDatabase,
  dbIpAsnDownloadUrl,
  dbIpCityDownloadUrl,
  GeoIpDatabase,
  GeoIpUpdater,
  NO_COUNTRY_LOOKUP,
  NO_PROVIDER_LOOKUP,
  parseAsnDatabase,
  parseCityDatabase,
} from './lib/geoip.js';
import {
  DEFAULT_TELEGRAM_RELAYS,
  DIRECT_TELEGRAM_ROOT,
  describeRoute,
  parseRouteSettings,
  probeRoute,
  ROUTES_SETTING_KEY,
  routesFrom,
  selectWorkingRoute,
  startPreferredRouteCheck,
  TelegramRouter,
  type TelegramRouteSettings,
} from './lib/telegram-routes.js';
import { createGithubReleaseClient } from './lib/github-releases.js';
import { ReportQueue } from './lib/report-queue.js';
import { startReportTailer, startReportTailers } from './lib/report-tailers.js';
import {
  closeReportCard,
  ReportRegistry,
  WatchCardSender,
} from './lib/reports.js';
import { startWatchSupervisor } from './watch/supervisor.js';
import { startSnapshotPoller } from './lib/snapshot-poller.js';
import { checkPendingUpdateOnBoot } from './lib/update-boot-check.js';
import { UpdateRegistry } from './lib/update-registry.js';
import {
  NO_VPN_LOOKUP,
  parseVpnNetworks,
  VPN_NETWORKS_SETTING_KEY,
  VpnListUpdater,
  VpnRangeDatabase,
} from './lib/vpn-ranges.js';
import { startVersionCheckPoller } from './lib/version-check-poller.js';
import { APP_BUTTON_TEXT } from './lib/commands/app.js';
import {
  fetchClientDocument,
  loadClientMetadata,
} from './mcp/client-metadata.js';
import { McpSessions } from './mcp/sessions.js';
import { resolveMapPreview } from './watch/match-summary.js';
import { Pool as BackupPool, holdGatewayPresence } from '@cod2admin/backup';
import { getRunningVersion } from './lib/version.js';
import { BackupManager } from './backup/manager.js';
import { backupDirFromEnv, createBackupService } from './backup/service.js';
import { ChatFeeds } from './miniapp/chat-feed.js';
import { startMiniAppServer } from './miniapp/server.js';

const config = loadConfig();

await migrateAdminStore(config.databaseUrl);
await migrateBanStore(config.databaseUrl);

// Lets `cod2admin-backup import` see that a gateway is running (docs/PLAN-backup.md §5). A shared
// advisory lock on a connection of its own: it never blocks another gateway.
await holdGatewayPresence(
  new BackupPool({ connectionString: config.databaseUrl }),
);

const adminStore = createAdminStore(
  config.databaseUrl,
  config.secretsEncryptionKey,
);
const banStore = createBanStore(config.databaseUrl);

if (config.ownerTelegramId !== undefined) {
  const result = await adminStore.claimOwner(config.ownerTelegramId);
  if (result === 'claimed') {
    console.log(
      `Bootstrapped owner from OWNER_TELEGRAM_ID: ${config.ownerTelegramId}`,
    );
  }
}

await adminStore.upsertServer({
  alias: config.serverAlias,
  rconHost: config.rcon.host,
  rconPort: config.rcon.port,
  rconPassword: config.rcon.password,
  logSourceConfig: config.logPath,
});

const createRconClient = (server: {
  host: string;
  port: number;
  password: string;
}) =>
  new RconClient({
    ...server,
    encoding: config.textEncoding,
    onDamagedStatus: (raw, rows, attempt) =>
      console.warn(
        `rcon status reply damaged (attempt ${attempt}); bad rows: ${JSON.stringify(rows.map(maskAddress))}; raw reply: ${JSON.stringify(maskAddress(raw))}`,
      ),
    onSplitRepaired: (line, cuts) =>
      console.warn(
        `rcon status spliced row repaired at print-chunk cut(s) ${JSON.stringify(cuts)}; line: ${JSON.stringify(maskAddress(line))}`,
      ),
  });

/** Keeps IPs out of the log: the last two octets of any address are blanked. */
const maskAddress = (text: string): string =>
  text.replace(/\b(\d{1,3}\.\d{1,3})\.\d{1,3}\.\d{1,3}/g, '$1.x.x');

const servers = await adminStore.listServers();
const rconClients = new Map(
  servers.map((server) => [
    server.alias,
    createRconClient({
      host: server.rconHost,
      port: server.rconPort,
      password: server.rconPassword,
    }),
  ]),
);

const claimSecret = randomBytes(16).toString('hex');
console.log(
  `/claim secret (use this in Telegram if OWNER_TELEGRAM_ID wasn't set): ${claimSecret}`,
);

// Self-update (docs/PLAN.md §13.2/§13.3) — disabled (undefined) unless install.sh wrote
// UPDATE_STAGING_DIR (§13.5's $STAGING_DIR). applyUpdateScriptPath is derived, not a second env
// var: bin/ and staging/ are always siblings under $INSTALL_DIR by that layout.
const updateConfig: UpdateFeatureConfig | undefined = config.updateStagingDir
  ? {
      stagingDir: config.updateStagingDir,
      applyUpdateScriptPath: path.join(
        path.dirname(config.updateStagingDir),
        'bin',
        'apply-update.sh',
      ),
    }
  : undefined;

// IP → country labels (lib/geoip.ts). The downloaded database goes in the staging dir: it's the
// one directory the service user can write to on a real install (install.sh makes the rest of
// $INSTALL_DIR root-owned), and apply-update.sh only ever deletes the release tarball it applied.
const geoipDatabase = new GeoIpDatabase();
if (config.geoip.enabled) {
  // GEOIP_CITY_ENABLED swaps in the city database, which also has the country — one or the other.
  const geoipUpdater = new GeoIpUpdater({
    database: geoipDatabase,
    filePath:
      config.geoip.dbPath ??
      path.join(
        config.updateStagingDir ?? tmpdir(),
        config.geoip.city ? 'dbip-city-lite.mmdb' : 'dbip-country-lite.mmdb',
      ),
    autoDownload: config.geoip.dbPath === undefined,
    ...(config.geoip.city
      ? {
          parse: parseCityDatabase,
          downloadUrl: dbIpCityDownloadUrl,
          label: 'IP city database',
        }
      : {}),
  });
  // Not awaited: a slow or failed download must never delay the bot's start.
  void geoipUpdater.start();
}
// IP → provider, from DB-IP's ASN database — same vendor, place and refresh as the country one.
const asnDatabase = new AsnDatabase();
if (config.geoip.enabled) {
  const asnUpdater = new GeoIpUpdater({
    database: asnDatabase,
    filePath:
      config.geoip.asnDbPath ??
      path.join(config.updateStagingDir ?? tmpdir(), 'dbip-asn-lite.mmdb'),
    autoDownload: config.geoip.asnDbPath === undefined,
    parse: parseAsnDatabase,
    downloadUrl: dbIpAsnDownloadUrl,
    label: 'IP provider database',
  });
  void asnUpdater.start();
}

// VPN/proxy/Tor flags (lib/vpn-ranges.ts) — public lists, kept next to the country database.
// Also flags provider networks admins named with /vpnnets, matched through the ASN database above.
const vpnDatabase = new VpnRangeDatabase((ip) => asnDatabase.asn(ip));
if (config.vpnFlag.enabled) {
  vpnDatabase.setNetworks(
    parseVpnNetworks(await adminStore.getSetting(VPN_NETWORKS_SETTING_KEY)).map(
      (network) => network.asn,
    ),
  );
  const vpnUpdater = new VpnListUpdater({
    database: vpnDatabase,
    dir: path.join(config.updateStagingDir ?? tmpdir(), 'vpn-lists'),
  });
  // Not awaited, same as the country database.
  void vpnUpdater.start();
}
// /vpnkick (lib/vpn-kick.ts): off unless an admin turned it on; runs with the ban sweep.
const vpnKick = new VpnKicker();
const mapChangeTimeouts = new MapChangeTimeouts();
vpnKick.setSettings(
  parseVpnKickSettings(await adminStore.getSetting(VPN_KICK_SETTING_KEY)),
);
// /known (lib/known-players.ts): off unless an admin turned it on; runs with the ban sweep.
const knownPlayers = new KnownPlayers((ip) => asnDatabase.asn(ip));
knownPlayers.setEnabled(
  parseKnownEnabled(await adminStore.getSetting(KNOWN_PLAYERS_SETTING_KEY)),
);
knownPlayers.setEntries(await adminStore.listKnownPlayers());
const chatTemplates = new ChatTemplates();
chatTemplates.setAll(
  parseChatTemplates(await adminStore.getSetting(CHAT_TEMPLATES_SETTING_KEY)),
);

// How the bot reaches Telegram (lib/telegram-routes.ts, docs/PLAN-russia-access.md): a /relays
// change stored in the database wins over .env, which wins over direct + the built-in relays.
const telegramDefaults: TelegramRouteSettings = {
  direct: config.telegram.direct,
  relays: config.telegram.relays ?? [...DEFAULT_TELEGRAM_RELAYS],
};
const telegramRouteSettings =
  parseRouteSettings(await adminStore.getSetting(ROUTES_SETTING_KEY)) ??
  telegramDefaults;
const telegramRouter = new TelegramRouter(routesFrom(telegramRouteSettings));
const probeTelegramRoute = (root: string) =>
  probeRoute(root, config.telegramBotToken);
const routeResults = await selectWorkingRoute(
  telegramRouter,
  probeTelegramRoute,
);
if ([...routeResults.values()].some((result) => result.ok)) {
  console.log(
    `Telegram: connecting via ${describeRoute(telegramRouter.current)}`,
  );
} else {
  console.warn(
    'Telegram: no route reaches the Bot API right now (' +
      [...routeResults]
        .map(
          ([root, result]) =>
            `${describeRoute(root)}: ${result.ok ? 'ok' : result.error}`,
        )
        .join('; ') +
      ') — retrying in the background. If this host is in Russia, see docs/PLAN-russia-access.md.',
  );
}
startPreferredRouteCheck(telegramRouter, probeTelegramRoute);

// Report-card state (docs/PLAN.md §5 steps 4/6) — process-lifetime, shared between the bot's
// callback handler and the GameLogTailer wiring below, so both sides see the same in-flight
// reports/cooldowns.
const mcpOrigin = config.miniapp.url?.replace(/\/$/, '');
const mcp =
  config.miniapp.port !== undefined && mcpOrigin
    ? {
        sessions: new McpSessions(createMcpRepository(config.databaseUrl)),
        origin: mcpOrigin,
      }
    : undefined;
let botUsername: string | undefined;

const logTailers = new Map<string, GameLogTailer>();
const deps: GatewayDeps = {
  adminStore,
  banStore,
  rconClients,
  createRconClient,
  bootstrapServerAlias: config.serverAlias,
  bootstrapLogPath: config.logPath,
  geoip: config.geoip.enabled ? geoipDatabase : NO_COUNTRY_LOOKUP,
  provider: config.geoip.enabled ? asnDatabase : NO_PROVIDER_LOOKUP,
  vpn: config.vpnFlag.enabled ? vpnDatabase : NO_VPN_LOOKUP,
  vpnKick,
  knownPlayers,
  mapChangeTimeouts,
  chatTemplates,
  telegramRoutes: {
    router: telegramRouter,
    defaults: telegramDefaults,
    probe: probeTelegramRoute,
  },
  reportRegistry: new ReportRegistry(),
  reportAntiSpam: new ReportAntiSpam<string>(),
  reportQueue: new ReportQueue(adminStore),
  sessionsByServer: new Map<string, SessionLookup>(),
  logTailers,
  chatFeeds: new ChatFeeds(logTailers),
  updateConfig,
  githubReleaseClient: createGithubReleaseClient(),
  updateRegistry: new UpdateRegistry(),
  mcp,
};

startExpiryPoller(deps);

const bot = createBot(config, deps, claimSecret);

// Backups: files on the host, the schedule, and delivery to the owner's chat (docs/PLAN-backup.md).
const backupManager = new BackupManager({
  adminStore,
  service: createBackupService({
    databaseUrl: config.databaseUrl,
    secretsKey: config.secretsEncryptionKey,
    appVersion: getRunningVersion(),
    dir: backupDirFromEnv(process.env),
  }),
  secretsKey: config.secretsEncryptionKey,
  envPassphrase: process.env.BACKUP_PASSPHRASE || undefined,
  sender: {
    sendDocument: async (chatId, path, caption) => {
      await bot.api.sendDocument(chatId, new InputFile(path), { caption });
    },
    sendMessage: async (chatId, text) => {
      await bot.api.sendMessage(chatId, text);
    },
  },
});
deps.backup = backupManager;
backupManager.start();

// Not awaited: it retries for minutes on a bad connection, and the bot has to start meanwhile.
void checkPendingUpdateOnBoot(deps, bot);

startVersionCheckPoller(deps, bot);

startReportTailers(servers, deps, bot, config.textEncoding);

// The Telegram Mini App (docs/PLAN-miniapp.md) — off unless MINIAPP_PORT is set. Its failing to
// start (e.g. the port is taken) is logged, never fatal: the chat bot works without it.
if (config.miniapp.port !== undefined) {
  if (config.miniapp.devTelegramId !== undefined) {
    console.warn(
      `Mini App: MINIAPP_DEV_TELEGRAM_ID is set — requests without Telegram's signature act as user ${config.miniapp.devTelegramId}. ` +
        'Only for local development: remove it from any install other people can reach.',
    );
  }
  const { host, port } = config.miniapp;
  try {
    await startMiniAppServer(deps, {
      host,
      port,
      botToken: config.telegramBotToken,
      // The built web app ships next to dist/ (scripts/build-installer-bundle.sh).
      staticDir:
        config.miniapp.staticDir ??
        fileURLToPath(new URL('../miniapp', import.meta.url)),
      devTelegramId: config.miniapp.devTelegramId,
      mcp: mcp && {
        origin: mcp.origin,
        sessions: mcp.sessions,
        deps,
        botUsername: () => botUsername,
        // Claude and ChatGPT refuse this fetch from Russian hosting. The relays read the same
        // public document from outside Russia. Direct access is still tried first.
        loadMetadata: (clientId) =>
          loadClientMetadata(clientId, (url) =>
            fetchClientDocument(url, {
              relays: telegramRouter.all.filter(
                (route) => route !== DIRECT_TELEGRAM_ROOT,
              ),
            }),
          ),
      },
      integrations: {
        startTailer: (server) => {
          startReportTailer(server, deps, bot, config.textEncoding);
        },
        decode: (bytes) => decodeText(bytes, config.textEncoding),
        closeReportCard: (reportId, text) =>
          closeReportCard(reportId, text, {
            bot,
            registry: deps.reportRegistry,
            antiSpam: deps.reportAntiSpam,
          }),
      },
    });
    // Only for the app's dashboard, so an install without it sends the server no extra queries.
    startSnapshotPoller(deps);
    console.log(
      `Mini App: listening on http://${host}:${port}${config.miniapp.url ? `, public at ${config.miniapp.url}` : ''}`,
    );
  } catch (error) {
    console.error(`Mini App: could not start on ${host}:${port}:`, error);
  }
}
// The menu button next to the chat's text box opens the Mini App, in every private chat with the
// bot. Only set when MINIAPP_URL is: otherwise a button set by hand in @BotFather stays as it was.
if (config.miniapp.url) {
  void bot.api
    .setChatMenuButton({
      menu_button: {
        type: 'web_app',
        text: APP_BUTTON_TEXT,
        web_app: { url: config.miniapp.url },
      },
    })
    .catch((error: unknown) => {
      console.error('Mini App: setting the bot menu button failed:', error);
    });
}

// Watch migrate is not on the ban/admin path: a failure leaves the supervisor
// stopped and does not exit. The child is spawned only for enabled servers.
try {
  deps.watchSupervisor = await startWatchSupervisor({
    databaseUrl: config.databaseUrl,
    adminStore,
    banStore,
    chatTemplates,
    rconClients,
    mapChangeTimeouts,
    reportQueue: deps.reportQueue,
    createCardSender: (report) =>
      new WatchCardSender(bot, deps.reportRegistry, report),
    sendMatch: async ({ chatId, mapName, caption }) => {
      const photo = resolveMapPreview(mapName, mapPreviewRoots(), existsSync);
      if (!photo) {
        console.warn(`watch: map preview missing for ${mapName}`);
        await bot.api.sendMessage(chatId, caption);
        return;
      }
      await bot.api.sendPhoto(chatId, new InputFile(photo), { caption });
    },
  });
} catch (error) {
  console.error('watch: supervisor failed to start:', error);
}

/**
 * Installed bundle keeps screenshots next to the gateway (`current/miniapp/maps`).
 * A checkout keeps them in the Mini App's public folder.
 */
function mapPreviewRoots(): string[] {
  return [
    fileURLToPath(new URL('../miniapp/maps', import.meta.url)),
    fileURLToPath(new URL('../../miniapp-web/public/maps', import.meta.url)),
  ];
}

void bot.start({
  // Small batches keep each relay response well under 16 KB (see the Cloudflare note in bot.ts).
  limit: 10,
  onStart: (botInfo) => {
    botUsername = botInfo.username;
    console.log(`cod2admin gateway started as @${botInfo.username}`);
  },
});
