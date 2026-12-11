/**
 * What the fate server sends as a refusal's message: a stable code the client words in the reader's language
 * (src/lib/formatError.ts), never English text. A refusal about one cited transaction appends `:<hash>`.
 */
export const FATE_REFUSALS = {
  campaignMissing: 'CAMPAIGN_NOT_FOUND',
  deadline: 'DEADLINE_OUT_OF_RANGE',
  ledgerUnreadable: 'LEDGER_UNREADABLE',
  notFund: 'NOT_A_DISASTER_FUND',
  notOrganizer: 'NOT_ORGANIZER',
  notPayout: 'NOT_A_BOX_PAYOUT',
  notValidated: 'PAYOUT_NOT_VALIDATED',
  photoMissing: 'PHOTO_NOT_UPLOADED',
  signedOut: 'SIGNED_OUT',
  testnetOnly: 'TESTNET_ONLY',
  walletHasCampaign: 'WALLET_HAS_CAMPAIGN',
  walletProof: 'WALLET_PROOF_FAILED',
} as const;

export type FateRefusal = (typeof FATE_REFUSALS)[keyof typeof FATE_REFUSALS];
