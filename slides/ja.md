---
theme: default
# 配色は明るいテーマ用。暗いテーマを好む閲覧者には、コードの背景だけが暗くなって文字が読めなくなる。
colorSchema: light
title: xrpeco (日本語)
info: 'XRP Ledger (testnet) 上の災害支援。英語版は slides.md。'
# twoslash は TypeScript の JS API (ts.sys) が要るが、このリポジトリは typescript 7 (ネイティブ) で持たない。
twoslash: false
transition: none
fonts:
  provider: none
# `vp run slides:pdf` の PDF。build:worker が dist に写す (コミットしない)。
download: /pitch-ja.pdf
# 発表者ビュー (/presenter) は持ち時間 (動画を含めて 3 分) を逆算で数える。
duration: 3min
timer: countdown
---

<div class="cover-grid">
  <div>
    <div class="brand"><img src="/img/icon.svg" alt="" /><h1>xrpeco</h1></div>
    <p class="tagline">誰も受け取らなかった支援金は、<br><em>元の支援団体に戻る。</em></p>
    <div class="rule"></div>
    <div class="chips"><span>安全に託し</span><span>台帳で確かめ</span><span>直接届ける</span></div>
    <p class="meta">XRP Ledger testnet · 模擬データのみ</p>
  </div>
  <figure class="shot">
    <img src="/img/relief-overview.jpg" alt="xrpeco の救援金の画面。4 つの手順と、預かり中・受け取り済み・返還済みの RLUSD が並ぶ" />
    <figcaption>testnet の救援金画面: 預かり中・受取済・返還済みの RLUSD。</figcaption>
  </figure>
</div>

<!--
(15 秒)
こんにちは。xrpeco です。
一文で言うと、誰も受け取らなかった支援金は、元の支援団体・基金に戻ります。
期限後の払い出しを止め、元の支援団体へしか戻せない仕組みを守っているのはアプリではなく、XRP Ledger そのものです。
今日お見せするものは、すべて testnet と模擬データです。
-->

---

<p class="kicker"><span class="seal">01</span>課題</p>

## 地震のあと、善意は送りやすく、<em>行方が見えない。</em>

<div class="body">
  <div class="grid">
    <div class="card l4">
      <div class="n">1</div>
      <div class="k">見えない</div>
      <div class="t">届いたのか?</div>
      寄付者は、誰に届いたかを見られない。
    </div>
    <div class="card l4">
      <div class="n">2</div>
      <div class="k">止まる</div>
      <div class="t">誰が持つのか?</div>
      連絡がつかない支援金が中間口座に滞る。
    </div>
    <div class="card l4">
      <div class="n">3</div>
      <div class="k">取り残す</div>
      <div class="t">誰に届かない?</div>
      高齢の人や圏外の人ほど受け取りにくい。
    </div>
  </div>
  <div class="callout l3">
    <b>「千羽鶴」問題:</b> 善意の贈り物が、かえって避難所の置き場所や処分の負担になることがある。
  </div>
</div>

<!--
(25 秒)
地震のあと、善意には 3 つの壁があります。
寄付者からは届いたか見えず、連絡がつかなければ中間の口座でお金が止まり、スマホを使いづらい高齢の方や圏外の方ほど取り残されます。
善意でも置き場所や処分に困る「千羽鶴問題」のように、気持ちが届くことと、本当に役に立つことは別です。
私たちはこの 3 つの壁を、1 つの公開台帳の上でつなぎ直します。
-->

---

<p class="kicker"><span class="seal">02</span>台帳が守る 3 つの約束</p>

## 預けた支援金は、<em>台帳そのものが</em>守る。

<div class="body">
  <div class="grid">
    <div class="card l1">
      <div class="k">安全に託し</div>
      <div class="t">期限まで預ける</div>
      運営口座ではなく、台帳のエスクローに入る。
      <div class="p">TokenEscrow · CancelAfter</div>
    </div>
    <div class="card l2">
      <div class="k">台帳で確かめ</div>
      <div class="t">支払いはすべて公開</div>
      ログイン不要で、公開台帳から誰でも確認。
      <div class="p">testnet.xrpl.org</div>
    </div>
    <div class="card l3">
      <div class="k">直接届ける</div>
      <div class="t">世帯の口座へ直接</div>
      運営手数料 0 円。救援の取引 1 件 0.001 XRP 未満。
      <div class="p">預入・返還 10 drops · 受取 525</div>
    </div>
  </div>
</div>

<!--
(20 秒)
なぜ銀行口座や普通のデータベースではなく、公開台帳なのか。約束は 3 つです。
安全に託し。預けた瞬間からお金は台帳のエスクローに入り、運営の口座には入りません。台帳が許す行き先は、世帯への支払いか元の支援団体への返還だけです。
台帳で確かめ。ログインなしで、誰でも testnet.xrpl.org の公開閲覧画面から 1 件ずつ追えます。
直接届ける。運営手数料 0 円、救援の取引 1 件 0.001 XRP 未満（預け入れ・返還 10 drops、受け取り 525 drops）で世帯の口座へ直接届きます。
-->

---

<p class="kicker"><span class="seal">03</span>ひとりの人</p>

## 佐藤さん、78 歳。<em>スマホは苦手。</em>

<div class="body">
  <div class="split" style="--left: 0.85fr; --right: 1.15fr">
    <div class="card l4">
      <div class="k">墨田区・単身</div>
      <div class="t">東京湾北部 M7.1 想定</div>
      <p>災害救助法の対象区で支援法施行令が適用。本人はスマホで申請できない。</p>
    </div>
    <div class="stack">
      <div class="card compact l2">
        <div class="t">1. パスキーのウォレット</div>
        <p>アプリ不要、顔か指紋で署名（控えの数字は初回のみ）。</p>
      </div>
      <div class="card compact l1">
        <div class="t">2. 資格のある代理人</div>
        <p><code>ECO_DAIRI</code> を持つ家族・ボランティアが本人口座へ受領。</p>
      </div>
      <div class="card compact l4">
        <div class="t">3. 期限後の返還</div>
        <p>期限後は払い出し停止。各支援団体・基金へ自分の分が戻る。</p>
      </div>
    </div>
  </div>
</div>

<!--
(25 秒)
ここからは、ひとりの物語でお話しします。
佐藤さんは 78 歳、墨田区で一人暮らし。東京湾北部で M7.1 の地震が起きた想定です。佐藤さんの区は災害救助法の対象で支援法の施行令が適用されますが、本人はスマホで申請できません。
「誰も取り残さない」とは、全員にスマホを強いることではありません。
使える人はアプリ不要のパスキーで。難しい佐藤さんは、資格証明 ECO_DAIRI を持つ家族やボランティアが代理で受け取り、お金は佐藤さん本人の口座へ入ります。
それでも期限までに誰も受け取れなければ、払い出しが止まり、各支援団体・基金へ自分の分が戻ります。
-->

---

<p class="kicker"><span class="seal">04</span>4 つの層</p>

## 4 つの層が、<em>1 世帯の給付</em>をつなぐ。

<div class="body">
  <div class="grid two layers">
    <div class="card l1">
      <div class="n">1</div>
      <div class="k">第 1 層 · Verified eligibility</div>
      <div class="t">受給資格の検証</div>
      <p>区の被害件数を法令の基準で判定。区が <code>ECO_RISAI_&lt;event&gt;</code> を発行。<b>台帳の強制:</b> 公開記録と同一口座の重複拒否。</p>
      <div class="p">CredentialCreate · tecDUPLICATE</div>
    </div>
    <div class="card l2">
      <div class="n">2</div>
      <div class="k">第 2 層 · Programmable disbursement</div>
      <div class="t">条件付き給付</div>
      <p>額は法令の式。AI が付ける区の被害の重さの段階は、国際支援基金の上乗せだけを上限付きで決める。<b>台帳の強制:</b> 代理受領は <code>ECO_DAIRI</code> 保有者のみ。</p>
      <div class="p">DepositAuth · DepositPreauth · EscrowFinish</div>
    </div>
    <div class="card l3">
      <div class="n">3</div>
      <div class="k">第 3 層 · Layered donor flows</div>
      <div class="t">多層の支援団体</div>
      <p>基金ごとに別の RLUSD エスクローと期限。再被災の上乗せも同じ仕組みで後から重なる。<b>台帳の強制:</b> 団体ごとの口座と期限を分離。</p>
      <div class="p">RLUSD TokenEscrow (XLS-85) 基金ごと</div>
    </div>
    <div class="card l4">
      <div class="n">4</div>
      <div class="k">第 4 層 · Expiry and reversion</div>
      <div class="t">期限と返還</div>
      <p><b>台帳の強制:</b> <code>CancelAfter</code> 後は支払いを拒み、誰でも元の団体へ返還可能。</p>
      <div class="p">CancelAfter · EscrowCancel</div>
    </div>
  </div>
</div>

<!--
(40 秒)
この物語を 4 つの層で支えています。どれが欠けても成り立ちません。
第 1 層、Verified eligibility（受給資格の検証）。区の被害件数を法令の基準に当てはめて、対象区かを決めます。基準は公開で、誰でも計算し直せます。区が災害の資格証明 ECO_RISAI_<event> を発行します。なお ECO_JUMIN は住民報告の集計だけで、支払いの条件ではありません。同じ口座・同じ災害の 2 枚目の資格証明は台帳が tecDUPLICATE で拒みます。
第 2 層、Programmable disbursement（条件付き給付）。金額は法令の式が決めます。AI は報告から区ごとに採点し、その被害の重さの段階が決めるのは国際支援基金の上乗せだけで、上限があります。答えは 1 回だけ記録し、その後の新しい給付のメモにハッシュを残すので、後から黙って差し替えることはできません。DepositAuth と DepositPreauth により、代理人の資格証明 ECO_DAIRI がなければ佐藤さんの口座に入れられません。
第 3 層、Layered donor flows（多層の支援団体）。国と都道府県の基金が 1 つの口座に混ぜず、自分の口座と期限で RLUSD を預けます。再被災の上乗せも同じ仕組みで後から重なります。そのため、団体ごとの預かり・支払い・返還を台帳から計算できます。
第 4 層、Expiry and reversion（期限と返還）。期限 CancelAfter を過ぎると台帳は支払いを拒み、誰でも EscrowCancel で元の支援団体・基金へ返せます。
-->

---

<p class="kicker"><span class="seal">05</span>お金の流れ</p>

## お金の矢印はすべて、<em>台帳の取引。</em>

<div class="body">
  <svg class="flow" viewBox="0 0 892 224" role="img" aria-label="お金の流れの 4 つの手順: 受給資格、支援団体・基金が RLUSD をエスクローに預ける、佐藤さんへの支払い、期限後に元の支援団体へ返還">
    <defs>
      <marker id="arr0" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path class="f0" d="M0 1L9 5L0 9z" /></marker>
      <marker id="arr2" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path class="f2" d="M0 1L9 5L0 9z" /></marker>
      <marker id="arr4" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path class="f4" d="M0 1L9 5L0 9z" /></marker>
    </defs>
    <text class="e-label f3" x="454" y="28" text-anchor="middle">EscrowCreate (RLUSD)</text>
    <text class="e-label f2" x="688" y="28" text-anchor="middle">EscrowFinish</text>
    <rect class="box s1" x="4" y="48" width="186" height="90" rx="8" />
    <text class="b-title f1" x="97" y="84" text-anchor="middle">① 受給資格</text>
    <text class="b-sub" x="97" y="112" text-anchor="middle">法令の対象 + 資格</text>
    <rect class="box s3" x="228" y="48" width="194" height="90" rx="8" />
    <text class="b-title f3" x="325" y="84" text-anchor="middle">② 支援団体・基金</text>
    <text class="b-sub" x="325" y="112" text-anchor="middle">国・都道府県の基金</text>
    <rect class="box box-hold s2" x="472" y="48" width="196" height="90" rx="8" />
    <text class="b-title f2" x="570" y="84" text-anchor="middle">台帳エスクロー</text>
    <text class="b-sub" x="570" y="112" text-anchor="middle">RLUSD · CancelAfter</text>
    <rect class="box s0" x="718" y="48" width="170" height="90" rx="8" />
    <text class="b-title" x="803" y="84" text-anchor="middle">佐藤さん</text>
    <text class="b-sub" x="803" y="112" text-anchor="middle">代理人が受領</text>
    <path class="edge s0" d="M190 93H224" marker-end="url(#arr0)" />
    <path class="edge s0" d="M422 93H468" marker-end="url(#arr0)" />
    <path class="edge s2" d="M668 93H714" marker-end="url(#arr2)" />
    <path class="edge s4" d="M570 138V184H325V142" marker-end="url(#arr4)" />
    <text class="e-label f4" x="447" y="212" text-anchor="middle">期限後: EscrowCancel → 元の支援団体・基金へ返還</text>
  </svg>

  <div class="grid four">
    <div class="card compact l1">
      <div class="k">CredentialCreate</div>
      受給資格と代理人を示す。
    </div>
    <div class="card compact l3">
      <div class="k">TokenEscrow</div>
      団体ごとの RLUSD を期限まで預ける。
    </div>
    <div class="card compact l2">
      <div class="k">DepositPreauth</div>
      資格保有者の受領だけを許可。
    </div>
    <div class="card compact l4">
      <div class="k">EscrowCancel</div>
      未受領の分を元の団体へ戻す。
    </div>
  </div>
</div>

<!--
(20 秒)
これがお金の流れです。
受給資格を CredentialCreate で発行したあと、国と都道府県の基金はそれぞれ RLUSD を TokenEscrow に預けます。期限は CancelAfter です。
期限前に代理人が DepositPreauth の条件のもとで EscrowFinish を送ると、佐藤さんに支払われます。期限後は EscrowCancel で元の支援団体・基金に戻ります。
お金の矢印はすべて台帳の取引です。
-->

---

<p class="kicker"><span class="seal">06</span>testnet の実画面</p>

## 拒否も返還も、<em>台帳そのもの</em>が実行する。

<div class="body">
  <figure class="shot">
    <img src="/img/refused-claim.jpg" alt="testnet.xrpl.org の EscrowFinish。tecNO_PERMISSION で失敗している" />
    <figcaption><span class="tag l2">Programmable disbursement</span> コードあり・資格なし → 台帳が <code>tecNO_PERMISSION</code> で拒否 (testnet.xrpl.org)。</figcaption>
  </figure>

  <figure class="shot">
    <img src="/img/paid-and-returned-rows.jpg" alt="/relief の支援団体ごとの表。世帯が受け取った RLUSD (EscrowFinish) と、期限で返還された RLUSD (EscrowCancel) が団体ごとに並ぶ" />
    <figcaption><span class="tag l3">Layered donor flows</span> <span class="tag l4">Expiry and reversion</span> 代理人の請求は世帯へ、未受領は期限で元の団体へ返還。</figcaption>
  </figure>

  <p class="meta">XRPL testnet · デモ動画撮影時の画面 (xrp.eco/relief) · testnet はルール額の一部を預入。</p>
</div>

<!--
(25 秒)
ここが一番見てほしい、testnet の実画面です。
上は、受け取りコードを持っていても資格証明の無い請求を、台帳自身が tecNO_PERMISSION で拒否した記録です。アプリの不具合や改ざんでは破れない壁で、記録が testnet.xrpl.org に残ります。
下では、代理人の請求だけが佐藤さんの口座に届き、受け取られなかった分は期限切れで元の支援団体・基金に戻っています。合計はすべて台帳から読み出しています。
デモの期限は 1〜3 分ですが、実運用では 7〜30 日です。testnet のエスクローはルール額の一部だけを預けています。
-->

---

<p class="kicker"><span class="seal">07</span>公開検証</p>

## 誰でも、<em>自分で確かめられる。</em>

<div class="body">
  <div class="split" style="--left: 0.94fr; --right: 1.06fr">
    <figure class="shot">
      <img src="/img/explorer-credential.jpg" alt="testnet.xrpl.org の CredentialCreate。墨田区京島の世帯への ECO_RISAI" />
      <figcaption><span class="tag l1">Verified eligibility</span> 墨田区京島の <code>CredentialCreate</code>。自治体の 3 鍵のうち 2 鍵で署名。</figcaption>
    </figure>
    <div class="stack">
      <div class="card compact l1">
        <div class="t">Verify ボタン</div>
        <p>公開ルールから再計算: <code>PASS</code> / <code>DIVERGED</code>。</p>
      </div>
      <div class="card compact l2">
        <div class="t">支払いの Memo</div>
        <p>根拠の条文・被害区分・再建方式・金額（円）。</p>
      </div>
      <div class="card compact l3">
        <div class="t">団体ごとの資金</div>
        <p>預け・支払・返還の RLUSD を台帳から計算。</p>
      </div>
      <div class="card compact l4">
        <div class="t">tools/audit.ts</div>
        <p>台帳ノードから導き直し、アプリの API の主張と照合。XRPL の鍵で署名。</p>
      </div>
    </div>
  </div>
</div>

<!--
(25 秒)
このスライドの台帳の記述は、公開の台帳ノードで確かめられます。
佐藤さんの地区（墨田区京島）の受給資格は、testnet.xrpl.org で読めるふつうの CredentialCreate で、自治体の 3 つの鍵のうち 2 つで署名されています。
Verify ボタンは公開のルールから全エスクローを再計算し、アプリの API が返す台帳の記録と 1 項目ずつ比べて、PASS か DIVERGED を出します。
支払いの Memo には根拠の条文（法令・条・号）、証明の区分、支払いの方式、金額が残り、支援団体ごとの預け・支払い・返還の額は台帳から毎回計算します。
tools/audit.ts は台帳ノードから導き直し、アプリの API の主張と照合して、照合の記録に XRPL の鍵で署名します。
-->

---

<p class="kicker"><span class="seal">08</span>発災の前後</p>

## 平時の備えから<em>圏外払いまで</em> 1 つの台帳で。

<div class="body">
  <div class="grid two">
    <div class="card l3">
      <div class="k">緊急支援・平時の備え・通知</div>
      <div class="t">発災の前と直後を支える</div>
      <ul>
        <li><b>緊急・備え募金:</b> 即時募金 + 震度 6 弱以上で解放の事前預入</li>
        <li><b>Web Push 通知:</b> 口座不要で気象庁の緊急警報・津波・震度 5 弱以上</li>
        <li><b>上乗せ &amp; 千羽鶴:</b> 寄付ごとの解放 + 使途確認済みに <code>ECO_SENBAZURU</code></li>
        <li><b>毎月のお知らせ:</b> 寄付一覧を開くだけ。署名は本人</li>
      </ul>
    </div>
    <div class="card l2">
      <div class="k">XRP Ledger の活用</div>
      <div class="t">同じ公開台帳で動く機能</div>
      <ul>
        <li><code>TicketCreate</code>: QR で圏外払い (XRP / RLUSD / MPT)、大口は <code>PaymentChannel</code></li>
        <li><code>DelegateSet</code>: 家族が代わりに支払える</li>
        <li><code>Payment</code>: <code>DestinationTag</code> で用途、全取引に <code>SourceTag</code> "ECO"</li>
        <li><code>Batch</code>: 一括の寄付・マッチング・商品券の精算は全件成功か全件取消、期限切れエスクローの返還・ボーナス判定・クローバックは 1 件ずつ独立 (基本手数料 2 つ分 + 中の分)</li>
      </ul>
    </div>
  </div>
</div>

<!--
(20 秒)
給付だけでは終わりません。平時の備えから発災後の圏外払いまで、同じ公開台帳でつながります（docs/transactions.md）。
平時に確保した Ticket があれば、電波が切れても QR で払えます。アプリの上限は 1 回 20 XRP・100 RLUSD・100,000 MPT で、大口は PaymentChannel を使い、店がチャネルの閉鎖前に請求する限り二重払いは起きません。DelegateSet で家族が代わりに払え、支払いに DestinationTag、全取引に SourceTag "ECO" を付けます。Batch は一括の寄付・マッチング・商品券の精算では全件成功か全件取り消し、期限切れエスクローの返還・ボーナス判定・クローバックでは 1 件ずつ独立です。
平時からは、震度 6 弱以上で解放される備え募金、アカウント不要の気象庁 Web Push 通知、スポンサーの上乗せ解放、使い道確認済みの箱への ECO_SENBAZURU、寄付一覧を開くだけの毎月のお知らせが支えます。
-->

---

<p class="kicker"><span class="seal">09</span>5 つの立場</p>

## 5 つの立場、変更はすべて<em>取引か署名</em>で残る。

<div class="body">
  <div class="grid five">
    <div class="card compact l1">
      <div class="t">寄付する人</div>
      <div class="role-items">
        <div class="role-item"><span>募金箱へ寄付</span><code>Payment</code></div>
        <div class="role-item"><span>災害前の預入</span><code>EscrowCreate</code></div>
        <div class="role-item"><span>届いたか確認</span><code>読むだけ</code></div>
      </div>
    </div>
    <div class="card compact l2">
      <div class="t">基金・自治体</div>
      <div class="role-items">
        <div class="role-item"><span>受給資格の発行</span><code>CredentialCreate</code></div>
        <div class="role-item"><span>層ごとに預入</span><code>EscrowCreate</code></div>
        <div class="role-item"><span>期限切れ返還</span><code>EscrowCancel</code></div>
      </div>
    </div>
    <div class="card compact l3">
      <div class="t">被災した人</div>
      <div class="role-items">
        <div class="role-item"><span>救援金の受取</span><code>EscrowFinish</code></div>
        <div class="role-item"><span>圏外で支払う</span><code>TicketCreate</code></div>
        <div class="role-item"><span>無事を伝える</span><code>署名文</code></div>
      </div>
    </div>
    <div class="card compact l4">
      <div class="t">家族・代理人</div>
      <div class="role-items">
        <div class="role-item"><span>代わりに受け取る</span><code>EscrowFinish + 資格</code></div>
        <div class="role-item"><span>代わりに支払う</span><code>DelegateSet</code></div>
        <div class="role-item"><span>代わりに無事を報告</span><code>署名付きメッセージ</code></div>
      </div>
    </div>
    <div class="card compact ln">
      <div class="t">主催者・加盟店</div>
      <div class="role-items">
        <div class="role-item"><span>募金箱と使途報告</span><code>Payment · DIDSet</code></div>
        <div class="role-item"><span>商品券を配る</span><code>MPToken · Credential</code></div>
        <div class="role-item"><span>期限後に回収</span><code>Clawback</code></div>
      </div>
    </div>
  </div>
</div>

<!--
(20 秒)
5 つの立場と、それぞれの主な操作です（docs/product.md）。
寄付する人は Payment で寄付、EscrowCreate で事前預け入れ、受領証は読むだけで確認できます。
基金と自治体は CredentialCreate で資格発行、EscrowCreate で層ごとの預け入れ、EscrowCancel で期限切れの返還を行います。
被災した人は EscrowFinish で受け取り、TicketCreate と Payment で圏外払い、署名付きメッセージで安否を伝えます。
家族や代理人はその 3 つを自分の鍵で代行し、世帯の鍵は一度も預かりません。
主催者と加盟店は Payment と DIDSet で募金箱と使い道の報告、MPToken と Credential で商品券の配布、Clawback で期限後の回収を行います。
-->

---

<p class="kicker"><span class="seal">10</span>正直な限界</p>

## 台帳が守る範囲と、<em>運用に残る信頼。</em>

<div class="body">
  <div class="grid">
    <div class="card l1">
      <div class="t">台帳が守る範囲</div>
      <ul>
        <li>期限と各支援団体・基金への返還</li>
        <li>資格証明つきの代理受領 (<code>tecNO_PERMISSION</code>)</li>
        <li>同一口座・同一災害の資格は 1 つ (<code>tecDUPLICATE</code>)</li>
      </ul>
    </div>
    <div class="card l2">
      <div class="t">アプリ側の責務</div>
      <ul>
        <li>同じ住民 ID に開いた給付は 1 つ（別口座の重複防止）</li>
        <li>署名前に受給資格を確認</li>
        <li>鍵を平文で保存せず、サーバーにも送らない</li>
        <li>圏外 Ticket 上限: 20 XRP / 100 RLUSD / 10 万 MPT</li>
      </ul>
    </div>
    <div class="card l4">
      <div class="t">運用と testnet の限界</div>
      <ul>
        <li><b>実世界の事実:</b> 被害集計と罹災証明（デモは合成データ）への信頼</li>
        <li><b>鍵の集中:</b> 発行者 2-of-3 の鍵・基金・代理人・世帯の全口座が 1 つのデモシード由来</li>
        <li><b>本番・法務:</b> mainnet は <code>AllowTrustLineLocking</code> 無効・法務未確認 → <b>testnet のみ</b></li>
      </ul>
    </div>
  </div>
</div>

<!--
(30 秒)
台帳で検証できる範囲と、運用や信頼の限界が残る範囲を分けて示します（docs/security.md）。
期限、元の支援団体・基金への返還先、資格証明つきの代理支払い（tecNO_PERMISSION）、同一口座・同一災害の重複防止（tecDUPLICATE）は台帳が強制します。
アプリ側は、同じ住民 ID に開いた給付を 1 つに限り、支援団体が署名する前に資格を確かめ、ウォレットの鍵を平文で保存せずサーバーにも送らず、圏外 Ticket 払いの上限（20 XRP / 100 RLUSD / 100,000 MPT）を守ります。
一方で、「本当に実在し被災したか」という実世界の事実は台帳だけでは検証できず、区の被害集計と自治体の罹災証明（デモは合成データ）への信頼が残ります。発行者の 2-of-3 の 3 鍵も世帯の口座も、デモの全口座が 1 つのデモシード由来でサーバーにあること、mainnet の RLUSD 発行者による AllowTrustLineLocking が無効であること、資金決済法・税務の確認が未了であることから、いまは testnet のみで動かしています。
-->

---

<p class="kicker"><span class="seal">11</span>次の一歩</p>

## いまは<em>お金</em>を守る。次は<em>ルール</em>を台帳へ。

<div class="body">
  <div class="grid">
    <div class="card l1">
      <div class="n">1</div>
      <div class="t">ルールを台帳へ</div>
      <ul>
        <li>口座をまたぐ 1 世帯 1 回と法令の式を台帳へ</li>
        <li>期限切れの自動返還（いまは誰でも送信可・毎分 cron）</li>
        <li>Xahau Hooks / Smart Escrows (XLS-100 草案・RLUSD 分割が先)</li>
      </ul>
    </div>
    <div class="card l2">
      <div class="n">2</div>
      <div class="t">単一サーバーをなくす</div>
      <ul>
        <li>被害認定を独立した複数台の合意で決定</li>
        <li>複数台から配信し災害時も止めない</li>
        <li>候補: Evernode</li>
      </ul>
    </div>
    <div class="card l4">
      <div class="n">3</div>
      <div class="t">確かめられる信頼</div>
      <ul>
        <li>TLA+ モデル 3 本 (<code>docs/charts/</code>) の検査範囲を拡大</li>
        <li>ブラウザで誰でも台帳照合を再実行</li>
        <li>自治体・NPO と testnet 防災訓練を完走</li>
      </ul>
    </div>
  </div>
</div>

<!--
(25 秒)
この先の計画です。
いまは台帳がお金を守っています。期限、返還先、誰が受け取れるか。
次はルールそのものを台帳へ移します。口座をまたぐ 1 世帯 1 回の制限、法令の式、期限切れの自動返還を、Xahau Hooks か XRPL Smart Escrows（XLS-100 草案）に載せる設計です。いまは返還の取引を誰でも送れ、期限の 1 分後に cron が送っています。RLUSD は XRPL にあるため、チェーンを分ける判断が先になります。
その次は Evernode などで単一のサーバーをなくし、複数の独立したサーバーが被害の認定に合意し、災害時も止めずに配信します。
並行して docs/charts/ の TLA+ モデル 3 本で期限・返還先の検査範囲を広げ、ブラウザでの台帳照合、自治体や NPO との testnet 防災訓練を進めます。
-->

---

<p class="kicker"><span class="seal">12</span>実測とコードの数字</p>

## 実測とコードで確認できる<em>数字だけ。</em>

<div class="body">
  <div class="grid four">
    <div class="card l3">
      <div class="stat">10–525</div>
      <b>drops 手数料</b>
      預入・返還は 10、受取は 525 (testnet.xrpl.org)。
    </div>
    <div class="card l2">
      <div class="stat">20 <small>XRP</small></div>
      <b>圏外 Ticket 上限</b>
      アプリの決まり (100 RLUSD / 10 万 MPT)。1 回 1 枚。
    </div>
    <div class="card l4">
      <div class="stat">1〜3 <small>分</small></div>
      <b>デモの期限</b>
      国際 60 秒 · 都道府県 120 秒 · 国 180 秒。
    </div>
    <div class="card l1">
      <div class="stat">vp test</div>
      <b>自動テスト</b>
      手元で実行し全件通過を確認可能。
    </div>
  </div>
  <div class="callout l3">
    <b>XRPL testnet のみ。</b> 模擬データであり、mainnet には触れていない。
  </div>
</div>

<!--
(10 秒)
実測とコードで確認できる数字だけです。
手数料は預け入れと返還が 10 drops、受け取りが 525 drops。圏外 Ticket 払いは台帳ではなくアプリの上限で 20 XRP（RLUSD 100・MPT 100,000）まで、1 回に Ticket 1 枚です。デモの期限は国際 60 秒、都道府県の基金 120 秒、国 180 秒。自動テストは vp test で手元から確認できます。すべて XRPL testnet のみです。
-->

---

<p class="kicker"><span class="seal">13</span>入口</p>

## 今すぐスマホで<em>確かめる。</em>

<div class="closing-grid">
  <div class="stack">
    <div class="link-row l4"><b>スマホ</b><span>https://xrp.eco/join</span></div>
    <div class="link-row l2"><b>公開デモ</b><span>https://xrp.eco/relief</span></div>
    <div class="link-row l1"><b>手元で動かす</b><span>docker compose up</span></div>
    <p class="meta">デモ動画: リポジトリの docs/media/demo.ja.mp4、4 分 54 秒</p>
    <div class="chips"><span>安全に託し</span><span>台帳で確かめ</span><span>直接届ける</span></div>
    <p class="meta">チーム: <b>xrpeco</b> · XRPL testnet · 模擬データのみ</p>
  </div>
  <div class="qr">
    <img src="/img/join-qr.svg" alt="https://xrp.eco/join の QR コード" />
    <span>xrp.eco/join</span>
  </div>
</div>

<!--
(15 秒)
誰も受け取らなかった支援金は元の支援団体に戻ります。その動きを、今お手元のスマホで確かめてみてください。
QR からパスキーのウォレット、テスト XRP、自分の寄付の追跡まで通せます。デモのエスクローが期限切れになったら、自分のウォレットから返還もできます。
/relief の公開デモ（testnet）でも試せますし、docker compose up の 1 行で手元でも動きます。
ありがとうございました。安全に託し、台帳で確かめ、直接届ける。
-->
