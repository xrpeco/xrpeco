type ReadinessInputs = {
  balanceRemembered: boolean;
  // null while the cache check runs.
  cachedPages: number | null;
  installed: boolean;
  // Only when a prefecture is saved: shelters are saved around its centre.
  prefectureChosen: boolean;
  // null while the cache check runs.
  sheltersSaved: boolean | null;
  tickets: number;
  totalPages: number;
  wallet: boolean;
};

export type ReadinessId = 'wallet' | 'tickets' | 'balance' | 'pages' | 'shelters' | 'installed';

type ReadinessItem = {
  id: ReadinessId;
  // null: not known yet.
  ok: boolean | null;
  // Nice to have; not counted toward `ready`.
  optional: boolean;
};

export const evaluateReadiness = (inputs: ReadinessInputs) => {
  const items: Array<ReadinessItem> = [
    { id: 'wallet', ok: inputs.wallet, optional: false },
    // Tickets and the balance belong to the wallet on this device; without one they cannot count.
    { id: 'tickets', ok: inputs.wallet && inputs.tickets > 0, optional: false },
    { id: 'balance', ok: inputs.wallet && inputs.balanceRemembered, optional: false },
    {
      id: 'pages',
      ok: inputs.cachedPages === null ? null : inputs.cachedPages >= inputs.totalPages,
      optional: false,
    },
    // Without a prefecture there is no place to save around, so it is a tip, not a requirement.
    {
      id: 'shelters',
      ok: inputs.prefectureChosen ? inputs.sheltersSaved : false,
      optional: !inputs.prefectureChosen,
    },
    { id: 'installed', ok: inputs.installed, optional: true },
  ];

  return {
    items,
    ready: items.every((item) => item.optional || item.ok === true),
  };
};
