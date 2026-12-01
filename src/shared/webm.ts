/**
 * Minimal EBML WebM Duration patcher.
 * MediaRecorder outputs WebM containers without Duration metadata in Segment -> Info.
 * This patches Duration (in timecode scale units, typically ms) safely if missing.
 */

const EBML_HEADER_ID = 0x1a45dfa3;
const SEGMENT_ID = 0x18538067;
const INFO_ID = 0x1549a966;
const TIMECODE_SCALE_ID = 0x2ad7b1;
const DURATION_ID = 0x4489;

interface VintResult {
  value: number;
  length: number;
  isUnknown: boolean;
}

function readElementId(bytes: Uint8Array, offset: number): { id: number; length: number } | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  if (first === 0) return null;

  let length = 1;
  let mask = 0x80;
  while (length <= 4 && (first & mask) === 0) {
    mask >>= 1;
    length++;
  }
  if (length > 4 || offset + length > bytes.length) return null;

  let id = 0;
  for (let i = 0; i < length; i++) {
    id = id * 256 + bytes[offset + i];
  }
  return { id, length };
}

function readVintSize(bytes: Uint8Array, offset: number): VintResult | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  if (first === 0) return null;

  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length++;
  }
  if (length > 8 || offset + length > bytes.length) return null;

  let value = first & ~mask;
  let allOnes = value === (mask - 1);
  for (let i = 1; i < length; i++) {
    const b = bytes[offset + i];
    value = value * 256 + b;
    if (b !== 0xff) {
      allOnes = false;
    }
  }
  return { value, length, isUnknown: allOnes };
}

function encodeVintSize(value: number, minWidth: number): Uint8Array | null {
  for (let width = minWidth; width <= 8; width++) {
    const maxVal = Math.pow(2, 7 * width) - 2;
    if (value <= maxVal) {
      const out = new Uint8Array(width);
      let remaining = value;
      for (let i = width - 1; i >= 0; i--) {
        out[i] = remaining % 256;
        remaining = Math.floor(remaining / 256);
      }
      out[0] |= 1 << (8 - width);
      return out;
    }
  }
  return null;
}

function readUint(bytes: Uint8Array, offset: number, length: number): number {
  let val = 0;
  for (let i = 0; i < length; i++) {
    val = val * 256 + bytes[offset + i];
  }
  return val;
}

export function patchWebmDurationBuffer(buffer: ArrayBuffer, durationMs: number): ArrayBuffer {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return buffer;
  }

  const bytes = new Uint8Array(buffer);
  let cursor = 0;

  // 1. EBML Header
  const headerId = readElementId(bytes, cursor);
  if (!headerId || headerId.id !== EBML_HEADER_ID) return buffer;
  const headerSize = readVintSize(bytes, cursor + headerId.length);
  if (!headerSize || headerSize.isUnknown) return buffer;
  cursor += headerId.length + headerSize.length + headerSize.value;

  // 2. Segment
  const segmentId = readElementId(bytes, cursor);
  if (!segmentId || segmentId.id !== SEGMENT_ID) return buffer;
  const segmentSizeOffset = cursor + segmentId.length;
  const segmentSize = readVintSize(bytes, segmentSizeOffset);
  if (!segmentSize) return buffer;

  const segmentDataStart = segmentSizeOffset + segmentSize.length;
  const segmentDataEnd = segmentSize.isUnknown
    ? bytes.length
    : Math.min(bytes.length, segmentDataStart + segmentSize.value);

  // 3. Scan top-level Segment children (within first 64KB) for Info
  let pos = segmentDataStart;
  const searchLimit = Math.min(segmentDataEnd, segmentDataStart + 65536);

  while (pos < searchLimit) {
    const elId = readElementId(bytes, pos);
    if (!elId) break;
    const elSizeOffset = pos + elId.length;
    const elSize = readVintSize(bytes, elSizeOffset);
    if (!elSize || elSize.isUnknown) break;

    const elDataStart = elSizeOffset + elSize.length;
    const elDataEnd = elDataStart + elSize.value;
    if (elDataEnd > segmentDataEnd) break;

    if (elId.id === INFO_ID) {
      let timecodeScaleNs = 1_000_000;
      let hasDuration = false;
      let durationDataOffset = -1;
      let durationDataLen = 0;

      let inner = elDataStart;
      while (inner < elDataEnd) {
        const subId = readElementId(bytes, inner);
        if (!subId) break;
        const subSize = readVintSize(bytes, inner + subId.length);
        if (!subSize || subSize.isUnknown) break;
        const subDataStart = inner + subId.length + subSize.length;
        const subDataEnd = subDataStart + subSize.value;
        if (subDataEnd > elDataEnd) break;

        if (subId.id === TIMECODE_SCALE_ID && subSize.value >= 1 && subSize.value <= 8) {
          timecodeScaleNs = readUint(bytes, subDataStart, subSize.value);
        } else if (subId.id === DURATION_ID) {
          hasDuration = true;
          durationDataOffset = subDataStart;
          durationDataLen = subSize.value;
        }
        inner = subDataEnd;
      }

      const scaledDuration = (durationMs * 1_000_000) / (timecodeScaleNs || 1_000_000);

      // Case A: Duration element already exists with 4 or 8 bytes -> overwrite in place
      if (hasDuration && (durationDataLen === 4 || durationDataLen === 8)) {
        const out = bytes.slice();
        const view = new DataView(out.buffer);
        if (durationDataLen === 4) {
          view.setFloat32(durationDataOffset, scaledDuration, false);
        } else {
          view.setFloat64(durationDataOffset, scaledDuration, false);
        }
        return out.buffer;
      }

      if (hasDuration) {
        return buffer;
      }

      // Case B: Insert Duration (ID 0x44 0x89, size 0x88, 8-byte float64 = 11 bytes) at end of Info
      const durationChunk = new Uint8Array(11);
      durationChunk[0] = 0x44;
      durationChunk[1] = 0x89;
      durationChunk[2] = 0x88;
      new DataView(durationChunk.buffer).setFloat64(3, scaledDuration, false);

      const newInfoContentLen = elSize.value + durationChunk.length;
      const newInfoVint = encodeVintSize(newInfoContentLen, elSize.length);
      if (!newInfoVint) return buffer;

      const infoSizeDelta = durationChunk.length + (newInfoVint.length - elSize.length);

      let newSegVint: Uint8Array | null = null;
      if (!segmentSize.isUnknown) {
        newSegVint = encodeVintSize(segmentSize.value + infoSizeDelta, segmentSize.length);
        if (!newSegVint || newSegVint.length !== segmentSize.length) {
          return buffer;
        }
      }

      const out = new Uint8Array(bytes.length + infoSizeDelta);
      // Copy up to Info size VINT
      out.set(bytes.subarray(0, elSizeOffset), 0);
      if (newSegVint) {
        out.set(newSegVint, segmentSizeOffset);
      }
      // Write updated Info VINT
      out.set(newInfoVint, elSizeOffset);
      // Copy original Info payload
      const newInfoPayloadStart = elSizeOffset + newInfoVint.length;
      out.set(bytes.subarray(elDataStart, elDataEnd), newInfoPayloadStart);
      // Append Duration chunk
      out.set(durationChunk, newInfoPayloadStart + elSize.value);
      // Copy rest of Segment after Info
      out.set(bytes.subarray(elDataEnd), newInfoPayloadStart + elSize.value + durationChunk.length);

      return out.buffer;
    }

    pos = elDataEnd;
  }

  return buffer;
}

export async function ensureWebmDuration(blob: Blob, durationMs: number): Promise<Blob> {
  if (!blob.type.includes('webm') || durationMs <= 0) {
    return blob;
  }
  try {
    const buffer = await blob.arrayBuffer();
    const patched = patchWebmDurationBuffer(buffer, durationMs);
    if (patched === buffer) {
      return blob;
    }
    return new Blob([patched], { type: blob.type || 'video/webm' });
  } catch {
    return blob;
  }
}
