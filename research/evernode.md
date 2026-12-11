# Evernode: decentralized hosting for HotPocket dApps

last checked: 2026-12-05

## Summary

1. Evernode is a marketplace where hosts rent servers to tenants who run HotPocket dApps. [VERIFIED: https://docs.evernode.org/en/latest/platform/overview.html]
2. Marketplace actions (register, lease, heartbeat, rewards) are Xahau transactions. The dApp's own consensus and traffic run peer-to-peer and do not touch Xahau. [VERIFIED: https://docs.evernode.org/en/latest/platform/overview.html]
3. A dApp is a HotPocket cluster. Its nodes reach consensus only while about 80% of them stay healthy. [VERIFIED: https://docs.evernode.org/en/latest/sdk/patterns/disaster-recovery.html]
4. The docs describe the platform as piloted and controlled by Evernode Labs. [VERIFIED: https://docs.evernode.org/en/latest/platform/hooks/operations.html]
5. For xrp.eco, Evernode fits as an add-on for a decentralized verifier or co-signer. It is not a drop-in replacement for Cloudflare Workers. [UNVERIFIED]

## Changes since last check (2026-12-05)

- Host rules re-read on https://docs.evernode.org/en/latest/platform/hooks/configurations.html on 2026-12-05: registration deposit 500 EVR, fixed Labs share 5 EVR, heartbeat every 1 moment, reputation threshold 200, max downtime 240 moments. All unchanged.
- New detail on the same page, not in the table below: the registration deposit halves when the EVR on deposit exceeds 50% of the circulating supply.
- Not re-read on 2026-12-05: the reward payout interval and the refund rule (the rows below still carry their 2026-12-02 dates).

## Status labels used below

| Label                | Meaning                                                       |
| -------------------- | ------------------------------------------------------------- |
| Live (Xahau mainnet) | Running on Xahau mainnet, per docs or RPC                     |
| Piloted              | Run by Evernode Labs; the docs say governance is not yet open |
| Proposed             | Doc page or GitHub issue only                                 |
| Rumour               | Not in any primary source                                     |

## 1. What Evernode is

| Party         | Role                                                      | Source                                                                             |
| ------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Host          | Installs Sashimono on a Linux server and offers instances | [VERIFIED: https://docs.evernode.org/en/latest/hosts/sashimono.html]               |
| Tenant        | Leases instances with EVR and deploys a dApp              | [VERIFIED: https://docs.evernode.org/en/latest/platform/overview.html]             |
| Evernode Labs | Deploys hooks and runs the pilot                          | [VERIFIED: https://docs.evernode.org/en/latest/platform/hooks/configurations.html] |

Each lease is one HotPocket node. Nodes of one dApp form a UNL cluster. [VERIFIED: https://docs.evernode.org/en/latest/platform/overview.html]

## 2. Hosts and tenants

### Hooks (on Xahau)

| Hook       | Job                                                                 | Source                                                                         |
| ---------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Registry   | Registration, registration token, deregistration, pruning, transfer | [VERIFIED: https://docs.evernode.org/en/latest/platform/hooks/operations.html] |
| Heartbeat  | Liveness pings and reward accrual                                   | [VERIFIED: https://docs.evernode.org/en/latest/platform/hooks/operations.html] |
| Governance | Candidate and vote game                                             | [VERIFIED: https://docs.evernode.org/en/latest/platform/hooks/overview.html]   |

### Host rules

| Rule                          | Value                       | Date                  | Source                                                                             |
| ----------------------------- | --------------------------- | --------------------- | ---------------------------------------------------------------------------------- |
| Registration deposit          | 500 EVR                     | docs, read 2026-12-02 | [VERIFIED: https://docs.evernode.org/en/latest/platform/hooks/configurations.html] |
| Fixed Labs share of deposit   | 5 EVR                       | docs, read 2026-12-02 | same                                                                               |
| Heartbeat frequency           | 1 per moment (1 hour)       | docs, read 2026-12-02 | same                                                                               |
| Reward reputation threshold   | 200                         | docs, read 2026-12-02 | same                                                                               |
| Reward payout interval        | every 24 moments            | docs, read 2026-12-02 | same                                                                               |
| Max downtime before prune     | 240 moments (about 10 days) | docs, read 2026-12-02 | same                                                                               |
| Refund on deregister or prune | half of stake               | docs, read 2026-12-02 | [VERIFIED: https://docs.evernode.org/en/latest/platform/hooks/operations.html]     |

Dud-host reports and proposals cost reward quota. The docs define how they are returned or lost. [VERIFIED: https://docs.evernode.org/en/latest/platform/hooks/operations.html]

## 3. Leases and payments

- A tenant calls `acquireLease` on a host. The host replies with `acquireSuccess` or `acquireError`. [VERIFIED: https://docs.evernode.org/en/latest/APIs/evernode-js-api.html]
- Leases are priced in EVR per moment. Tenants extend with `extendLease`. [VERIFIED: https://docs.evernode.org/en/latest/APIs/evernode-js-api.html]
- Hosts list leases with `offerLease` or `mintLease` as Xahau URI tokens. [VERIFIED: https://docs.evernode.org/en/latest/APIs/evernode-js-api.html]
- Docs advise short lease intervals and early extension. [VERIFIED: https://docs.evernode.org/en/latest/sdk/patterns/dapp-cluster-models.html]
- Payment flow on Xahau (EVR and XAH legs, escrow, or hook-level checks) is not fully described in the pages I read. [UNVERIFIED]

## 4. HotPocket model

| Topic              | Fact                                                                           | Source                                                                              |
| ------------------ | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Consensus          | Rounds run among UNL nodes. A round without consensus runs no dApp code.       | [VERIFIED: https://docs.evernode.org/en/latest/platform/hotpocket/consensus.html]   |
| Users              | Ed25519 keys over WebSocket. Binary inputs and outputs.                        | [VERIFIED: https://docs.evernode.org/en/latest/platform/hotpocket/users.html]       |
| State              | Consensed filesystem. Out-of-sync nodes stop running the dApp until re-synced. | [VERIFIED: https://docs.evernode.org/en/latest/platform/hotpocket/state.html]       |
| NPL                | Real-time node-to-node messages that skip consensus. Public or private.        | [VERIFIED: https://docs.evernode.org/en/latest/platform/hotpocket/npl.html]         |
| Cluster health     | About 80% of nodes must be healthy. More than 20% down halts progress.         | [VERIFIED: https://docs.evernode.org/en/latest/sdk/patterns/disaster-recovery.html] |
| Consensus fallback | Documented as "coming soon".                                                   | [VERIFIED: https://docs.evernode.org/en/latest/sdk/patterns/disaster-recovery.html] |

Cluster models: centralized (one owner), membership (independent owners with governance), nomad (dApp manages its own nodes). [VERIFIED: https://docs.evernode.org/en/latest/sdk/patterns/dapp-cluster-models.html]

## 5. Developer tools

| Tool                           | Purpose                  | Source                                                                               |
| ------------------------------ | ------------------------ | ------------------------------------------------------------------------------------ |
| HotPocket SDK                  | Local dApp dev and tests | [VERIFIED: https://docs.evernode.org/en/latest/sdk/overview.html]                    |
| Evernode SDK and developer kit | Deploy to hosting        | [VERIFIED: https://docs.evernode.org/en/latest/sdk/evernode/index.html]              |
| Evernode JS Client             | Host and tenant calls    | [VERIFIED: https://docs.evernode.org/en/latest/APIs/evernode-js-api.html]            |
| Everpocket JS Client           | Nomad-model helpers      | [VERIFIED: https://docs.evernode.org/en/latest/sdk/patterns/disaster-recovery.html]  |
| GitHub org EvernodeXRPL        | Source code              | [UNVERIFIED] GitHub API returned 403 (rate limit) on 2026-12-02. Repo list not read. |

## 6. Costs

| Item                                | Figure                                     | Date                  | Source                                                                   |
| ----------------------------------- | ------------------------------------------ | --------------------- | ------------------------------------------------------------------------ |
| Host registration                   | at least 500 EVR                           | docs, read 2026-12-02 | [VERIFIED: https://docs.evernode.org/en/latest/hosts/evernode-host.html] |
| XAH reserve                         | 1 base + 0.2 trust line + 0.2 per instance | docs, read 2026-12-02 | same                                                                     |
| Host Xahau fees                     | about 5 XAH per month minimum              | docs, read 2026-12-02 | same                                                                     |
| Minimum host hardware (3 instances) | 4 CPU, 4 GB RAM, 4 GB swap, 8 GB disk      | docs, read 2026-12-02 | same                                                                     |

Tenant lease prices are set by hosts. I did not find a price table. [UNVERIFIED]

## 7. Limits

- Ports: 26201 onward for peers and 22861 onward for users, one per instance. [VERIFIED: https://docs.evernode.org/en/latest/hosts/evernode-host.html]
- IPv4 is required. IPv6-only hosts get low reputation. [VERIFIED: https://docs.evernode.org/en/latest/hosts/evernode-host.html]
- Hosts need a domain name for SSL. Round-robin DNS is not allowed. [VERIFIED: https://docs.evernode.org/en/latest/hosts/evernode-host.html]
- Host key loss means the account and funds are lost. [VERIFIED: https://docs.evernode.org/en/latest/hosts/evernode-host.html]
- Trustless hosting: no host can be assumed to stay up. Short leases and early extension are advised. [VERIFIED: https://docs.evernode.org/en/latest/sdk/patterns/dapp-cluster-models.html]
- Live check: Xahau mainnet `server_info` (RPC, `https://xahau.network/`, 2026-12-02) returned `network_id` 21337, `server_state` full, `published_ledger` 27597891. This confirms the chain is live. It does not show Evernode hook state. [VERIFIED: RPC server_info, 2026-12-02]

## How Evernode could help my project

xrp.eco today runs on Cloudflare Workers with a server-held release key. Evernode can host logic that must not sit with one operator.

### Idea 1: Independent damage-oracle quorum

- What: a HotPocket dApp where UNL nodes each fetch and check damage reports (shelter, road, power data). Consensus outputs one agreed record.
- Why: no single server decides what counts as damage.
- Risks:
  - Consensus halts when more than 20% of nodes are down. [VERIFIED: disaster-recovery doc]
  - Hosts see inputs and can slow or drop nodes.
  - Lease cost and ops burden for a small team.
  - Consensus fallback is not yet shipped. [VERIFIED: disaster-recovery doc]
- Testnet plan:
  1. Build the oracle with the HotPocket SDK on a laptop, with 3 local nodes.
  2. Feed fake reports, kill one node, and check the output.
  3. Deploy to an Evernode testnet cluster if one exists. [UNVERIFIED]
  4. Measure round time and halt behaviour.

### Idea 2: Decentralized co-signer for release or escrow

- What: a dApp that co-signs XRPL or Xahau transactions. It uses NPL to coordinate signers and consensus for the decision.
- Why: removes the single server-held key for relief payouts.
- Risks:
  - NPL skips consensus. Messages are not agreed by default. [VERIFIED: npl doc]
  - Key material on hosted nodes needs a clear trust model. [UNVERIFIED]
  - Signing latency may be too slow for emergency payouts.
- Testnet plan:
  1. Prototype the signing flow on XRPL testnet with 3 keys in one process.
  2. Move each key to its own HotPocket node, using NPL for signature exchange.
  3. Check that a payout needs 2 of 3 signatures and that a lost node does not block it.

## Open questions

1. What is the lease price per moment across hosts? (no price table found)
2. How does EVR settle on Xahau for leases? Hook-level or direct payment?
3. Is there an Evernode testnet with a public host list?
4. What is the status of consensus fallback? Docs say "coming soon". [VERIFIED: disaster-recovery doc]
5. Can NPL messages be made authenticated and private enough for key shares? Need the NPL security section.
6. GitHub repo list, licenses, and release tags were not read (API rate limit 403, 2026-12-02).

## Sources

- https://docs.evernode.org/en/latest/platform/overview.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/platform/hooks/overview.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/platform/hooks/operations.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/platform/hooks/configurations.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/platform/hotpocket/overview.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/platform/hotpocket/consensus.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/platform/hotpocket/users.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/platform/hotpocket/state.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/platform/hotpocket/npl.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/hosts/evernode-host.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/hosts/sashimono.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/sdk/overview.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/sdk/patterns/dapp-cluster-models.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/sdk/patterns/disaster-recovery.html (read 2026-12-02)
- https://docs.evernode.org/en/latest/APIs/evernode-js-api.html (read 2026-12-02)
- Xahau RPC `server_info` and `feature`, https://xahau.network/ (2026-12-02)
- Blocked: https://api.github.com (403 rate limit, 2026-12-02)
