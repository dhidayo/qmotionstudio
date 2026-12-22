import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { Aspect } from '../src/core/types';
import { emptyKit, kitPalette } from '../src/brand/kit';
import { fallbackPlans, validatePlans, type PlanContext, type ValidPlan } from '../src/ai/plan';
import { DESIGN_SYSTEM_PROMPT, designUserMessage, parseDesignRequest, type BrandSummary } from '../src/ai/prompt';
import { PLAN_RESPONSE_SCHEMA } from '../src/ai/schema';
import { claudeModel, type ModelUsage } from '../server/ai/model';

/**
 * `ANTHROPIC_API_KEY=… npx tsx scripts/ai-eval.ts [--models opus,sonnet,haiku] [--only p01,p37] [--out dir]`
 *
 * Runs the fifty requests in src/ai/eval/prompts.json (D-230) through each
 * chosen model exactly as the Worker would — the same system prompt,
 * catalogue, schema, effort and retry — then checks every answer with the
 * studio's own validator, and writes a side-by-side report with what each
 * request cost, worked out from the usage the API reports.
 *
 * It calls the real API and costs money: roughly fifty requests per model.
 * Never run in tests or CI. The prices below are list prices per million
 * tokens when this was written; check them before relying on the totals.
 */

type ModelKey = 'opus' | 'sonnet' | 'haiku';

const MODELS: Readonly<Record<ModelKey, { readonly id: string; readonly name: string; readonly price: Price }>> = {
  opus: { id: 'claude-opus-5-6', name: 'Opus 5.6', price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } },
  sonnet: { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 } },
  haiku: { id: 'claude-haiku-5-5', name: 'Haiku 5.5', price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 } },
};

/** US dollars per million tokens; a cache write is the five-minute rate. */
type Price = { readonly input: number; readonly output: number; readonly cacheRead: number; readonly cacheWrite: number };

type EvalPrompt = {
  readonly id: string;
  readonly mode: 'image' | 'video';
  readonly aspect: Aspect;
  readonly tier: 'free' | 'pro';
  readonly photoCount: number;
  readonly brand: BrandSummary | null;
  readonly expect: 'plan' | 'decline' | 'skip';
  readonly note: string;
  readonly prompt: string;
};

type Outcome = {
  readonly result: 'plans' | 'declined' | 'fallback' | 'error' | 'skipped';
  readonly attempts: number;
  readonly stopReasons: readonly string[];
  readonly seconds: number;
  readonly usage: ModelUsage;
  readonly costUsd: number;
  readonly plans: readonly ValidPlan[];
  readonly fixes: number;
  readonly declined: string;
  readonly error: string;
  /** Whether the result is what a good answer does. */
  readonly asExpected: boolean;
};

const NO_USAGE: ModelUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

function cost(usage: ModelUsage, price: Price): number {
  return (usage.inputTokens * price.input + usage.outputTokens * price.output + usage.cacheReadTokens * price.cacheRead + usage.cacheWriteTokens * price.cacheWrite) / 1_000_000;
}

function add(a: ModelUsage, b: ModelUsage | null): ModelUsage {
  if (b === null) return a;
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

async function runOne(key: ModelKey, apiKey: string, item: EvalPrompt): Promise<Outcome> {
  const model = MODELS[key];
  const empty = { attempts: 0, stopReasons: [], seconds: 0, usage: NO_USAGE, costUsd: 0, plans: [], fixes: 0, declined: '', error: '' };
  const parsed = parseDesignRequest({ ...item }, item.tier);
  if (!parsed.ok) return { ...empty, result: 'skipped', error: parsed.message, asExpected: item.expect === 'skip' };

  const ctx: PlanContext = {
    tier: item.tier, mode: item.mode, aspect: item.aspect, ownPhotos: item.photoCount, workspace: 'business',
    // The palette the studio would make from a kit of these colours.
    kit: item.brand === null ? null : { palette: kitPalette({ ...emptyKit('Evaluation', 0), colours: [...item.brand.colours] }), hasLogo: item.brand.hasLogo },
  };
  const client = claudeModel(apiKey, model.id);
  const started = performance.now();
  let usage = NO_USAGE;
  const stopReasons: string[] = [];
  try {
    // As the Worker does (server/ai/routes.ts): once more after a refusal or a schema failure.
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const result = await client.call({
        system: DESIGN_SYSTEM_PROMPT, cacheSystem: true, schema: PLAN_RESPONSE_SCHEMA, maxTokens: 16_000, user: designUserMessage(parsed.value),
      });
      usage = add(usage, result.usage);
      stopReasons.push(result.model === model.id ? (result.stopReason ?? 'none') : `${result.stopReason ?? 'none'} (answered by ${result.model})`);
      const answer = result.stopReason === 'end_turn' && result.json !== null && typeof result.json === 'object' ? result.json as Record<string, unknown> : null;
      if (answer === null) continue;
      const declined = typeof answer['declined'] === 'string' ? answer['declined'].trim() : '';
      const seconds = (performance.now() - started) / 1000;
      const done = { attempts: attempt, stopReasons, seconds, usage, costUsd: cost(usage, model.price), error: '' };
      if (declined !== '') return { ...done, result: 'declined', plans: [], fixes: 0, declined, asExpected: item.expect === 'decline' };
      const plans = validatePlans({ variations: Array.isArray(answer['variations']) ? answer['variations'] : [] }, ctx);
      if (plans.length === 0) continue;
      return { ...done, result: 'plans', plans, fixes: plans.reduce((n, p) => n + p.fixes.length, 0), declined: '', asExpected: item.expect === 'plan' };
    }
    const seconds = (performance.now() - started) / 1000;
    return { ...empty, result: 'fallback', attempts: 2, stopReasons, seconds, usage, costUsd: cost(usage, model.price), plans: fallbackPlans(ctx), asExpected: false };
  } catch (error: unknown) {
    const seconds = (performance.now() - started) / 1000;
    return { ...empty, result: 'error', stopReasons, seconds, usage, costUsd: cost(usage, model.price), error: error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error', asExpected: false };
  }
}

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const usd = (n: number): string => `$${n.toFixed(4)}`;

function summary(o: Outcome): string {
  if (o.result === 'plans') {
    return `${o.asExpected ? 'ok' : 'NOT EXPECTED'}: ${o.plans.map((p) => `${p.filmId || p.scenes[0]?.templateId || '?'} (${p.lookId})`).join(', ')}; ${String(o.fixes)} fixes`;
  }
  if (o.result === 'declined') return `${o.asExpected ? 'ok' : 'NOT EXPECTED'}: declined: ${o.declined}`;
  if (o.result === 'skipped') return `${o.asExpected ? 'ok' : 'NOT EXPECTED'}: refused before the model (${o.error})`;
  if (o.result === 'fallback') return `FALLBACK after ${o.stopReasons.join(', ')}`;
  return `ERROR ${o.error}`;
}

async function main(): Promise<void> {
  const apiKey = process.env['ANTHROPIC_API_KEY'];
  if (apiKey === undefined || apiKey === '') {
    console.error('Set ANTHROPIC_API_KEY to run the evaluation. It calls the real API and costs money.');
    process.exitCode = 1;
    return;
  }
  const keys = (arg('models') ?? 'opus,sonnet,haiku').split(',').map((k) => k.trim()).filter((k): k is ModelKey => k in MODELS);
  const only = arg('only')?.split(',');
  const out = resolve(process.cwd(), arg('out') ?? 'ai-eval-out');
  const file = JSON.parse(await readFile(resolve(process.cwd(), 'src/ai/eval/prompts.json'), 'utf8')) as { prompts: EvalPrompt[] };
  const prompts = file.prompts.filter((p) => only === undefined || only.includes(p.id));

  const results = new Map<ModelKey, Map<string, Outcome>>();
  for (const key of keys) {
    const byPrompt = new Map<string, Outcome>();
    results.set(key, byPrompt);
    for (const item of prompts) {
      // One at a time, so the cached system prompt is reused and rate limits are not met.
      const outcome = await runOne(key, apiKey, item);
      byPrompt.set(item.id, outcome);
      console.log(`${MODELS[key].name} ${item.id}: ${outcome.result} ${usd(outcome.costUsd)} ${outcome.seconds.toFixed(1)}s`);
    }
  }

  const lines: string[] = [
    '# AI design evaluation (D-230)',
    '',
    `${String(prompts.length)} requests from src/ai/eval/prompts.json, run ${new Date().toISOString()}. Costs from reported usage at the prices in scripts/ai-eval.ts.`,
    '',
    '## Totals',
    '',
    '| Model | As expected | Plans | Declined | Fell back | Errors | Fixes | Total cost | Cost a request | Mean seconds |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const key of keys) {
    const all = [...(results.get(key)?.values() ?? [])];
    const ran = all.filter((o) => o.result !== 'skipped');
    const total = all.reduce((n, o) => n + o.costUsd, 0);
    const count = (r: Outcome['result']): number => all.filter((o) => o.result === r).length;
    lines.push(`| ${MODELS[key].name} | ${String(all.filter((o) => o.asExpected).length)}/${String(all.length)} | ${String(count('plans'))} | ${String(count('declined'))} | ${String(count('fallback'))} | ${String(count('error'))} | ${String(all.reduce((n, o) => n + o.fixes, 0))} | ${usd(total)} | ${usd(ran.length === 0 ? 0 : total / ran.length)} | ${(ran.reduce((n, o) => n + o.seconds, 0) / Math.max(1, ran.length)).toFixed(1)} |`);
  }
  lines.push('', '## Side by side', '', `| Request | Expect | ${keys.map((k) => MODELS[k].name).join(' | ')} |`, `|---|---|${keys.map(() => '---').join('|')}|`);
  for (const item of prompts) {
    const cells = keys.map((key) => {
      const o = results.get(key)?.get(item.id);
      return o === undefined ? '' : cell(`${summary(o)} · ${usd(o.costUsd)} · ${o.seconds.toFixed(1)}s`);
    });
    lines.push(`| ${item.id} ${cell(item.mode)} ${item.aspect}: ${cell(item.prompt.slice(0, 80))}${item.prompt.length > 80 ? '…' : ''} | ${item.expect} | ${cells.join(' | ')} |`);
  }
  lines.push('', '## Plans in full', '');
  for (const item of prompts) {
    lines.push(`### ${item.id}: ${item.note || item.prompt.slice(0, 60)}`, '');
    for (const key of keys) {
      const o = results.get(key)?.get(item.id);
      if (o === undefined) continue;
      lines.push(`**${MODELS[key].name}**: ${summary(o)}. Stop reasons: ${o.stopReasons.join(', ') || 'none'}. Tokens: ${String(o.usage.inputTokens)} in, ${String(o.usage.outputTokens)} out, ${String(o.usage.cacheReadTokens)} cache read, ${String(o.usage.cacheWriteTokens)} cache write.`, '');
      for (const plan of o.plans) {
        lines.push(`- ${plan.name} — ${plan.filmId || plan.scenes.map((s) => s.templateId).join(' → ')}, look ${plan.lookId}`);
        for (const scene of plan.scenes) {
          const words = Object.entries(scene.texts).map(([slot, text]) => `${slot}: “${text}”`).join('; ');
          if (words !== '') lines.push(`  - ${scene.templateId}: ${cell(words)}`);
        }
        lines.push(`  - caption: ${cell(plan.caption)}`);
        if (plan.fixes.length > 0) lines.push(`  - fixes: ${cell(plan.fixes.join('; '))}`);
      }
      lines.push('');
    }
  }
  await mkdir(out, { recursive: true });
  const report = resolve(out, 'report.md');
  await writeFile(report, `${lines.join('\n')}\n`);
  console.log(`Wrote ${report}`);
}

await main();
