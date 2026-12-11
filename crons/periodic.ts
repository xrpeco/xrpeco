import * as v from 'valibot';
import { defineScheduled } from 'void';
import { purgeExpiredPaymentInvoices } from '../src/call/paymentStore.ts';
import { purgeExpiredRows } from '../src/user/verificationPurge.ts';
import { recordHealth } from './_health.ts';
import { ingestNews } from './_news.ts';
import { releaseQuakeBoxes } from './_quake.ts';
import { sendTodaysReminders } from './_reminder.ts';
import { repinReports } from './_reports.ts';
import { sweepRevokedResidence } from './_residence.ts';
import { recordTurnUsage } from './_turn.ts';
import { sweepVerifierCredentials } from './_verifier.ts';

// One trigger for the jobs on a 5-minute grid, picked by the scheduled minute. The relief cron (every minute, it
// returns an escrow a minute after its CancelAfter) and the ledger indexer (the heaviest) keep their own triggers,
// so a run that dies on a CPU or memory limit, which no catch sees, takes down only these.
export const cron = '*/5 * * * *';

// The scheduled event's own binding: `void/env` reads secrets as unset inside a cron (crons/relief.ts).
const pinataBinding = v.object({ PINATA_JWT: v.optional(v.string()) });

const JOBS = [
  { name: 'news', run: ingestNews, when: () => true },
  {
    name: 'reports',
    run: async (_controller: unknown, runtimeEnv: unknown) =>
      repinReports(v.parse(pinataBinding, runtimeEnv).PINATA_JWT),
    when: (minute: number) => minute === 30,
  },
  { name: 'health', run: recordHealth, when: (minute: number) => minute % 10 === 0 },
  { name: 'quake', run: releaseQuakeBoxes, when: (minute: number) => minute % 10 === 0 },
  // Minute 5, never a quake minute: both sign with the verifier key and would share a Sequence in one run.
  { name: 'verifier', run: sweepVerifierCredentials, when: (minute: number) => minute === 5 },
  { name: 'turn', run: recordTurnUsage, when: (minute: number) => minute === 0 },
  {
    name: 'reminder',
    run: sendTodaysReminders,
    when: (minute: number, hour: number) => hour === 0 && minute === 0,
  },
  {
    name: 'residence',
    run: sweepRevokedResidence,
    when: (minute: number, hour: number) => hour === 1 && minute === 0,
  },
  {
    name: 'verification',
    run: async () => {
      await Promise.all([purgeExpiredRows(), purgeExpiredPaymentInvoices()]);
    },
    when: (minute: number, hour: number) => hour === 2 && minute === 0,
  },
];

export default defineScheduled(async (controller, runtimeEnv, ctx) => {
  const at = new Date(controller.scheduledTime);
  const due = JOBS.filter((job) => job.when(at.getUTCMinutes(), at.getUTCHours()));

  // Each job on its own: one that throws neither stops nor delays the others.
  const results = await Promise.allSettled(
    due.map(async (job) => job.run(controller, runtimeEnv, ctx)),
  );

  const failed = due.filter((job, index) => {
    const result = results[index];

    if (result?.status !== 'rejected') {
      return false;
    }

    // eslint-disable-next-line no-console -- Workers Logs is where a failed job shows
    console.error(`periodic cron: ${job.name} failed`, result.reason);

    return true;
  });

  // Reported as a failed run (as Void did for each file), after every job has had its turn.
  if (failed.length > 0) {
    throw new Error(`periodic cron: ${failed.map((job) => job.name).join(', ')} failed`);
  }
});
