---- MODULE ReliefGrant ----
\* One relief grant for one household, as the XRP Ledger and the xrp.eco app treat it.
\* Sources: src/relief/ledger.ts (createGrantEscrows, claimGrant, cancelExpiredGrants),
\* src/relief/offlineClaim.ts (isClaimExpired, buildOfflineClaim), routes/api/relief-ledger.ts.
VARIABLES
  cred,   \* the household's eligibility credential: "none", "offered", "accepted"
  grant,  \* the donor's escrow: "none", "locked", "paid", "returned"
  late,   \* the ledger's clock is past the escrow's CancelAfter
  proxy,  \* the proxy's own credential (ECO_DAIRI, 24 hours): "valid", "expired"
  qr,     \* a claim the proxy signed with no signal: "none", "signed", "delivered", "wasted"
  tried,  \* someone holding the claim code but no credential has tried to claim
  how,    \* how the payout happened: "unpaid", "ok", "late", "nocred"
  early   \* the money went back before the deadline

vars == <<cred, grant, late, proxy, qr, tried, how, early>>

Init ==
  /\ cred = "none" /\ grant = "none" /\ late = FALSE /\ proxy = "valid"
  /\ qr = "none" /\ tried = FALSE /\ how = "unpaid" /\ early = FALSE

\* The ledger's rule for EscrowFinish: the escrow exists, its CancelAfter has not passed, and the sender names an
\* accepted, unexpired credential that the household's DepositPreauth trusts.
Pays(hasCredential) == grant = "locked" /\ ~late /\ hasCredential

Outcome(hasCredential) == IF late THEN "late" ELSE IF ~hasCredential THEN "nocred" ELSE "ok"
\* The ledger's rule for EscrowCancel: refused (tecNO_PERMISSION) until CancelAfter has passed.
Returns == late

TheCityIssuesTheCredential ==
  /\ cred = "none" /\ cred' = "offered"
  /\ UNCHANGED <<grant, late, proxy, qr, tried, how, early>>

TheHouseholdAcceptsIt ==
  /\ cred = "offered" /\ cred' = "accepted"
  /\ UNCHANGED <<grant, late, proxy, qr, tried, how, early>>

\* The app's rule, not the ledger's: no donor is asked to sign until the credential is accepted.
TheDonorLocksTheMoney ==
  /\ cred = "accepted" /\ grant = "none" /\ grant' = "locked"
  /\ UNCHANGED <<cred, late, proxy, qr, tried, how, early>>

TheDeadlinePasses ==
  /\ grant # "none" /\ ~late /\ late' = TRUE
  /\ UNCHANGED <<cred, grant, proxy, qr, tried, how, early>>

TheProxysCredentialExpires ==
  /\ proxy = "valid" /\ proxy' = "expired"
  /\ UNCHANGED <<cred, grant, late, qr, tried, how, early>>

\* The city office can issue the proxy a new credential (staff action, at most three proxies in force).
TheProxysCredentialIsRenewed ==
  /\ proxy = "expired" /\ proxy' = "valid"
  /\ UNCHANGED <<cred, grant, late, qr, tried, how, early>>

TheProxyClaimsOnline ==
  /\ grant = "locked"
  /\ IF Pays(proxy = "valid")
       THEN grant' = "paid" /\ how' = Outcome(proxy = "valid")
       ELSE UNCHANGED <<grant, how>>
  /\ UNCHANGED <<cred, late, proxy, qr, tried, early>>

\* Not only through the page: anyone can send EscrowFinish to the ledger, also after the escrow is gone.
SomeoneWithoutACredentialTries ==
  /\ grant # "none" /\ ~tried /\ tried' = TRUE
  /\ IF Pays(FALSE)
       THEN grant' = "paid" /\ how' = Outcome(FALSE)
       ELSE UNCHANGED <<grant, how>>
  /\ UNCHANGED <<cred, late, proxy, qr, early>>

\* The app refuses to sign a claim whose deadline has passed on the device's clock (isClaimExpired). It cannot
\* know, with no signal, whether the proxy's credential or the escrow still stands.
TheProxySignsWithNoSignal ==
  /\ qr = "none" /\ grant = "locked" /\ ~late /\ qr' = "signed"
  /\ UNCHANGED <<cred, grant, late, proxy, tried, how, early>>

\* A refused EscrowFinish is a tec result: the ledger keeps the fee and consumes the Ticket.
SomeoneRelaysTheSignedClaim ==
  /\ qr = "signed"
  /\ IF Pays(proxy = "valid")
       THEN grant' = "paid" /\ how' = Outcome(proxy = "valid") /\ qr' = "delivered"
       ELSE qr' = "wasted" /\ UNCHANGED <<grant, how>>
  /\ UNCHANGED <<cred, late, proxy, tried, early>>

\* Anyone may send EscrowCancel; the ledger accepts it only after CancelAfter. The app's cron sends it every minute.
AnyoneSendsTheMoneyBack ==
  /\ grant = "locked"
  /\ IF Returns THEN grant' = "returned" /\ early' = ~late ELSE UNCHANGED <<grant, early>>
  /\ UNCHANGED <<cred, late, proxy, qr, tried, how>>

Done == grant \in {"paid", "returned"} /\ UNCHANGED vars

Next ==
  \/ TheCityIssuesTheCredential \/ TheHouseholdAcceptsIt \/ TheDonorLocksTheMoney
  \/ TheDeadlinePasses \/ TheProxysCredentialExpires \/ TheProxysCredentialIsRenewed
  \/ TheProxyClaimsOnline \/ SomeoneWithoutACredentialTries
  \/ TheProxySignsWithNoSignal \/ SomeoneRelaysTheSignedClaim
  \/ AnyoneSendsTheMoneyBack \/ Done

Spec == Init /\ [][Next]_vars

NoMoneyLockedWithoutTheCredential == grant # "none" => cred = "accepted"
NoPayoutAfterTheDeadline == how # "late"
NoPayoutWithoutACredential == how # "nocred"
NoReturnBeforeTheDeadline == ~early
ASignedClaimPaysOrCostsNothing == qr # "wasted"
====
