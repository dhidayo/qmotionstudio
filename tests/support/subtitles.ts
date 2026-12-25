import type { Page } from '@playwright/test';

/**
 * The subtitles API faked (D-239), for the studio's tests and the export's:
 * switched on, signed in, and hearing the same two sentences in any sound
 * sent. Nothing reaches the speech service.
 */

export const CREDITS = { used: 4, allowance: 75, remaining: 71, resetsAt: Date.UTC(2027, 0, 1), costs: { design: 10, caption: 1 } };

export type Sent = { url: string; type: string; bytes: number; head: string };

/** The fake service: on, signed in, and hearing two sentences in any sound sent. */
export async function fakeSubtitles(page: Page, sent: Sent[]): Promise<void> {
  await page.route('**/api/ai/subtitles/status', (route) => route.fulfill({ json: { enabled: true, signedIn: true, perMinute: 1, credits: CREDITS } }));
  await page.route('**/api/ai/subtitles?*', async (route) => {
    const request = route.request();
    const body = request.postDataBuffer();
    sent.push({ url: request.url(), type: request.headers()['content-type'] ?? '', bytes: body?.byteLength ?? 0, head: body?.subarray(0, 4).toString('latin1') ?? '' });
    const words = (text: string, from: number, to: number): { text: string; startMs: number; endMs: number }[] => {
      const parts = text.split(' ');
      const step = (to - from) / parts.length;
      return parts.map((word, i) => ({ text: word, startMs: Math.round(from + i * step), endMs: Math.round(from + (i + 1) * step - 40) }));
    };
    await route.fulfill({
      json: {
        language: 'en',
        credits: { ...CREDITS, used: 5, remaining: 70 },
        segments: [
          { text: 'Fresh sourdough, baked every morning.', startMs: 100, endMs: 1_400, words: words('Fresh sourdough, baked every morning.', 100, 1_400) },
          { text: 'Order yours before noon.', startMs: 1_600, endMs: 2_900, words: words('Order yours before noon.', 1_600, 2_900) },
        ],
      },
    });
  });
}
