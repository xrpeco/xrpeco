import * as v from 'valibot';
import { classicAddress, txHash } from '../xrpl/schemas.ts';

// The /relief POST body. Lives apart from the route so the browser view can import it without the route module.

const householdId = v.pipe(v.string(), v.maxLength(40));

const claimFields = {
  createHash: txHash,
  fulfillment: v.pipe(v.string(), v.regex(/^[0-9A-F]{8,200}$/i)),
};

export const postBody = v.variant('action', [
  // `proxy`: for an older household, the passkey account of the helper who may claim for it (the scenario's proxy if
  // absent). Only the issuer signs: the helper's device accepts the credential itself.
  v.object({ action: v.literal('credential'), householdId, proxy: v.optional(classicAddress) }),
  // `fullTerm`: each donor's own 7 to 30 days instead of the scenario's seconds (src/demo/scenario.ts).
  // `again`: a second grant to a person already paid in this disaster, which is refused (`already_paid`) without it.
  v.object({
    action: v.literal('escrow'),
    again: v.optional(v.boolean(), false),
    fullTerm: v.optional(v.boolean(), false),
    householdId,
  }),
  // Staff: the aftershock's own eligibility credential (ECO_RISAI_<aftershock>), for a household hit again.
  v.object({ action: v.literal('aftershock'), householdId }),
  // Staff: the repeat-disaster top-up from the international pool, for a household holding both credentials.
  v.object({ action: v.literal('topup'), householdId }),
  v.object({ action: v.literal('claim'), ...claimFields }),
  v.object({ action: v.literal('cancel') }),
  // Staff: the claim code of an open grant, worked out again when the browser that made the escrow lost it.
  v.object({ action: v.literal('code'), createHash: txHash }),
  // Staff: end an accredited proxy's ECO_DAIRI now (CredentialDelete by the issuer), before its term runs out.
  v.object({ action: v.literal('revokeProxy'), proxy: classicAddress }),
]);
