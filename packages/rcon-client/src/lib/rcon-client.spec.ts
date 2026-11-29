import dgram from 'node:dgram';
import { afterEach, describe, expect, it } from 'vitest';
import { DumpuserReplyError, RconClient } from './rcon-client.js';
import { encodeText } from './text-encoding.js';
import { UdpQueryTimeoutError } from './udp-transport.js';

const OOB_PREFIX = Buffer.from([0xff, 0xff, 0xff, 0xff]);

function oobPacket(payload: string): Buffer {
  return Buffer.concat([OOB_PREFIX, Buffer.from(payload, 'binary')]);
}

type MockHandler = (
  payload: string,
  respond: (payload: string) => void,
) => void;

interface MockPeer {
  port: number;
  close: () => Promise<void>;
}

/** A minimal in-process stand-in for a CoD2 dedicated server's OOB UDP responder. */
async function createMockPeer(handler: MockHandler): Promise<MockPeer> {
  const socket = dgram.createSocket('udp4');
  socket.on('message', (data, rinfo) => {
    if (data.length < 4 || !data.subarray(0, 4).equals(OOB_PREFIX)) {
      return;
    }
    const payload = data.subarray(4).toString('binary');
    handler(payload, (responsePayload) => {
      socket.send(oobPacket(responsePayload), rinfo.port, rinfo.address);
    });
  });
  await new Promise<void>((resolve) =>
    socket.bind(0, '127.0.0.1', () => resolve()),
  );
  const address = socket.address();
  return {
    port: address.port,
    close: () => new Promise((resolve) => socket.close(() => resolve())),
  };
}

describe('RconClient', () => {
  let peer: MockPeer | undefined;

  afterEach(async () => {
    await peer?.close();
    peer = undefined;
  });

  it('parses getinfo cvars', async () => {
    peer = await createMockPeer((payload, respond) => {
      if (payload === 'getinfo') {
        respond('infoResponse\n\\sv_hostname\\Test Server\\gametype\\dm');
      }
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'pw',
    });

    await expect(client.getInfo()).resolves.toEqual({
      sv_hostname: 'Test Server',
      gametype: 'dm',
    });
  });

  it('parses getstatus cvars and the minimal (no-IP) player list', async () => {
    peer = await createMockPeer((payload, respond) => {
      if (payload === 'getstatus') {
        respond(
          'statusResponse\n\\sv_hostname\\Test Server\n5 42 "^1Player^7One"\n0 12 "PlayerTwo"',
        );
      }
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'pw',
    });

    const status = await client.getStatus();

    expect(status.cvars).toEqual({ sv_hostname: 'Test Server' });
    // The response never prints slot numbers, so the slot is implied by the line's position:
    // ascending client slots, lowest-free assignment => index == slot on a live server.
    expect(status.players).toEqual([
      { score: 5, ping: 42, name: '^1Player^7One', slot: 0 },
      { score: 0, ping: 12, name: 'PlayerTwo', slot: 1 },
    ]);
  });

  it('sends rcon commands with the password and returns the print body', async () => {
    let received: string | undefined;
    peer = await createMockPeer((payload, respond) => {
      received = payload;
      respond('print\nKicked player 3\n');
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
    });

    const result = await client.kick(3);

    expect(received).toBe('rcon secret clientkick 3');
    expect(result).toBe('Kicked player 3\n');
  });

  it.each([
    [
      'banClient',
      (client: RconClient) => client.banClient(2),
      'rcon secret banClient 2',
    ],
    [
      'say',
      (client: RconClient) => client.say('hello'),
      'rcon secret say "hello"',
    ],
    [
      'say (quotes stripped)',
      (client: RconClient) => client.say('a "b" c'),
      'rcon secret say "a b c"',
    ],
    [
      'map',
      (client: RconClient) => client.map('mp_toujane'),
      'rcon secret map mp_toujane',
    ],
    [
      'tell',
      (client: RconClient) => client.tell(4, 'stop "that"'),
      'rcon secret tell 4 "stop that"',
    ],
  ])(
    '%s sends the expected raw rcon command',
    async (_name, action, expectedCommand) => {
      let received: string | undefined;
      peer = await createMockPeer((payload, respond) => {
        received = payload;
        respond('print\nOK\n');
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await action(client);

      expect(received).toBe(expectedCommand);
    },
  );

  it.each([
    ['unbanned 1 user(s) named Cheater\n', 1],
    ['unbanned 2 user(s) named Cheater\n', 2],
    ['no banned user has name Cheater\n', 0],
  ])(
    'unbanUser sends the quoted name and reads "%s" as %i removed',
    async (reply, expected) => {
      let received: string | undefined;
      peer = await createMockPeer((payload, respond) => {
        received = payload;
        respond(`print\n${reply}`);
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await expect(client.unbanUser('^1Che"ater')).resolves.toBe(expected);
      expect(received).toBe('rcon secret unbanUser "^1Cheater"');
    },
  );

  it('unbanUser throws on a reply it does not recognize, instead of assuming success', async () => {
    peer = await createMockPeer((_payload, respond) =>
      respond('print\nBad rconpassword.\n'),
    );
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
    });

    await expect(client.unbanUser('Cheater')).rejects.toThrow(
      'Unexpected unbanUser reply',
    );
  });

  it('parses the rcon status player table including IPs', async () => {
    const table = [
      'map: mp_toujane',
      'num score ping name            lastmsg address               qport rate',
      '--- ----- ---- --------------- ------- --------------------- ----- -----',
      '0   5     42   Player One      0       123.45.67.89:12345    54321 25000',
      '',
    ].join('\n');
    peer = await createMockPeer((payload, respond) => {
      if (payload.startsWith('rcon secret status')) {
        respond(`print\n${table}`);
      }
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
    });

    const status = await client.status();

    expect(status.mapName).toBe('mp_toujane');
    expect(status.players[0]).toMatchObject({
      num: 0,
      ip: '123.45.67.89',
      port: 12345,
    });
  });

  it('keeps the status attempt with the fewest damaged rows, not the last reply', async () => {
    // Row damage from print-chunk boundaries (docs/PLAN.md §2.4) is deterministic: a re-query
    // often returns the same or a worse reply, so a later worse one must not replace an
    // earlier better one. First reply: 1 damaged row; every later reply: 2 damaged rows.
    const head = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
    ];
    // Joined-row halves: the address is one row's tail glued to another's head, which fails
    // the shape check.
    const brokenRow =
      ' 32     0   -1      0 GokTURK^7             100 10014.224.155:28960     916 25000';
    const brokenRow2 =
      ' 33     1   50      0 Otpal^7               100 20024.55.66:28960       917 25000';
    const goodRow =
      '  0     5   42      0 GoodOne^7             0 123.45.67.89:12345       54321 25000';
    const betterTable = [...head, brokenRow, goodRow, ''].join('\n');
    const worseTable = [...head, brokenRow, brokenRow2, ''].join('\n');
    let requests = 0;
    const logged: { raw: string; rows: number; attempt: number }[] = [];
    peer = await createMockPeer((payload, respond) => {
      if (payload.startsWith('rcon secret status')) {
        requests++;
        respond(`print\n${requests === 1 ? betterTable : worseTable}`);
      }
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
      onDamagedStatus: (raw, rows, attempt) =>
        logged.push({ raw, rows: rows.length, attempt }),
    });

    const status = await client.status();

    expect(requests).toBe(3); // still retried twice, and still logged every damaged attempt
    expect(status.raw).toBe(betterTable); // the fewest-damaged reply, not the last one
    expect(status.players.map((player) => player.num)).toEqual([0]);
    expect(status.damagedRows).toHaveLength(1);
    // Each damaged reply is reported exactly once, under the attempt number it really came
    // from — including the discarded last one — and the kept reply is reported last under
    // its own number (attempt 1), never as a fresh attempt 3.
    expect(logged.map(({ rows, attempt }) => ({ rows, attempt }))).toEqual([
      { rows: 2, attempt: 2 },
      { rows: 2, attempt: 3 },
      { rows: 1, attempt: 1 },
    ]);
  });

  it('switches to a status retry that came back cleaner', async () => {
    const head = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
    ];
    const brokenRow =
      ' 32     0   -1      0 GokTURK^7             100 10014.224.155:28960     916 25000';
    const brokenTable = [...head, brokenRow, ''].join('\n');
    const cleanTable = [
      ...head,
      '  0     5   42      0 GoodOne^7             0 123.45.67.89:12345       54321 25000',
      '',
    ].join('\n');
    let requests = 0;
    peer = await createMockPeer((payload, respond) => {
      if (payload.startsWith('rcon secret status')) {
        requests++;
        respond(`print\n${requests === 1 ? brokenTable : cleanTable}`);
      }
    });
    const logged: number[] = [];
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
      onDamagedStatus: (_raw, _rows, attempt) => logged.push(attempt),
    });

    const status = await client.status();

    expect(requests).toBe(2);
    expect(status.raw).toBe(cleanTable);
    expect(status.players.map((player) => player.num)).toEqual([0]);
    expect(status.damagedRows).toEqual([]);
    expect(logged).toEqual([1]); // only the first damaged attempt is reported
  });

  it('keeps an intermediate status attempt that was cleaner than both neighbours (independent tester scenario)', async () => {
    // Attempt 1: 2 damaged rows; attempt 2: 1; attempt 3: 2 again. The kept reply must be
    // attempt 2's. Log semantics of the fewest-damaged rule: every damaged reply is logged
    // exactly once, under its own attempt number — attempt 1 when attempt 2 overtakes it,
    // attempt 3 when it is discarded — and the kept reply (attempt 2) is logged last, under
    // the attempt number it really came from.
    const head = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
    ];
    const brokenRowA =
      ' 32     0   -1      0 GokTURK^7             100 10014.224.155:28960     916 25000';
    const brokenRowB =
      ' 33     1   50      0 Otpal^7               100 20024.55.66:28960       917 25000';
    const brokenRowC =
      ' 34     2   60      0 Trilok^7              100 30024.55.66:28960       918 25000';
    const goodRowA =
      '  0     5   42      0 GoodOne^7             0 123.45.67.89:12345       54321 25000';
    const goodRowB =
      '  1     6   43      0 GoodTwo^7             0 123.45.67.90:12345       54322 25000';
    const reply1 = [...head, brokenRowA, brokenRowB, goodRowA, ''].join('\n');
    const reply2 = [...head, brokenRowA, goodRowA, goodRowB, ''].join('\n');
    const reply3 = [...head, brokenRowA, brokenRowC, goodRowA, ''].join('\n');
    const replies = [reply1, reply2, reply3];
    let requests = 0;
    const logged: { raw: string; rows: number; attempt: number }[] = [];
    peer = await createMockPeer((payload, respond) => {
      if (payload.startsWith('rcon secret status')) {
        respond(`print\n${replies[Math.min(requests++, 2)]}`);
      }
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
      onDamagedStatus: (raw, rows, attempt) =>
        logged.push({ raw, rows: rows.length, attempt }),
    });

    const status = await client.status();

    expect(requests).toBe(3);
    expect(status.raw).toBe(reply2); // the fewest-damaged reply is the SECOND attempt's
    expect(status.players.map((player) => player.num)).toEqual([0, 1]);
    expect(status.damagedRows).toHaveLength(1);
    expect(logged).toEqual([
      { raw: reply1, rows: 2, attempt: 1 }, // reported when attempt 2 overtook it
      { raw: reply3, rows: 2, attempt: 3 }, // the discarded last attempt is now logged too
      { raw: reply2, rows: 1, attempt: 2 }, // last: the KEPT reply, under its own attempt number
    ]);
  });

  it('keeps the first status attempt when two attempts are equally damaged (ties go to the first)', async () => {
    const head = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
    ];
    const brokenRowA =
      ' 32     0   -1      0 GokTURK^7             100 10014.224.155:28960     916 25000';
    const brokenRowB =
      ' 33     1   50      0 Otpal^7               100 20024.55.66:28960       917 25000';
    const goodRowA =
      '  0     5   42      0 GoodOne^7             0 123.45.67.89:12345       54321 25000';
    const goodRowB =
      '  1     6   43      0 GoodTwo^7             0 123.45.67.90:12345       54322 25000';
    const reply1 = [...head, brokenRowA, goodRowA, ''].join('\n');
    const reply2 = [...head, brokenRowB, goodRowB, ''].join('\n');
    let requests = 0;
    peer = await createMockPeer((payload, respond) => {
      if (payload.startsWith('rcon secret status')) {
        respond(`print\n${requests++ === 0 ? reply1 : reply2}`);
      }
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
    });

    const status = await client.status();

    expect(requests).toBe(3);
    expect(status.raw).toBe(reply1); // 1 damaged row each: the first reply wins
    expect(status.players.map((player) => player.num)).toEqual([0]);
  });

  it('logs all three equally-damaged status replies exactly once, under their true attempt numbers (ties, full log)', async () => {
    // With every attempt equally damaged, none overtakes another: each later reply is
    // reported at its own attempt number, and the kept first reply is reported last — also
    // at its true number (1), never as a phantom attempt 3.
    const head = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
    ];
    const brokenRowA =
      ' 32     0   -1      0 GokTURK^7             100 10014.224.155:28960     916 25000';
    const brokenRowB =
      ' 33     1   50      0 Otpal^7               100 20024.55.66:28960       917 25000';
    const brokenRowC =
      ' 34     2   60      0 Trilok^7              100 30024.55.66:28960       918 25000';
    const goodRowA =
      '  0     5   42      0 GoodOne^7             0 123.45.67.89:12345       54321 25000';
    const reply1 = [...head, brokenRowA, goodRowA, ''].join('\n');
    const reply2 = [...head, brokenRowB, goodRowA, ''].join('\n');
    const reply3 = [...head, brokenRowC, goodRowA, ''].join('\n');
    const replies = [reply1, reply2, reply3];
    let requests = 0;
    const logged: { raw: string; rows: number; attempt: number }[] = [];
    peer = await createMockPeer((payload, respond) => {
      if (payload.startsWith('rcon secret status')) {
        respond(`print\n${replies[Math.min(requests++, 2)]}`);
      }
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
      onDamagedStatus: (raw, rows, attempt) =>
        logged.push({ raw, rows: rows.length, attempt }),
    });

    const status = await client.status();

    expect(requests).toBe(3);
    expect(status.raw).toBe(reply1); // first wins ties
    expect(logged).toEqual([
      { raw: reply2, rows: 1, attempt: 2 },
      { raw: reply3, rows: 1, attempt: 3 },
      { raw: reply1, rows: 1, attempt: 1 }, // kept reply last, at its true attempt number
    ]);
  });

  it('repairs a splice crossing two UDP print packets using the transport junctions (end-to-end)', async () => {
    // The physical-evidence chain proven through the real transport: the engine's reply is
    // spliced where a ~1293-byte print chunk ended, i.e. exactly where two `print` datagrams
    // meet. `mergePackets` records that boundary and `status()` must repair the row with it —
    // and the OOB cross-validation of the repaired rows (docs/PLAN.md §2.4) must pass: the
    // mock's `getstatus` answer lists the same two players at their real slots (dense from
    // 0, like the live server this repro came from), so both halves stay.
    const head = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
    ];
    const rowA =
      ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000';
    const rowB =
      ' 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000';
    const spliced = `${head.join('\n')}\n${rowA} ${rowB}\n`;
    const boundary = spliced.indexOf(' 16    31');
    // One OOB player line per slot 0..16; only slots 15 and 16 matter.
    const oobLines = Array.from({ length: 17 }, (_, slot) =>
      slot === 15
        ? '59 23 "dopamine"'
        : slot === 16
          ? '31 113 "MAXIMUS D.M."'
          : `${slot} 50 "Filler${slot}"`,
    );
    peer = await createMockPeer((payload, respond) => {
      if (payload.startsWith('rcon secret status')) {
        // Two datagrams, body split exactly where the eaten newline was.
        respond(`print\n${spliced.slice(0, boundary)}`);
        respond(`print\n${spliced.slice(boundary)}`);
      }
      if (payload === 'getstatus') {
        respond(`statusResponse\n\\sv_hostname\\Test\n${oobLines.join('\n')}`);
      }
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
      minSendIntervalMs: 0,
    });

    const status = await client.status();

    expect(
      status.players.map(({ num, name, ip }) => ({ num, name, ip })),
    ).toEqual([
      { num: 15, name: 'dopamine', ip: '188.32.46.244' },
      { num: 16, name: 'MAXIMUS D.M.', ip: '46.197.101.202' },
    ]);
    expect(status.players.every((player) => player.splitRepaired)).toBe(true);
    expect(status.damagedRows ?? []).toEqual([]);
  });

  it('refuses to split a spliced row whose pseudo-cut is NOT where the datagrams met (gate 3 on real evidence)', async () => {
    // Same spliced content, but the real packet boundary sits elsewhere: gate 3 must reject
    // the repair (route to damagedRows) even though the split would otherwise validate —
    // no junction evidence at the cut means the chunker cannot have cut there.
    const head = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
    ];
    const rowA =
      ' 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000';
    const rowB =
      ' 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000';
    const spliced = `${head.join('\n')}\n${rowA} ${rowB}\n`;
    const elsewhere = 150; // inside the header area, far from the pseudo-cut
    peer = await createMockPeer((payload, respond) => {
      if (payload.startsWith('rcon secret status')) {
        respond(`print\n${spliced.slice(0, elsewhere)}`);
        respond(`print\n${spliced.slice(elsewhere)}`);
      }
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
    });

    const status = await client.status();

    expect(status.players).toEqual([]);
    expect(status.damagedRows ?? []).toHaveLength(1);
  });

  describe('status() OOB cross-validation of split-repaired rows (docs/PLAN.md §2.4)', () => {
    // A crafted nickname can plant status-line garbage that passes every parser gate when
    // its cut flukes onto a print-chunk junction and the slot ordering allows it. The final
    // gate lives here: any row tagged `splitRepaired` must be confirmed by a real OOB
    // `getstatus` before `status()` returns it — fail-closed. Rules (tester findings C6/S4
    // closed, C8 pinned):
    //  - the OOB player must sit at the row's claimed slot with a plain name equal to it,
    //    or prefix/suffix-sharing at least 4 characters (one-letter collisions like
    //    ghost `Z` vs `Zeppelin` are worthless to the attacker);
    //  - a flagged row duplicating a slot an untagged row of the same reply occupies is
    //    dropped outright, even with an exact OOB name match;
    //  - fabricated-slot ghosts (no OOB player there) are dropped;
    //  - a long-enough attacker half at his REAL slot stays (prefix of his full real name)
    //    so admins can still moderate him — with it the nickname-typed-IP residual.
    const head = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
    ];
    // The adversarial fixture from status-parser.spliced-adversarial.spec.ts: split into
    // {num:1, name:'X', ip:'1.2.3.4' (typed into the name)} + {num:5 (fabricated), name:'Z',
    // ip: his own real IP}.
    const crafted =
      '  1    0    1      0 X 9 1.2.3.4:80 7 7 5 6 7 0 Z 10 198.51.100.7:28960  6573 25000';
    const craftedFull = 'X 9 1.2.3.4:80 7 7 5 6 7 0 Z';
    const seventh =
      '  7     8   33 777777 SeventhGuy        0 198.51.100.3:28960  1000 25000';

    /** OOB player lines dense from slot 0, with overrides at the given slots. */
    function oobLines(
      count: number,
      overrides: Record<number, string> = {},
    ): string {
      return Array.from(
        { length: count },
        (_, slot) => overrides[slot] ?? `${slot} 50 "Filler${slot}"`,
      ).join('\n');
    }

    it('keeps a genuine splice at a real junction when OOB confirms both players', async () => {
      const spliced = `${head.join('\n')}\n  0     5   42 111111 PlayerOne^7           0 123.45.67.89:12345    54321 25000   1     3   50 222222 PlayerTwo^7           0 123.45.67.90:12345    54322 25000\n`;
      const boundary = spliced.indexOf('  1     3');
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(`print\n${spliced.slice(0, boundary)}`);
          respond(`print\n${spliced.slice(boundary)}`);
        }
        if (payload === 'getstatus') {
          respond(
            `statusResponse\n\\sv_hostname\\Test\n${oobLines(2, { 0: '5 42 "PlayerOne"', 1: '3 50 "PlayerTwo"' })}`,
          );
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        minSendIntervalMs: 0,
      });

      const status = await client.status();

      expect(
        status.players.map(({ num, name, splitRepaired }) => ({
          num,
          name,
          splitRepaired,
        })),
      ).toEqual([
        { num: 0, name: 'PlayerOne', splitRepaired: true },
        { num: 1, name: 'PlayerTwo', splitRepaired: true },
      ]);
      expect(status.damagedRows ?? []).toEqual([]);
    });

    it('crafted last-row ghost with planted junction: both halves dropped (fabricated slot has no OOB player, 1-char half fails the floor)', async () => {
      // The table body is ONE physical line (the crafted nickname row, last in the table)
      // delivered as two datagrams whose junction sits exactly at the pseudo-cut — all three
      // parser gates plus the slot gate pass at the parser level. Cross-validation then:
      //  - {num:5, name:'Z'}: the OOB query knows no slot 5 → dropped. This is the ghost
      //    wearing the self-namer's own real IP under a fabricated slot that shadowed real
      //    players and absorbed slot-targeted kicks.
      //  - {num:1, name:'X'}: his REAL slot, but the shared prefix with his real full name
      //    is 1 character — below NAME_FRAGMENT_FLOOR → dropped too. An attacker wanting
      //    the moderatable half kept needs a 4+ char head (see the head-half residual
      //    test); dropping it here is the fail-safe direction, and an empty player list is
      //    exactly what the ghost attempt should never produce.
      const body = `${head.join('\n')}\n${crafted}\n`;
      const cut = body.indexOf('5 6 7 0 Z');
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(`print\n${body.slice(0, cut)}`);
          respond(`print\n${body.slice(cut)}`);
        }
        if (payload === 'getstatus') {
          respond(
            `statusResponse\n\\sv_hostname\\Test\n${oobLines(2, { 1: `0 1 "${craftedFull}"` })}`,
          );
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        minSendIntervalMs: 0,
      });

      const status = await client.status();

      expect(status.players).toEqual([]);
      expect(status.players.some((player) => player.num === 5)).toBe(false);
      expect(
        status.players.some((player) => player.ip === '198.51.100.7'),
      ).toBe(false);
    });

    it('slot-gap ghost: fabricated slot 5 passes the parser slot gate but not OOB → dropped', async () => {
      // Same attack MID-table (free slot room ahead: 1 < 5 < 7). OOB answers densely for
      // slots 0..7 with the real players at 1 and 7: the ghost at slot 5 only ever meets a
      // stranger's entry there → dropped. The 1-character head half 'X' drops too (floor),
      // leaving only the untouched SeventhGuy row.
      const body = `${head.join('\n')}\n${crafted}\n${seventh}\n`;
      const cut = body.indexOf('5 6 7 0 Z');
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(`print\n${body.slice(0, cut)}`);
          respond(`print\n${body.slice(cut)}`);
        }
        if (payload === 'getstatus') {
          respond(
            `statusResponse\n\\sv_hostname\\Test\n${oobLines(8, { 1: `0 1 "${craftedFull}"`, 7: '8 33 "SeventhGuy"' })}`,
          );
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        minSendIntervalMs: 0,
      });

      const status = await client.status();

      expect(
        status.players.map(({ num, name, splitRepaired }) => ({
          num,
          name,
          splitRepaired,
        })),
      ).toEqual([{ num: 7, name: 'SeventhGuy', splitRepaired: undefined }]);
      expect(status.players.some((player) => player.num === 5)).toBe(false);
      expect(
        status.players.some((player) => player.ip === '198.51.100.7'),
      ).toBe(false);
    });

    it('exact-name copy ghost (C6): passes OOB exactly, dies to the duplicate-slot rule', async () => {
      // C6: the crafted line splits into {1,'Loud',attacker-typed IP} + {7,'SeventhGuy',
      // attacker's own IP} — the ghost copies a visible innocent player's EXACT name and
      // claims his slot. The parser lets the split through because the physical next line is
      // unparseable (no slot comparator), and OOB even CONFIRMS slot 7 as 'SeventhGuy' —
      // so confirmation alone was bypassable. The duplicate-slot rule closes it: a flagged
      // row squatting on slot 7 while SeventhGuy's own untagged row parsed from its own
      // physical line is fabricated, period. Only one slot-7 row remains: the real one with
      // the real IP.
      const copyRow =
        '  1    0    1      0 Loud 9 203.0.113.9:80 7 7 7 7 0 0 SeventhGuy 10 198.51.100.7:28960  6573 25000';
      const copyFull = 'Loud 9 203.0.113.9:80 7 7 7 7 0 0 SeventhGuy';
      const body = `${head.join('\n')}\n${copyRow}\ngarbage line that does not parse as a row\n${seventh}\n`;
      const cut = body.indexOf('7 7 0 0 SeventhGuy');
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(`print\n${body.slice(0, cut)}`);
          respond(`print\n${body.slice(cut)}`);
        }
        if (payload === 'getstatus') {
          respond(
            `statusResponse\n\\sv_hostname\\Test\n${oobLines(8, { 1: `0 1 "${copyFull}"`, 7: '8 33 "SeventhGuy"' })}`,
          );
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        minSendIntervalMs: 0,
      });

      const status = await client.status();

      const slot7 = status.players.filter((player) => player.num === 7);
      expect(slot7).toHaveLength(1);
      expect(slot7[0]).toMatchObject({
        name: 'SeventhGuy',
        ip: '198.51.100.3', // the REAL SeventhGuy row only
      });
      expect(slot7[0]?.splitRepaired).toBeUndefined();
      expect(
        status.players.some((player) => player.ip === '198.51.100.7'),
      ).toBe(false); // the ghost wearing the attacker's IP never arrives
      // The loud half is untouched by the duplicate rule (slot 1 has no intact duplicate) and
      // passes OOB with a 4-char prefix — the moderatable survivor.
      expect(
        status.players.map(({ num, name }) => ({ num, name })),
      ).toContainEqual({ num: 1, name: 'Loud' });
      expect(status.damagedRows ?? []).toHaveLength(1); // the unparseable comparator line
    });

    it('short-prefix collision (S4): ghost `Z` vs OOB `Zeppelin` at slot 5 → dropped', async () => {
      // S4: an attacker who picks a fabricated slot where a real player sits could formerly
      // win with a one-letter ghost name prefixing that player's name. The 4-character
      // floor makes such collisions worthless: 'Z' vs 'Zeppelin' does not match.
      const body = `${head.join('\n')}\n${crafted}\n${seventh}\n`;
      const cut = body.indexOf('5 6 7 0 Z');
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(`print\n${body.slice(0, cut)}`);
          respond(`print\n${body.slice(cut)}`);
        }
        if (payload === 'getstatus') {
          respond(
            `statusResponse\n\\sv_hostname\\Test\n${oobLines(8, { 1: `0 1 "${craftedFull}"`, 5: '9 44 "Zeppelin"', 7: '8 33 "SeventhGuy"' })}`,
          );
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        minSendIntervalMs: 0,
      });

      const status = await client.status();

      expect(status.players.map((player) => player.num)).toEqual([7]);
      expect(status.players.some((player) => player.num === 5)).toBe(false);
      expect(
        status.players.some((player) => player.ip === '198.51.100.7'),
      ).toBe(false);
    });

    it('deliberate ≥4-char collision (`Zepp` vs `Zeppelin` at the claimed slot) survives — documented residual', async () => {
      // CHARATERIZATION, NOT ENDORSEMENT: with a real Zeppelin at slot 5 and an attacker who
      // reads the scoreboard, a ghost named `Zepp` clears the prefix floor and passes the
      // OOB check — the surviving bypass class documented in docs/PLAN.md §2.4 (residual 2).
      // Damage is bounded: the ghost wears the attacker's OWN row-tail IP, and the
      // onSplitRepaired audit log records the repair.
      const zeppRow =
        '  1    0    1      0 Loud 9 203.0.113.9:80 7 7 5 6 7 0 Zepp 10 198.51.100.7:28960  6573 25000';
      const zeppFull = 'Loud 9 203.0.113.9:80 7 7 5 6 7 0 Zepp';
      const body = `${head.join('\n')}\n${zeppRow}\n`;
      const cut = body.indexOf('5 6 7 0 Zepp');
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(`print\n${body.slice(0, cut)}`);
          respond(`print\n${body.slice(cut)}`);
        }
        if (payload === 'getstatus') {
          respond(
            `statusResponse\n\\sv_hostname\\Test\n${oobLines(6, { 1: `0 1 "${zeppFull}"`, 5: '9 44 "Zeppelin"' })}`,
          );
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        minSendIntervalMs: 0,
      });

      const status = await client.status();

      expect(
        status.players.map(({ num, name }) => ({ num, name })),
      ).toContainEqual({ num: 5, name: 'Zepp' });
    });

    it('head half with a ≥4-char prefix survives wearing the nickname-typed IP — documented residual', async () => {
      // CHARACTERIZATION, NOT ENDORSEMENT: 'Loud' is a 4-character prefix of the attacker's
      // real full name, so the head half passes OOB at his own real slot — carrying the
      // IP typed into the nickname (203.0.113.9 here, possibly a third party's). This is
      // residual 3 of docs/PLAN.md §2.4: kept deliberately so admins still see the loud
      // attacker at his real slot; the audit hook records every such repair.
      const loudRow =
        '  1    0    1      0 Loud 9 203.0.113.9:80 7 7 5 6 7 0 Z 10 198.51.100.7:28960  6573 25000';
      const loudFull = 'Loud 9 203.0.113.9:80 7 7 5 6 7 0 Z';
      const body = `${head.join('\n')}\n${loudRow}\n`;
      const cut = body.indexOf('5 6 7 0 Z');
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(`print\n${body.slice(0, cut)}`);
          respond(`print\n${body.slice(cut)}`);
        }
        if (payload === 'getstatus') {
          respond(
            `statusResponse\n\\sv_hostname\\Test\n${oobLines(2, { 1: `0 1 "${loudFull}"` })}`,
          );
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        minSendIntervalMs: 0,
      });

      const status = await client.status();

      expect(status.players).toHaveLength(1);
      expect(status.players[0]).toMatchObject({
        num: 1,
        name: 'Loud',
        ip: '203.0.113.9', // the typed IP — the residual this gate cannot see (OOB has no IPs)
        splitRepaired: true,
      });
    });

    it('index-implied-slot shift under an OOB roster gap (C8) can admit a ghost — documented residual', async () => {
      // CHARACTERIZATION, NOT ENDORSEMENT (residual 1 of docs/PLAN.md §2.4): the getstatus
      // response never prints slot numbers, so with a gapped roster {0,1,3} the line
      // IMPLIED-slot alignment shifts — line index 2 is ThirdGuy (real slot 3), and a ghost
      // claiming slot 2 with name `Thir` (4 chars, clearing the floor) collides with it and
      // survives. Engine-dependent: on a dense roster the shift cannot happen, and when it
      // does it drops real flagged rows far more often than it admits ghosts.
      const thirdRow =
        '  1    0    1      0 Loud 9 203.0.113.9:80 7 7 2 3 4 0 Thir 10 198.51.100.7:28960  6573 25000';
      const thirdFull = 'Loud 9 203.0.113.9:80 7 7 2 3 4 0 Thir';
      const body = `${head.join('\n')}\n${thirdRow}\n`;
      const cut = body.indexOf('2 3 4 0 Thir');
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(`print\n${body.slice(0, cut)}`);
          respond(`print\n${body.slice(cut)}`);
        }
        if (payload === 'getstatus') {
          // Real roster {0, 1, 3}: three lines, so ThirdGuy's IMPLIED slot is 2.
          respond(
            `statusResponse\n\\sv_hostname\\Test\n4 55 "Ace"\n0 1 "${thirdFull}"\n3 33 "ThirdGuy"`,
          );
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        minSendIntervalMs: 0,
      });

      const status = await client.status();

      expect(
        status.players.map(({ num, name }) => ({ num, name })),
      ).toContainEqual({ num: 2, name: 'Thir' });
    });

    it('genuine three-way repair keeps all three rows: no untagged duplicate, floor never bites', async () => {
      // The duplicate-slot drop and the prefix floor must cost genuine repairs nothing: a
      // three-row splice (slots 0,1,2) confirmed by a dense OOB roster passes through whole
      // — all three halves are complete real rows, none duplicates an intact slot, and the
      // names match exactly (equality never needs the floor).
      const spliced = `${head.join('\n')}\n  0     5   42 111111 PlayerOne^7           0 123.45.67.89:12345    54321 25000   1     3   50 222222 PlayerTwo^7           0 123.45.67.90:12345    54322 25000   2     7   60 333333 PlayerThree^7         0 123.45.67.91:12345    54323 25000\n`;
      const b1 = spliced.indexOf('  1     3');
      const b2 = spliced.indexOf('  2     7');
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(`print\n${spliced.slice(0, b1)}`);
          respond(`print\n${spliced.slice(b1, b2)}`);
          respond(`print\n${spliced.slice(b2)}`);
        }
        if (payload === 'getstatus') {
          respond(
            `statusResponse\n\\sv_hostname\\Test\n${oobLines(3, { 0: '5 42 "PlayerOne"', 1: '3 50 "PlayerTwo"', 2: '7 60 "PlayerThree"' })}`,
          );
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        minSendIntervalMs: 0,
      });

      const status = await client.status();

      expect(
        status.players.map(({ num, name, splitRepaired }) => ({
          num,
          name,
          splitRepaired,
        })),
      ).toEqual([
        { num: 0, name: 'PlayerOne', splitRepaired: true },
        { num: 1, name: 'PlayerTwo', splitRepaired: true },
        { num: 2, name: 'PlayerThree', splitRepaired: true },
      ]);
      expect(status.damagedRows ?? []).toEqual([]);
    });

    it('getStatus timeout: every flagged player dropped, unflagged rows untouched, no crash', async () => {
      const body = `${head.join('\n')}\n  0     5   42      0 GoodOne^7             0 123.45.67.89:12345       54321 25000\n 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000\n`;
      const boundary = body.indexOf(' 16    31');
      let oobQueries = 0;
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(`print\n${body.slice(0, boundary)}`);
          respond(`print\n${body.slice(boundary)}`);
        }
        if (payload === 'getstatus') {
          oobQueries++; // never answers: OOB packet loss
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        timeoutMs: 30,
        retries: 1,
        retryDelayMs: 0,
        minSendIntervalMs: 0,
      });

      const status = await client.status();

      expect(oobQueries).toBeGreaterThan(0);
      // Fail-closed: the split-repaired 15/16 are gone; the untouched normal row stays.
      expect(status.players.map((player) => player.num)).toEqual([0]);
      expect(status.damagedRows ?? []).toEqual([]);
    });

    it('getStatus rejecting with an unexpected header drops every flagged player too', async () => {
      const body = `${head.join('\n')}\n  0     5   42      0 GoodOne^7             0 123.45.67.89:12345       54321 25000\n 15    59   23 812685 dopamine        0 188.32.46.244:28960  1345 25000 16    31  113      0 MAXIMUS D.M.      100 46.197.101.202:28960  1345 25000\n`;
      const boundary = body.indexOf(' 16    31');
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(`print\n${body.slice(0, boundary)}`);
          respond(`print\n${body.slice(boundary)}`);
        }
        if (payload === 'getstatus') {
          respond('infoResponse\n\\wrong\\header');
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        minSendIntervalMs: 0,
      });

      const status = await client.status();

      expect(status.players.map((player) => player.num)).toEqual([0]);
    });

    it('issues ZERO getstatus queries when no player is flagged (clean or damaged replies)', async () => {
      let oobQueries = 0;
      const brokenRow =
        ' 32     0   -1      0 GokTURK^7             100 10014.224.155:28960     916 25000';
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(
            `print\n${[...head, '  0     5   42      0 GoodOne^7             0 123.45.67.89:12345       54321 25000', brokenRow, ''].join('\n')}`,
          );
        }
        if (payload === 'getstatus') {
          oobQueries++;
          respond(`statusResponse\n\\sv_hostname\\Test\n${oobLines(1)}`);
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        minSendIntervalMs: 0,
      });

      const status = await client.status();

      // The damaged row drove re-queries, but no split was ever REPAIRED → no OOB query.
      expect(status.damagedRows ?? []).toHaveLength(1);
      expect(status.players.map((player) => player.num)).toEqual([0]);
      expect(oobQueries).toBe(0);
    });

    it('status() fires the onSplitRepaired audit hook on accepted repairs, never on refusals', async () => {
      const spliced = `${head.join('\n')}\n  0     5   42 111111 PlayerOne^7           0 123.45.67.89:12345    54321 25000   1     3   50 222222 PlayerTwo^7           0 123.45.67.90:12345    54322 25000\n`;
      const boundary = spliced.indexOf('  1     3');
      const audit: { line: string; cuts: unknown }[] = [];
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(`print\n${spliced.slice(0, boundary)}`);
          respond(`print\n${spliced.slice(boundary)}`);
        }
        if (payload === 'getstatus') {
          respond(
            `statusResponse\n\\sv_hostname\\Test\n${oobLines(2, { 0: '5 42 "PlayerOne"', 1: '3 50 "PlayerTwo"' })}`,
          );
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        minSendIntervalMs: 0,
        onSplitRepaired: (line, cuts) => audit.push({ line, cuts }),
      });

      await client.status();

      expect(audit).toHaveLength(1);
      expect(audit[0]?.line).toContain('PlayerOne');
      expect(audit[0]?.cuts).toEqual([
        {
          cutOffset: spliced.indexOf('1     3'),
          junctionDistance: 2, // junction on the first of the two spaces before `1`
        },
      ]);

      // A refused splice (no junction evidence at the cut) repairs nothing → no audit call.
      audit.length = 0;
      await peer.close();
      peer = await createMockPeer((payload, respond) => {
        if (payload.startsWith('rcon secret status')) {
          respond(`print\n${spliced}`); // single packet: no junctions at all
        }
      });
      const refusingClient = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        timeoutMs: 30,
        retries: 1,
        retryDelayMs: 0,
        minSendIntervalMs: 0,
        onSplitRepaired: (line, cuts) => audit.push({ line, cuts }),
      });
      const refused = await refusingClient.status();
      expect(refused.damagedRows ?? []).toHaveLength(1);
      expect(audit).toHaveLength(0);
    });
  });

  it('fetches and parses sv_mapRotation into a map name list', async () => {
    peer = await createMockPeer((payload, respond) => {
      if (payload === 'rcon secret sv_mapRotation') {
        respond(
          'print\n"sv_mapRotation" is: "gametype tdm map mp_brecourt gametype ctf map mp_carentan^7" default: "^7"',
        );
      }
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
    });

    await expect(client.getMapRotation()).resolves.toEqual([
      'mp_brecourt',
      'mp_carentan',
    ]);
  });

  it('retries and eventually rejects when the server never responds', async () => {
    peer = await createMockPeer(() => {
      // never responds — simulates a dropped UDP packet / unreachable host
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
      timeoutMs: 30,
      retries: 1,
    });

    await expect(client.getInfo()).rejects.toThrow(/timed out/i);
  });

  it('joins a print response split across several packets, including a split mid-line', async () => {
    // Real server, ~40 players: `rcon status` came back as 3 packets (1303+1303+115 bytes), each
    // with its own "print" header, the body split wherever the packet filled up.
    const table = [
      'map: mp_toujane',
      'num score ping guid   name            lastmsg address               qport rate',
      '--- ----- ---- ------ --------------- ------- --------------------- ----- -----',
      '  0     5   42 111111 PlayerOne^7           0 123.45.67.89:12345    54321 25000',
      '  1     3   50 222222 PlayerTwo^7           0 123.45.67.90:12345    54322 25000',
      '  2     1   60 333333 PlayerThree^7         0 123.45.67.91:12345    54323 25000',
      '',
    ].join('\n');
    const splitAt = [
      table.indexOf('PlayerTwo') + 4,
      table.indexOf('PlayerThree'),
    ];
    peer = await createMockPeer((payload, respond) => {
      if (payload === 'rcon secret status') {
        respond(`print\n${table.slice(0, splitAt[0])}`);
        respond(`print\n${table.slice(splitAt[0], splitAt[1])}`);
        respond(`print\n${table.slice(splitAt[1])}`);
      }
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
    });

    const status = await client.status();

    expect(status.raw).toBe(table);
    expect(status.players.map((player) => player.name)).toEqual([
      'PlayerOne',
      'PlayerTwo',
      'PlayerThree',
    ]);
  });

  it('keeps retrying through a burst of dropped queries and succeeds once one gets through', async () => {
    // Mirrors the real rate-limited server: several queries in a row silently dropped, then a reply.
    let received = 0;
    peer = await createMockPeer((_payload, respond) => {
      received++;
      if (received >= 4) {
        respond('print\nOK\n');
      }
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
      timeoutMs: 30,
      retryDelayMs: 5,
    });

    await expect(client.rcon('say hi')).resolves.toBe('OK\n');
    expect(received).toBe(4);
  });

  it('sends exactly retries + 1 attempts before giving up', async () => {
    let received = 0;
    peer = await createMockPeer(() => {
      received++;
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'secret',
      timeoutMs: 20,
      retries: 3,
      retryDelayMs: 0,
    });

    await expect(client.rcon('status')).rejects.toThrow(/timed out/i);
    expect(received).toBe(4);
  });

  it('sends and receives cp1251 text when configured, so Russian say text and names survive', async () => {
    let receivedBytes: Buffer | undefined;
    const socket = dgram.createSocket('udp4');
    socket.on('message', (data, rinfo) => {
      receivedBytes = data.subarray(4);
      // "print\n" + "Димон" in Windows-1251
      const reply = Buffer.concat([
        OOB_PREFIX,
        Buffer.from('print\n', 'latin1'),
        Buffer.from([0xc4, 0xe8, 0xec, 0xee, 0xed]),
      ]);
      socket.send(reply, rinfo.port, rinfo.address);
    });
    await new Promise<void>((resolve) =>
      socket.bind(0, '127.0.0.1', () => resolve()),
    );
    peer = {
      port: socket.address().port,
      close: () => new Promise((resolve) => socket.close(() => resolve())),
    };
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'pw',
      encoding: 'cp1251',
    });

    await expect(client.say('всем привет')).resolves.toBe('Димон');
    expect(receivedBytes).toEqual(
      Buffer.concat([
        Buffer.from('rcon pw say "', 'latin1'),
        Buffer.from('e2f1e5ec20eff0e8e2e5f2', 'hex'),
        Buffer.from('"', 'latin1'),
      ]),
    );
  });

  it('rejects with the unexpected-header message when the server replies with the wrong header', async () => {
    peer = await createMockPeer((_payload, respond) => {
      respond('print\nunexpected');
    });
    const client = new RconClient({
      host: '127.0.0.1',
      port: peer.port,
      password: 'pw',
    });

    await expect(client.getInfo()).rejects.toThrow(
      /unexpected response header/i,
    );
  });

  describe('dumpuser', () => {
    function userinfo(cvars: Record<string, string>): string {
      const lines = ['userinfo', '--------'];
      for (const [key, value] of Object.entries(cvars)) {
        lines.push(key.padEnd(20, ' ') + value);
      }
      return `print\n${lines.join('\n')}\n`;
    }

    it('asks for the name, not the slot, and keeps a signed cl_hwid', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        respond(
          userinfo({
            name: 'const',
            cl_hwid: '-2031228850',
            rate: '25000',
          }),
        );
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await expect(client.dumpuser('const')).resolves.toEqual({
        name: 'const',
        cl_hwid: '-2031228850',
        rate: '25000',
      });
      expect(received).toEqual(['rcon secret dumpuser const']);
    });

    it('strips color codes before sending, and still leaves an ascii name unquoted', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        respond(userinfo({ name: 'const', cl_hwid: '0' }));
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await expect(client.dumpuser('^1const^7')).resolves.toMatchObject({
        cl_hwid: '0',
      });
      expect(received).toEqual(['rcon secret dumpuser const']);
    });

    it('quotes a name containing ";" instead of sending it bare', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        respond('print\n');
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await client.dumpuser('a;b').catch(() => undefined);

      expect(received[0]).toBe('rcon secret dumpuser "a;b"');
    });

    it('quotes a non-ascii name once, and does not encode it twice', async () => {
      let received: Buffer | undefined;
      let packets = 0;
      const socket = dgram.createSocket('udp4');
      socket.on('message', (data, rinfo) => {
        packets++;
        received = data.subarray(4);
        const reply = Buffer.concat([
          OOB_PREFIX,
          encodeText(userinfo({ name: 'Димон', cl_hwid: '5' }), 'cp1251'),
        ]);
        socket.send(reply, rinfo.port, rinfo.address);
      });
      await new Promise<void>((resolve) =>
        socket.bind(0, '127.0.0.1', () => resolve()),
      );
      peer = {
        port: socket.address().port,
        close: () => new Promise((resolve) => socket.close(() => resolve())),
      };
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'pw',
        encoding: 'cp1251',
      });

      await expect(client.dumpuser('Димон')).resolves.toEqual({
        name: 'Димон',
        cl_hwid: '5',
      });
      expect(packets).toBe(1);
      expect(received).toEqual(
        Buffer.concat([
          Buffer.from('rcon pw dumpuser "', 'latin1'),
          Buffer.from([0xc4, 0xe8, 0xec, 0xee, 0xed]),
          Buffer.from('"', 'latin1'),
        ]),
      );
    });

    it('retries the other quoting when the first reply is usage', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        if (payload === 'rcon secret dumpuser Player One') {
          respond('print\nUsage: dumpuser <userid>\n');
        } else {
          respond(userinfo({ name: 'Player One', cl_hwid: '9' }));
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await expect(client.dumpuser('Player One')).resolves.toEqual({
        name: 'Player One',
        cl_hwid: '9',
      });
      expect(received).toEqual([
        'rcon secret dumpuser Player One',
        'rcon secret dumpuser "Player One"',
      ]);
    });

    it('does not unquote a mixed name, so xXДимон cannot take xX userinfo', async () => {
      const received: Buffer[] = [];
      const socket = dgram.createSocket('udp4');
      socket.on('message', (data, rinfo) => {
        const payload = data.subarray(4);
        received.push(payload);
        const quoted = payload.toString('latin1').includes('dumpuser "');
        const body = quoted
          ? 'print\nPlayer xX is not on the server\n'
          : userinfo({ name: 'xX', cl_hwid: '999' });
        socket.send(
          Buffer.concat([OOB_PREFIX, Buffer.from(body, 'latin1')]),
          rinfo.port,
          rinfo.address,
        );
      });
      await new Promise<void>((resolve) =>
        socket.bind(0, '127.0.0.1', () => resolve()),
      );
      peer = {
        port: socket.address().port,
        close: () => new Promise((resolve) => socket.close(() => resolve())),
      };
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'pw',
        encoding: 'cp1251',
      });

      await expect(client.dumpuser('xXДимон')).resolves.toEqual({});
      expect(received).toHaveLength(1);
      expect(received[0]).toEqual(
        Buffer.concat([
          Buffer.from('rcon pw dumpuser "xX', 'latin1'),
          Buffer.from([0xc4, 0xe8, 0xec, 0xee, 0xed]),
          Buffer.from('"', 'latin1'),
        ]),
      );
    });

    it('returns an empty map when the userinfo name is a different player', async () => {
      peer = await createMockPeer((_payload, respond) => {
        respond(userinfo({ name: 'xX', cl_hwid: '999' }));
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await expect(client.dumpuser('const')).resolves.toEqual({});
    });

    it('returns an empty map when both quotings miss, and does not guess userinfo', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        respond('print\nPlayer const is not on the server\n');
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await expect(client.dumpuser('const')).resolves.toEqual({});
      expect(received).toEqual([
        'rcon secret dumpuser const',
        'rcon secret dumpuser "const"',
      ]);
    });

    it('throws when the reply is neither userinfo nor a miss', async () => {
      peer = await createMockPeer((_payload, respond) => {
        respond('print\nserver exploded\n');
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await expect(client.dumpuser('const')).rejects.toBeInstanceOf(
        DumpuserReplyError,
      );
    });

    it('throws when a userinfo header is followed by lines that are not cvars', async () => {
      peer = await createMockPeer((_payload, respond) => {
        respond('print\nuserinfo\n--------\nthis is not a cvar row\n');
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await expect(client.dumpuser('const')).rejects.toBeInstanceOf(
        DumpuserReplyError,
      );
    });
  });

  describe('kick', () => {
    it('retries quoted when the unquoted attempt looks like a failure, and returns that result', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        if (payload === 'rcon secret kick name') {
          respond(
            'print\nUsage: kick <player name>\nkick all = kick everyone\n',
          );
        } else if (payload === 'rcon secret kick "name"') {
          respond('print\n0:name EXE_PLAYERKICKED\n');
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      const result = await client.kick('name');

      expect(received).toEqual([
        'rcon secret kick name',
        'rcon secret kick "name"',
      ]);
      expect(result).toBe('0:name EXE_PLAYERKICKED\n');
    });

    it('sends a name containing ";" only quoted, so it cannot chain a command', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        respond('print\n0:a;b EXE_PLAYERKICKED\n');
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await client.kick('a;b');

      expect(received).toEqual(['rcon secret kick "a;b"']);
    });

    it('drops line breaks and quotes from a kicked name', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        respond('print\n0:x EXE_PLAYERKICKED\n');
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await client.kick('x\nkick all"');

      expect(received).toEqual(['rcon secret kick xkick all']);
    });

    it('falls back to a quoted name kick for a ";" name when the slot kick is unknown', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        respond(
          payload === 'rcon secret clientkick 3'
            ? 'print\nUnknown command "clientkick"\n'
            : 'print\n0:a;b EXE_PLAYERKICKED\n',
        );
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await client.kick(3, 'a;b');

      expect(received).toEqual([
        'rcon secret clientkick 3',
        'rcon secret kick "a;b"',
      ]);
    });

    it('does not retry when the unquoted attempt succeeds', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        respond('print\n0:name EXE_PLAYERKICKED\n');
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await client.kick('name');

      expect(received).toEqual(['rcon secret kick name']);
    });

    it('kicks a slot with clientkick, and does not also send kick', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        respond('print\n');
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await client.kick(3, '^1Cheater');

      expect(received).toEqual(['rcon secret clientkick 3']);
    });

    it('sends one clientkick payload when slotOnly is set', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        respond('print\n');
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await client.kick(3, undefined, { slotOnly: true });

      expect(received).toEqual(['rcon secret clientkick 3']);
    });

    it('does not send kick <slot> when slotOnly clientkick is unknown', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        respond('print\nUnknown command "clientkick"\n');
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      const result = await client.kick(3, 'Cheater', { slotOnly: true });

      expect(received).toEqual(['rcon secret clientkick 3']);
      expect(result).toContain('Unknown command');
    });

    it('still sends kick <slot> when clientkick is unknown and slotOnly is not set', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        if (payload === 'rcon secret clientkick 3') {
          respond('print\nUnknown command "clientkick"\n');
        } else {
          respond('print\nPlayer 3 is not on the server\n');
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await client.kick(3);

      expect(received).toEqual([
        'rcon secret clientkick 3',
        'rcon secret kick 3',
      ]);
    });

    it('falls back to a name kick when the server has no clientkick', async () => {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        if (payload === 'rcon secret clientkick 3') {
          respond('print\nUnknown command "clientkick"\n');
        } else {
          respond('print\n0:name EXE_PLAYERKICKED\n');
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await client.kick(3, 'name');

      expect(received).toEqual([
        'rcon secret clientkick 3',
        'rcon secret kick name',
      ]);
    });
  });

  describe('levelCommand and setCvar', () => {
    it('sends a level command once, and says when the server stayed silent', async () => {
      let received = 0;
      peer = await createMockPeer(() => {
        received++;
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        mapReplyTimeoutMs: 30,
      });

      await expect(client.levelCommand('map_rotate')).resolves.toBe(false);
      expect(received).toBe(1);
    });

    it('reports an answered level command, and quotes a cvar value', async () => {
      const payloads: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        payloads.push(payload);
        respond('print\nOK\n');
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
      });

      await expect(client.levelCommand('fast_restart')).resolves.toBe(true);
      await client.setCvar('sv_hostname', 'My "server"');

      expect(payloads[0]).toBe('rcon secret fast_restart');
      expect(payloads[1]).toBe('rcon secret set sv_hostname "My server"');
    });
  });

  describe('map (sent once - the server loads the level instead of replying)', () => {
    /** A server that runs `map` without replying, as the dev server did (2026-10-07). */
    async function silentMapServer(mapAfter: string) {
      const received: string[] = [];
      peer = await createMockPeer((payload, respond) => {
        received.push(payload);
        if (payload.startsWith('rcon ') && !payload.includes(' map ')) {
          respond('print\n');
        } else if (payload === 'getinfo') {
          respond(`infoResponse\n\\sv_hostname\\Dev\\mapname\\${mapAfter}`);
        }
      });
      const client = new RconClient({
        host: '127.0.0.1',
        port: peer.port,
        password: 'secret',
        timeoutMs: 50,
        retries: 2,
        retryDelayMs: 0,
        mapReplyTimeoutMs: 50,
        minSendIntervalMs: 0,
      });
      return { client, received };
    }

    it('never resends map, and succeeds when getinfo shows the new map', async () => {
      const { client, received } = await silentMapServer('MP_Harbor');

      await expect(client.map('mp_harbor')).resolves.toBe('');

      expect(received.filter((payload) => payload.includes(' map '))).toEqual([
        'rcon secret map mp_harbor',
      ]);
    });

    it('sets the mode first, then confirms map and mode through getinfo', async () => {
      const { client, received } = await silentMapServer(
        'mp_toujane\\gametype\\ctf',
      );

      await expect(client.map('mp_toujane', 'ctf')).resolves.toBe('');

      expect(received.filter((payload) => payload.startsWith('rcon'))).toEqual([
        'rcon secret g_gametype ctf',
        'rcon secret map mp_toujane',
      ]);
    });

    it('throws the timeout when the map loaded in another mode', async () => {
      const { client } = await silentMapServer('mp_toujane\\gametype\\hq');

      await expect(client.map('mp_toujane', 'ctf')).rejects.toBeInstanceOf(
        UdpQueryTimeoutError,
      );
    });

    it('throws the timeout when the server is still on another map', async () => {
      const { client, received } = await silentMapServer('mp_toujane');

      await expect(client.map('mp_harbor')).rejects.toBeInstanceOf(
        UdpQueryTimeoutError,
      );

      expect(
        received.filter((payload) => payload.includes(' map ')),
      ).toHaveLength(1);
    });
  });
});
