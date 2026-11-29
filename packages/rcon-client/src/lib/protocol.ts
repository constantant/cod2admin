/**
 * Quake3/CoD out-of-band (OOB) UDP packet framing — see docs/PLAN.md §2.4/§3.1.
 * Every OOB packet (queries, rcon commands, and their responses) is prefixed with
 * four 0xFF bytes followed by an ASCII payload.
 */
import { decodeText, encodeText, type TextEncoding } from './text-encoding.js';

const OOB_PREFIX = Buffer.from([0xff, 0xff, 0xff, 0xff]);

export function buildOobPacket(
  payload: string,
  encoding: TextEncoding = 'latin1',
): Buffer {
  return Buffer.concat([OOB_PREFIX, encodeText(payload, encoding)]);
}

export interface OobPacket {
  /** First line of the payload, e.g. "infoResponse" / "statusResponse" / "print". */
  header: string;
  /** Everything after the header's newline. */
  body: string;
  /**
   * Only set by `mergePackets` (udp-transport.ts): offsets into the merged `body` where each
   * subsequent packet's body begins — the print-chunk boundaries. A chunk of the engine's
   * output ends there because the UDP datagram filled up (observed ~1303-byte datagrams =
   * 4-byte OOB prefix + `print\n` + 1293 body bytes, docs/PLAN.md §2.4). Offsets are in the
   * decoded string's own coordinate space, the same string handed to the parsers; CP1251/latin1
   * are single-byte so character offsets equal byte offsets too.
   */
  bodyJunctions?: number[];
}

export function parseOobPacket(
  data: Buffer,
  encoding: TextEncoding = 'latin1',
): OobPacket {
  if (data.length < 4 || !data.subarray(0, 4).equals(OOB_PREFIX)) {
    throw new Error(
      'Not an out-of-band CoD/Quake3 packet (missing 0xFFFFFFFF prefix)',
    );
  }
  const text = decodeText(data.subarray(4), encoding);
  const newlineIndex = text.indexOf('\n');
  if (newlineIndex === -1) {
    return { header: text, body: '' };
  }
  return {
    header: text.slice(0, newlineIndex),
    body: text.slice(newlineIndex + 1),
  };
}
