# 本番移行と機能拡張の設計

xrpeco を testnet のデモから実運用のアプリへ移すための設計を、11 の領域に分けてまとめる。プライバシー、緊急支援募金の拡張、代理人の受け取り、`/relief` の本番化、管理画面、商品券 (MPT) の発行口座のマルチシグ、ログインのパスキーとウォレット、外のウォレットからの掲示板の投稿、D1 への依存を減らすこと、サーバーが署名する口座の排他と台帳に書くオリジン、cron と Durable Object の費用である。

各章の見出しに、コードでどこまで動いているか (一部実装、未実装、検討中、今は変えない) を書く。動いている部分の仕様は [architecture.md](architecture.md) と [transactions.md](transactions.md) にある。どの設計も、台帳 (XRPL) を正とする原則は変えない。

---

## 1. プライバシーの強化（未実装）

### 本番の前に要るもの

| リスク                     | 今                                                                                                                                                                                                                                                                                                              | 本番での対策                                                                                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `govHash` の辞書攻撃       | 新しい給付のメモは鍵付きの `person` (サーバーの秘密と鍵なしの住民ハッシュの SHA-256、先頭 32 桁、`residentRefs`) を持つ。秘密を持たない人は住民 ID を当てて確かめられない。以前の給付のメモは鍵なしの `govHash` (`SHA-256(eventCode + ":" + residentId)` の先頭 16 桁) のままで、二重給付の検知は両方を照合する | 鍵を自治体が災害ごとに管理する秘密鍵 `K_event` にし、`HMAC-SHA256(K_event, residentId)` とする。台帳上の重複検知を保ちつつ、鍵をアプリの運営から切り離す |
| 世帯アドレスと氏名の紐付け | 模擬の世帯名を画面に出す                                                                                                                                                                                                                                                                                        | 本番の画面と API は住民の氏名と住所を持たない。世帯は自分の端末だけでアドレスを管理し、台帳では `ECO_RISAI_<event>` の有無とハッシュだけを見る           |
| 安否・掲示板の位置特定     | 掲示板は任意で位置を小数第 2 位（約 1 km）に丸めて付けられる。`/anpi` は位置を保存しない                                                                                                                                                                                                                        | 避難所や自宅の周りで人を特定させないため、公開の掲示板では市区町村単位か 500 m の格子を既定にする                                                        |

---

## 2. 緊急支援募金の拡張（被災した個人への直接の緊急支援、未実装）

### 今の 2 つの形と足りないもの

今のコードには 2 種類の募金箱がある (`db/schema.ts`、`pages/new.tsx`)。

1. `RELIEF` (即時支援の募金箱): 寄付は支援団体や拠点の口座にすぐ届く。`/give` の `DestinationTag` で用途 (一般、義援金、支援金) を指定できる。
2. `SONAE` (備え募金箱): 平時に寄付者が自分の名義で `EscrowCreate` し、対象の都道府県で震度 6 弱以上の地震があったときだけ解放する。

足りないのは、発災の直後に個人の寄付者が被災した世帯へ少額を直接届け、受け取られなかった分を期限で戻す経路である。自治体と大きな基金向けの `/relief` と、団体向けの `RELIEF` 箱の間にあたる。

### 設計: 2 段階の緊急個人支援プール (`DIRECT_EMERGENCY`)

既にある `XLS-70` の資格と `XLS-85` のエスクローを組み合わせ、2 段階にする (水害への当てはめと気象庁のレベル 5 との連携は [emergency.md](emergency.md#4-水害の詳細設計政府一次情報準拠2-段階給付))。この章のコードは無い。

```text
[個人の寄付者] --(Payment / EscrowCreate)--> [緊急個人支援プールの口座 (2-of-3 マルチシグ)]
                                                   |
       +-------------------------------------------+-------------------------------------------+
       | Phase 1: 発災から 72 時間（すぐ届く少額） | Phase 2: 被害の確定後（本給付）            |
       v                                           v
 [定額の RLUSD の EscrowCreate]              [法令の表で計算する EscrowCreate]
  - 対象: ECO_JUMIN (対象の市区町村) + 震度6弱以上  - 対象: ECO_RISAI_<event> (自治体が承認)
  - 1 世帯の上限: 例 50〜100 RLUSD             - 1 世帯の上限: 救助法・支援法の表で計算
  - CancelAfter: 7 日                          - CancelAfter: 30 日
  - 期限後: EscrowCancel でプールへ戻すか、    - 期限後: EscrowCancel で元の基金か寄付者へ戻す
            団体の RELIEF 箱へ回す
```

### 決まり

1. 二重の受け取りと、口座を大量に作る不正を防ぐ。
   - Phase 1 は、平時に受け取った自治体の居住の資格 (`ECO_JUMIN`) を持つ人だけを対象にする。発災のあとに口座を大量に作っても請求できない。
   - Phase 2 は、災害ごとの `ECO_RISAI_<event>` (台帳が 2 通目を `tecDUPLICATE` で断る) と、鍵付きの `HMAC-SHA256` の住民コミットメントで、1 世帯 1 回にする。
2. 受け取られなかったお金を短い期限で戻す。
   - Phase 1 の未請求のエスクローは 7 日で期限を迎え、`EscrowCancel` でプールへ戻る。戻ったお金は Phase 2 の原資にするか、前もって公開したルールで決めた現地の `RELIEF` 箱へ `Payment` で回す (`Memo` に元の災害を書く)。
3. 会計と法務の境界を分ける。
   - 個人の寄付者が義援金としてプールに出すお金と、団体の活動費 (支援金) を別の口座に置き、台帳ですべての入出金を確かめられるようにする。

---

## 3. 代理人ロジックの堅牢化設計（未実装）

### 本番の前に要るもの

- 1 対 1 の指定と、許可の取り消し: 家族か支援員の 1 口座だけを `DepositPreauth.Authorize` で許可する形と、`DepositPreauth.Unauthorize` と `UnauthorizeCredentials` で許可をすぐ取り消す形の、取引を組み立てる処理を足す。今は無い。
- 代理人の数の上限と準備金: 今の `MAX_PROXIES = 3` は、testnet の発行口座の準備金を節約するための上限である。代理人を足すときに、期限の切れた資格を `CredentialDelete` で消して枠を空ける (`setUpProxyClaims`)。本番の自治体で代理人が 1,000 人なら、資格 1 件 0.2 XRP の所有者準備金で 200 XRP を見込み、期限の切れた資格 (`readExpiredProxies()`) を日次の cron で消す。
- 受け取ったあとのお金の使い方: `EscrowFinish` の RLUSD は世帯の口座に入り、代理人の口座には入らない (行き先は台帳のエスクローの `Destination`)。スマホを持たない人が店で使う手段として、今あるのは `/proxy` の 2 つである。
  - 家族の委任 (`DelegateSet`): 本人が一度許可すると、家族が自分の鍵で本人の口座から払える (XRP、RLUSD、商品券 (MPT))。本人のウォレットは要る。
  - 紙の商品券: 家族や支援者が自分の XRP を、決めた 1 店だけが 1 回受け取れるエスクローにし、その QR を印刷して渡す。
  - 給付の RLUSD をそのまま紙の商品券にする経路と、窓口で給付を引き換える仕組みは無い (未実装)。商品券 (MPT) は `/vouchers` でウォレットからウォレットへ渡すもので、紙は使わない。

---

## 4. デモ専用 `/relief` から本番アプリへの昇格設計

この章は目指す形で、`/relief/apply` も下の 3 つの表もまだ無い (未実装)。

### 今のデモの制約

- 3 つの支援団体・基金 (国、都道府県の基金、国際) と世帯の一覧は `src/demo/scenario.ts` に書いてある。
- サーバーは 1 つの秘密 (`RELIEF_DEMO_SEED`) から全口座の鍵を導き、それで署名する。
- 世帯と被害区分は模擬のデータである。

### 目指す形（デモと本番で同じ `/relief` を使う）

デモと本番を別のアプリにはしない。災害ごとに `mode: 'demo' | 'production'` を持たせ、同じ `/relief` の画面、検証 (`src/relief/verify.ts`)、監査の CLI (`tools/audit.ts`) を使う。

#### 1) 支援団体・基金の登録 (`/relief/apply`)

1. 申請と身元の確認: 支援団体・基金は自分の XRPL 口座 (マルチシグかハードウェアウォレットを勧める) で申請し、`/.well-known/xrp-ledger.toml` と `DIDSet` で双方向の確認を済ませる。
2. 給付のルールを登録し、ハッシュを公開する: 対象の災害、対象の被害区分、給付の方式 (救助法・支援法の区分、`law.ts`)、予算の上限、`CancelAfter` の日数、通貨 (RLUSD か XRP) を正規化した JSON で登録し、承認のときに SHA-256 のハッシュを決めて公開する。
3. 自分で署名してエスクローを作る: 本番ではサーバーは基金の鍵を持たない。基金の担当者は、管理画面がまとめて作った未署名の `EscrowCreate` (8 件までの `Batch` か 1 件ずつ) を、自分のウォレットかマルチシグで署名して送る。

#### 2) D1 の最小のスキーマ（台帳を正とし、D1 は審査・設定・索引だけ）

| テーブル            | 役割                         | 主なカラム                                                                                                                                     |
| ------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `relief_event`      | 災害の定義                   | `id`, `event_code` (`ECO_RISAI_<event>`), `mode` (`demo` \| `production`), `issuer_account`, `law_hash`, `status`                              |
| `relief_fund`       | 登録を申請した支援団体・基金 | `id`, `event_id`, `org_name`, `account`, `domain`, `rule_json`, `rule_hash`, `budget_micro`, `term_days`, `approval_status`                    |
| `relief_enrollment` | 世帯の登録（個人情報なし）   | `id`, `event_id`, `zone_id`, `household_account`, `gov_hmac`, `household_size`, `priority_flag`, `proxy_mode` (`none` \| `account` \| `dairi`) |

#### 3) 鍵と署名の分け方

| 操作                                 | 今のデモ                                                                                                                                                                                                          | 本番                                                                       |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 受給資格の発行（`CredentialCreate`） | 2-of-3 マルチシグ。testnet の発行口座に適用済みで、マスターキーは無効。3 つの署名者の鍵は 1 つのデモ用シードから導く。2 人目の署名は、別の職員が承認したときにサーバーが付ける (別の端末で作った署名も受け付ける) | 自治体の 2-of-3 マルチシグ (職員がそれぞれの端末か HSM で署名する)         |
| 給付を預ける（`EscrowCreate`）       | サーバーが基金の口座の鍵で署名する                                                                                                                                                                                | 支援団体・基金が自分のウォレットかマルチシグで署名する                     |
| 受け取り（`EscrowFinish`）           | サーバーが模擬の世帯と代理人の鍵で署名する                                                                                                                                                                        | 世帯か認定された代理人が、自分のパスキーの端末で署名する (圏外は `Ticket`) |
| 期限後の返還（`EscrowCancel`）       | 返還係の cron (2 件以上は `Batch`)。誰でも送れる                                                                                                                                                                  | 誰でも送れる。返還係は手数料を払うだけで、お金を動かす権限は持たない       |
| 照合と監査                           | 公開台帳を読む `Verify` と `tools/audit.ts`                                                                                                                                                                       | 同じ `Verify` と `tools/audit.ts` を、本番の基金と自治体にそのまま使う     |

#### 4) 計算のルールを段階的に分散する

- Phase 1 (今の延長): 給付額は法令の表 ([architecture.md](architecture.md#給付の法令ルール)) で計算し、区分、方式、金額を `EscrowCreate` の Memo に書く。
- Phase 2 (一次データとの連携): 気象庁の防災情報 XML と衛星 SAR の解析 API の署名付きの応答を、そのまま証拠としてハッシュを取って残す。
- Phase 3 (1 台のサーバーに頼らない): 複数の独立したノード (候補: Evernode) の合意の署名で給付額の入力を決め、給付のルールそのものを台帳で動かす (候補: XRPL の Smart Escrows XLS-100 か Xahau の Hooks。RLUSD がどのチェーンにあるかとの整合を先に決める)。

---

## 5. 管理画面 (Cloudflare Access、未実装)

### 目的

- 運営の画面 (`/admin`) を、アプリのログインとは別の門で守る。門は Cloudflare Access (Zero Trust) にし、通す相手を GitHub Organization `xrpeco` のチームで決める。Access の GitHub のルールは Organization とチームしか判定しない (リポジトリの権限では判定できない)。

### 現状

- 役割は `user`・`staff`・`admin`。`staff` の付け外しは `admin` が `/admin` で行い、変更は `role_change` に残る ([maintenance.md](maintenance.md#救援の職員を決める))。`admin` の付け外しは D1 に SQL を流す。`/admin` を守るのはアプリのログイン (Better Auth の `admin` の役割) だけで、別の門はまだ無い。
- Alchemy のスタック `xrpeco-infra` (`alchemy.run.ts`) は Void が作らない資源 (AI Gateway、TURN、Turnstile、スライド) と秘密を持つ。アプリの Worker は Void が作る。

### 手順 1: Access を Alchemy で作る

`alchemy.run.ts` に足す。Worker は Void が作るので、Alchemy の Worker の `access` 設定は使えない。パスを指定した `self_hosted` のアプリケーションで守る。

1. Organization `xrpeco` にチーム `xrpeco-admins` を作り、管理画面に入る人だけを入れる。GitHub に OAuth App を作り、callback を `https://<チーム名>.cloudflareaccess.com/cdn-cgi/access/callback` にする。`xrpeco` が OAuth App のアクセスを制限しているなら、この App を許可する。
2. `Cloudflare.Access.IdentityProvider` (`type: 'github'`)。client secret は `Config.Redacted('GITHUB_CLIENT_SECRET')` で渡し、コードに書かない。
3. `Cloudflare.Access.Policy`: `include: [{ githubOrganization: { identityProviderId, name: 'xrpeco', team: 'xrpeco-admins' } }]`、`decision: 'allow'`。
4. `Cloudflare.Access.Application`: `type: 'self_hosted'`、`domain: 'xrp.eco/admin'`、`destinations` に `xrp.eco/api/admin` と `xrp.eco/api/staff-roles` (`/admin` が呼ぶ API、`routes/api/staff-roles.ts`) を足す。`allowedIdps` は GitHub だけ、`autoRedirectToIdentity: true`。配信するホストは `xrp.eco` だけ ([maintenance.md](maintenance.md#ホスト名))。
5. アプリの `aud` を `secrets` の出力に `ACCESS_AUD` として足し、`vp run secrets:sync` で Worker に渡す。チームのドメイン (`ACCESS_TEAM_DOMAIN`) は秘密ではないので `env.ts` の設定にする。

### 手順 2: Worker で JWT を確かめる

Access は守ったホスト名とパスにしか効かない。版ごとのプレビュー URL などを通る抜け道を塞ぐため、Worker でも必ず確かめる。

- `/admin*`・`/api/admin/*`・`/api/staff-roles` の前にミドルウェアを置き、`Cf-Access-Jwt-Assertion` を `jose` の `createRemoteJWKSet(<ACCESS_TEAM_DOMAIN>/cdn-cgi/access/certs)` と `jwtVerify` で確かめる。`issuer` はチームのドメイン、`audience` は `ACCESS_AUD`。
- `ACCESS_AUD` か `ACCESS_TEAM_DOMAIN` が無いとき、ヘッダが無いとき、検証に失敗したときは 404 を返す (閉じて失敗する)。
- `jose` は今は間接依存なので、直接の依存に足す。
- テスト: 正しいトークン、`aud` 違い、期限切れ、ヘッダ無し、設定無しの 5 通り。`/api/staff-roles` もヘッダ無しで 404 になることを確かめる。署名は手元で作った鍵と JWKS で再現する。

### 手順 3: 画面 (読み取りから)

1. 読み取りを足す: 今の `/admin` は職員の一覧と役割の変更の記録を出す。足すのは、2 人目の承認待ち、掲示板の報告、cron と keeper の状態と残高、Worker にある秘密の名前 (値は出さない)。
2. 書き込み: `staff` の付け外しと D1 への記録は実装済み (`routes/api/staff-roles.ts`、`role_change`)。Access を入れたら、Better Auth の `admin` のセッションに加えて Access の JWT も要ることにする。
3. サーバーの鍵で署名する操作は管理画面に置かない。今の `/relief` と CLI に残す。

### 順番

- 手順 2 は手順 1 と一緒に入れる。`/admin` は先にアプリのログインだけで作ってあるので、Access はその手前に足す門になる。

---

## 6. MPT 商品券の発行口座のマルチシグ（未実装）

商品券の今の発行 (flags、額面、払い戻しの `Batch`、期限後の凍結と回収、箱とのつながり) と testnet での確認は [tx/tokens.md](tx/tokens.md#商品券-mpt)、発行口座を募金箱と分ける理由は [architecture.md](architecture.md#商品券と罹災証明) にある。残るのは、発行口座の鍵が主催者の別のウォレット 1 つであることだ。失うと払い戻し・回収・凍結がすべて止まる。中期 #14 の主催者のマルチシグと一緒に作る。

### 発行口座を 2-of-3 にする

- 発行口座の master key を無効にし、署名者の一覧 (`SignerListSet`) に主催者の署名用の鍵と職員 2 人のウォレットを入れる (2-of-3)。そうすると発行口座の取引はすべて 2 人の署名が要る。受け手の許可 (`MPTokenAuthorize`)、`ECO_UKETORI` の発行 (`CredentialCreate`)、券の配布 (`Payment`) も同じなので、日常の分は `DelegateSet` で職員 1 人に任せるか、2 人で回す。`Payment` を任せると、職員 1 人で発行口座の XRP (原資) も送れてしまう (XLS-75 に額や資産を絞る細かい許可は無い)。
- master key を無効にする前に、発行口座の regular key を外す (`SetRegularKey` を `RegularKey` なしで送る)。regular key は master key を無効にしても 1 つで何でも署名でき、凍結も回収もできてしまう。設定のあと、`account_info` の口座に `RegularKey` が無いこと、`lsfDisableMaster` が立っていることを確かめる。
- 同じときに、発行口座がすでに出している委任 (`Delegate`) を `account_objects` で確かめ、残すもの以外は `DelegateSet` で外す。外さないと、委任を受けた職員 1 人で、その取引を送れたままになる。
- 主催者の署名者は、自分の鍵で署名できる口座にする。署名者の口座は master key (無効でなければ) か regular key でしか署名できず、マルチシグの中にマルチシグは入れられない ([SignerList](https://xrpl.org/docs/references/protocol/ledger-data/ledger-entry-types/signerlist))。中期 #14 で募金箱の口座を master key なしのマルチシグにすると、箱は発行口座の署名に加われず、職員の鍵を 1 つ失うだけで 2 人に届かなくなる。そのため箱の口座ではなく、主催者が別に持つ鍵 (ハードウェアウォレットなど) を入れる。
- 守るもの: 鍵を 1 つ失っても止まらず、1 人では凍結も回収もできない。守るのは台帳である。
- 作るときに testnet で確かめること: 職員 1 人の署名では凍結も回収も通らないこと。発行口座に `RegularKey` が無いこと。主催者の鍵と職員 1 人の 2 署名で通ること。仕様の上では、`MPTokenAuthorize` は委任できる (XLS-75 が委任を禁じるのは `AccountSet`、`SetRegularKey`、`SignerListSet`、`DelegateSet`、`AccountDelete` と、`Batch` そのもの)。`BatchSigners` の 1 件はマルチシグの `Signers` を持てる (XLS-56)。

### 使わない flags と機能

- `tfMPTCanTrade`: 券の二次市場を作らない。DEX で MPT を扱う amendment は、testnet でも mainnet でも有効でない。
- `tfMPTCanEscrow`: 券を預ける用途が無い。
- `DomainID` (資格で自動的に保有を許す): SingleAssetVault が testnet でも mainnet でも有効でない。有効になれば、受け手ごとの許可 (`allowHolderTx`) をこれに置き換えられる。
- `TransferFee`: 0 のまま。

### 先行例と法令

mainnet の先行例 (`ledger_entry` の `mpt_issuance` で flags を確認):

| 発行                               | flags                                        | 読み取れること                                                                     |
| ---------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------- |
| CERTCRYPT `CERT` (前払いの利用枠)  | 36 = `tfMPTRequireAuth` + `tfMPTCanTransfer` | 許可した口座どうしだけで動く前払いの券。発行口座は署名者の一覧 (SignerList) を持つ |
| Aviva Investors `AUS` (MMF の持分) | 68 = `tfMPTRequireAuth` + `tfMPTCanClawback` | 保有者の許可は 2 段階 (受け手の準備、発行者の許可)。保有者どうしの移転は無い       |

許可制 + 移転可 + マルチシグの発行口座の組み合わせは、前払いの券で既に使われている。`DomainID` で資格から保有を許す MPT の仕様 (XLS-90) は、まだ draft。

資金決済法 (e-Gov の条文で確認。当てはめは法務の確認が要る):

- 発行の日から 6 か月以内に限り使える前払式支払手段は、前払式支払手段の章の適用の外 (法第 4 条第 2 号、施行令第 4 条第 2 項)。発行の画面は期限の既定を 6 か月後にする (`src/ui/organizer/OrganizerIssue.tsx`)。「発行の日」を券を配った日と読むか発行口座が発行した日と読むかは、確認が要る。
- 国または地方公共団体が発行するものも適用の外 (法第 4 条第 3 号)。自治体が発行口座を持つ形が、法令の上ではいちばん軽い。
- それ以外で、基準日の未使用残高が基準額を超えると、その 2 分の 1 以上を供託する (法第 14 条)。
- 保有者への払い戻しは原則としてできない (法第 20 条第 5 項)。払い戻しの `Batch` は加盟店への精算で、受け手への払い戻しは作らない。期限後の回収も、受け手へ払い戻さない。

---

## 7. ログインのパスキーとウォレット（検討中）

### 今の形

- 主催者と職員は Better Auth のパスキーでログインする。寄付者・住民・加盟店はアカウントなしでウォレットを作る。
- ウォレットの鍵は、ウォレット用の別のパスキーの PRF から端末で導く ([security.md](security.md#ウォレットの鍵-端末のパスキー))。主催者はパスキーを 2 つ持ち、生体認証を 2 回通す。

分けている理由は文書に無い。コードから読める理由は次の 3 つ。

- ウォレットはアカウントなしで作れる必要がある。
- アカウントの画面でログインのパスキーを消しても、退会しても、ウォレット (箱の受け取り口座を含む) の鍵は残る。
- サーバーは、メールアドレスと台帳のアドレスの対応を知らない。

### 先行例

- パスワード管理 (1Password、Bitwarden) は、ログインのパスキーの PRF で保管庫の鍵を包む。1 つのパスキーで、ログインと鍵を開ける操作が済む。
- PRF から鍵を直接導く方式では、パスキーと鍵が 1 対 1 に固定される。パスキーを足すことも替えることもできず、消せば控えなしには戻らない。

### 案: ログインのパスキーの登録でウォレットも作る

- `@better-auth/passkey` 1.7.29 の `registerPasskey` と `signIn.passkey` は、呼び出し側の `extensions` を `navigator.credentials` まで渡し、`returnWebAuthnResponse` を付けると `clientExtensionResults` を返す。サーバーへ送る本体からは `clientExtensionResults` を外している (`dist/client.mjs`)。PRF の出力はサーバーに届かない。
- PRF の入力は、ブラウザ側の `extensions` で渡す。サーバーが返す登録の設定に入れると、JSON にする途中でバイト列が壊れる。`@simplewebauthn/browser` 13.3.0 の型には `prf` が無いので、型を補う。
- 登録のときに `prf: { eval: { first: 'xrp-dev/prf/v1' } }` を渡す。返った PRF からは鍵を直接導かず、ランダムな鍵を作って PRF で包む。今の `sealed` (`src/xrpl/wallet.ts`) は `credentialId` と包んだ鍵を 1 組しか持たないので、パスキーごとに包んだ鍵を並べて持つ形に広げる。そうすればログインのパスキーを足したり替えたりしても、ウォレットは変わらない。1 回の生体認証で、ログインの資格とウォレットがそろう。
- アカウントなしでウォレットを作る今の経路は残す。
- ウォレットを包んでいる最後のログインのパスキーを消す前と退会の前に、控えを確かめる画面を挟む。

まだ確かめていないこと:

- Safari と iOS が登録の時点で PRF の結果を返すか。返さないときは、登録の直後に 1 回認証して PRF を得る。
- 別の端末: 包んだ鍵は端末の `localStorage` (`eco:wallet`) にしか無いので、パスキーが同期されても別の端末では開けない。開けるようにするには包んだ鍵の置き場所を決める必要がある。サーバーに置けば、サーバーがアカウントとアドレスの対応を知る (上の 3 つ目の理由と食い違う)。

---

## 8. 外のウォレットからの掲示板の投稿（未実装）

今の掲示板 (署名の検査、印、狭い画面の並び、続きのボタン、口座の確認) は [architecture.md](architecture.md#掲示板と写真) にある。

Xaman などの外のウォレットからの投稿を受ける。受ける封筒の形と検査は [tx/pseudo.md](tx/pseudo.md#xrpeco-の使い方) にある。所有者の Xaman の API キーを待っている。

投稿は台帳に載せない。理由は [tx/pseudo.md](tx/pseudo.md#xrpeco-の使い方) にある。

---

## 9. D1 への依存を減らす（一部実装）

D1 には、台帳から作り直せる索引、台帳に置けない個人の書き込み、同時の要求を止める鍵、台帳に移せる事実が混ざっている。移せる事実だけを台帳と IPFS に移し、残すものはサーバーを信じずに確かめられる形にする。道具は、既に入っている `xrp-dev` (0.1.0-beta.0) を使う。下の表の行き先に「今この形で動く」とあるものは移してある。

### `xrp-dev` で使えるもの

| 機能                                                                            | 今                                                                         | 足す使い方                                                                                                                                                                              |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `xrp-dev/client` (`PUBLIC_RPC_URLS` は mainnet と testnet でブラウザから読める) | サーバーと画面の台帳の読み取り                                             | 箱のページと判子で、D1 の索引の代わりに画面が台帳を直接読む範囲を広げる ([architecture.md](architecture.md#索引とブラウザの突き合わせ) と同じ読み方)                                    |
| `xrp-dev/auth` (`verifyMessage`、`createChallenge`)                             | 投稿 (掲示板の一覧を含む) と安否の署名の検査、ログイン、使い道の報告の署名 | 足さない。判子の固定は署名を求めない (中身をサーバーが台帳から作るため、[tx/tokens.md](tx/tokens.md#判子を-ipfs-に))                                                                    |
| `xrp-dev/codec` (`decode`、`verifyTransaction`、`signerMatchesAccount`)         | 圏外の支払い、x402、マルチシグ                                             | 外のウォレットからの封筒 (`TransactionType` の無い形) の検査を自前で書く。`verifyProofTx` は Memo を `loginMessage` に固定しているので、投稿には使えない ([tx/pseudo.md](tx/pseudo.md)) |
| `xrp-dev/name`                                                                  | 使っていない                                                               | 使わない。名前の一意性は D1 の表を前提にする                                                                                                                                            |
| `xrp-dev/xahau`                                                                 | 使っていない                                                               | 長期の「ルールを台帳へ」で Xahau の Hooks を選んだときの取引の型                                                                                                                        |

### 表ごとの行き先

| 表                                                                                                        | 中身                             | 行き先                                                                                                                                                                                                                                         | 残すもの・条件                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign` (題、説明、目標、期限、地域)                                                                   | 箱の説明                         | 説明の JSON を IPFS に固定し、箱の DID の `URI` に `ipfs://<CID>` を置く。今この形で動く (`boxDescriptionUri`、`src/campaign/ui/DidBadge.tsx`)                                                                                                 | D1 は一覧と検索の索引として残す。本文は 256 バイトを超える                                                                                                                                                                                                                                                                                                          |
| `campaign.releasedAt`、`triggerNote`                                                                      | 備え募金を解放した事実           | 検証用口座から箱への `ECO_KAIHO` の資格。読む側は受け入れを問わない (発行者の申告として読む)。今この形で動く。解放の画面、トップの一覧、MCP は台帳から読む ([tx/credentials.md](tx/credentials.md#備え募金の解放-eco_kaiho))                   | 解放は D1 に先に書き、資格はあとで出す (送れなければ地震の cron が足す)。D1 は資格が載るまでの読み直しと、台帳が読めないときの「未確認」表示にだけ使う。毎時の掃除は `ECO_KAIHO` を消さない。準備金は検証用口座が持つ                                                                                                                                               |
| `campaign.fulfillment`                                                                                    | 備え募金の答え                   | 残す                                                                                                                                                                                                                                           | 解放を複数の証明者の署名にするまで (ROADMAP の中期 #11)                                                                                                                                                                                                                                                                                                             |
| `campaign_update`、`campaign_payee`                                                                       | 使い道の報告、支払い先の名       | 箱の鍵で中身 (本文、支払いの hash、写真の hash) に署名した報告を IPFS に固定し、D1 には CID (`campaign_update.cid`) と索引を置く。誰でも `verifyMessage` で箱の署名を確かめる。今この形で動く (`reportProofName`、`src/campaign/proofName.ts`) | 本文は D1 にも残る。固定できなかった報告は、毎時 30 分の cron (`crons/_reports.ts`) が 1 回 5 件まで D1 の署名から固定し直す。Pinata の鍵が無い間は `cid` が空のまま。`campaign_payee` は移していない                                                                                                                                                               |
| `ledger_flow`、`rlusd_flow`、`campaign_ledger`                                                            | 台帳の索引                       | 残す                                                                                                                                                                                                                                           | いつでも台帳から作り直せる。一覧の速さのため                                                                                                                                                                                                                                                                                                                        |
| `match_escrow`                                                                                            | 開いた口と、答えを渡した相手     | 画面に出す口数は箱の `account_tx` から数える (`countMatchReleases`)。今この形で動く                                                                                                                                                            | 表は残す。`escrow` の主キーと `match_release` を 1 つの batch で書くことが、同じ口の答えを 2 人に渡さない鍵 (`routes/api/match.ts`)                                                                                                                                                                                                                                 |
| `post`、`post_report`、`post_review`、`public_author`、`anpi`、`deletion`                                 | 個人の書き込み                   | 残す。画面で署名を確かめ、サーバーを信じなくてよくする                                                                                                                                                                                         | 台帳に置くと消せない                                                                                                                                                                                                                                                                                                                                                |
| `used_challenge`、`server_signing`、`relief_reservation`、`relief_cosign`、`faucet_grant`                 | 同時の要求を止める鍵             | 残す                                                                                                                                                                                                                                           | 台帳に載る前に止める必要がある。`relief_cosign` は依頼した職員 (`createdBy`) と、最後に承認した職員 (`approvedBy`、サーバーの署名だけのあいだは空) も持つ                                                                                                                                                                                                           |
| `staff_action`、`role_change`                                                                             | 職員の操作の記録                 | 残す                                                                                                                                                                                                                                           | `staff_action` はサーバーの鍵で署名する救援金の操作 (`code`、`escrow`、`residence`、`revoke_proxy`、`topup`) を誰がしたかを、台帳の答えのあとに書く (`src/relief/staffLog.ts`)。`role_change` は `/admin` での職員の役割の変更を、変更と同じ batch で書く (`src/user/staffRoles.ts`)。どちらも更新も削除もせず、外部キーを持たない (アカウントが消えても記録は残る) |
| `register_binding`                                                                                        | 模擬の住民名簿                   | 本番は自治体の側                                                                                                                                                                                                                               | xrpeco の表ではない                                                                                                                                                                                                                                                                                                                                                 |
| `news`、`news_feed`、`push_subscription`、Better Auth の表 (`user`、`session`、`account`、`passkey` など) | 公式の速報、通知の宛先、ログイン | 残す                                                                                                                                                                                                                                           | 台帳の外のもの                                                                                                                                                                                                                                                                                                                                                      |

---

## 10. サーバーが署名する口座の排他と、台帳に書くオリジン（一部実装）

### サーバーが署名する口座の排他

サーバーの鍵で署名する口座は、送るたびに台帳から `Sequence` を読む (`autofill`)。同じ口座を 2 つの要求が同時に使うと同じ `Sequence` を取り、片方が `tefPAST_SEQ` で落ちる。守りは経路ごとに違う。

| 口座            | 同時に走りうる経路                                                                                  | 今の守り                                                                                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| フォーセット    | 同時の給付                                                                                          | D1 の予約と、`Sequence` の取り合いのときだけの 1 回のやり直し (`isSequenceContention`、`src/xrpl/send.ts`)                                                                             |
| 返還係          | 期限切れの返還 (cron と画面のボタン) と、切れた代理人資格の `CredentialDelete` (`setUpProxyClaims`) | 返還どうしは `CANCEL_SLOT`。`CredentialDelete` は 1 件だけなので、取り合いのとき 1 回やり直す                                                                                          |
| 寄付者          | 別の世帯への預け入れと上乗せ                                                                        | 住民ごとの予約に加えて、預け入れのあいだ `ESCROW_SLOT` を取る (取れなければ 409 `escrow_busy`)。予算の確認 (`budgetLeftMicro`) も 1 件ずつになる。この予約も予約の期限 (2 分) で切れる |
| 代理人          | 別の世帯の受け取り (ログイン不要)                                                                   | 無い                                                                                                                                                                                   |
| 検証用口座      | `quake` (`ECO_KAIHO` の補い) と `verifier` の掃除 (`crons/periodic.ts`)、千羽鶴の発行、訓練の解放   | 2 つの cron は別の分に走る (`quake` は 10 分ごと、`verifier` は毎時 5 分)。千羽鶴の予約は箱ごとで、口座ごとの守りは無い                                                                |
| 住民名簿        | 窓口の発行・削除と、失効の cron                                                                     | 人ごとの行だけ。失効の cron は 1 回に 20 件まで送る                                                                                                                                    |
| 発行者 (2-of-3) | 2 人目の署名を待つ依頼                                                                              | 依頼は口座に 1 つ (`createCosign`)。先に読んでから書くので、同時の 2 件は両方入りうる。台帳に載った依頼は、結果が `tec` でも閉じる                                                     |

残り:

1. 代理人と住民名簿の口座、検証用口座の千羽鶴と訓練の解放には、口座ごとの守りが無い。1 件だけを送る経路なので、返還係と同じ 1 回のやり直しを入れられる。複数件をまとめて送る経路はやり直さない (先頭が載ったあとの再送は二重になる)。
2. 2 人目の署名の依頼を口座に 1 つにする決まりは、一意の索引か予約で守る。
3. 本番では寄付者・発行者・代理人が自分の鍵で署名するので (4 章)、サーバーに残るのは返還係と検証用口座だけになる。

### 台帳に書くオリジン

- 台帳に書く URI は、正規のオリジン 1 つから作る。`AUTH_ORIGINS` の先頭で、無ければリクエストの URL (`siteOrigin`、`src/xrpl/issuerDid.ts`)。救援の資格の `URI`、発行者の DID、判子のメタデータがこれを通る。
- ブラウザが作る URI も同じ値を使う。サーバーが `siteHostsOf(env.AUTH_ORIGINS)` をページへ渡し、`siteHost` が先頭を選ぶ (無ければページのホスト)。商品券の約款のリンク (`src/ui/OrganizerPanel.tsx`、`src/ui/organizer/OrganizerIssue.tsx`) と箱の DID の service endpoint (`src/campaign/ui/DidBadge.tsx`) がこれを通る。
- 読むときは、`AUTH_ORIGINS` に載るホストをすべて自サイトとして扱う。載っているどのホストで書いた URI も読める ([maintenance.md](maintenance.md#ホスト名))。
- 署名の challenge のオリジンだけは、リクエストが届いたホストから取る ([tx/pseudo.md](tx/pseudo.md#xrpeco-の使い方))。あるホストで出した challenge を別のホストで使えないようにするためで、正規のオリジンにそろえない。
- `AUTH_ORIGINS` を入れずに手元で動かして送ると、台帳に `localhost:<ポート>` の URI が残る。

### 圏外の受け取りの手数料

- 圏外の支払いは、台帳が混んでいると手数料を 1,000 drops に上げる (`OFFLINE_FEE_CONGESTED`、`src/xrpl/offline.ts`)。
- 圏外の代理の受け取り (`buildOfflineClaim`、`src/relief/offlineClaim.ts`) は、ふだんは 1 単位 15 drops で署名する (35 単位で 525 drops)。払う画面で混雑用の手数料を選んでいると、1 単位 28 drops で署名する (35 単位で 980 drops)。
- 中継を受ける側の上限は、どちらも 1,000 drops (`OFFLINE_FEE_MAX_DROPS`)。台帳の手数料が署名した手数料を超えている間、その QR は台帳に入らない ([problems.md](problems.md#機能の限界))。

---

## 11. cron と Durable Object の費用（今は変えない）

### 今動いているもの

- 定期の仕事は 3 つの cron のトリガーで動く。Workers Free で 1 アカウントに置ける cron のトリガーは 5 つで、同じアカウントのほかの Worker と分け合う ([Workers の制限](https://developers.cloudflare.com/workers/platform/limits/))。
- `crons/relief.ts` は毎分動き、`CancelAfter` から 60 秒過ぎたエスクローを返す (`KEEPER_GRACE_SECONDS`)。返すものが無い回は、寄付者 3 口座の開いているエスクローを台帳に聞くだけで、D1 は使わない。
- `crons/ledger.ts` は 2 分ごとに動き、1 回に台帳へ送る要求は 40 件まで (`TICK_REQUESTS`、`src/index/indexer.ts`)。Free の Worker が 1 回に送れる subrequest は 50 件まで。1 時間変化の無い箱は 10 分ごとにしか読まない (`readDue`)。アプリから送った寄付は、`/api/ledger-touch` がその箱を次の回に読ませる。
- `crons/periodic.ts` は 5 分ごとに動き、分を見て news、reports、health、quake、verifier、turn と日次の仕事を選ぶ ([maintenance.md](maintenance.md#定期実行-cronsts))。
- cron が書く KV は、health の 144 回と turn の 24 回で 1 日 168 回 (Free は 1 日 1,000 回、[KV の制限](https://developers.cloudflare.com/kv/platform/limits/))。
- 1 回ごとの CPU 時間は測っていない。Free の cron は 1 回 10 ms までである。

### 今は変えない理由

- 繰り返しの読み取りでいちばん多いのは cron ではなく、`/relief` の画面の読み直しである。表示中のタブは 5 秒ごとに `/api/relief-ledger` を読み (`LEDGER_POLL_MS`、`src/relief/ui/reliefView.ts`)、その 1 回でサーバーは寄付者 3 口座の履歴と受領を台帳から読む (`middleware/03.limits.ts`)。隠れたタブは読まず、表に戻ったときに 1 回読む (`src/relief/ui/useReliefLedger.ts`)。
- XRPL の `subscribe` を WebSocket で持つ Durable Object にすれば、台帳が閉じるたびに寄付が画面に届く。ただし外へ張る WebSocket は hibernate しない ([Durable Object の WebSocket](https://developers.cloudflare.com/durable-objects/best-practices/websockets/))。課金は割り当ての 128 MB に対してかかるので、1 日中つなぐと 0.128 GB × 86,400 秒で約 11,059 GB-s になる。Free は 1 日 13,000 GB-s ([Durable Objects の料金](https://developers.cloudflare.com/durable-objects/platform/pricing/))。
- WebSocket は再起動とデプロイのたびに切れ、その間の取引は `account_tx` で読み直すことになる。今の索引のコードは、DO にしても残る。
- 新しい Durable Object のクラスにはマイグレーションが要り、デプロイは `void deploy --atomic` になる。

### 次の手（小さい順）

1. `/api/ledger-touch` が、次の cron を待たずにその箱をすぐ読む (`ctx.waitUntil`)。アプリから送った寄付が、DO なしで合計にすぐ出る。
2. Durable Object のアラームか、共有のキャッシュ。返還は、いちばん早い `CancelAfter` + 60 秒に DO のアラームを合わせれば、毎分の cron (1 日 1,440 回) をエスクロー 1 件につき 1 回の起動に置き換えられる。アプリの外で作ったエスクローのために、間隔の長い cron は残す。`/relief` の読み取りは、1 つの DO が `readReliefGrants` の結果を数秒持って配る。DO のリクエストは Free で 1 日 10 万件で、アラームの起動も数える。
