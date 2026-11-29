import { describe, expect, it } from 'vitest';
import { mergePackets } from './udp-transport.js';
import { parseOobPacket } from './protocol.js';

// Tester coverage for the print-chunk junction bookkeeping added for the spliced-row repair
// (docs/PLAN.md §2.4): `bodyJunctions` is the PHYSICAL EVIDENCE gate 3 of
// `splitSplicedStatusLine` trusts, so its arithmetic must be exact — every offset is where
// the next packet's body starts inside the merged body, in the decoded string's own
// coordinate space (single-byte CP1251/latin1: characters == bytes).

function pkt(body: string, header = 'print') {
  const data = Buffer.concat([
    Buffer.from([0xff, 0xff, 0xff, 0xff]),
    Buffer.from(`${header}\n${body}`, 'latin1'),
  ]);
  return parseOobPacket(data);
}

describe('mergePackets bodyJunctions', () => {
  it('records cumulative body-length offsets for two and three packets', () => {
    expect(mergePackets([pkt('AAA'), pkt('BBBB')]).bodyJunctions).toEqual([3]);
    expect(
      mergePackets([pkt('AAA'), pkt('BBBB'), pkt('C')]).bodyJunctions,
    ).toEqual([3, 7]);
  });

  it('each junction offset is exactly where the next packet body starts in the merged body', () => {
    const packets = [pkt('map: x\n 15 aa'), pkt('bb 25000\n 16 cc'), pkt('dd')];
    const merged = mergePackets(packets);
    const junctions = merged.bodyJunctions ?? [];
    expect(junctions).toHaveLength(2);
    junctions.forEach((junction, i) => {
      const end = junctions[i + 1] ?? merged.body.length;
      expect(merged.body.slice(junction, end)).toBe(packets[i + 1].body);
    });
  });

  it('counts a CRLF inside a packet body as its own characters (offsets precede line splitting)', () => {
    const merged = mergePackets([pkt('line1\r\nline2'), pkt('\rrest')]);
    expect(merged.bodyJunctions).toEqual([12]); // 'line1' + CRLF + 'line2'
    expect(merged.body.slice(12)).toBe('\rrest');
  });

  it('keeps offsets char-equal-to-byte for high CP1251/latin1 bytes', () => {
    // 0x81/0x98/0xC1/0xFF decode as single characters under both engines the client uses,
    // so junctions stay in byte coordinates (what the server's chunker produced).
    const merged = mergePackets([pkt('A\x81\x98\xC1\xFF B'), pkt('tail')]);
    expect(merged.bodyJunctions).toEqual([7]);
    expect([...merged.body].length).toBe(11);
  });

  it('handles empty trailing/middle chunks and skips different-header packets', () => {
    expect(mergePackets([pkt('AAAA'), pkt('')]).bodyJunctions).toEqual([4]);
    expect(
      mergePackets([pkt('AAAA'), pkt(''), pkt('BB')]).bodyJunctions,
    ).toEqual([4, 4]);
    const mixed = mergePackets([pkt('AA'), pkt('XX', 'connect'), pkt('BB')]);
    expect(mixed.body).toBe('AABB');
    expect(mixed.bodyJunctions).toEqual([2]); // the ignored packet contributes no offset
  });

  it('a single-packet reply has no junctions (nothing was chunked)', () => {
    expect(mergePackets([pkt('only one')]).bodyJunctions).toEqual([]);
  });
});
