import { describe, expect, it } from 'vitest';
import { parseRconStatusTable } from './status-parser.js';

// Adversarial coverage for the spliced-row repair (docs/PLAN.md §2.4), added by the tester on
// 2026-11-28. The happy path, the lone-CR variant and the junction-tolerance boundaries live in
// status-parser.spec.ts; these are the attack cases: multi-row splices, bot addresses, tricky
// names, state-string pings, no cross-line bleed — and the ghost-row exploit that made the
// repair need THREE gates:
//
//  1. positional shape (an address token counts only where the address column can legally sit),
//  2. valid named halves (no split may shred a name into a nameless half),
//  3. physical evidence (every cut must sit within tolerance of a print-chunk junction reported
//     by the transport — without it a detected splice is never repaired),
//
// plus the caller's slot-order check (a repaired split may not descend, against its own parts
// or the next physical line). Together they kill the ghost-row exploit: a crafted nickname like
// `X 9 1.2.3.4:80 7 7 5 6 7 0 Z` turned ONE healthy line into two valid-looking players, a
// ghost wearing an attacker-chosen IP plus a row with a fabricated slot. The residual (last
// test block, pinned honestly): a crafted line that is LAST in the table, whose cut happens to
// align with a real junction and whose fabricated slot still ascends, can still split — as can
// one with a free slot gap ahead or an unparseable next line (see the tester round-3 test).
// THESE ARE PARSER-LEVEL CHARACTERIZATIONS: such rows now carry `splitRepaired: true` and
// `RconClient#status()` cross-validates them against the OOB `getstatus` list before they can
// reach a caller — ghosts at fabricated slots, exact-name copies of slots parsed intact
// elsewhere, and sub-4-character prefix collisions all die there (see rcon-client.spec.ts).

const HEAD = [
  'map: mp_toujane',
  'num score ping guid   name            lastmsg address               qport rate',
  '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
];

function table(...rows: string[]): string {
  return [...HEAD, ...rows, ''].join('\n');
}

describe('parseRconStatusTable spliced-row adversarial cases', () => {
  it('splits THREE rows spliced into one line into three players', () => {
    const row =
      ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000 17     0   77 333333 third row       0 203.0.113.5:28960       99 25000';
    const t = table(row);

    // Two eaten separators = two chunk boundaries: the transport would report a junction at the
    // start of each following row's text.
    const status = parseRconStatusTable(t, {
      printChunkJunctions: [t.indexOf('16    31'), t.indexOf('17     0')],
    });

    expect(status.damagedRows).toEqual([]);
    expect(
      status.players.map(({ num, name, ip }) => ({ num, name, ip })),
    ).toEqual([
      { num: 15, name: 'dopamine', ip: '188.32.46.244' },
      { num: 16, name: 'MAXIMUS D.M.', ip: '46.197.101.202' },
      { num: 17, name: 'third row', ip: '203.0.113.5' },
    ]);
  });

  it('refuses the three-way splice when only one boundary has evidence', () => {
    // Gate 3 is per-cut: the second cut with no junction near it rejects the whole line.
    const row =
      ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000 17     0   77 333333 third row       0 203.0.113.5:28960       99 25000';
    const t = table(row);

    const status = parseRconStatusTable(t, {
      printChunkJunctions: [t.indexOf('16    31')],
    });

    expect(status.players).toEqual([]);
    expect(status.damagedRows).toHaveLength(1);
  });

  it('splits a splice whose second row is a bot (loopback address)', () => {
    const t = table(
      ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16     0    0      0 Bot                0 loopback                  0 25000',
    );

    const status = parseRconStatusTable(t, {
      printChunkJunctions: [t.indexOf('16     0')],
    });

    expect(status.damagedRows).toEqual([]);
    expect(
      status.players.map(({ num, name, ip }) => ({ num, name, ip })),
    ).toEqual([
      { num: 15, name: 'dopamine', ip: '188.32.46.244' },
      { num: 16, name: 'Bot', ip: 'loopback' },
    ]);
  });

  it('splits a splice whose FIRST row is a bot (bot address anchors the split)', () => {
    const t = table(
      ' 15     0    0      0 Bot                0 bot                       0 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000',
    );

    const status = parseRconStatusTable(t, {
      printChunkJunctions: [t.indexOf('16    31')],
    });

    expect(status.damagedRows).toEqual([]);
    expect(
      status.players.map(({ num, name, ip }) => ({ num, name, ip })),
    ).toEqual([
      { num: 15, name: 'Bot', ip: 'bot' },
      { num: 16, name: 'MAXIMUS D.M.', ip: '46.197.101.202' },
    ]);
  });

  it('leaves a name with an IP that has no port alone (not address-shaped)', () => {
    // `1.2.3.4` without `:port` does not match the address shape, so the row keeps exactly
    // one address token and parses normally — the player is NOT flagged.
    const status = parseRconStatusTable(
      table(
        ' 44    12   55 777000 1.2.3.4 Cheater 0 198.51.100.44:28960 999 25000',
      ),
    );

    expect(status.damagedRows).toEqual([]);
    expect(status.players).toHaveLength(1);
    expect(status.players[0]?.name).toBe('1.2.3.4 Cheater');
    expect(status.players[0]?.ip).toBe('198.51.100.44');
  });

  it('tolerates the non-numeric ping states in both single and spliced rows', () => {
    // ROW_SHAPES.ping accepts CNCT/ZMBI; toInt then maps them to ping 0 (pre-existing behavior).
    const single = parseRconStatusTable(
      table(
        ' 15    59 CNCT 812685 connecting guy    0 188.32.46.244:28960  1345 25000',
      ),
    );
    expect(single.damagedRows).toEqual([]);
    expect(single.players[0]).toMatchObject({
      num: 15,
      name: 'connecting guy',
      ping: 0,
      ip: '188.32.46.244',
    });

    const t = table(
      ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  ZMBI      0 zombie guy        100 46.197.101.202:28960  1345 25000',
    );
    const spliced = parseRconStatusTable(t, {
      printChunkJunctions: [t.indexOf('16    31')],
    });
    expect(spliced.damagedRows).toEqual([]);
    expect(
      spliced.players.map(({ num, name, ping }) => ({ num, name, ping })),
    ).toEqual([
      { num: 15, name: 'dopamine', ping: 23 },
      { num: 16, name: 'zombie guy', ping: 0 },
    ]);
  });

  it('still routes mid-anchor packet damage (no splice) to damagedRows', () => {
    // Pre-existing damage path (out-of-order UDP, half-IP `10014.224.155` glued to the name):
    // one address-shaped token only, shape check fails — the healthy neighbours still parse.
    const status = parseRconStatusTable(
      table(
        '  0     5   42      0 GoodOne^7             0 123.45.67.89:12345       54321 25000',
        ' 32     0   -1      0 GokTURK^7             100 10014.224.155:28960     916 25000',
        ' 33     1   50      0 Otpal^7               100 24.55.66.7:28960        917 25000',
      ),
    );

    expect(status.players.map((player) => player.num)).toEqual([0, 33]);
    expect(status.damagedRows).toHaveLength(1);
    expect(status.damagedRows?.[0]).toContain('GokTURK');
  });

  it('repairs a splice on the last line without a trailing newline, and beside normal lines', () => {
    // No cross-line bleed: each physical line is split independently and the players keep
    // their line order. Junction offsets are into the FULL reply, not per line.
    const raw = [
      ...HEAD,
      '  0     5   42      0 GoodOne^7             0 123.45.67.89:12345       54321 25000',
      ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000',
      ' 20     2   33  99999 lonely row            5 203.0.113.9:28960         777 25000',
    ].join('\n'); // note: deliberately no trailing newline

    const status = parseRconStatusTable(raw, {
      printChunkJunctions: [raw.indexOf('16    31')],
    });

    expect(status.damagedRows).toEqual([]);
    expect(status.players.map((player) => player.num)).toEqual([0, 15, 16, 20]);
  });

  it('drops a row where the splice is cut off mid-second-row (truncated tail)', () => {
    // Only one address token but the tail no longer checks out as a row: whole line goes to
    // damagedRows (retry), no half-row can poison the list.
    const status = parseRconStatusTable(
      table(
        ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100',
      ),
    );

    expect(status.players).toEqual([]);
    expect(status.damagedRows).toHaveLength(1);
  });

  it('parses a healthy row named "bot hunter" normally — no longer dropped to damagedRows', () => {
    // FIXED (2026-11-28, round 2): splice detection is POSITIONAL — an address-shaped token
    // counts only where the address column can legally sit (numeric lastmsg before it,
    // numeric qport/rate after, room for a row head before the run). `bot` and `loopback`
    // inside a NAME sit among words, so healthy rows keep parsing; the bot splices above
    // (where `loopback`/`bot` really are the address column) still split.
    const status = parseRconStatusTable(
      table(
        ' 15    59   23 812685 bot hunter        0 188.32.46.244:28960  1345 25000',
        ' 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000',
      ),
    );

    expect(status.damagedRows).toEqual([]);
    expect(
      status.players.map(({ num, name, ip }) => ({ num, name, ip })),
    ).toEqual([
      { num: 15, name: 'bot hunter', ip: '188.32.46.244' },
      { num: 16, name: 'MAXIMUS D.M.', ip: '46.197.101.202' },
    ]);
  });

  it('parses names "bot", "anti bot", "my loopback test", "bot 1337" and case/glued variants normally', () => {
    // `bot 1337` is the sneaky one: its `bot` is flanked by numbers (the guid before, `1337`
    // and the lastmsg after) — it is only saved by requiring room for a full row head BEFORE
    // the candidate's tail, which the name position can never have.
    const status = parseRconStatusTable(
      table(
        ' 15    59   23 812685 bot               0 188.32.46.244:28960  1345 25000',
        ' 16    31  113      0 anti bot          100 46.197.101.202:28960  1346 25000',
        ' 17    31  113      0 my loopback test  100 46.197.101.203:28960  1347 25000',
        ' 18    31  113      0 bot 1337          100 46.197.101.204:28960  1348 25000',
        ' 19    59   23 812685 BOT hunter        0 188.32.46.245:28960  1349 25000',
        ' 20    31  113      0 botface killbot   100 46.197.101.206:28960  1350 25000',
      ),
    );

    expect(status.damagedRows).toEqual([]);
    expect(
      status.players.map(({ num, name, ip }) => ({ num, name, ip })),
    ).toEqual([
      { num: 15, name: 'bot', ip: '188.32.46.244' },
      { num: 16, name: 'anti bot', ip: '46.197.101.202' },
      { num: 17, name: 'my loopback test', ip: '46.197.101.203' },
      { num: 18, name: 'bot 1337', ip: '46.197.101.204' },
      { num: 19, name: 'BOT hunter', ip: '188.32.46.245' },
      { num: 20, name: 'botface killbot', ip: '46.197.101.206' },
    ]);
  });

  it('rejects the "aa 1 bot 7 77 8 9 123 456" split (nameless half) → whole line damagedRows', () => {
    // FIXED (2026-11-28, round 2): both halves of a split must have a non-empty name. The
    // name `aa 1 bot 7 77 8 9 123 456` still yields two positional candidates, but the split's
    // "second row" comes out NAMELESS — proof the cut landed inside the first row's name — so
    // the split is rejected and the WHOLE line goes to damagedRows (retry + onDamagedStatus)
    // instead of yielding a ghost named `aa` plus a nameless player wearing the real IP.
    const status = parseRconStatusTable(
      table(
        '  5    10   40  12345 aa 1 bot 7 77 8 9 123 456 0 188.32.46.244:28960 1345 25000',
      ),
    );

    expect(status.players).toEqual([]);
    expect(status.damagedRows).toHaveLength(1);
    expect(status.damagedRows?.[0]).toContain('aa 1 bot');
  });

  it('drops status-line-shaped names like "100 bot 1345 25000" to damagedRows, even with junction evidence', () => {
    // A name that itself looks like a status-row tail — `<digit> bot <digit> <digit>` at the
    // right token offset — produces a second legal candidate whose split can never validate
    // (gate 2), so the row lands in damagedRows like the round-1 regression but requiring a
    // status-line-shaped nickname. The damage is visible (retry + log), never a wrong IP.
    // Round 3: evidence is supplied anyway, to pin that gate 2 rejects even WITH junctions.
    const t = table(
      ' 15    59   23 812685 100 bot 1345 25000  0 188.32.46.244:28960  1345 25000',
      ' 44    12   55 777000 nick 1 1.2.3.4:28960 66 77 0 198.51.100.44:28960 999 25000',
      ' 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000',
    );

    const status = parseRconStatusTable(t, {
      printChunkJunctions: [t.indexOf('25000  0'), t.indexOf('66 77')],
    });

    expect(status.players.map((player) => player.num)).toEqual([16]); // neighbours fine
    expect(status.damagedRows).toHaveLength(2);
  });

  describe('ghost-row exploit (round-3 security review, docs/PLAN.md §2.4)', () => {
    // A crafted nickname `X 9 1.2.3.4:80 7 7 5 6 7 0 Z` inside ONE healthy physical line used
    // to split into two fully-valid-looking players: a ghost `{num: 1, name: X, ip: 1.2.3.4}`
    // (the IP written INTO the name — attacker-chosen) plus a fabricated row wearing the
    // self-namer's own IP under a made-up slot. A ghost visible in the list as a plausible
    // "X" from 1.2.3.4 gets that IP banned on EVERY server, mutes match by IP, and the
    // fabricated slot absorbs slot-targeted kicks.

    const crafted =
      '  1    0    1      0 X 9 1.2.3.4:80 7 7 5 6 7 0 Z 10 198.51.100.7:28960  6573 25000';
    const nextRow =
      '  2     8   33 222222 SecondGuy         0 198.51.100.2:28960  1000 25000';
    // The split the parser would anchor on: row 2 of the "splice" starts at token `5`.
    const cutMarker = '5 6 7 0 Z';

    it('rejects the crafted nickname even with a junction planted at the cut (slot-order gate)', () => {
      // Realistic case: the self-namer is followed by the next real player. The fabricated
      // row's slot (5) cannot sit between the attacker's slot (1) and the next line's slot (2),
      // so the slot-order gate rejects the split — no ghost, no framing.
      const t = table(crafted, nextRow);

      const status = parseRconStatusTable(t, {
        printChunkJunctions: [t.indexOf(cutMarker)],
      });

      expect(
        status.players.map(({ num, name, ip }) => ({ num, name, ip })),
      ).toEqual([{ num: 2, name: 'SecondGuy', ip: '198.51.100.2' }]);
      expect(status.players.some((player) => player.ip === '1.2.3.4')).toBe(
        false,
      );
      expect(status.damagedRows).toHaveLength(1);
      expect(status.damagedRows?.[0]).toContain('X 9 1.2.3.4:80');
    });

    it('rejects the crafted nickname with junction evidence on either side but not at the cut', () => {
      const t = table(crafted, nextRow);

      // Junctions exist in the reply (very real on a 40-player server) — just none where the
      // name's pseudo-cut sits, so gate 3 rejects before validation even runs.
      const status = parseRconStatusTable(t, {
        printChunkJunctions: [
          t.indexOf(cutMarker) - 40,
          t.indexOf(cutMarker) + 40,
        ],
      });

      expect(status.players.map((player) => player.num)).toEqual([2]);
      expect(status.players.some((player) => player.ip === '1.2.3.4')).toBe(
        false,
      );
      expect(status.damagedRows).toHaveLength(1);
    });

    it('rejects the crafted nickname with no junction evidence at all (single-packet reply)', () => {
      const status = parseRconStatusTable(table(crafted, nextRow));

      expect(status.players.map((player) => player.num)).toEqual([2]);
      expect(status.players.some((player) => player.ip === '1.2.3.4')).toBe(
        false,
      );
      expect(status.damagedRows).toHaveLength(1);
    });

    it('refuses a genuine-shaped splice whose slots descend, despite junction evidence', () => {
      // The slot-order gate also guards the repair itself: rows arriving out of ascending order
      // (bytes reassembled from reordered UDP packets) must not be split into descending slots.
      const t = table(
        ' 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000',
      );

      const status = parseRconStatusTable(t, {
        printChunkJunctions: [t.indexOf('15    59')],
      });

      expect(status.players).toEqual([]);
      expect(status.damagedRows).toHaveLength(1);
    });

    it('CHARACTERIZATION (residual risk): a LAST-row crafted nickname with a junction aligned at its cut still splits', () => {
      // Pinned honestly, NOT endorsed. If the self-namer is the table's LAST row, the
      // slot-order gate has no next line to check, and if the pseudo-cut happens to land
      // within ±16 bytes of a real print-chunk junction, gates 1-3 all pass and the ghost is
      // born wearing 1.2.3.4. That needs a nickname longer than any real one (visible in the
      // list as status-line garbage), a table layout the attacker can aim at by probing
      // refreshes, AND an ascending fabricated slot — position-dependent luck, not something
      // arrangeable from the nickname alone. A future guard could refuse splits whose ghost
      // name is shorter than its raw name prefix, or require the fabricated slot to stay
      // below the table's observed max — both would cost genuine-repair coverage.
      const t = table(crafted);

      const status = parseRconStatusTable(t, {
        printChunkJunctions: [t.indexOf(cutMarker)],
      });

      expect(
        status.players.map(({ num, name, ip }) => ({ num, name, ip })),
      ).toEqual([
        { num: 1, name: 'X', ip: '1.2.3.4' },
        { num: 5, name: 'Z', ip: '198.51.100.7' },
      ]);
    });

    // Round-3 tester addition: the residual is WIDER than "attacker is the last row".
    it('CHARACTERIZATION (residual risk, tester round 3): a slot gap AHEAD or an unparseable next line also lets the ghost through the slot-order gate', () => {
      const t = table(
        crafted,
        '  7     8   33 777777 SeventhGuy        0 198.51.100.3:28960  1000 25000',
      );
      // (a) The attacker need NOT be last: any free slot between them and the next printed
      //     row gives the fabricated slot room to ascend (1 < 5 < 7). Slot gaps are routine
      //     on a public server. Without junction evidence gate 3 still refuses...
      expect(
        parseRconStatusTable(t).players.some(
          (player) => player.ip === '1.2.3.4',
        ),
      ).toBe(false);
      //     ...but with an aligned junction the ghost appears MID-table.
      expect(
        parseRconStatusTable(t, {
          printChunkJunctions: [t.indexOf('5 6 7 0 Z')],
        }).players.map(({ num, name, ip }) => ({ num, name, ip })),
      ).toContainEqual({ num: 1, name: 'X', ip: '1.2.3.4' });

      // (b) When the next physical line does not parse at all (e.g. ordinary UDP damage),
      //     the slot-order gate has nothing to compare against and imposes no constraint.
      const junkNext = table(
        crafted,
        'garbage line that does not parse as a row',
        nextRow,
      );
      expect(
        parseRconStatusTable(junkNext, {
          printChunkJunctions: [junkNext.indexOf('5 6 7 0 Z')],
        }).players.map(({ num, name, ip }) => ({ num, name, ip })),
      ).toContainEqual({ num: 1, name: 'X', ip: '1.2.3.4' });
    });
  });

  describe('long-nickname mis-splits (were the round-2 boundary; now need junction evidence too)', () => {
    // Round 2 characterized these as mis-splitting past the name guard, harm bounded because
    // the second half could only ever wear the SELF-NAMER's own IP. Round 3 adds gates 3 and 4:
    // without a print-chunk junction at the pseudo-cut the line is just damaged (retry), and
    // the ghost's slot must ascend against the next line. WITH an aligned junction on the last
    // row the mis-split persists — the same residual as the crafted-nickname block above.

    it('damages "aa 1 bot 7 77 8 9 10 11 killer" without junction evidence', () => {
      const status = parseRconStatusTable(
        table(
          '  5    10   40  12345 aa 1 bot 7 77 8 9 10 11 killer 0 188.32.46.244:28960 1345 25000',
        ),
      );

      expect(status.players).toEqual([]);
      expect(status.damagedRows).toHaveLength(1);
    });

    it('CHARACTERIZATION: the same name still mis-splits when a junction sits at its pseudo-cut', () => {
      const t = table(
        '  5    10   40  12345 aa 1 bot 7 77 8 9 10 11 killer 0 188.32.46.244:28960 1345 25000',
      );

      const status = parseRconStatusTable(t, {
        printChunkJunctions: [t.indexOf('8 9 10 11 killer')],
      });

      expect(status.damagedRows).toEqual([]);
      expect(
        status.players.map(({ num, name, guid, ip, qport, rate }) => ({
          num,
          name,
          guid,
          ip,
          qport,
          rate,
        })),
      ).toEqual([
        // ghost: name prefix, `bot` pseudo-address, wrong tail
        { num: 5, name: 'aa', guid: '12345', ip: 'bot', qport: 7, rate: 77 },
        // the player's OWN IP under a wrong num/guid — never a neighbour's
        {
          num: 8,
          name: 'killer',
          guid: '11',
          ip: '188.32.46.244',
          qport: 1345,
          rate: 25000,
        },
      ]);
    });

    it('CHARACTERIZATION: `d.d.d.d:port`-in-name and glued-guid ("456X") variants — damaged without evidence, split with it', () => {
      // IP variant ghost wears `1.2.3.4` — written in the name by the self-namer themselves.
      const ipNameRow =
        '  5    10   40  12345 aa 99 1.2.3.4:28960 55 66 77 88 99 111 killer 0 188.32.46.244:28960 1345 25000';
      const gluedRow =
        '  5    10   40  12345 aa 1 bot 7 77 8 9 123 456X 0 188.32.46.244:28960 1345 25000';

      // No evidence → both lines just damaged.
      const noEvidence = parseRconStatusTable(table(ipNameRow, gluedRow));
      expect(noEvidence.players).toEqual([]);
      expect(noEvidence.damagedRows).toHaveLength(2);

      // Evidence planted at each pseudo-cut → the mis-splits persist (residual).
      const t1 = table(ipNameRow);
      const ipName = parseRconStatusTable(t1, {
        printChunkJunctions: [t1.indexOf('77 88 99 111 killer')],
      });
      expect(
        ipName.players.map(({ num, name, ip }) => ({ num, name, ip })),
      ).toEqual([
        { num: 5, name: 'aa', ip: '1.2.3.4' },
        { num: 77, name: 'killer', ip: '188.32.46.244' },
      ]);

      const t2 = table(gluedRow);
      const glued = parseRconStatusTable(t2, {
        printChunkJunctions: [t2.indexOf('8 9 123 456X')],
      });
      expect(
        glued.players.map(({ num, name, guid }) => ({ num, name, guid })),
      ).toEqual([
        { num: 5, name: 'aa', guid: '12345' },
        { num: 8, name: 'X', guid: '456' },
      ]);
    });
  });
});
