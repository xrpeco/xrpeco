---- MODULE DonationBox ----
\* One relief donation box, as the XRP Ledger and the xrp.eco app treat it.
\* Sources: src/fate/server.ts (campaign.create, campaign.close, campaign.postUpdate), src/campaign/close.ts
\* (closeRefusal), src/campaign/payout.ts (classifyPayout), src/campaign/stats.ts (hasEnded), pages/c/[id].tsx.
VARIABLES
  box,       \* "none", "open", "closed": what the app's database says
  ended,     \* the deadline the organizer set has passed
  money,     \* the box account on the ledger: "empty" (nothing above its reserve) or "holds"
  payout,    \* the organizer has paid something out of the box
  report,    \* a spending report citing a payout is posted
  lateGift,  \* a gift went through the page after the deadline
  shutGift,  \* a gift went through the page after the box was closed
  sinceClose \* money reached the account after the box was closed

vars == <<box, ended, money, payout, report, lateGift, shutGift, sinceClose>>

Init ==
  /\ box = "none" /\ ended = FALSE /\ money = "empty" /\ payout = FALSE
  /\ report = FALSE /\ lateGift = FALSE /\ shutGift = FALSE /\ sinceClose = FALSE

TheOrganizerOpensTheBox ==
  /\ box = "none" /\ box' = "open"
  /\ UNCHANGED <<ended, money, payout, report, lateGift, shutGift, sinceClose>>

TheDeadlinePasses ==
  /\ box = "open" /\ ~ended /\ ended' = TRUE
  /\ UNCHANGED <<box, money, payout, report, lateGift, shutGift, sinceClose>>

\* The form is shown while the box is open and its deadline is ahead (hasEnded in src/campaign/stats.ts).
ADonorGivesThroughThePage ==
  /\ box = "open" /\ ~ended /\ money' = "holds"
  /\ lateGift' = (lateGift \/ ended) /\ shutGift' = (shutGift \/ box = "closed")
  /\ UNCHANGED <<box, ended, payout, report, sinceClose>>

\* The box is an ordinary ledger account: anyone who has its address can pay it, whatever the app's database says.
SomeonePaysTheAddressDirectly ==
  /\ box # "none" /\ money' = "holds" /\ sinceClose' = (sinceClose \/ box = "closed")
  /\ UNCHANGED <<box, ended, payout, report, lateGift, shutGift>>

\* Only the organizer's key signs for the account, open or closed.
TheOrganizerPaysOutEverything ==
  /\ box # "none" /\ money = "holds" /\ payout' = TRUE /\ money' = "empty"
  /\ UNCHANGED <<box, ended, report, lateGift, shutGift, sinceClose>>

TheOrganizerPaysOutPart ==
  /\ box # "none" /\ money = "holds" /\ payout' = TRUE
  /\ UNCHANGED <<box, ended, money, report, lateGift, shutGift, sinceClose>>

\* requirePayout: every cited hash must be a validated, successful Payment from the box's account.
TheOrganizerReportsAPayout ==
  /\ box # "none" /\ payout /\ ~report /\ report' = TRUE
  /\ UNCHANGED <<box, ended, money, payout, lateGift, shutGift, sinceClose>>

\* closeRefusal: the ledger is read when the organizer presses Close, and a box that holds money is refused.
TheOrganizerClosesTheBox ==
  /\ box = "open" /\ money = "empty" /\ box' = "closed"
  /\ UNCHANGED <<ended, money, payout, report, lateGift, shutGift, sinceClose>>

Next ==
  \/ TheOrganizerOpensTheBox \/ TheDeadlinePasses \/ ADonorGivesThroughThePage
  \/ SomeonePaysTheAddressDirectly \/ TheOrganizerPaysOutEverything \/ TheOrganizerPaysOutPart
  \/ TheOrganizerReportsAPayout
  \/ TheOrganizerClosesTheBox

NoGiftThroughThePageAfterClosing == ~shutGift
NoGiftThroughThePageAfterTheDeadline == ~lateGift
AReportCitesARealPayout == report => payout
====
