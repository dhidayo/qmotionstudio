import { describe, expect, it } from 'vitest';
import { encodeWav, toMono } from './wav';

/** Voice-over takes are kept as WAV, which every browser opens (D-240). */

async function bytes(blob: Blob): Promise<DataView> {
  return new DataView(await blob.arrayBuffer());
}

function text(view: DataView, offset: number, length: number): string {
  return String.fromCharCode(...Array.from({ length }, (_, i) => view.getUint8(offset + i)));
}

describe('a WAV file', () => {
  it('has a correct 16-bit PCM header', async () => {
    const blob = encodeWav([new Float32Array(10)], 32_000);
    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(44 + 20);
    const view = await bytes(blob);
    expect(text(view, 0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + 20);
    expect(text(view, 8, 4)).toBe('WAVE');
    expect(text(view, 12, 4)).toBe('fmt ');
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(32_000);
    expect(view.getUint32(28, true)).toBe(64_000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(text(view, 36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(20);
  });

  it('writes samples in order, clipped to full scale', async () => {
    const view = await bytes(encodeWav([Float32Array.from([0, 0.5, -0.5, 1, -1, 2, -2])], 8_000));
    const samples = Array.from({ length: 7 }, (_, i) => view.getInt16(44 + i * 2, true));
    expect(samples).toEqual([0, 16384, -16384, 32767, -32768, 32767, -32768]);
  });

  it('interleaves channels', async () => {
    const view = await bytes(encodeWav([Float32Array.from([1, 1]), Float32Array.from([-1, -1])], 8_000));
    expect(view.getUint16(22, true)).toBe(2);
    expect([0, 1, 2, 3].map((i) => view.getInt16(44 + i * 2, true))).toEqual([32767, -32768, 32767, -32768]);
  });
});

describe('mono', () => {
  it('averages the channels', () => {
    expect(Array.from(toMono([Float32Array.from([1, 0]), Float32Array.from([0, 1])]))).toEqual([0.5, 0.5]);
    const one = Float32Array.from([0.25]);
    expect(toMono([one])).toBe(one);
    expect(toMono([]).length).toBe(0);
  });
});
