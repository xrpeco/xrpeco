# State diagrams and the rules they check

> English translation of [README.md](../../charts/README.md). The Japanese file is the source; where they differ, it wins.

These diagrams show how relief grants, donation boxes and offline payments move. The models are written in TLA+. Each model has rules that say "it should be this way". TLC (the model checker) checks every state. A red state in a diagram is a place where a rule breaks. A broken rule is not always a bug. The diagram gives people material to decide whether to accept it or fix it.

- The diagram labels are in English. The transition conditions (`[when … is …]`) are written in English because the tool requires it.
- The diagrams split "what holds at the same time" into regions. An arrow inside one region is a change in that region only.
- The models are written by people from the code and the ledger rules. A rule that holds shows only that no combination of the model's operations breaks it. It does not prove that the code or the ledger behaves that way. For the rules that break, only the paths described below were run on testnet (the relief path through credential expiry was not run).

| Diagram                             | Model                | Rules that hold | Rules that break |
| ----------------------------------- | -------------------- | --------------- | ---------------- |
| [Relief grant](#relief-grant)       | `ReliefGrant.tla`    | 4               | 1                |
| [Donation box](#donation-box)       | `DonationBox.tla`    | 3               | 0                |
| [Offline payment](#offline-payment) | `OfflinePayment.tla` | 2               | 1                |

## Check with TLC alone

With TLC 2.19 (`tla2tools.jar` from the [TLA+ releases](https://github.com/tlaplus/tlaplus/releases)) and Java (run with OpenJDK 27), you can check each model's rules. TLC stops at the first rule that breaks, so to check the rules one at a time, make a config with one `INVARIANT` line per run.

```bash
java -cp tla2tools.jar tlc2.TLC -config docs/charts/DonationBox.cfg docs/charts/DonationBox.tla
```

Results (TLC 2.19, one config per rule. Exit code 0 when a rule holds, 12 when it breaks):

- Relief grant (`ReliefGrant`): `ASignedClaimPaysOrCostsNothing` breaks. The other 4 hold.
- Donation box (`DonationBox`): all 3 hold.
- Offline payment (`OfflinePayment`): `AnAcceptedPaymentIsPaid` breaks. The other 2 hold.

The 2 rules that break are counterexamples the model is meant to produce. They show gaps in the design, and the diagrams color that path as a "bug path".

- Relief grant: a claim the proxy signed offline is refused on the ledger if the proxy's credential has expired by the time it is relayed. The refused claim costs the fee and the Ticket. Offline, the app cannot check whether the credential still stands (`src/relief/offlineClaim.ts`).
- Offline payment: after the shop accepts a payment, the payer can spend the same balance elsewhere. The ledger then refuses the payment for insufficient funds (`tecUNFUNDED_PAYMENT`). The shop cannot see the balance offline.

The rules that hold fall into three kinds, and each kind means something different.

- Holds vacuously: the variable is never true in any state, so the rule checks nothing. `NoReturnBeforeTheDeadline` (relief grant), and `NoGiftThroughThePageAfterClosing` and `NoGiftThroughThePageAfterTheDeadline` (donation box). The return is written as an action that happens only after the deadline, and a gift through the page as one accepted only while the box is open and before its deadline, so the model never reaches a state where the rule could fail.
- Holds by construction: each action checks the condition before it changes the variable. `NoMoneyLockedWithoutTheCredential`, `NoPayoutAfterTheDeadline`, and `NoPayoutWithoutACredential` (relief grant), `AReportCitesARealPayout` (donation box), and `NothingOverTheLimitIsAccepted` (offline payment).
- Holds because of how actions interleave: `ATicketPaysOnlyOnce` (offline payment). Two payment paths compete for the same Ticket, and the first one to use it leaves the second with nothing.

Only the 2 counterexamples and `ATicketPaysOnlyOnce` explore real dynamics.

Each model describes the protocol design, which people wrote from the code and the ledger's rules. None of the models checks the app's code itself. The donation box's `sinceClose` (money that reached the account after the box was closed) is recorded, but no rule checks it. For the code's behavior, see "What was checked on testnet" in each section.

## Relief grant

One relief grant for Mrs. Sato, from the time it is locked until it is paid or returned. The code it is based on is `src/relief/ledger.ts`, `src/relief/offlineClaim.ts`, and `routes/api/relief-ledger.ts`.

```mermaid
---
title: "One relief grant for Mrs. Sato: from locked to paid or returned"
---
stateDiagram-v2
  direction LR
  state "Legend" as legend {
    lg0: Breaks ASignedClaimPaysOrCostsNothing
    lg1: Path to the ASignedClaimPaysOrCostsNothing bug
  }
  class lg0 breaks
  class lg1 bugPath
  state "At the same time" as all {
    state "Relief money" as r0 {
      s0: No credential
      s1: Credential issued, not accepted yet
      s2: Eligible, money still with the donor
      s3: Locked for Mrs. Sato
      s4: Paid to Mrs. Sato
      s5: Back with the donor
      [*] --> s0
      s0 --> s1: the city office issues the credential
      s1 --> s2: Mrs. Sato accepts it
      s2 --> s3: the donor locks the money
      s3 --> s4: the proxy claims for her [when Deadline is Ahead and Proxy's credential is Valid]
      s3 --> s4: someone with signal relays it [when Deadline is Ahead and Proxy's credential is Valid and Claim signed with no signal is Signed, waiting for signal]
      s3 --> s5: anyone sends it back (button or the every-minute job) [when Deadline is Passed]
    }
    --
    state "Deadline" as r1 {
      s6: Ahead
      s7: Passed
      [*] --> s6
      s6 --> s7: the deadline passes [when Relief money is one of Locked for Mrs. Sato, Paid to Mrs. Sato]
    }
    --
    state "Proxy's credential" as r2 {
      s8: Valid
      s9: Expired
      [*] --> s8
      s8 --> s9: a day passes without renewal
      s9 --> s8: the city office issues it again
    }
    --
    state "Claim signed with no signal" as r3 {
      s10: Not signed
      s11: Signed, waiting for signal
      s12: Relayed and paid
      s13: Relayed and refused (Ticket and fee gone)
      [*] --> s10
      s10 --> s11: the proxy signs a claim with no signal [when Relief money is Locked for Mrs. Sato and Deadline is Ahead]
      s11 --> s12: someone with signal relays it [when Relief money is Locked for Mrs. Sato and Deadline is Ahead and Proxy's credential is Valid]
      s11 --> s13: someone with signal relays it [when Relief money is one of Back with the donor, Paid to Mrs. Sato or Deadline is Passed or Proxy's credential is Expired]
    }
    --
    state "Claim code without a credential" as r4 {
      s14: Not tried
      s15: Tried, refused by the ledger
      [*] --> s14
      s14 --> s15: someone tries to claim with only the code [when Relief money is one of Back with the donor, Locked for Mrs. Sato, Paid to Mrs. Sato]
    }
  }
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s1 bugPath
  class s2 bugPath
  class s3 bugPath
  class s6 bugPath
  class s8 bugPath
  class s9 bugPath
  class s10 bugPath
  class s11 bugPath
  class s13 breaks
  class s13 bugPath
  class s14 bugPath
```

| Rule                                | Meaning                                                  | Result |
| ----------------------------------- | -------------------------------------------------------- | ------ |
| `NoMoneyLockedWithoutTheCredential` | Money cannot be locked before the credential is accepted | Holds  |
| `NoPayoutAfterTheDeadline`          | After the deadline, no one is paid out                   | Holds  |
| `NoPayoutWithoutACredential`        | A person without a credential is not paid out            | Holds  |
| `NoReturnBeforeTheDeadline`         | Money is not returned to the donor before the deadline   | Holds  |
| `ASignedClaimPaysOrCostsNothing`    | A claim signed offline either pays, or costs nothing     | Breaks |

Path that breaks the rule (6 steps at least): issue the credential → accept → lock the money → the proxy signs offline → the proxy's credential expires → relaying it is refused, and only the Ticket and the fee are gone. Instead of expiry, the same state is reached if the deadline passes, if the money arrives first by another path, or if it returns to the donor. The relief money itself is not lost.

What was checked on testnet: relaying after the deadline gives `tecNO_PERMISSION`. The Ticket is gone, the fee is taken, and the escrow stays locked. The return after that succeeded. The path through credential expiry needs a day to wait, so it was not run. The app reduces this case by not letting a claim near its deadline be signed (`isClaimExpired`).

Not in the model: each of the 3 donors' deadlines, a second grant to the same resident (the 2-minute reservation and the delay in the ledger history), differences between device and ledger clocks, mistyped claim codes, several proxies, and the case where nobody sends the return transaction.

## Donation box

One donation box, from the time it is opened until it is closed. The code it is based on is `src/fate/server.ts` (`campaign.close`, `campaign.postUpdate`), `src/campaign/close.ts`, `src/campaign/stats.ts` (`hasEnded`), and `pages/c/[id].tsx`.

```mermaid
---
title: "One donation box: from opening to closing"
---
stateDiagram-v2
  direction LR
  state "At the same time" as all {
    state "Box" as r0 {
      s0: Not opened
      s1: Open
      s2: Closed, nothing since
      s3: Closed, money arrived since
      [*] --> s0
      s0 --> s1: the organizer opens the box
      s1 --> s2: the organizer closes the box [when The box's account is Empty]
      s2 --> s3: someone pays the address from another wallet
    }
    --
    state "Deadline" as r1 {
      s4: Ahead
      s5: Passed
      [*] --> s4
      s4 --> s5: the deadline passes [when Box is Open]
    }
    --
    state "The box's account" as r2 {
      s6: Empty
      s7: Holds money
      [*] --> s6
      s6 --> s7: a donor gives through the page [when Box is Open and Deadline is Ahead]
      s6 --> s7: someone pays the address from another wallet [when Box is not Not opened]
      s7 --> s6: the organizer pays out everything
    }
    --
    state "Spending" as r3 {
      s8: Nothing paid out
      s9: Paid out, not reported
      s10: Paid out and reported
      [*] --> s8
      s8 --> s9: the organizer pays out everything or the organizer pays out part of it [when Box is one of Closed, money arrived since, Open and The box's account is Holds money]
      s9 --> s10: the organizer posts a report citing the payout
    }
  }
```

| Rule                                   | Meaning                                                           | Result |
| -------------------------------------- | ----------------------------------------------------------------- | ------ |
| `AReportCitesARealPayout`              | A payout cited in a spending report is a real payout from the box | Holds  |
| `NoGiftThroughThePageAfterClosing`     | A closed box cannot receive gifts through the page                | Holds  |
| `NoGiftThroughThePageAfterTheDeadline` | After the deadline, no gifts can be made through the page         | Holds  |

The rule that a box can be closed only when its account is empty is part of the model's assumptions (`closeRefusal`).

"Closed, money arrived since" in the diagram is not a broken rule. The box is an ordinary account on the ledger. Even if the app records it as closed, or after the deadline, money sent directly to the address still arrives. The pages for closed boxes and for boxes past the deadline say that gifts cannot be made through the page, and that money sent directly still arrives and is listed below. The organizer's key can pay out the money that arrives.

What was checked on testnet: on an empty account, `closeRefusal` answered "can close". After 3 XRP was paid from another wallet, the payment succeeded, and `closeRefusal` changed to `xrp` (money is present). On a local server, when the sample box's deadline was set to the past, the page showed a "deadline passed" card instead of the gift form, and the box was removed from the combined gift list (`/give`).

Not in the model: the preparedness fund (SONAE, a kind that holds money in escrow, with separate deadline handling), matching gifts (the field is left out entirely for closed and expired boxes), RLUSD, the senbazuru and hanko, deleting an organizer's account, the delay until the ledger index catches up, and a tab left open across the deadline (the form stays until it is reloaded).

## Offline payment

One payment with no signal, from reserving the Ticket until it reaches the ledger. The code it is based on is `src/xrpl/offline.ts`.

```mermaid
---
title: "One payment with no signal: from the Ticket to the ledger"
---
stateDiagram-v2
  direction LR
  state "Legend" as legend {
    lg0: Breaks AnAcceptedPaymentIsPaid
    lg1: Path to the AnAcceptedPaymentIsPaid bug
  }
  class lg0 breaks
  class lg1 bugPath
  state "At the same time" as all {
    state "The payer's Ticket" as r0 {
      s0: None reserved
      s1: Ready
      s2: Used up
      [*] --> s0
      s0 --> s1: the payer reserves a Ticket while online
      s1 --> s2: the payment reaches the ledger [when QR for the shop is Shown and The shop is Accepted, waiting for the ledger]
      s1 --> s2: the other payment reaches the ledger first [when The payer's balance is Enough and QR for the shop is Shown and The shop is not Refused the QR and Same Ticket signed for someone else is Yes, not sent yet]
    }
    --
    state "The payer's balance" as r1 {
      s3: Enough
      s4: Too low
      [*] --> s3
      s3 --> s4: the payer spends the money elsewhere
    }
    --
    state "QR for the shop" as r2 {
      s5: Not signed
      s6: Shown, over the 20 XRP limit
      s7: Shown
      [*] --> s5
      s5 --> s6: a changed app signs a payment over the limit [when The payer's Ticket is Ready]
      s5 --> s7: the payer signs with no signal [when The payer's Ticket is Ready and The payer's balance is Enough]
    }
    --
    state "The shop" as r3 {
      s8: Has not scanned
      s9: Accepted, waiting for the ledger
      s10: Refused the QR
      s11: Paid
      s12: Not paid: the payer's balance was too low
      s13: Not paid: the Ticket was already used
      [*] --> s8
      s8 --> s10: the shop scans the QR [when The payer's Ticket is Ready and QR for the shop is Shown, over the 20 XRP limit and Same Ticket signed for someone else is No]
      s8 --> s9: the shop scans the QR [when The payer's Ticket is not None reserved and QR for the shop is Shown]
      s9 --> s11: the payment reaches the ledger [when The payer's Ticket is Ready and The payer's balance is Enough and Same Ticket signed for someone else is not Yes, and that payment went through]
      s9 --> s12: the payment reaches the ledger [when The payer's Ticket is Ready and The payer's balance is Too low and Same Ticket signed for someone else is not Yes, and that payment went through]
      s9 --> s13: the payment reaches the ledger [when The payer's Ticket is Used up and Same Ticket signed for someone else is Yes, and that payment went through]
    }
    --
    state "Same Ticket signed for someone else" as r4 {
      s14: No
      s15: Yes, not sent yet
      s16: Yes, and that payment went through
      [*] --> s14
      s14 --> s15: a changed app signs the same Ticket again [when The payer's Ticket is Ready and QR for the shop is Shown and The shop is one of Accepted, waiting for the ledger, Has not scanned]
      s15 --> s16: the other payment reaches the ledger first [when The payer's Ticket is Ready and The payer's balance is Enough and The shop is one of Accepted, waiting for the ledger, Has not scanned]
    }
  }
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s1 bugPath
  class s2 bugPath
  class s3 bugPath
  class s4 bugPath
  class s5 bugPath
  class s7 bugPath
  class s8 bugPath
  class s9 bugPath
  class s12 breaks
  class s12 bugPath
  class s13 breaks
  class s14 bugPath
```

| Rule                            | Meaning                                                               | Result |
| ------------------------------- | --------------------------------------------------------------------- | ------ |
| `NothingOverTheLimitIsAccepted` | The shop's terminal does not accept a payment over the limit (20 XRP) | Holds  |
| `ATicketPaysOnlyOnce`           | A single Ticket pays only once                                        | Holds  |
| `AnAcceptedPaymentIsPaid`       | A payment the shop's terminal accepted is always paid                 | Breaks |

There are two broken paths, and the diagram has two red states.

- Balance runs short (5 steps at least): reserve a Ticket → sign offline → the payer spends the money elsewhere → the shop scans the QR → it reaches the ledger and is refused with `tecUNFUNDED_PAYMENT`, so it is not paid. This also happens with the normal app, if the payer's balance drops on another device or in another transaction.
- The same Ticket is used again: a changed app signs the same Ticket for a payment to someone else too → that payment reaches the ledger first → the shop's payment is refused with `tefNO_TICKET`. The normal app marks the signed Ticket as used on the spot, so this does not happen with it.

The shop's terminal can check only the signature and the contents while offline. It cannot see the payer's balance or whether the Ticket exists. At the time of acceptance the screen shows "pending until it reaches the ledger". It shows "paid" only after the ledger confirms it. The 20 XRP limit per payment reduces the size of this risk. A way to pay a large amount without the risk of double payment is a prepaid payment channel (`src/xrpl/paychan.ts`), as long as the shop redeems before the channel closes.

What was checked on testnet: a 5 XRP payment built with the app's `buildOfflinePayment` was accepted by the shop side's `checkOfflinePayment` on both paths. The ledger refused them with `tecUNFUNDED_PAYMENT` and `tefNO_TICKET`, and the shop's balance did not change. A 21 XRP QR was refused with `over_limit`.

Not in the model: offline payments in RLUSD and MPT vouchers, prepaid channels, the case where the payer's device sends before the shop does, the display when both devices send the same payment at the same time (the rule is to wait 2 minutes before showing it as failed), and the case where the receiving account does not exist on the ledger yet.
