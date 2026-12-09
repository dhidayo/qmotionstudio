/**
 * The plans service (D-188), for the accounts Worker (D-187) to mount.
 * See server/plans/README.md for the few lines that join them.
 */
export { handlePlansApi, parseQuoteRequest, type PlansContext } from './routes';
export { runDailyPlanJobs, type JobDeps, type JobReport } from './jobs';
export { loadCatalogue, setPriceOverride, clearPriceOverride, applyOverrides, OVERRIDE_KEYS } from './catalogue';
export { getRates, refreshRates, parseOpenErApi, RATES_URL } from './rates';
export {
  startTrial, getTrial, statusFor, listTrials, dueReminders, markReminderSent, endedUnsettled, settleEndedTrial, emailKey,
  type Account, type TrialListing,
} from './trials';
export { trialReminderEmail, orderProUrl } from './emails';
export type { PlansDb, PlansStatement } from './db';
