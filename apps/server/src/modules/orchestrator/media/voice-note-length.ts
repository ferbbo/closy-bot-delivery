/** Opus counts its time in these, whatever the recording had. */
const SAMPLES_PER_SECOND = 48_000;
const PAGE_HEADER_BYTES = 27;
/** `OpusHead` and `OpusTags`, which carry no sound. */
const HEADER_PACKETS = 2;

/**
 * How many whole seconds a voice note lasts, as the phone shows it, or null if it is not an OGG file
 * with Opus from its first to its last byte, one recording after another. The webhook does not say it.
 *
 * The file says how long it is, but whoever made it could lie and the transcription is paid by the
 * second: so its packets are added up too, and the longest of both counts (D-118).
 * https://www.rfc-editor.org/rfc/rfc3533 https://www.rfc-editor.org/rfc/rfc7845
 */
export function voiceNoteSeconds(content: Uint8Array): number | null {
  const file = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  let announced = 0;
  let recorded = 0;
  let skipped = 0;
  let headersLeft = 0;
  let isNewPacket = true;
  let recording = 0;
  let at = 0;
  while (at < file.length) {
    const sizesAt = at + PAGE_HEADER_BYTES;
    if (sizesAt > file.length || file.toString('latin1', at, at + 4) !== 'OggS') {
      return null;
    }
    const sizes = file.subarray(sizesAt, sizesAt + file.readUInt8(at + 26));
    let packetAt = sizesAt + file.readUInt8(at + 26);
    const pageEnd = sizes.reduce((sum, size) => sum + size, packetAt);
    if (pageEnd > file.length) {
      return null;
    }
    const flags = file.readUInt8(at + 5);
    const isFirstPage = (flags & 2) !== 0;
    // Pages out of order would hide their packets from this sum, but not from a decoder.
    const isContinuation = (flags & 1) !== 0;
    if (isContinuation === isNewPacket) {
      return null;
    }
    if (isFirstPage) {
      if (
        pageEnd < packetAt + 12 ||
        file.toString('latin1', packetAt, packetAt + 8) !== 'OpusHead'
      ) {
        return null;
      }
      skipped = file.readUInt16LE(packetAt + 10);
      headersLeft = HEADER_PACKETS;
      recording = file.readUInt32LE(at + 14);
    } else if (at === 0 || file.readUInt32LE(at + 14) !== recording) {
      return null;
    }
    announced = Math.max(announced, Number(file.readBigInt64LE(at + 6)) - skipped);
    for (const size of sizes) {
      if (isNewPacket && headersLeft > 0) {
        headersLeft -= 1;
      } else if (isNewPacket) {
        recorded += samplesOf(file.subarray(packetAt, packetAt + size));
      }
      // A piece of 255 bytes continues in the next one, also in another page.
      isNewPacket = size < 255;
      packetAt += size;
    }
    at = pageEnd;
  }
  return at === 0
    ? null
    : Math.floor(Math.max(announced, recorded - skipped, 0) / SAMPLES_PER_SECOND);
}

/** The first byte of a packet says how long its frames are and how many it has. */
function samplesOf(packet: Buffer): number {
  const header = packet[0];
  if (header === undefined) {
    return 0;
  }
  const code = header & 0b11;
  const frames = code === 0 ? 1 : code < 3 ? 2 : (packet[1] ?? 0) & 0b11_1111;
  return (frames * frameMs(header >> 3) * SAMPLES_PER_SECOND) / 1_000;
}

/** https://www.rfc-editor.org/rfc/rfc6716#section-3.1 */
function frameMs(config: number): number {
  if (config < 12) {
    return [10, 20, 40, 60][config % 4] ?? 0;
  }
  return config < 16 ? ([10, 20][config % 2] ?? 0) : ([2.5, 5, 10, 20][config % 4] ?? 0);
}
