---
theme: default
# The deck's inks are light-theme colours; a viewer whose system prefers dark would get dark code chips under dark ink.
colorSchema: light
title: xrpeco
info: 'Disaster relief on the XRP Ledger (testnet). The Japanese version is ja.md.'
# twoslash needs TypeScript's JS API (ts.sys); this repo is on typescript 7 (native), which has none.
twoslash: false
transition: none
fonts:
  provider: none
# The PDF from `vp run slides:pdf`; build:worker copies it into dist (it is not committed).
download: /pitch.pdf
# Presenter view (/presenter) counts down the pitch slot (3 minutes, any video included); the spoken script (tools/demo/out/pitch.md) is in each slide's notes.
duration: 3min
timer: countdown
---

<div class="cover-grid">
  <div>
    <div class="brand"><img src="/img/icon.svg" alt="" /><h1>xrpeco</h1></div>
    <p class="tagline">Relief money that <em>goes home</em><br>if nobody claims it.</p>
    <div class="rule"></div>
    <div class="chips"><span>Safe to give</span><span>Open to verify</span><span>Direct to reach</span></div>
    <p class="meta">XRP Ledger testnet · mock data only</p>
  </div>
  <figure class="shot">
    <img src="/img/relief-overview.jpg" alt="The relief page of xrp.eco: four steps, and the RLUSD held, claimed and returned" />
    <figcaption>Live testnet relief flow: RLUSD held, claimed, and returned.</figcaption>
  </figure>
</div>

<!--
(15 s)

Good morning. We're team xrpeco. Our idea in one sentence: if nobody claims the relief money, it goes back to the aid organization that sent it. And it's the XRP Ledger itself, not our app, that keeps it from going anywhere else. Everything today runs on testnet, with mock data.
-->

---

<p class="kicker"><span class="seal">01</span>The problem</p>

## After a quake, kindness is easy to send and <em>hard to follow.</em>

<div class="body">
  <div class="grid">
    <div class="card l4">
      <div class="n">1</div>
      <div class="k">Invisible</div>
      <div class="t">Did it arrive?</div>
      Donors cannot see whether aid arrived, or who it reached.
    </div>
    <div class="card l4">
      <div class="n">2</div>
      <div class="k">Stuck</div>
      <div class="t">Who holds it?</div>
      Unclaimed aid sits in intermediary accounts.
    </div>
    <div class="card l4">
      <div class="n">3</div>
      <div class="k">Left out</div>
      <div class="t">Who is missed?</div>
      Older and offline people are hardest to pay.
    </div>
  </div>
  <div class="callout l3">
    <b>Paper cranes (千羽鶴) problem:</b> well-meant gifts can burden shelters instead of delivering help.
  </div>
</div>

<!--
(25 s)

After the 2024 Noto Peninsula earthquake, officials in Ishikawa struggled to track who needed help. After a quake, kindness is easy to send and hard to follow. Donors can't see whether their money arrived. Money gets stuck when nobody can be reached. And older people, and people with no signal, get left out.
-->

---

<p class="kicker"><span class="seal">02</span>Three promises</p>

## Once locked, <em>the ledger itself</em> guards the money.

<div class="body">
  <div class="grid">
    <div class="card l1">
      <div class="k">Safe to give</div>
      <div class="t">Locked until deadline</div>
      Each relief grant sits in ledger escrow, never in our account.
      <div class="p">TokenEscrow · CancelAfter</div>
    </div>
    <div class="card l2">
      <div class="k">Open to verify</div>
      <div class="t">Every payout is public</div>
      Checkable on a public explorer, with no login.
      <div class="p">testnet.xrpl.org</div>
    </div>
    <div class="card l3">
      <div class="k">Direct to reach</div>
      <div class="t">Straight to the household</div>
      Zero platform fee. Under 0.001 XRP per relief transaction.
      <div class="p">10 drops lock/return · 525 claim</div>
    </div>
  </div>
</div>

<!--
(20 s)

So why a public ledger and not a bank account or a database? Once the money is locked, it sits in an escrow on the ledger, never in our account. Even we can't redirect it: the ledger lets it go only to the household, or back to the organization that sent it. Every payout is public, and each relief transaction costs less than 0.001 XRP.
-->

---

<p class="kicker"><span class="seal">03</span>One household</p>

## Mrs. Sato, 78. <em>She struggles with phones.</em>

<div class="body">
  <div class="split" style="--left: 0.85fr; --right: 1.15fr">
    <div class="card l4">
      <div class="k">Sumida, Tokyo · lives alone</div>
      <div class="t">M7.1 under Tokyo Bay</div>
      <p>Her ward meets the disaster relief statute threshold; the support-law order applies. She cannot claim aid on a phone.</p>
    </div>
    <div class="stack">
      <div class="card compact l2">
        <div class="t">1. Passkey wallet</div>
        <p>No app: face or fingerprint; backup numbers saved once.</p>
      </div>
      <div class="card compact l1">
        <div class="t">2. Accredited proxy</div>
        <p>Family or volunteer with <code>ECO_DAIRI</code> claims to her account.</p>
      </div>
      <div class="card compact l4">
        <div class="t">3. Reversion at deadline</div>
        <p>Payout stops; each aid organization gets its share back.</p>
      </div>
    </div>
  </div>
</div>

<!--
(25 s)

Now, one person. Picture an earthquake under northern Tokyo Bay, with shaking up to shindo 6 Upper, roku-kyō. Mrs. Sato is 78 and lives alone here in Sumida Ward, the ward we're sitting in right now. Her home was destroyed, and she can't claim aid on a phone. Leaving nobody behind doesn't mean forcing everyone onto a smartphone.
-->

---

<p class="kicker"><span class="seal">04</span>Four judged layers</p>

## Four layers, <em>one household.</em>

<div class="body">
  <div class="grid two layers">
    <div v-click class="card l1">
      <div class="n">1</div>
      <div class="k">Layer 1</div>
      <div class="t">Verified eligibility</div>
      <p>Statute thresholds on ward damage counts decide coverage. City issues <code>ECO_RISAI_&lt;event&gt;</code>. <b>Ledger:</b> public record; blocks duplicate per account.</p>
      <div class="p">CredentialCreate · tecDUPLICATE</div>
    </div>
    <div v-click class="card l2">
      <div class="n">2</div>
      <div class="k">Layer 2</div>
      <div class="t">Programmable disbursement</div>
      <p>Statutes set amounts; the AI ward severity tier sizes only the international top-up, capped. <b>Ledger:</b> proxy payouts only from <code>ECO_DAIRI</code>.</p>
      <div class="p">DepositAuth · DepositPreauth · EscrowFinish</div>
    </div>
    <div v-click class="card l3">
      <div class="n">3</div>
      <div class="k">Layer 3</div>
      <div class="t">Layered donor flows</div>
      <p>Each fund locks its own RLUSD escrow and deadline; a repeat-disaster top-up joins later on the same rail. <b>Ledger:</b> isolated accounts &amp; deadlines.</p>
      <div class="p">RLUSD TokenEscrow (XLS-85) per fund</div>
    </div>
    <div v-click class="card l4">
      <div class="n">4</div>
      <div class="k">Layer 4</div>
      <div class="t">Expiry and reversion</div>
      <p><b>Ledger:</b> payout stops after <code>CancelAfter</code>; anyone can return unclaimed shares.</p>
      <div class="p">CancelAfter · EscrowCancel</div>
    </div>
  </div>
</div>

<style>
/* Scoped to this slide: Layer 1's five lines pushed the bottom row under the footer. Text stays >= 1rem. */
.grid.layers {
  gap: 0.5rem;
}
.grid.layers .card {
  padding: 0.45rem 0.9rem 0.5rem;
  gap: 0.1rem;
  font-size: 1rem;
}
/* The theme's `p { leading-6 }` (24px) outranks the card's line-height, so set it on the p itself. */
.grid.layers .card p {
  line-height: 1.32;
}
.grid.layers .card .t {
  font-size: 1.22rem;
}
.grid.layers .card .p {
  padding-top: 0.25rem;
}
</style>

<!--
(45 s) Each → reveals the next layer.

Four layers hold her story together.

[click] First, verified eligibility. Japanese law decides which wards qualify, from counts anyone can recompute. Her mock government digital ID is checked against a mock resident register, and the city issues her a credential on the ledger.

[click] Second, programmable disbursement. The statutes set her amounts. Our AI scores each ward from damage reports; its severity tier sizes only the international fund's capped top-up, and each new grant records the hash of its answer. Her payout sits in an RLUSD escrow with a deadline, and only an accredited proxy can claim it for her.

[click] Third, layered donor flows. The national government and the prefectures' fund each lock money from their own account, on their own terms, and never mix.

[click] Fourth, expiry and reversion. Once the deadline passes, anyone can send each share back to the fund it came from.
-->

---

<p class="kicker"><span class="seal">05</span>How the money moves</p>

## Every money arrow is <em>a ledger transaction.</em>

<div class="body">
  <svg class="flow" viewBox="0 0 892 224" role="img" aria-label="Flow of money: eligibility credential, donors lock RLUSD in escrow, then paid to Mrs. Sato before deadline or returned to each donor after deadline">
    <defs>
      <marker id="arr0" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path class="f0" d="M0 1L9 5L0 9z" /></marker>
      <marker id="arr2" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path class="f2" d="M0 1L9 5L0 9z" /></marker>
      <marker id="arr4" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path class="f4" d="M0 1L9 5L0 9z" /></marker>
    </defs>
    <text class="e-label f3" x="454" y="28" text-anchor="middle">EscrowCreate (RLUSD)</text>
    <text class="e-label f2" x="688" y="28" text-anchor="middle">EscrowFinish</text>
    <rect class="box s1" x="4" y="48" width="186" height="90" rx="8" />
    <text class="b-title f1" x="97" y="84" text-anchor="middle">1. Eligibility</text>
    <text class="b-sub" x="97" y="112" text-anchor="middle">Statute + credential</text>
    <rect class="box s3" x="228" y="48" width="194" height="90" rx="8" />
    <text class="b-title f3" x="325" y="84" text-anchor="middle">2. Donor layers</text>
    <text class="b-sub" x="325" y="112" text-anchor="middle">State · prefectures</text>
    <rect class="box box-hold s2" x="472" y="48" width="196" height="90" rx="8" />
    <text class="b-title f2" x="570" y="84" text-anchor="middle">Ledger escrow</text>
    <text class="b-sub" x="570" y="112" text-anchor="middle">RLUSD · CancelAfter</text>
    <rect class="box s0" x="718" y="48" width="170" height="90" rx="8" />
    <text class="b-title" x="803" y="84" text-anchor="middle">Mrs. Sato</text>
    <text class="b-sub" x="803" y="112" text-anchor="middle">Proxy claims</text>
    <path class="edge s0" d="M190 93H224" marker-end="url(#arr0)" />
    <path class="edge s0" d="M422 93H468" marker-end="url(#arr0)" />
    <path class="edge s2" d="M668 93H714" marker-end="url(#arr2)" />
    <path class="edge s4" d="M570 138V184H325V142" marker-end="url(#arr4)" />
    <text class="e-label f4" x="447" y="212" text-anchor="middle">After deadline: EscrowCancel → returns to originating donor</text>
  </svg>

  <div class="grid four">
    <div class="card compact l1">
      <div class="k">CredentialCreate</div>
      Marks eligible household &amp; proxy.
    </div>
    <div class="card compact l3">
      <div class="k">TokenEscrow</div>
      Locks each donor's RLUSD until deadline.
    </div>
    <div class="card compact l2">
      <div class="k">DepositPreauth</div>
      Accepts deposits only from credential holders.
    </div>
    <div class="card compact l4">
      <div class="k">EscrowCancel</div>
      Returns unclaimed aid to its donor.
    </div>
  </div>
</div>

<!--
(20 s)

Here's the money flow. Every money arrow on this slide is a ledger transaction. Before the deadline, the proxy claims and Mrs. Sato is paid. After the deadline, any unclaimed share goes home.
-->

---

<p class="kicker"><span class="seal">06</span>Live proof on testnet</p>

## The refusal and return come from <em>the ledger itself.</em>

<div class="body">
  <figure class="shot">
    <img src="/img/refused-claim.jpg" alt="testnet.xrpl.org: EscrowFinish failed with tecNO_PERMISSION" />
    <figcaption><span class="tag l2">Programmable disbursement</span> Right code, no credential → ledger refuses with <code>tecNO_PERMISSION</code> (testnet.xrpl.org). <a class="go" href="https://xrp.eco/tx/215EAD8A523B7E3D7F9D2248C212A11ABA12998FC664A5E1A1A77C6F51988D53" target="_blank" rel="noopener">xrp.eco/tx/215EAD8A… ↗</a> <a class="go" href="https://testnet.xrpl.org/transactions/215EAD8A523B7E3D7F9D2248C212A11ABA12998FC664A5E1A1A77C6F51988D53" target="_blank" rel="noopener">testnet.xrpl.org ↗</a></figcaption>
  </figure>

  <figure class="shot">
    <img src="/img/paid-and-returned-rows.jpg" alt="The per-donor table on /relief: RLUSD paid to households (EscrowFinish) and returned at the deadline (EscrowCancel), per fund" />
    <figcaption><span class="tag l3">Layered donor flows</span> <span class="tag l4">Expiry and reversion</span> Proxy claim paid; unclaimed shares returned per fund.</figcaption>
  </figure>

  <p class="meta">XRPL testnet · demo video UI (<a class="go" href="https://xrp.eco/relief" target="_blank" rel="noopener">/relief ↗</a>) · escrows lock a fraction of rule amounts.</p>
</div>

<!--
(25 s) Links open the live pages in a new tab.

Here's the proof, live on testnet. Even with the right claim code, someone without a credential is refused by the ledger itself. That's a wall a bug in our app can't break. Below, an unclaimed share returns to its fund at the deadline. In the demo the deadlines are one to three minutes. In real use, they'd be seven to thirty days.
-->

---

<p class="kicker"><span class="seal">07</span>Public verification</p>

## Anyone can <em>check it themselves.</em>

<div class="body">
  <div class="split" style="--left: 0.94fr; --right: 1.06fr">
    <figure class="shot">
      <img src="/img/explorer-credential.jpg" alt="CredentialCreate on testnet.xrpl.org: ECO_RISAI for a household in Sumida, Kyojima" />
      <figcaption><span class="tag l1">Verified eligibility</span> Sumida (Kyojima) <code>CredentialCreate</code>, signed by 2 of 3 city keys.</figcaption>
      <div class="go-row"><a class="go" href="https://xrp.eco/tx/96A51BDBF3FD06DA9CE3EDA35415DD7DB12873445633543633EE1E0211346055" target="_blank" rel="noopener">xrp.eco/tx/96A51BDB… ↗</a><a class="go" href="https://testnet.xrpl.org/transactions/96A51BDBF3FD06DA9CE3EDA35415DD7DB12873445633543633EE1E0211346055" target="_blank" rel="noopener">testnet.xrpl.org ↗</a></div>
    </figure>
    <div class="stack">
      <div class="card compact l1">
        <div class="t">Verify button</div>
        <p>Rebuilds escrows from rules: <code>PASS</code> / <code>DIVERGED</code>.</p>
      </div>
      <div class="card compact l2">
        <div class="t">Payout memo</div>
        <p>Statute article, damage class, plan, yen amount.</p>
      </div>
      <div class="card compact l3">
        <div class="t">Per-donor totals</div>
        <p>Held, paid, and returned RLUSD from ledger.</p>
      </div>
      <div class="card compact l4">
        <div class="t">tools/audit.ts</div>
        <p>Derives from a ledger node, then compares with the app's API; XRPL-signed report.</p>
      </div>
    </div>
  </div>
</div>

<!--
(20 s)

Every transaction on these slides can be checked on the public ledger. Her credential was signed by two of the city's three keys. Our Verify button rebuilds every escrow from the public rules and shows pass or fail.
-->

---

<p class="kicker"><span class="seal">08</span>Honest limits</p>

## What the ledger enforces, and <em>where trust remains.</em>

<div class="body">
  <div class="grid">
    <div class="card l1">
      <div class="t">Ledger enforces</div>
      <ul>
        <li>Deadlines &amp; return to each originating fund</li>
        <li>Credential-gated proxy claims (<code>tecNO_PERMISSION</code>)</li>
        <li>One credential per account per disaster (<code>tecDUPLICATE</code>)</li>
      </ul>
    </div>
    <div class="card l2">
      <div class="t">App enforces</div>
      <ul>
        <li>One open grant per resident ID across accounts</li>
        <li>Eligibility check before funds lock</li>
        <li>Wallet keys never stored in clear or sent to our server</li>
        <li>Offline Ticket cap: 20 XRP / 100 RLUSD / 100k MPT</li>
      </ul>
    </div>
    <div class="card l4">
      <div class="t">Operations &amp; limits</div>
      <ul>
        <li><b>Real-world truth:</b> ward counts &amp; disaster certificates (synthetic in demo)</li>
        <li><b>Demo keys:</b> every demo account (city 2-of-3 signers, funds, proxy, households) derives from one server seed</li>
        <li><b>Mainnet &amp; law:</b> RLUSD <code>AllowTrustLineLocking</code> off; law unchecked → <b>testnet only</b></li>
      </ul>
    </div>
  </div>
</div>

<!--
(28 s)

We're upfront about the limits. The ledger enforces deadlines, returns and proxy claims. Our app checks eligibility before money is locked. No ledger can prove that a person really suffered damage; that trust stays with the city. In this demo every account, the city's three keys included, comes from one seed. And RLUSD escrow is still off on mainnet, so we stay on testnet.
-->

---

<p class="kicker"><span class="seal">09</span>What's next</p>

## Today the ledger guards <em>the money.</em> Next, <em>the rules.</em>

<div class="body">
  <div class="grid">
    <div class="card l1">
      <div class="n">1</div>
      <div class="t">Rules on the ledger</div>
      <ul>
        <li>Cross-account household cap &amp; statute formula on-ledger</li>
        <li>Auto-return at expiry (today: anyone or 1-min cron)</li>
        <li>Xahau Hooks / Smart Escrows (XLS-100 draft; RLUSD split first)</li>
      </ul>
    </div>
    <div class="card l2">
      <div class="n">2</div>
      <div class="t">No single server</div>
      <ul>
        <li>Multi-host agreement on damage determination</li>
        <li>Multi-host app serving during disasters</li>
        <li>Candidate: Evernode</li>
      </ul>
    </div>
    <div class="card l4">
      <div class="n">3</div>
      <div class="t">Trust you can check</div>
      <ul>
        <li>Widen checks from 3 TLA+ models (<code>docs/charts/</code>)</li>
        <li>In-browser ledger verification page</li>
        <li>Testnet drill with a municipality or NPO</li>
      </ul>
    </div>
  </div>
</div>

<!--
(15 s)

Today the ledger guards the money. Next, it guards the rules. Then no single server: independent hosts agree on the damage assessment.
-->

---

<p class="kicker"><span class="seal">10</span>Try it</p>

## Verify it on your phone <em>right now.</em>

<div class="closing-grid">
  <div class="stack">
    <a class="link-row l4" href="https://xrp.eco/join" target="_blank" rel="noopener"><b>Phone</b><span>https://xrp.eco/join</span></a>
    <a class="link-row l2" href="https://xrp.eco/relief" target="_blank" rel="noopener"><b>Live (testnet)</b><span>https://xrp.eco/relief</span></a>
    <div class="link-row l1"><b>Run locally</b><span>docker compose up</span></div>
    <p class="meta">Demo video: docs/media/demo.en.mp4 in the repository, 4 min 46 s</p>
    <div class="chips"><span>Safe to give</span><span>Open to verify</span><span>Direct to reach</span></div>
    <p class="meta">Team: <b>xrpeco</b> · XRPL testnet · mock data only</p>
  </div>
  <div class="qr">
    <img src="/img/join-qr.svg" alt="QR code for https://xrp.eco/join" />
    <span>xrp.eco/join</span>
  </div>
</div>

<!--
(15 s) End of the pitch. Slides after this are the Q&A appendix.

Scan this QR code and try it yourself: give a gift, and when a demo escrow expires, return it from your own wallet. Relief money that goes home if nobody claims it. Safe to give. Open to verify. Direct to reach. Thank you. Arigatō gozaimashita.
-->

---

<p class="kicker"><span class="seal">A1</span>Appendix · Before and after the quake</p>

## Preparedness before, <em>offline payments after.</em>

<div class="body">
  <div class="grid two">
    <div class="card l3">
      <div class="k">Preparedness &amp; alerts</div>
      <div class="t">Before and during a quake</div>
      <ul>
        <li><b>Aid &amp; preparedness boxes:</b> immediate aid + quake-triggered pledges (shindo 6-lower+)</li>
        <li><b>Web Push:</b> account-free JMA alerts (5-lower+, tsunami, special warnings)</li>
        <li><b>Matching &amp; cranes:</b> sponsor escrow + <code>ECO_SENBAZURU</code> for verified reports</li>
        <li><b>Monthly reminder:</b> opens the basket; user still signs</li>
      </ul>
    </div>
    <div class="card l2">
      <div class="k">More XRPL primitives</div>
      <div class="t">On the same public ledger</div>
      <ul>
        <li><code>TicketCreate</code>: offline QR pay (XRP / RLUSD / MPT); <code>PaymentChannel</code> for larger sums</li>
        <li><code>DelegateSet</code>: family pays on someone's behalf</li>
        <li><code>Payment</code>: <code>DestinationTag</code> per purpose; <code>SourceTag</code> "ECO" on every tx</li>
        <li><code>Batch</code>: all-or-nothing for bulk gifts, matching and voucher redemption; independent for expired-escrow returns, bonus checks and clawbacks (2 base fees + inner fees)</li>
      </ul>
    </div>
  </div>
</div>

<!--
Appendix for Q&A; skipped in the pitch.
(20 s)
It does not stop at relief payouts. Preparedness before the quake and offline payments after it run on the same ledger, documented in docs/transactions.md.
Tickets reserved in advance let residents pay offline by QR, capped by our app at 20 XRP, 100 RLUSD, or 100,000 MPT, with PaymentChannel for larger prepaid claims. DelegateSet lets family pay for someone, Payment tags every purpose with DestinationTag and SourceTag "ECO", and Batch costs two base fees plus inner fees: all-or-nothing for bulk gifts, matching and voucher redemption, independent for returns of expired escrows, bonus checks and clawbacks.
Before a disaster hits, quake-triggered pledges at shindo 6-lower+, account-free JMA Web Push alerts, sponsor matching, ECO_SENBAZURU credentials for verified spending reports, and monthly reminders keep giving active.
-->

---

<p class="kicker"><span class="seal">A2</span>Appendix · Who signs what</p>

## Five roles, one ledger: <em>every change is signed.</em>

<div class="body">
  <div class="grid five">
    <div class="card compact l1">
      <div class="t">Donors</div>
      <div class="role-items">
        <div class="role-item"><span>Give to a box</span><code>Payment</code></div>
        <div class="role-item"><span>Pre-quake pledge</span><code>EscrowCreate</code></div>
        <div class="role-item"><span>Check arrival</span><code>read-only</code></div>
      </div>
    </div>
    <div class="card compact l2">
      <div class="t">Funds &amp; city office</div>
      <div class="role-items">
        <div class="role-item"><span>Issue eligibility</span><code>CredentialCreate</code></div>
        <div class="role-item"><span>Lock per layer</span><code>EscrowCreate</code></div>
        <div class="role-item"><span>Return expired</span><code>EscrowCancel</code></div>
      </div>
    </div>
    <div class="card compact l3">
      <div class="t">Residents</div>
      <div class="role-items">
        <div class="role-item"><span>Claim relief</span><code>EscrowFinish</code></div>
        <div class="role-item"><span>Offline pay</span><code>TicketCreate</code></div>
        <div class="role-item"><span>Report safe</span><code>signed msg</code></div>
      </div>
    </div>
    <div class="card compact l4">
      <div class="t">Family &amp; proxies</div>
      <div class="role-items">
        <div class="role-item"><span>Claim for a household</span><code>EscrowFinish + credential</code></div>
        <div class="role-item"><span>Pay on its behalf</span><code>DelegateSet</code></div>
        <div class="role-item"><span>Report safety for it</span><code>signed message</code></div>
      </div>
    </div>
    <div class="card compact ln">
      <div class="t">Organizers &amp; shops</div>
      <div class="role-items">
        <div class="role-item"><span>Open box &amp; report spending</span><code>Payment · DIDSet</code></div>
        <div class="role-item"><span>Hand out vouchers</span><code>MPToken · Credential</code></div>
        <div class="role-item"><span>Take back expired ones</span><code>Clawback</code></div>
      </div>
    </div>
  </div>
</div>

<!--
Appendix for Q&A; skipped in the pitch.
(20 s)
Who does what, as laid out in docs/product.md.
Donors give with Payment, pledge before a disaster with EscrowCreate, and check receipts read-only.
Funds and the city office issue eligibility with CredentialCreate, lock relief per layer with EscrowCreate, and return expired funds with EscrowCancel.
Residents claim relief with EscrowFinish, pay without signal using TicketCreate and Payment, and send signed safety reports.
Family and proxies perform those three actions for a household with their own keys, using EscrowFinish with credential, DelegateSet, and signed messages, and never hold the household's key.
Organizers and shops open boxes and report spending with Payment and DIDSet, hand out vouchers with MPToken and Credential, and reclaim expired ones with Clawback.
-->

---

<p class="kicker"><span class="seal">A3</span>Appendix · Measured numbers</p>

## Only what we measured, or can read <em>in code.</em>

<div class="body">
  <div class="grid four">
    <div class="card l3">
      <div class="stat">10–525</div>
      <b>drops network fee</b>
      10 to lock or return, 525 for the claim (testnet.xrpl.org).
    </div>
    <div class="card l2">
      <div class="stat">20 <small>XRP</small></div>
      <b>offline Ticket cap</b>
      <p>App rule (100 RLUSD / 100,000 MPT); one Ticket each.</p>
    </div>
    <div class="card l4">
      <div class="stat">1–3 <small>min</small></div>
      <b>demo deadlines</b>
      Int'l 60 s · prefectures 120 s · national 180 s.
    </div>
    <div class="card l1">
      <div class="stat">vp test</div>
      <b>local test suite</b>
      Run locally to confirm every automated check passes.
    </div>
  </div>
  <div class="callout l3">
    <b>XRPL testnet only.</b> Mock data; mainnet is untouched.
  </div>
</div>

<!--
Appendix for Q&A; skipped in the pitch.
(10 s)
Only numbers we measured on testnet or can read in code.
Ten drops to lock or return, five hundred twenty-five drops for the claim. Our own app cap of twenty XRP, 100 RLUSD, or 100,000 MPT per offline Ticket, not a ledger rule. Demo deadlines of 60, 120, and 180 seconds. And vp test runs all automated checks locally.
All on XRPL testnet; mainnet is untouched.
-->

