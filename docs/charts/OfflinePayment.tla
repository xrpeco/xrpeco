---- MODULE OfflinePayment ----
\* One payment made with no signal, as the XRP Ledger and the xrp.eco app treat it.
\* Sources: src/xrpl/offline.ts (ticketCreateTx, buildOfflinePayment, checkOfflinePayment, offlineBudget,
\* queueSigned, flushOutbox), pages/pay.tsx, pages/receive.tsx.
VARIABLES
  ticket,  \* the payer's Ticket on the ledger: "none", "ready", "used"
  wallet,  \* the payer's balance when a payment reaches the ledger: "enough", "short"
  qr,      \* what the payer shows the shop: "none", "shown", "over" (above the 20 XRP limit)
  shop,    \* the shop's side: "none", "accepted", "refused", "paid", "short", "taken"
  twin     \* a second payment signed with the same Ticket, for someone else: "none", "signed", "paid"

vars == <<ticket, wallet, qr, shop, twin>>

Init == ticket = "none" /\ wallet = "enough" /\ qr = "none" /\ shop = "none" /\ twin = "none"

\* Online: TicketCreate. The app also remembers the balance it saw, and signs offline only within it (offlineBudget).
ThePayerReservesATicket ==
  /\ ticket = "none" /\ ticket' = "ready"
  /\ UNCHANGED <<wallet, qr, shop, twin>>

ThePayerSignsWithNoSignal ==
  /\ ticket = "ready" /\ qr = "none" /\ wallet = "enough" /\ qr' = "shown"
  /\ UNCHANGED <<ticket, wallet, shop, twin>>

\* /pay refuses this, so only a changed app or another tool makes such a QR.
SomeoneSignsOverTheLimit ==
  /\ ticket = "ready" /\ qr = "none" /\ qr' = "over"
  /\ UNCHANGED <<ticket, wallet, shop, twin>>

\* checkOfflinePayment: signature, destination, asset, the 20 XRP limit, a Ticket not seen before on this device.
\* With no signal the shop cannot see the payer's balance or whether the Ticket still exists.
TheShopScansTheQR ==
  /\ shop = "none" /\ qr # "none"
  /\ shop' = IF qr = "over" THEN "refused" ELSE "accepted"
  /\ UNCHANGED <<ticket, wallet, qr, twin>>

\* Online, from another device or by any other transaction: the balance the Ticket payment needs is gone.
ThePayerSpendsTheMoneyElsewhere ==
  /\ wallet = "enough" /\ wallet' = "short"
  /\ UNCHANGED <<ticket, qr, shop, twin>>

\* The app burns a Ticket on the device the moment it signs (queueSigned), so only a changed app does this.
TheSameTicketIsSignedForSomeoneElse ==
  /\ ticket = "ready" /\ qr = "shown" /\ twin = "none" /\ twin' = "signed"
  /\ UNCHANGED <<ticket, wallet, qr, shop>>

TheOtherPaymentReachesTheLedger ==
  /\ twin = "signed" /\ ticket = "ready" /\ wallet = "enough"
  /\ twin' = "paid" /\ ticket' = "used"
  /\ UNCHANGED <<wallet, qr, shop>>

\* Either device sends the signed payment once it has signal. tesSUCCESS pays; tecUNFUNDED_PAYMENT keeps the fee and
\* consumes the Ticket; tefNO_TICKET means the Ticket was already consumed by something else.
ThePaymentReachesTheLedger ==
  /\ shop = "accepted"
  /\ IF ticket = "ready"
       THEN /\ ticket' = "used"
            /\ shop' = IF wallet = "enough" THEN "paid" ELSE "short"
       ELSE /\ shop' = "taken"
            /\ UNCHANGED ticket
  /\ UNCHANGED <<wallet, qr, twin>>

Done == shop \in {"refused", "paid", "short", "taken"} /\ UNCHANGED vars

Next ==
  \/ ThePayerReservesATicket \/ ThePayerSignsWithNoSignal \/ SomeoneSignsOverTheLimit
  \/ TheShopScansTheQR \/ ThePayerSpendsTheMoneyElsewhere
  \/ TheSameTicketIsSignedForSomeoneElse \/ TheOtherPaymentReachesTheLedger
  \/ ThePaymentReachesTheLedger \/ Done

AnAcceptedPaymentIsPaid == shop \notin {"short", "taken"}
NothingOverTheLimitIsAccepted == ~(qr = "over" /\ shop \in {"accepted", "paid"})
ATicketPaysOnlyOnce == ~(shop = "paid" /\ twin = "paid")
====
