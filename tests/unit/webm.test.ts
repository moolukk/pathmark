import { describe, expect, it } from 'vitest';
import { patchWebmDurationBuffer } from '../../src/shared/webm';

function buildMinimalWebm(options: { unknownSegmentSize: boolean; existingDurationMs?: number }): ArrayBuffer {
  // EBML Header: ID 1A45DFA3, size 0x84 (4 bytes payload)
  const ebml = [0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01];

  // TimecodeScale element: ID 2AD7B1, size 0x83 (3 bytes = 1,000,000 = 0x0F4240)
  const infoPayload: number[] = [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40];

  if (options.existingDurationMs !== undefined) {
    const durBytes = new Uint8Array(8);
    new DataView(durBytes.buffer).setFloat64(0, options.existingDurationMs, false);
    infoPayload.push(0x44, 0x89, 0x88, ...durBytes);
  }

  // Info element: ID 1549A966, VINT size (assume < 127 so single byte 0x80 | len)
  const info = [0x15, 0x49, 0xa9, 0x66, 0x80 | infoPayload.length, ...infoPayload];

  // Cluster element: ID 1F43B675, size 0x82 (2 bytes)
  const cluster = [0x1f, 0x43, 0xb6, 0x75, 0x82, 0xe7, 0x00];

  const segmentPayload = [...info, ...cluster];
  const segSizeBytes = options.unknownSegmentSize
    ? [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]
    : [0x80 | segmentPayload.length];

  const all = new Uint8Array([...ebml, 0x18, 0x53, 0x80, 0x67, ...segSizeBytes, ...segmentPayload]);
  return all.buffer;
}

function findDurationFloat64(buffer: ArrayBuffer): number | null {
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length - 10; i++) {
    if (bytes[i] === 0x44 && bytes[i + 1] === 0x89 && bytes[i + 2] === 0x88) {
      return new DataView(buffer).getFloat64(i + 3, false);
    }
  }
  return null;
}

describe('patchWebmDurationBuffer', () => {
  it('inserts Duration into streaming WebM with unknown Segment size', () => {
    const raw = buildMinimalWebm({ unknownSegmentSize: true });
    const patched = patchWebmDurationBuffer(raw, 15_432);
    expect(patched.byteLength).toBe(raw.byteLength + 11);
    expect(findDurationFloat64(patched)).toBe(15_432);
  });

  it('inserts Duration and updates known Segment size VINT', () => {
    const raw = buildMinimalWebm({ unknownSegmentSize: false });
    const patched = patchWebmDurationBuffer(raw, 9_500);
    expect(patched.byteLength).toBe(raw.byteLength + 11);
    expect(findDurationFloat64(patched)).toBe(9_500);

    // Check Segment size byte at offset 9 (EBML) + 4 (Segment ID) = 13
    const bytes = new Uint8Array(patched);
    expect(bytes[13] & 0x7f).toBe((new Uint8Array(raw)[13] & 0x7f) + 11);
  });

  it('updates existing Duration in place', () => {
    const raw = buildMinimalWebm({ unknownSegmentSize: true, existingDurationMs: 1000 });
    const patched = patchWebmDurationBuffer(raw, 42_000);
    expect(patched.byteLength).toBe(raw.byteLength);
    expect(findDurationFloat64(patched)).toBe(42_000);
  });

  it('leaves non-WebM buffers unchanged', () => {
    const random = new Uint8Array([1, 2, 3, 4, 5]).buffer;
    expect(patchWebmDurationBuffer(random, 5000)).toBe(random);
  });
});
