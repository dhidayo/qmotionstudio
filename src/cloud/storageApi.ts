import { asJson, type CloudOutcome } from './api';
import { parseStorageReport, type StorageReport } from './storage';

/** The storage panel's answer (D-223), checked: an outcome, never a throw. */
export async function fetchStorageReport(): Promise<CloudOutcome<StorageReport>> {
  const result = await asJson<unknown>('/storage');
  if (!result.ok) return result;
  const report = parseStorageReport(result.data);
  return report === null
    ? { ok: false, status: 200, code: 'BAD_ANSWER', message: '', body: {} }
    : { ok: true, data: report };
}
