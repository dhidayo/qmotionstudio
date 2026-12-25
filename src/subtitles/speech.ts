import { scheduleClips, type AudioBufferLookup } from '@/core/audio/graph';
import type { SpeechSource } from './sources';
import { SPEECH_SAMPLE_RATE } from './wav';

/**
 * A source's sound as speech recognition wants it (D-239): one channel at
 * 16 kHz, made in the browser by the same scheduling the preview and the
 * export use, so the words line up with the moments they are heard. Only
 * that clip is in it: no music, no other sounds.
 *
 * Quiet recordings are brought up to a clear level; the service hears a
 * whisper as well as a shout, but a clip turned right down can be lost.
 */
export async function renderSpeech(source: SpeechSource, lookup: AudioBufferLookup): Promise<Float32Array | null> {
  if (lookup(source.clip.mediaId) === null) return null;
  const lengthMs = source.endMs - source.startMs;
  const frames = Math.ceil((lengthMs / 1000) * SPEECH_SAMPLE_RATE);
  if (frames <= 0) return null;
  const ctx = new OfflineAudioContext(1, frames, SPEECH_SAMPLE_RATE);
  // On the source's own clock: the clip starts at nought.
  const clip = { ...source.clip, startMs: source.clip.startMs - source.startMs };
  scheduleClips(ctx, ctx.destination, [clip], lookup, { fromMs: 0, atContextTime: 0 });
  const rendered = await ctx.startRendering();
  const samples = rendered.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i] ?? 0));
  if (peak > 0 && peak < 0.5) {
    const lift = Math.min(4, 0.9 / peak);
    for (let i = 0; i < samples.length; i++) samples[i] = (samples[i] ?? 0) * lift;
  }
  return samples;
}
