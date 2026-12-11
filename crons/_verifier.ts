import { defineScheduled } from 'void';
import { sweepVerifier } from '../src/xrpl/verifierSweep.ts';

/** Hourly (crons/periodic.ts). Deletes unaccepted verifier-issued credentials older than 1 hour. */
export const sweepVerifierCredentials = defineScheduled(async (_controller, runtimeEnv) => {
  await sweepVerifier(runtimeEnv);
});
