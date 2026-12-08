import { describe, expect, it } from 'vitest';
import type { Project, Scene } from '@/document/types';
import { createProject, createScene } from '@/document/defaults';
import * as actions from '@/document/actions';
import { migrate } from '@/document/migrate';
import { commit, emptyHistory, sealCoalescing, undo, type HistoryState } from '@/state/undo';
import { PACES, lengthAtSpeed, paceName, playsFor, readPace } from '@/document/select/pace';
import { totalDurationMs } from '@/document/select/timeline';

/** Pace beside Play (D-183): every scene at one speed, named in plain words. */

const scope = { sceneIndex: 0 };

function film(): Project {
  const base = createProject({ templateId: 'pop-scatter' });
  const scenes: Scene[] = [
    createScene('kinetic-statement', 3_000),
    { ...createScene('pop-scatter', 7_400), transitionIn: { kind: 'crossFade', durationMs: 700 } },
    { ...createScene('angle-fan', 5_000), transitionIn: { kind: 'push', durationMs: 700, direction: 'left' } },
  ];
  return { ...base, mode: 'motionAd', scenes };
}

/** Dispatches as the store does: apply, then record. */
function run(state: { project: Project; history: HistoryState }, action: actions.Action): { project: Project; history: HistoryState } {
  const next = action.apply(state.project, scope);
  const key = action.coalesceKey === undefined ? {} : { coalesceKey: `${action.coalesceKey}@0` };
  return commit(state.history, state.project, next, { label: action.label, ...key });
}

describe('the paces', () => {
  it('are Calm, Steady and Lively, Steady the design as made, Calm and Lively about 1.4× either side', () => {
    expect(PACES.map((p) => p.name)).toEqual(['Calm', 'Steady', 'Lively']);
    const [calm, steady, lively] = PACES;
    expect(steady?.speed).toBe(1);
    expect(1 / (calm?.speed ?? 1)).toBeCloseTo(1.43, 2);
    expect(lively?.speed).toBeCloseTo(1.4, 6);
  });

  it('reads Steady for a new project, Custom for one speed between, Mixed where scenes differ', () => {
    const project = film();
    expect(paceName(readPace(project.scenes))).toBe('Steady');
    const custom = actions.setPace(1.2).apply(project, scope);
    expect(readPace(custom.scenes)).toEqual({ kind: 'custom', speed: 1.2 });
    expect(paceName(readPace(custom.scenes))).toBe('Custom');
    const mixed = actions.setSpeed(0.5).apply(project, scope);
    expect(paceName(readPace(mixed.scenes))).toBe('Mixed');
  });

  it('sets every scene, Mixed included, and the length follows', () => {
    const project = actions.setSpeed(2).apply(film(), scope);
    const calm = actions.setPace(0.7).apply(project, scope);
    expect(calm.scenes.map((s) => s.inputs.look.speed)).toEqual([0.7, 0.7, 0.7]);
    expect(paceName(readPace(calm.scenes))).toBe('Calm');
    expect(totalDurationMs(calm)).toBe(lengthAtSpeed(project, 0.7));
    expect(lengthAtSpeed(project, 0.7)).toBeGreaterThan(lengthAtSpeed(project, 1));
    expect(lengthAtSpeed(project, 1.4)).toBeLessThan(lengthAtSpeed(project, 1));
  });

  it('says a length without rounding it down onto a limit', () => {
    expect(playsFor(20_000)).toBe('20s');
    expect(playsFor(30_040)).toBe('30.1s');
    expect(playsFor(7_140)).toBe('7.2s');
  });
});

describe('choosing a pace', () => {
  it('is one undo step a choice, and one for a drag of the slider', () => {
    let state = { project: film(), history: emptyHistory };
    const start = state.project;
    state = run(state, actions.setPace(0.7));
    state = run(state, actions.setPace(1.4));
    expect(state.history.past).toHaveLength(2);
    const lively = state.project;
    // A drag: many moves, one step once released.
    for (const speed of [1.3, 1.2, 1.1, 1.05]) state = run(state, actions.setPace(speed, { drag: true }));
    state = { ...state, history: sealCoalescing(state.history) };
    expect(state.history.past).toHaveLength(3);
    let back = undo(state.history, state.project);
    expect(back.project).toBe(lively);
    back = undo(back.history, back.project);
    back = undo(back.history, back.project);
    expect(back.project).toBe(start);
  });

  it('leaves no step when the pace is already the one chosen', () => {
    const project = film();
    expect(actions.setPace(1).apply(project, scope)).toBe(project);
  });

  it('holds for a scene added afterwards', () => {
    const calm = actions.setPace(0.7).apply(film(), scope);
    const more = actions.addScene(createScene('angle-fan', 5_000)).apply(calm, scope);
    expect(more.scenes.at(-1)?.inputs.look.speed).toBe(0.7);
    expect(paceName(readPace(more.scenes))).toBe('Calm');
  });

  it('is saved with the project and reopened', () => {
    const lively = actions.setPace(1.4).apply(film(), scope);
    const reopened = migrate(JSON.parse(JSON.stringify(lively)));
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(paceName(readPace(reopened.project.scenes))).toBe('Lively');
    expect(totalDurationMs(reopened.project)).toBe(totalDurationMs(lively));
  });
});
