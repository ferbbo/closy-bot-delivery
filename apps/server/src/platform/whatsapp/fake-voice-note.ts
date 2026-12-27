const SAMPLES_PER_SECOND = 48_000;
/** Samples that the decoder throws away at the beginning. The usual ones. */
const PRE_SKIP = 312;
/** Of speech, 20 ms and a single frame: what WhatsApp records. */
const USUAL_HEADER = 0b0_1001_000;
/** Pages of the file, each with the packets of up to this many. */
const PACKETS_PER_PAGE = 50;

/**
 * An OGG file with the shape of a voice note and nothing to hear: its pages have no checksum. For
 * the fake Meta and for the tests.
 */
export function fakeVoiceNote({
  seconds,
  announcedSeconds = seconds,
  header = USUAL_HEADER,
  packetMs = 20,
  comment = '',
}: {
  seconds: number;
  /** What the pages say that it lasts, if it is not the truth. */
  announcedSeconds?: number;
  /** The first byte of each packet, and how long that byte says that it is. */
  header?: number;
  packetMs?: number;
  /** Travels inside the file, where a real one says who recorded it. */
  comment?: string;
}): Uint8Array {
  const head = Buffer.alloc(19);
  head.write('OpusHead');
  head.writeUInt8(1, 8);
  head.writeUInt8(1, 9);
  head.writeUInt16LE(PRE_SKIP, 10);
  head.writeUInt32LE(SAMPLES_PER_SECOND, 12);
  const vendor = Buffer.from(comment);
  const tags = Buffer.alloc(16 + vendor.length);
  tags.write('OpusTags');
  tags.writeUInt32LE(vendor.length, 8);
  vendor.copy(tags, 12);

  const samples = seconds * SAMPLES_PER_SECOND + PRE_SKIP;
  let missing = Math.ceil(samples / ((packetMs * SAMPLES_PER_SECOND) / 1_000));
  const pages = [page({ first: true, packets: [head] }), page({ packets: [tags] })];
  while (missing > 0) {
    const count = Math.min(missing, PACKETS_PER_PAGE);
    missing -= count;
    pages.push(
      page({
        packets: Array.from({ length: count }, () => Buffer.from([header, 0, 0])),
        // Only the last one matters to know how long it is.
        endsAt: missing === 0 ? announcedSeconds * SAMPLES_PER_SECOND + PRE_SKIP : 0,
      }),
    );
  }
  return new Uint8Array(Buffer.concat(pages));
}

function page({
  packets,
  first = false,
  endsAt = 0,
}: {
  packets: Buffer[];
  first?: boolean;
  endsAt?: number;
}): Buffer {
  const header = Buffer.alloc(27);
  header.write('OggS');
  header.writeUInt8(first ? 2 : 0, 5);
  header.writeBigInt64LE(BigInt(Math.round(endsAt)), 6);
  // A packet is as many pieces of 255 bytes as it fills, and one that is shorter.
  const sizes = packets.flatMap(({ length }) => [
    ...Array.from({ length: Math.floor(length / 255) }, () => 255),
    length % 255,
  ]);
  header.writeUInt8(sizes.length, 26);
  return Buffer.concat([header, Buffer.from(sizes), ...packets]);
}
