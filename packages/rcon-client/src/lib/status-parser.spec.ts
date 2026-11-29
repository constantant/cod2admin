import { describe, expect, it } from 'vitest';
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
} from './status-parser.js';

describe('parseMapRotationEntries', () => {
  it('pairs each map with the mode before it, keeping a map listed under two modes (CTF RUSSIA, 2026-10-07)', () => {
    const raw =
      '"sv_mapRotation" is: "gametype ctf map mp_breakout gametype ctf map mp_toujane gametype hq map mp_burgundy gametype hq map mp_toujane^7" default: "^7"\n  Domain is any text';

    expect(parseMapRotationEntries(raw)).toEqual([
      { map: 'mp_breakout', gametype: 'ctf' },
      { map: 'mp_toujane', gametype: 'ctf' },
      { map: 'mp_burgundy', gametype: 'hq' },
      { map: 'mp_toujane', gametype: 'hq' },
    ]);
  });

  it('keeps one entry per map and mode, and null when no mode was set yet', () => {
    const raw =
      '"sv_mapRotation" is: "map mp_harbor map mp_harbor gametype tdm map mp_rhine map mp_rhine^7"';

    expect(parseMapRotationEntries(raw)).toEqual([
      { map: 'mp_harbor', gametype: null },
      { map: 'mp_rhine', gametype: 'tdm' },
    ]);
  });

  it('returns no entries for an empty rotation', () => {
    expect(
      parseMapRotationEntries('"sv_mapRotation" is: "^7" default: "^7"'),
    ).toEqual([]);
  });
});

describe('parseGametypes', () => {
  it('lists the mode scripts and leaves out the shared _helpers (real reply, CTF RUSSIA 2026-10-07)', () => {
    const raw = [
      'Directory of maps/mp/gametypes gsc',
      '---------------',
      'tdm.gsc',
      '_callbacksetup.gsc',
      'sd.gsc',
      'hq.gsc',
      '_mapvote.gsc',
      'ctf.gsc',
      'dm.gsc',
      'ctf.gsc',
      '',
    ].join('\n');

    expect(parseGametypes(raw)).toEqual(['ctf', 'dm', 'hq', 'sd', 'tdm']);
  });

  it('returns nothing for an unexpected reply', () => {
    expect(parseGametypes('Unknown command "dir"')).toEqual([]);
  });
});

describe('stripColorCodes', () => {
  it('removes ^-digit color codes', () => {
    expect(stripColorCodes('^1Player^7One')).toBe('PlayerOne');
  });

  it('leaves plain names untouched', () => {
    expect(stripColorCodes('PlayerTwo')).toBe('PlayerTwo');
  });
});

describe('parseCvarBlock', () => {
  it('parses a leading-backslash key/value block', () => {
    expect(parseCvarBlock('\\sv_hostname\\Test Server\\gametype\\dm')).toEqual({
      sv_hostname: 'Test Server',
      gametype: 'dm',
    });
  });

  it('returns an empty object for an empty block', () => {
    expect(parseCvarBlock('')).toEqual({});
  });
});

describe('parseOobPlayerLine', () => {
  it('parses a quoted-name getstatus player line', () => {
    expect(parseOobPlayerLine('5 42 "PlayerOne"')).toEqual({
      score: 5,
      ping: 42,
      name: 'PlayerOne',
    });
  });

  it('carries the optional implied slot through', () => {
    expect(parseOobPlayerLine('5 42 "PlayerOne"', 15)).toEqual({
      score: 5,
      ping: 42,
      name: 'PlayerOne',
      slot: 15,
    });
  });

  it('returns null for lines that do not match the expected shape', () => {
    expect(parseOobPlayerLine('not a player line')).toBeNull();
    expect(parseOobPlayerLine('')).toBeNull();
  });
});

describe('parseInstalledMaps', () => {
  it('lists map files from a real `dir maps/mp d3dbsp` reply, sorted and de-duplicated', () => {
    // Shape captured from the dev server 2026-10-07, shortened, with CRLF and a duplicate.
    const raw = [
      'Directory of maps/mp d3dbsp',
      '---------------',
      'mp_toujane.d3dbsp',
      'mp_breakout.d3dbsp',
      'rts.d3dbsp',
      'mp_breakout.d3dbsp',
      '',
    ].join('\r\n');

    expect(parseInstalledMaps(raw)).toEqual([
      'mp_breakout',
      'mp_toujane',
      'rts',
    ]);
  });

  it('ignores headers, other file types and odd names', () => {
    expect(
      parseInstalledMaps(
        'Directory of maps/mp d3dbsp\n---------------\nmp_x.gsc\nbad name.d3dbsp\n',
      ),
    ).toEqual([]);
  });
});

describe('parseMapRotation', () => {
  it('extracts map names in order, de-duplicated, from a real sv_mapRotation response', () => {
    const raw =
      '"sv_mapRotation" is: "gametype tdm map mp_brecourt gametype ctf map mp_carentan gametype tdm map mp_brecourt^7" default: "^7"\n  Domain is any text';

    expect(parseMapRotation(raw)).toEqual(['mp_brecourt', 'mp_carentan']);
  });

  it('returns an empty array when the dvar value has no map entries', () => {
    expect(parseMapRotation('"sv_mapRotation" is: "^7" default: "^7"')).toEqual(
      [],
    );
  });

  it('returns an empty array for unrecognized input', () => {
    expect(parseMapRotation('')).toEqual([]);
  });
});

/** Builds a status table whose column widths exactly match the separator dashes. */
function buildStatusTable(mapName: string, rows: string[][]): string {
  const header = [
    'num',
    'score',
    'ping',
    'name',
    'lastmsg',
    'address',
    'qport',
    'rate',
  ];
  const widths = [3, 5, 4, 15, 7, 21, 5, 5];
  const pad = (value: string, width: number) =>
    value.length >= width ? value : value.padEnd(width);
  const headerLine = header.map((name, i) => pad(name, widths[i])).join(' ');
  const separatorLine = widths.map((width) => '-'.repeat(width)).join(' ');
  const dataLines = rows.map((cols) =>
    cols.map((value, i) => pad(value, widths[i])).join(' '),
  );
  return [`map: ${mapName}`, headerLine, separatorLine, ...dataLines].join(
    '\n',
  );
}

describe('parseRconStatusTable', () => {
  it('parses map name and the player table, including split IP/port and color-stripped names', () => {
    const table = buildStatusTable('mp_toujane', [
      [
        '0',
        '5',
        '42',
        '^1Player^7One',
        '0',
        '123.45.67.89:12345',
        '54321',
        '25000',
      ],
      ['1', '0', '12', 'PlayerTwo', '3', '98.76.54.32:5555', '11111', '20000'],
    ]);

    const status = parseRconStatusTable(table);

    expect(status.mapName).toBe('mp_toujane');
    expect(status.players).toEqual([
      {
        num: 0,
        score: 5,
        ping: 42,
        name: 'PlayerOne',
        lastmsg: 0,
        ip: '123.45.67.89',
        port: 12345,
        qport: 54321,
        rate: 25000,
      },
      {
        num: 1,
        score: 0,
        ping: 12,
        name: 'PlayerTwo',
        lastmsg: 3,
        ip: '98.76.54.32',
        port: 5555,
        qport: 11111,
        rate: 20000,
      },
    ]);
  });

  it('returns an empty player list when there is no table (e.g. unexpected output)', () => {
    const status = parseRconStatusTable('some unrelated print output');
    expect(status.players).toEqual([]);
  });

  it('skips blank lines after the table', () => {
    const table = buildStatusTable('mp_toujane', [
      ['0', '5', '42', 'Solo', '0', '1.2.3.4:1000', '1', '20000'],
    ]);
    const status = parseRconStatusTable(`${table}\n\n`);
    expect(status.players).toHaveLength(1);
  });

  it("parses a guid column, and recovers from a real server's off-by-one column drift", () => {
    // Captured verbatim from a real dedicated server (docs/PLAN.md §2.4 GUID-0 verification):
    // its data row is consistently 1 character narrower than its own header/separator claims
    // for every column from `address` onward, which fixed-width slicing alone misparses (the
    // `lastmsg` value bleeds into what would otherwise be read as the IP).
    const table = [
      'map: mp_burgundy',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
      '  0     0   48      0 const^7                 0 172.18.0.1:-27419      1199 25000',
      '',
    ].join('\n');

    const status = parseRconStatusTable(table);

    expect(status.mapName).toBe('mp_burgundy');
    expect(status.players).toEqual([
      {
        num: 0,
        score: 0,
        ping: 48,
        guid: '0',
        name: 'const',
        lastmsg: 0,
        ip: '172.18.0.1',
        // Raw text is the signed-16-bit wraparound of 38117 (see status-parser.ts's
        // unwrapSignedPort) — the engine prints high ports through a signed formatter.
        port: 38117,
        qport: 1199,
        rate: 25000,
      },
    ]);
  });

  it('parses names longer than their column, and names with spaces (a real busy server)', () => {
    // Rows from a real public server (2026-10-04), IPs replaced with documentation addresses.
    // Every name here overflows the 15-character name column, pushing the rest of its row right;
    // the old parser read e.g. "0" or "50" as these players' IP.
    const table = [
      'map: mp_decoy',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
      '  2    12   91      0 ^^20Persian^^51Gulf^7       0 198.51.100.2:22633    1264 25000',
      '  8    30  101      0 Pro100Nik#^2791^7        50 198.51.100.8:-11770    1858 25000',
      ' 11     0   83 990164 Pro100Nik#^2235^7         0 198.51.100.11:25460    5087 25000',
      ' 13    61   67      0 ^1=[^3JFF^1]^3jc^5Van^3Damme^7      0 198.51.100.13:28960     915 25000',
      ' 28   116   69      0 ^26o/IoTHuK ууу^7         0 198.51.100.28:28960   4075 25000',
      '',
    ].join('\n');

    const players = parseRconStatusTable(table).players;

    expect(
      players.map(({ num, guid, name, lastmsg, ip, port, qport }) => ({
        num,
        guid,
        name,
        lastmsg,
        ip,
        port,
        qport,
      })),
    ).toEqual([
      {
        num: 2,
        guid: '0',
        name: '^0Persian^1Gulf',
        lastmsg: 0,
        ip: '198.51.100.2',
        port: 22633,
        qport: 1264,
      },
      {
        num: 8,
        guid: '0',
        name: 'Pro100Nik#791',
        lastmsg: 50,
        ip: '198.51.100.8',
        port: 53766,
        qport: 1858,
      },
      {
        num: 11,
        guid: '990164',
        name: 'Pro100Nik#235',
        lastmsg: 0,
        ip: '198.51.100.11',
        port: 25460,
        qport: 5087,
      },
      {
        num: 13,
        guid: '0',
        name: '=[JFF]jcVanDamme',
        lastmsg: 0,
        ip: '198.51.100.13',
        port: 28960,
        qport: 915,
      },
      {
        num: 28,
        guid: '0',
        name: '6o/IoTHuK ууу',
        lastmsg: 0,
        ip: '198.51.100.28',
        port: 28960,
        qport: 4075,
      },
    ]);
  });

  it('un-wraps a signed-16-bit port above 32767', () => {
    const table = buildStatusTable('mp_toujane', [
      ['0', '0', '10', 'Solo', '0', '1.2.3.4:-12605', '990', '25000'],
    ]);

    const status = parseRconStatusTable(table);

    expect(status.players[0].port).toBe(52931);
  });

  it('repairs two rows that arrived spliced into one line (print-chunk boundary ate the newline, docs/PLAN.md §2.4)', () => {
    // Exact repro line from the live mini-app player list (2026-11-28): the newline between
    // rows 15 and 16 was eaten at a ~1303-byte UDP print-chunk boundary, so the list showed
    // one row named `dopamine 0 188.32.46.244:28960 1345 25000 16 31 113 0 MAXIMUS D.M.`
    // wearing MAXIMUS's IP, and MAXIMUS himself was missing — a ban or kick taken from that
    // row would record the wrong player's IP. Both halves are individually well-formed, so
    // the shape check can't catch this; the repair additionally requires the transport's
    // print-chunk junction evidence at the cut — here, the boundary the transport would
    // report for this reply, i.e. the byte offset where row 16's text starts.
    const table = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
      ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000',
      '',
    ].join('\n');
    const junction = table.indexOf('16    31  113');

    const status = parseRconStatusTable(table, {
      printChunkJunctions: [junction],
    });

    expect(status.damagedRows).toEqual([]);
    expect(status.players).toEqual([
      {
        num: 15,
        score: 59,
        ping: 23,
        guid: '812685',
        name: 'dopamine',
        lastmsg: 0,
        ip: '188.32.46.244',
        port: 28960,
        qport: 1345,
        rate: 25000,
        splitRepaired: true,
      },
      {
        num: 16,
        score: 31,
        ping: 113,
        guid: '0',
        name: 'MAXIMUS D.M.',
        lastmsg: 100,
        ip: '46.197.101.202',
        port: 28960,
        qport: 1345,
        rate: 25000,
        splitRepaired: true,
      },
    ]);
  });

  it('repairs the same splice when the separator survived as a lone CR', () => {
    // The line splitter keeps a lone CR inside its line, where it looks the same to the token
    // parser, so detection and repair work identically. The junction sits one byte before the
    // cut (right after the surviving CR) — inside the documented drift.
    const table = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
      ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000\r 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000',
      '',
    ].join('\n');
    const cut = table.indexOf('16    31  113');

    const status = parseRconStatusTable(table, {
      printChunkJunctions: [cut - 1],
    });

    expect(status.damagedRows).toEqual([]);
    expect(
      status.players.map(({ num, name, guid, ip }) => ({
        num,
        name,
        guid,
        ip,
      })),
    ).toEqual([
      { num: 15, name: 'dopamine', guid: '812685', ip: '188.32.46.244' },
      { num: 16, name: 'MAXIMUS D.M.', guid: '0', ip: '46.197.101.202' },
    ]);
  });

  it('repairs a splice up to 16 bytes off a junction and refuses it just outside', () => {
    const table = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
      ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000',
      '',
    ].join('\n');
    const cut = table.indexOf('16    31  113');

    for (const drift of [-16, -1, 0, 1, 16]) {
      const status = parseRconStatusTable(table, {
        printChunkJunctions: [cut + drift],
      });
      expect(
        status.players.map((player) => player.num),
        `drift ${drift}`,
      ).toEqual([15, 16]);
      expect(status.damagedRows, `drift ${drift}`).toEqual([]);
    }

    for (const drift of [-17, 17]) {
      const status = parseRconStatusTable(table, {
        printChunkJunctions: [cut + drift],
      });
      // No junction at the cut: the chunker cannot have cut here — the line is dropped and
      // retried (pre-fix-safe), never split.
      expect(status.players, `drift ${drift}`).toEqual([]);
      expect(status.damagedRows, `drift ${drift}`).toHaveLength(1);
    }
  });

  it('never splits a detected splice without junction evidence (no options, or none near)', () => {
    const table = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
      ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000',
      '',
    ].join('\n');

    // Fragment callers (no options at all) and single-packet replies (empty junction list) get
    // the same refuse-and-damage treatment; so does a junction far from the cut.
    const noOptions = parseRconStatusTable(table);
    expect(noOptions.players).toEqual([]);
    expect(noOptions.damagedRows).toHaveLength(1);

    const empty = parseRconStatusTable(table, { printChunkJunctions: [] });
    expect(empty.players).toEqual([]);
    expect(empty.damagedRows).toHaveLength(1);

    const far = parseRconStatusTable(table, { printChunkJunctions: [0] });
    expect(far.players).toEqual([]);
    expect(far.damagedRows).toHaveLength(1);
  });

  it('parses a row whose name contains an address-shaped token that cannot be a positional address', () => {
    // Positional splice detection: `1.2.3.4:28960` inside the name is not flanked by the
    // numeric lastmsg/qport/rate neighbours an address column legally has (its predecessor
    // would have to be the row's `lastmsg`), so it never counts as an address candidate and
    // no split is attempted — the row keeps its full name and its own IP.
    const table = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
      '  0     0   48      0 const^7                 0 172.18.0.1:28960       1199 25000',
      ' 44    12   55 777000 1.2.3.4:28960 Cheater 0 198.51.100.44:28960     999 25000',
      '',
    ].join('\n');

    const status = parseRconStatusTable(table);

    expect(status.damagedRows).toEqual([]);
    expect(
      status.players.map(({ num, name, ip }) => ({ num, name, ip })),
    ).toEqual([
      { num: 0, name: 'const', ip: '172.18.0.1' },
      { num: 44, name: '1.2.3.4:28960 Cheater', ip: '198.51.100.44' },
    ]);
  });

  it('routes a two-address-shaped-token name whose split fails validation to damagedRows', () => {
    // `1.2.3.4:28960` flanked by numbers DOES pass the positional check, so the line has two
    // address candidates and a split is attempted — but the "second row" (the real tail, too
    // short to be a row) fails validation, and the whole line goes to damagedRows (retry +
    // onDamagedStatus) rather than risk a mis-split.
    const table = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
      ' 44    12   55 777000 aa 99 1.2.3.4:28960 55 66 0 198.51.100.44:28960 999 25000',
      '',
    ].join('\n');

    const status = parseRconStatusTable(table);

    expect(status.players).toEqual([]);
    expect(status.damagedRows).toHaveLength(1);
    expect(status.damagedRows?.[0]).toContain('1.2.3.4:28960');
  });

  it('tags split-produced players with splitRepaired and leaves normal rows untagged', () => {
    // Provenance for `RconClient#status()`'s OOB cross-validation (docs/PLAN.md §2.4): both
    // halves of an accepted splice carry `splitRepaired: true`; rows parsed from their own
    // intact physical line never carry the field, and a line routed to damagedRows yields
    // nothing at all.
    const raw = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
      '  0     5   42      0 GoodOne^7             0 123.45.67.89:12345       54321 25000',
      ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000',
      ' 32     0   -1      0 GokTURK^7             100 10014.224.155:28960     916 25000',
      '',
    ].join('\n');

    const status = parseRconStatusTable(raw, {
      printChunkJunctions: [raw.indexOf('16    31')],
    });

    expect(status.damagedRows).toHaveLength(1);
    expect(status.players.map((player) => player.num)).toEqual([0, 15, 16]);
    expect(status.players.map((player) => player.splitRepaired)).toEqual([
      undefined,
      true,
      true,
    ]);
    expect('splitRepaired' in (status.players[0] ?? {})).toBe(false);
  });

  describe('onSplitRepaired audit hook', () => {
    it('fires once per accepted split with the raw line and every cut', () => {
      // Single cut, junction 5 bytes off: one call carrying the raw physical line and
      // {cutOffset into the reply, distance to the nearest junction}.
      const raw = [
        'map: mp_toujane',
        'num score ping guid   name            lastmsg address               qport rate',
        '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
        ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000',
        '',
      ].join('\n');
      const cut = raw.indexOf('16    31');
      const calls: { line: string; cuts: unknown }[] = [];

      const status = parseRconStatusTable(raw, {
        printChunkJunctions: [cut + 5],
        onSplitRepaired: (line, cuts) => calls.push({ line, cuts }),
      });

      expect(status.damagedRows).toEqual([]);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.line).toBe(
        ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000',
      );
      expect(calls[0]?.cuts).toEqual([{ cutOffset: cut, junctionDistance: 5 }]);
    });

    it('carries every cut of a multi-cut line in one call', () => {
      const row =
        ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000 17     0   77 333333 third row       0 203.0.113.5:28960       99 25000';
      const t = [
        'map: mp_toujane',
        'num score ping guid   name            lastmsg address               qport rate',
        '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
        row,
        '',
      ].join('\n');
      const cuts: unknown[] = [];

      parseRconStatusTable(t, {
        printChunkJunctions: [t.indexOf('16    31'), t.indexOf('17     0')],
        onSplitRepaired: (_line, lineCuts) => cuts.push(...lineCuts),
      });

      expect(cuts).toEqual([
        { cutOffset: t.indexOf('16    31'), junctionDistance: 0 },
        { cutOffset: t.indexOf('17     0'), junctionDistance: 0 },
      ]);
    });

    it('never fires for refused splits (no junction, junction far away, or a failed gate)', () => {
      const raw = [
        'map: mp_toujane',
        'num score ping guid   name            lastmsg address               qport rate',
        '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
        ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000',
        '',
      ].join('\n');
      const cut = raw.indexOf('16    31');
      let fired = 0;
      const hook = { onSplitRepaired: () => fired++ };

      // Gate 3 refusals: no junctions at all, one far outside tolerance, and one just outside.
      parseRconStatusTable(raw, hook);
      parseRconStatusTable(raw, {
        printChunkJunctions: [0],
        ...hook,
      });
      parseRconStatusTable(raw, {
        printChunkJunctions: [cut + 17],
        ...hook,
      });
      // Gate 2 refusal despite a planted junction: nameless split half. The line splits at
      // `9 123 456...` — whose "second row" would be nameless — so the split is refused even
      // with junction evidence exactly at the cut.
      const nameless = [
        'map: mp_toujane',
        'num score ping guid   name            lastmsg address               qport rate',
        '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
        '  5    10   40  12345 aa 1 bot 7 77 8 9 123 456 0 188.32.46.244:28960 1345 25000',
        '',
      ].join('\n');
      parseRconStatusTable(nameless, {
        printChunkJunctions: [nameless.indexOf('9 123 456')],
        ...hook,
      });
      // An ordinary healthy table never fires either.
      parseRconStatusTable(
        [
          'map: mp_toujane',
          'num score ping guid   name            lastmsg address               qport rate',
          '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
          '  0     5   42      0 GoodOne^7             0 123.45.67.89:12345       54321 25000',
          '',
        ].join('\n'),
        { printChunkJunctions: [10, 20, 30], ...hook },
      );

      expect(fired).toBe(0);
    });
  });
});

describe('plainDisplayName', () => {
  it.each([
    ['Plain', 'Plain'],
    ['^1Color^7Name', 'ColorName'],
    ['^^11Grinder^7', 'Grinder'],
    ['^^20Persian^^51Gulf^7', 'PersianGulf'],
    // what parseRconStatusTable already stored: one pass leaves the inner code
    ['^1Grinder', 'Grinder'],
    ['^0Persian^1Gulf', 'PersianGulf'],
    ['Trailing^', 'Trailing'],
    ['^7', ''],
    ['  ^3Padded  ', 'Padded'],
  ])('turns %j into %j', (raw, expected) => {
    expect(plainDisplayName(raw)).toBe(expected);
  });

  it('gives the same result when applied twice', () => {
    const once = plainDisplayName('^^11Grinder^^22x^7');
    expect(plainDisplayName(once)).toBe(once);
  });

  it('splits a name that is printed right against the GUID', () => {
    const table = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
      ' 13    42   33 750895vit^7                   0 198.51.100.13:28960     915 25000',
      ' 14     5   60 750895 two words^7             0 198.51.100.14:28960     916 25000',
      '',
    ].join('\n');

    const [glued, spaced] = parseRconStatusTable(table).players;

    expect(glued).toMatchObject({ num: 13, guid: '750895', name: 'vit' });
    expect(spaced).toMatchObject({ guid: '750895', name: 'two words' });
  });

  it('drops a row spliced from two others and reports it as damaged', () => {
    const table = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
      ' 13    42   33 750895 good^7                 0 198.51.100.13:28960     915 25000',
      ' 32     0   -1      0 GokTURK^7             100 10014.224.155:28960     916 25000',
      ' 33     1   50 111222 fine^7                 0 198.51.100.14:28960     917 25000',
      '',
    ].join('\n');

    const status = parseRconStatusTable(table);

    expect(status.players.map((p) => p.num)).toEqual([13, 33]);
    expect(status.damagedRows).toHaveLength(1);
  });
});
