import { describe, expect, it } from 'vitest';
import { applyMigrations, memoryD1 } from '../test/d1';
import {
  DEFAULT_AI_SETTINGS, costProblem, effectiveFeatures, effectiveNumbers, loadAiSettings, monthUseByPlan, monthlyProblem, parseAiSettings, saveAiSettings,
} from './settings';

/* The admin's AI settings (D-242): bounds, reading a stored row safely, what runs, and this month's counts. */

const NOW = Date.UTC(2026, 11, 26, 12);

describe('bounds', () => {
  it('takes a whole number of credits within the bounds, and nothing else', () => {
    expect(costProblem('design', 12)).toBeNull();
    expect(costProblem('design', 0)).not.toBeNull();
    expect(costProblem('design', 101)).not.toBeNull();
    expect(costProblem('design', 2.5)).not.toBeNull();
    expect(costProblem('design', '5')).not.toBeNull();
    expect(costProblem('voice', 5)).not.toBeNull();
    expect(monthlyProblem('free', 0)).toBeNull();
    expect(monthlyProblem('team', 100_000)).toBeNull();
    expect(monthlyProblem('team', 100_001)).not.toBeNull();
    expect(monthlyProblem('team', -1)).not.toBeNull();
    expect(monthlyProblem('gold', 10)).not.toBeNull();
  });
});

describe('a stored row', () => {
  it('keeps only valid values, and a missing or odd switch stays on', () => {
    const parsed = parseAiSettings({
      features: { design: false, change: 'no', subtitles: false, extra: false },
      overrides: { costs: { design: 12, caption: -3, voice: 4 }, monthly: { free: 20, pro: 'lots' } },
    });
    expect(parsed).toEqual({
      features: { design: false, change: true, caption: true, subtitles: false },
      overrides: { costs: { design: 12 }, monthly: { free: 20 } },
    });
    expect(parseAiSettings(null)).toEqual(DEFAULT_AI_SETTINGS);
  });

  it('is remembered, and forgotten at once when saved', async () => {
    const db = memoryD1();
    applyMigrations(db);
    expect((await loadAiSettings(db, NOW)).features.design).toBe(true);
    await saveAiSettings(db, { features: { ...DEFAULT_AI_SETTINGS.features, design: false }, overrides: {} }, 'admin', NOW);
    expect((await loadAiSettings(db, NOW + 1)).features.design).toBe(false);
    // A row edited by hand is not seen until the copy runs out, a minute later.
    db.sqlite.prepare("UPDATE admin_setting SET value = '{}' WHERE key = 'ai.settings'").run();
    expect((await loadAiSettings(db, NOW + 2)).features.design).toBe(false);
    expect((await loadAiSettings(db, NOW + 61_000)).features.design).toBe(true);
  });

  it('falls back to the defaults when the row cannot be read', async () => {
    const db = memoryD1();
    applyMigrations(db);
    db.sqlite.prepare("INSERT INTO admin_setting (key, value, updated_at) VALUES ('ai.settings', 'not json', 1)").run();
    expect(await loadAiSettings(db, NOW)).toMatchObject(DEFAULT_AI_SETTINGS);
  });
});

describe('what runs', () => {
  it('runs a feature only when the server allows it and the admin has it on', () => {
    const adminOff = { ...DEFAULT_AI_SETTINGS, features: { ...DEFAULT_AI_SETTINGS.features, caption: false } };
    expect(effectiveFeatures({ design: true, subtitles: false }, adminOff)).toEqual({ design: true, change: true, caption: false, subtitles: false });
    expect(effectiveFeatures({ design: false, subtitles: true }, DEFAULT_AI_SETTINGS)).toEqual({ design: false, change: false, caption: false, subtitles: true });
  });

  it('uses the admin’s numbers where set and the defaults otherwise', () => {
    expect(effectiveNumbers({ costs: { design: 12 }, monthly: { team: 90 } })).toEqual({
      costs: { design: 12, caption: 1, change: 3, subtitles: 1 },
      monthly: { free: 30, pro: 75, team: 90 },
    });
  });
});

describe('this month’s use', () => {
  it('counts credits and pools by each pool’s plan now, and only this month', async () => {
    const db = memoryD1();
    applyMigrations(db);
    const user = (id: string, plan: string | null, ends: string | null = null): void => {
      db.sqlite.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt, plan, planEndsAt) VALUES (?, ?, ?, 1, ?, ?, ?, ?)')
        .run(id, id, `${id}@example.test`, '2026-01-01', '2026-01-01', plan, ends);
    };
    user('a', null);
    user('b', 'pro');
    user('c', 'team');
    user('d', 'pro', '2026-01-01T00:00:00.000Z'); // ended: Free now
    const use = (pool: string, month: string, credits: number): void => {
      db.sqlite.prepare('INSERT INTO ai_usage (pool, month, credits, updated_at) VALUES (?, ?, ?, 1)').run(pool, month, credits);
    };
    use('a', '2026-12', 10);
    use('b', '2026-12', 30);
    use('c', '2026-12', 50);
    use('d', '2026-12', 3);
    use('gone-user', '2026-12', 7);
    use('b', '2026-11', 999);
    expect(await monthUseByPlan(db, '2026-12', NOW)).toEqual({
      free: { pools: 2, credits: 13 },
      pro: { pools: 1, credits: 30 },
      team: { pools: 1, credits: 50 },
      gone: { pools: 1, credits: 7 },
    });
  });
});
