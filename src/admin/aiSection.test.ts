import { describe, expect, it } from 'vitest';
import { numberProblem, serverNote } from './sections/AiSection';
import { fetchAiStatus } from '@/ai/api';
import { aiOffered } from '@/ai/status';

/* The AI page (D-242): what it says about the server, its field checks, and what the studio reads. */

const ALL_ON = { designVariable: true, designKey: true, subtitlesVariable: true, subtitlesBinding: true };

describe('the server note', () => {
  it('says plainly when the server has a feature off, and names only what is missing', () => {
    expect(serverNote('design', { ...ALL_ON, designVariable: false })).toBe('Switched off on the server; ask your developer.');
    expect(serverNote('caption', { ...ALL_ON, designKey: false })).toContain('no AI key');
    expect(serverNote('subtitles', { ...ALL_ON, subtitlesVariable: false })).toBe('Switched off on the server; ask your developer.');
    expect(serverNote('subtitles', { ...ALL_ON, subtitlesBinding: false })).toContain('no speech service');
    expect(serverNote('change', ALL_ON)).toBeNull();
  });
});

describe('a number field', () => {
  it('takes a whole number within the bounds', () => {
    const bounds = { min: 1, max: 100 };
    expect(numberProblem('12', bounds)).toBeNull();
    expect(numberProblem(' 12 ', bounds)).toBeNull();
    expect(numberProblem('0', bounds)).toBe('Use 1 to 100 credits.');
    expect(numberProblem('2.5', bounds)).toBe('Use a whole number of credits.');
    expect(numberProblem('', bounds)).toBe('Use a whole number of credits.');
    expect(numberProblem('-3', bounds)).toBe('Use a whole number of credits.');
  });
});

describe('the studio’s status', () => {
  const answer = (body: unknown): typeof fetch => () => Promise.resolve(new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } }));

  it('reads which features are on, and treats a Worker that sends none as all on', async () => {
    const some = await fetchAiStatus(answer({ enabled: true, signedIn: false, features: { design: true, caption: false, change: true } }));
    expect(aiOffered(some, 'design')).toBe(true);
    expect(aiOffered(some, 'caption')).toBe(false);
    expect(aiOffered(some)).toBe(true);
    const older = await fetchAiStatus(answer({ enabled: true, signedIn: false }));
    expect(aiOffered(older, 'change')).toBe(true);
    expect(aiOffered(await fetchAiStatus(answer({ enabled: false })), 'design')).toBe(false);
  });
});
