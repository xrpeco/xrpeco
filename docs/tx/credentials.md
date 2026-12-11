# 資格と身元

Credential (XLS-70)、DID (XLS-40)、ドメインの取引の流れと、資格の種類。住所の資格の考え方は [identity.md](../identity.md)、共通の決まりは [transactions.md](../transactions.md)、図の読み方は [取引の流れ](../transactions.md#取引の流れ) にある。

## 災害救援金: 受給資格

```mermaid
sequenceDiagram
  participant C as 模擬自治体 (発行者)
  participant H as 世帯の口座
  participant P as 代理人の口座
  participant L as XRPL 台帳
  C->>L: CredentialCreate ECO_RISAI_<event> (今回の災害ごと。Expiration は災害から 37 か月。以前の資格には無い)
  Note over C,L: 手数料: 発行者 / 準備金: 未受領のあいだ発行者が 1 枠保持
  alt 同じ口座に、同じ発行者・同じ種類の資格がまだ残っている
    L-->>C: tecDUPLICATE。アプリは「発行済み」として扱う
  end
  H->>L: CredentialAccept (世帯の鍵で)
  Note over H,L: 手数料: 世帯 / 準備金: 1 枠が発行者から世帯へ移動 (CredentialDelete で解放)
  opt 高齢・低電波の世帯
    C->>L: CredentialCreate ECO_DAIRI (24 時間。デモの代理人は期限なし、URI は `<host>/did/<発行者>/credentials/ECO_DAIRI`、以前の資格は `<host>/proxy`)
    P->>L: CredentialAccept
    Note over P,L: 手数料: 発行者 (Create)・代理人 (Accept) / 準備金: Accept で発行者から代理人へ 1 枠移動 (削除で解放)
    H->>L: AccountSet asfDepositAuth と DepositPreauth (ECO_DAIRI の発行者)
    Note over H,L: 手数料: 世帯 / 準備金: AccountSet は 0 枠、DepositPreauth は世帯が 1 枠保持 (解除で解放)
  end
  opt 職員が代理人を取り消す (POST /api/relief-ledger の revokeProxy)
    C->>L: CredentialDelete ECO_DAIRI (発行者が期限前に消す。それ以前に署名した圏外の QR も通らなくなる)
    Note over C,L: 手数料: 発行者 / 準備金: 持っていた側の 1 枠を解放。発行者に SignerList があれば 2-of-3 の承認を待つ
  end
  Note over C,L: 発行者に 2-of-3 があるあいだは CredentialCreate を送らず、2 人目の署名を待つ (下の「発行者の 2-of-3」)
```

コード: `src/relief/ledger.ts` (`issueEligibility`、`setUpProxyClaims`、`revokeProxy`)、`src/relief/cosign.ts` (`revokeOrRequestCosign`)、`src/relief/engine.ts` (`buildEligibilityCredentialTx`、`eligibilityExpiry`)、`src/xrpl/credential.ts` (`credentialCreateTx`、`credentialAcceptTx`、`credentialDeleteTx`、`requireDepositAuthTx`、`preauthorizeCredentialTx`)。

`ECO_RISAI_<event>` の `Expiration` は、災害の日から 37 か月の期間が終わる日の翌日 0 時 (日本時間)。被災者生活再建支援法施行令 第4条第2項が、最後の申請 (加算支援金) をこの 37 か月以内と決めているため。台帳は期限が切れた資格を条件として認めず、誰でも消せる。シナリオに日付の無い災害 (余震) は発行日から数えるので、本来より遅く終わることはあっても早くは終わらない。 ただし、この期限を付ける前に発行した資格 (hh-tanaka・hh-nguyen・hh-suzuki の `ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2` など、URI が `<host>/relief?zone=` のもの) には `Expiration` が無く、消すまで残る。

再被災の上乗せ (余震の資格と上乗せのエスクロー) の流れは [architecture.md](../architecture.md#再被災の上乗せ) にある。

## 発行者の 2-of-3

```mermaid
sequenceDiagram
  actor A as 職員 A (依頼)
  actor B as 職員 B (承認)
  participant S as サーバー
  participant L as XRPL 台帳
  opt 初期設定 (1 回だけ、設定ツール)
    S->>L: SignerListSet (Quorum 2、署名者 3 人) と AccountSet (asfDisableMaster)
    Note over S,L: 手数料: 発行者 / 準備金: SignerList 1 枠を発行者が保持 (Quorum 0 で削除すると解放)
  end
  A->>S: 資格の発行を依頼 (サーバーの鍵が 1 人目の署名)
  S->>S: 依頼を保存する (15 分で期限切れ)
  B->>S: 承認 (2 人目の署名。別の端末の署名も可)
  alt 依頼者本人、期限切れ、同じ署名者 など
    S-->>B: 断る。何も送らない
  else 2 人の署名がそろう
    S->>L: 2 つの署名をまとめて送る (CredentialCreate)
    Note over S,L: 手数料: 発行者が基本手数料 × (1 + 署名数) を負担 / 準備金: Credential 1 枠を発行者が保持 (世帯の Accept で移動)
    L-->>S: tesSUCCESS。依頼を閉じる
    S->>L: 世帯の CredentialAccept と、代理の手順を続けて送る
  end
```

設計の理由と手順は [architecture.md](../architecture.md#発行者の-2-of-3-マルチシグ) にあり、ここには書かない。

コード: `src/relief/cosign.ts`、`routes/api/relief-cosign.ts`、`src/xrpl/multisig.ts` (`signerListSetTx`、`multisignFee`)、`tools/demo/relief-accounts.ts`。

## 資格の発行と受け入れ (住民・加盟店・受取人)

```mermaid
sequenceDiagram
  participant I as 発行者 (模擬住民名簿、商品券の発行口座)
  participant U as 持ち主 (住民、加盟店、受取人)
  participant L as XRPL 台帳
  I->>L: CredentialCreate (ECO_JUMIN、ECO_SHOP、ECO_UKETORI。期限は種類ごと)
  Note over I,L: 手数料: 発行者 / 準備金: 未受領のあいだ発行者が 1 枠保持
  U->>L: CredentialAccept (持ち主の鍵で)
  Note over U,L: 手数料: 持ち主 / 準備金: 1 枠が発行者から持ち主へ移動
  opt 取り消し・転出による失効 (crons/_residence.ts または本人・発行者)
    I->>L: CredentialDelete (発行者が消す。持ち主も消せる)
    Note over I,L: 手数料: 送信者 / 準備金: 削除時点で保持していた側 (受領前は発行者、受領後は持ち主) の 1 枠を解放
  end
```

`ECO_RISAI_<event>` と `ECO_DAIRI` は上の救援金の図、`ECO_SENBAZURU` と `ECO_KIGAN` は下の図にあります。`ECO_JUMIN` の発行・更新 (別ウォレットへの付け替え時の旧資格削除を含む) は `routes/api/authority.ts`、署名用電子証明書の失効による日次取り消しは `crons/_residence.ts` が送ります。

コード: `src/xrpl/credential.ts` (`credentialCreateTx`、`credentialAcceptTx`、`credentialDeleteTx`)、`src/demo/authority.ts` (`residenceCreateTx`)、`routes/api/authority.ts`、`crons/_residence.ts`。

`ECO_JUMIN` の発行・更新・削除 (`/api/authority`)。

```mermaid
sequenceDiagram
  actor H as 住民 (自分のウォレット)
  actor T as 窓口の職員 (staff)
  participant S as サーバー (/api/authority)
  participant DB as D1 (register_binding)
  participant R as 住民名簿の口座 (模擬)
  participant L as XRPL 台帳
  alt 本人が本人確認書類で (POST)
    H->>S: ウォレットのチャレンジ署名と、書類の番号 (document) と暗証番号 (pin)
    S->>S: 署名が自分のウォレットのものか確かめ、書類を検査する (verifyDocument)
  else 窓口で住民票の写しで (PUT)
    T->>S: 住民票の内容と、住民が見せたウォレットのアドレス
    S->>S: 住民票を検査する (verifyJuminhyo)。ウォレットの署名は求めない
  end
  S->>L: 住民のウォレットが台帳に開設済みか読む (未開設は 400 unfunded)
  S->>DB: 人 (氏名と生年月日の HMAC) の行に、新しいウォレットと 60 秒の鍵を書く (取れるのは 1 つの要求だけ。取れなければ 409 busy)
  S->>L: 今のウォレットと、以前のウォレットの ECO_JUMIN を読む
  R->>L: CredentialDelete (以前のウォレットの ECO_JUMIN。ウォレットを替えたとき)
  R->>L: CredentialCreate ECO_JUMIN (同じ内容のものが残っていれば送らない。違う内容や期限切れは消してから)
  S->>DB: 別の人の行がこのウォレットを指していれば消し、鍵を外す
  S-->>H: hash と、受け入れ済みかどうか
  H->>L: CredentialAccept (自分の鍵で。受け入れるまで有効にならない)
  opt 忘れる (DELETE)
    H->>S: 「忘れる」のチャレンジ署名
    R->>L: CredentialDelete ECO_JUMIN
    S->>DB: 結び付きの行を消す
  end
```

## お礼の鶴 (`ECO_SENBAZURU`)

```mermaid
sequenceDiagram
  actor O as 箱の主催者 (箱のウォレット)
  participant S as サーバー (/api/senbazuru)
  participant V as 検証用口座 (XRPL_VERIFIER_SEED)
  participant L as XRPL 台帳
  O->>S: チャレンジを取得し、箱のウォレットで署名して依頼 (campaign.senbazuru)
  S->>L: 使い道の報告が引く支払いが箱から確定済みか台帳で再確認
  alt 署名が不一致、報告の支払いが未確認、または既に発行中
    S-->>O: 403 / 409 で断る (台帳へは送らない)
  else 確認できた (1 箱 1 回、server_signing で予約)
    V->>L: CredentialCreate ECO_SENBAZURU (URI に箱 ID・支払い hash・寄付者数)
    Note over V,L: 手数料: 検証用口座 / 準備金: 未受領のあいだ検証用口座が 1 枠保持
    S-->>O: 発行完了を返す
    O->>L: CredentialAccept (箱自身のパスキーで)
    Note over O,L: 手数料: 箱 / 準備金: 1 枠が検証用口座から箱へ移動 (CredentialDelete で解放)
  end
  Note over V,L: 1 時間以上未受領のまま残った資格は、毎時の検証用口座掃除 cron (下の図) が CredentialDelete して準備金を解放する
```

コード: `src/campaign/senbazuru.ts` (`senbazuruCreateTx`、`senbazuruAcceptTx`)、`routes/api/senbazuru.ts`、`src/campaign/ui/SenbazuruBox.tsx`。

## 満願 (`ECO_KIGAN`)

```mermaid
sequenceDiagram
  actor O as 箱の主催者 (箱のウォレット)
  participant A as アプリ
  participant L as XRPL 台帳
  A->>L: 箱の取引履歴を読み、1 XRP 以上の寄付が 1000 件あるか数える
  A->>A: 先頭 1000 件の hash から SHA-256 と 1000 件目の hash を組み立てる
  O->>L: CredentialCreate ECO_KIGAN (Issuer = Subject = 箱自身、URI に digest と最終寄付 hash)
  L-->>O: 自分あてなので作成時に自動で受領済みになる (CredentialAccept 不要)
  Note over O,L: 手数料: 箱 / 準備金: 箱だけが 1 枠保持 (CredentialDelete で解放)
```

コード: `src/campaign/kigan.ts` (`kiganTx`、`checkKigan`、`readKigan`)、`src/ui/Senbazuru.tsx` (`KiganRecordButton`)。

## 備え募金の解放 (`ECO_KAIHO`)

```mermaid
sequenceDiagram
  participant Q as 地震の cron (crons/_quake.ts) か訓練
  participant S as サーバー (D1)
  participant V as 検証用口座 (XRPL_VERIFIER_SEED)
  participant L as XRPL 台帳
  Q->>S: 震度 6 弱以上で箱を解放 (D1 の releasedAt と triggerNote を先に書く)
  V->>L: 既に ECO_KAIHO があるか読む
  opt まだ無い
    V->>L: CredentialCreate (Subject 箱、ECO_KAIHO、URI xrp.eco/kaiho/v1/<箱の ID>/<きっかけ>)
    Note over V,L: 手数料: 検証用口座 / 準備金: 1 枠を検証用口座が保持 (箱は受け入れない)
  end
  Note over Q,L: 送れなかった箱は、毎時ではなく地震の cron が次の回で D1 から拾い、1 回に最大 8 箱 (RELEASE_BACKFILL_MAX) まで出す
```

コード: `src/campaign/release.ts` (`issueRelease`、`backfillReleases`、`releaseLink`)、`crons/_quake.ts`、`src/fate/server.ts`、`src/xrpl/credential.ts` (`CREDENTIALS.KAIHO`)。

- 解放は D1 に先に書き、資格はそのあとで出す。資格が送れなくても箱は解放されたままで、地震の cron が次の回に足す。訓練の解放も同じで、資格は `ctx.waitUntil` で応答を待たせずに送る。
- 資格は発行者の言明として読み、箱が受け入れたかどうかは見ない。だから箱は何も署名しない。毎時の掃除 (下の図) は `ECO_KAIHO` を消さない。消すと箱の解放を取り消すことになる。
- `URI` のきっかけの文は、256 バイトに収まるよう文字の切れ目で切る。
- 解放の画面は台帳の `ECO_KAIHO` を読み、受け入れを問わず解放とみなす。箱のページと備え募金の欄はページを開くたびに 1 回、MCP の `get_campaign` は箱ごとに、`find_campaigns` とトップの一覧は検証用口座の資格をまとめて 1 回読む (トップは 60 秒キャッシュ)。D1 の `releasedAt` は、資格が台帳に載るまで箱のページが読み直すきっかけと、台帳が読めないときのトップの一覧の「台帳で未確認」の表示にだけ使う。

## 検証用口座の掃除と Domain 同期 (cron)

```mermaid
sequenceDiagram
  participant C as 毎時 cron (crons/_verifier.ts)
  participant F as 公開 testnet faucet
  participant V as 検証用口座 (XRPL_VERIFIER_SEED)
  participant L as XRPL 台帳
  C->>L: account_info で検証用口座を確認
  alt testnet で未開設
    C->>F: 100 XRP の入金を依頼 (初回開設)
  else 開設済み
    C->>L: account_objects (credential) から検証用口座発行かつ未受領の資格を取得 (ECO_KAIHO は除く)
    C->>L: 作成から 1 時間超の資格を最大 8 件抽出
    Note over V,L: 削除を先に送る (準備金を空けないと DIDSet の dry run が落ち、まとめて止まる)
    loop 放置された未受領資格ごと (最大 8 件)
      V->>L: CredentialDelete (検証用口座が削除)
      Note over V,L: 手数料: 検証用口座 / 準備金: 検証用口座が持っていた 1 枠を解放
    end
    opt Domain が AUTH_ORIGINS 先頭ホストと異なる
      V->>L: AccountSet (Domain を更新)
      Note over V,L: 手数料: 検証用口座 / 準備金: 0 枠
    end
    opt 検証用口座の DID の URI が <AUTH_ORIGINS 先頭の origin>/did/<検証用口座> と違うか、Data が文書の VC の鍵と違うか、DID が無い
      V->>L: DIDSet (URI と Data。Data は VC の鍵の multibase)
      Note over V,L: 手数料: 検証用口座 / 準備金: 初回だけ DID 1 枠を検証用口座が保持
    end
  end
```

コード: `crons/_verifier.ts`、`src/xrpl/verifierSweep.ts` (`sweepVerifier`)、`src/xrpl/domain.ts` (`accountSetDomainTx`)、`src/xrpl/did.ts` (`issuerDidUri`)、`src/xrpl/credential.ts` (`credentialDeleteTx`)、`src/xrpl/faucet.ts` (`fundFromPublicFaucet`)。`AUTH_ORIGINS` が無ければ DID は触らない。

## ドメイン設定と箱の DID

```mermaid
sequenceDiagram
  actor O as 箱の主催者
  participant L as XRPL 台帳
  actor V as 確かめる人
  opt 独自ドメインとの双方向確認
    O->>L: AccountSet (Domain に主催者のホスト名を設定。同時に /.well-known/xrp-ledger.toml を公開)
    Note over O,L: 手数料: 箱の主催者 / 準備金: 0 枠 (AccountRoot の項目のみ)
  end
  opt 箱の DID で自分のページと説明を名乗る
    O->>L: DIDSet (箱の口座に DIDDocument を置き、service に箱のページを書く。説明を IPFS に固定できたら、同じ取引で URI に ipfs://<CID>)
    Note over O,L: 手数料: 箱の主催者 / 準備金: DID 1 枠を箱が保持 (DIDDelete で解放)
  end
  V->>L: 箱の口座の Domain・toml・DIDDocument を読んで照合
  Note over O,V: DID だけでは主催者が誰かは示さない。別の用途の DID があるときは置き換えない
```

コード: `src/xrpl/domain.ts` (`accountSetDomainTx`)、`src/campaign/ui/DomainBadge.tsx`、`src/xrpl/did.ts` (`didSetTx`、`boxDidDocument`、`boxDescriptionUri`、`didPage`)、`src/campaign/ui/DidBadge.tsx`。

箱の DID の `URI` に説明の `ipfs://` を書くのは、`URI` が空か、xrpeco が書いたもの (`ipfs://` か `AUTH_ORIGINS` のホストのページ) のときだけ (`boxDescriptionUri`)。ほかの用途の `URI` は残す。`URI` だけで自分のページを名乗る古い箱も `didPage` で名乗り続ける。

## 資格 (`CredentialType`)

`CredentialCreate` の `CredentialType` は ASCII を hex にしたもの、`URI` は 256 バイトまで (`credentialCreateTx` が超えると例外)。

| `CredentialType`    | 発行者 → 持ち主                                        | `URI`                                                                                                                                                                            | 意味                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ECO_RISAI_<event>` | 自治体 (模擬) → 罹災した世帯                           | `<host>/did/<発行者>/credentials/ECO_RISAI_<event>` (以前の資格は `<host>/relief?zone=<ゾーン>`。testnet に残るものの `<host>` は開発時の `localhost:<port>` で、外から引けない) | 罹災の確認 (災害救援金の給付の条件)。災害ごとの種類 (例 `ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2`、64 バイトまで) なので、同じ持ち主・同じ発行者・同じ災害の 2 枚目の `CredentialCreate` は、資格が残っているあいだ台帳が `tecDUPLICATE` で拒む。`Expiration` は災害から 37 か月 (以前の資格には無い) ([上の説明](#災害救援金-受給資格))。持ち主か発行者はいつでも消せ、期限が切れれば誰でも消せるので、消せばまた作れる。二重の給付は台帳ではなくアプリが、住民 ID の鍵付きの印 (以前の給付は鍵の無い `govHash`) で `hasOpenGrant`・`hasClaimedGrant` (`src/relief/ledger.ts`) により止める。アプリは `tecDUPLICATE` を「この災害では発行済み」として扱う。災害ごとになる前の `ECO_RISAI` は、表示・まとめて受け取り・デモのリセットでは読むが、給付の条件にはしない ([transactions.md の移行](../transactions.md#読むだけの形))。 |
| `ECO_DAIRI`         | 自治体 (模擬) → 代理人                                 | `<host>/did/<発行者>/credentials/ECO_DAIRI` (以前の資格は `<host>/proxy`。testnet に残るものの `<host>` は `localhost:<port>`)                                                   | 本人に代わって受け取れる。圏外の受け取りの `CredentialIDs`。24 時間で終わる (デモの代理人は期限なし)。職員が期限前に取り消すと発行者が `CredentialDelete` する                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ECO_JUMIN`         | 住民名簿 (模擬、`/api/authority`) → 住民のウォレット   | `xrp.eco/jumin/v2/<市区町村コード>/<mynumber\|license\|counter>/<YYYYMMDD\|->`                                                                                                   | その市区町村に住んでいる。確かめ方と、その日から住んでいる日付 ([identity.md](../identity.md))。1 年で失効。1 人 1 ウォレット                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `ECO_SHOP`          | 商品券発行口座 (旧形式では募金箱) → 加盟店             | `<host>/vouchers?issuer=<発行口座>` (旧: `<host>/c/<募金箱 ID>`)                                                                                                                 | 商品券を受け付ける加盟店                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `ECO_UKETORI`       | 商品券発行口座 (旧形式では募金箱) → 商品券の受け取り手 | `<host>/vouchers?issuer=<発行口座>` (旧: `<host>/c/<募金箱 ID>`)                                                                                                                 | この発行者が商品券の配り先に選んだ。罹災の証明ではない (罹災を保証できるのは自治体だけ)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `ECO_KIGAN`         | 募金箱 → 募金箱自身 (作成時に受け入れ済み)             | `xrp.eco/kigan/v1/<千羽の寄付の hash を並べた SHA-256>/<千羽目の寄付の hash>`                                                                                                    | 満願 (千羽鶴が千羽になった記録)。第三者の保証ではなく、箱が自分について書く記録。読む側は URI の hash を台帳の寄付から数え直して確かめるので、発行者を信頼する必要はない。Credential にしたのは、履歴を全部読まなくても `account_objects` で見つかるから。自分あてなので、準備金は箱だけが持つ                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ECO_KAIHO`         | xrpeco の検証用口座 (`XRPL_VERIFIER_SEED`) → 募金箱    | `xrp.eco/kaiho/v1/<募金箱 ID>/<きっかけ>`                                                                                                                                        | 備え募金の解放。箱は受け入れず、読む側は受け入れの有無を問わず解放とみなす。毎時の掃除は消さない ([備え募金の解放](#備え募金の解放-eco_kaiho))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ECO_SENBAZURU`     | xrpeco の検証用口座 (`XRPL_VERIFIER_SEED`) → 募金箱    | `xrp.eco/senbazuru/v1/<募金箱 ID>/<支払いの hash>/<寄付者の数>`                                                                                                                  | 使い道の報告が引く支払いをサーバーが台帳で確かめたあとのお礼。箱自身の署名付き依頼 (`POST /api/senbazuru`) でのみ発行され、1 箱に 1 回。箱が自分のパスキーで受け入れ、1 時間以上未受領なら毎時 cron (`crons/_verifier.ts`) が削除する。以前の、箱から寄付者への発行 (URI は箱の ID だけ) も読む                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## DID と VC

### 仕様が決めていること

| 出典                                                     | 決めていること                                                                                                                                                                                                                                                         | xrpeco にとっての意味                                                                                                        |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| XLS-70 (Credentials)                                     | 検証の主な道は「DID を解き、DID 文書から VC へ」。`Credential` の `URI` から VC を指すのは任意。資格を持つ人も DID オブジェクトを持つことを勧める                                                                                                                      | 台帳の Credential は W3C の VC そのものではなく、VC につながる印。DID と組み合わせる前提で作られている                       |
| XLS-40 (DID)                                             | `DIDSet` と `DIDDelete` で作り、消す。`URI` は DID 文書か関連データを指し、`Data` は公開の証明、`DIDDocument` は W3C の DID 文書 (どれも 256 バイトまで、台帳は中身を確かめない)。DID オブジェクトが無ければ暗黙の DID 文書を使い、その鍵 1 つだけが変更と署名をできる | 個人は DID オブジェクトを作らずに `did:xrpl:1:<アドレス>` を名乗れる。マスターキーを無効にした口座は、暗黙の文書では表せない |
| W3C DID Core v1.0 (勧告)、DID v1.1 (勧告候補)            | DID 文書の `verificationMethod`・`assertionMethod`・`service`・`alsoKnownAs`。v1.1 はこれらの定義を Controlled Identifiers v1.0 (勧告) に移した。文書の中身は公開で、個人データを守る手段にならない                                                                    | 発行者の文書に検証の鍵とドメインを書く。個人の DID 文書は作らない                                                            |
| W3C VC Data Model v2.0 (勧告)                            | VC は `@context`・`type`・`issuer`・`credentialSubject` を必ず持つ。`validFrom`・`validUntil`・`credentialSubject.id`・`credentialStatus` は任意。Data Integrity (勧告) か JOSE/COSE (勧告) で署名する。失効は Bitstring Status List v1.0 (勧告) などで示す            | 住所や被害の区分などの中身は VC に入れて本人が持ち、台帳には印だけを置ける                                                   |
| DIF Well Known DID Configuration                         | DID 文書の `LinkedDomains` サービスと、ドメインの `/.well-known/did-configuration.json` で、DID とドメインを両方向に結ぶ                                                                                                                                               | `Domain` と `xrp-ledger.toml` の両方向の確認と同じことを、DID でも示せる                                                     |
| W3C の DID の登録簿 (`w3c/did-extensions` の `methods/`) | `did:xrpl` は載っていない。メソッドの定めは XLS-40 の §3.1 (状態は Final)                                                                                                                                                                                              | 汎用の解決器が `did:xrpl` を解けるとは限らない。xrpeco は自分で台帳を読んで解く                                              |

### 発行者の DID

- 資格の発行者 (検証用口座、模擬自治体、模擬の住民名簿) は DID オブジェクトを持つ。`URI` に DID 文書の場所 `<AUTH_ORIGINS 先頭の origin>/did/<アドレス>` を書き (`issuerDidUri`)、`Data` にその文書の VC の鍵を multibase で書く (`vcKeyMultibase`、48 バイト)。`DIDDocument` は書かない。XLS-40 は `Data` に公開の証明を置くよう勧めている。鍵を置くのは xrpeco の決まりで、汎用の `did:xrpl` の解決器はこれを読まない。
- `Data` に鍵があると、文書がほかの鍵を名乗れば読み手は文書を拒む (`issuerKey`)。サイトを動かす人が文書の鍵を差し替えても、台帳の鍵と合わないので通らない。`Data` が無い DID (鍵を台帳に置く前のもの) は、文書の鍵をそのまま使う。
- `/did/<アドレス>` (`routes/did/[address].ts`) は、このデプロイが採り、秘密を持つ発行者の文書だけを返す (`application/did+json`)。ほかのアドレス、人の口座は 404。
- 文書 (`issuerDidDocument`、`src/xrpl/did.ts`) は `id` が `did:xrpl:<ネットワーク ID>:<アドレス>`、`assertionMethod` に Ed25519 の Multikey、`alsoKnownAs` にサイトの origin、`service` に `LinkedDomains`、出す資格の種類 (`credentialTypes`) を持つ。発行した相手は書かない。
- VC の鍵は、その発行者の台帳の鍵と同じ秘密から別の鍵として導く (`src/xrpl/issuerDid.ts`)。新しい秘密は要らず、VC の署名で取引には署名できない。ただし秘密を持つ人は両方を持つ。
- `/.well-known/did-configuration.json` は、発行者ごとに VC の鍵で署名した Domain Linkage Credential (JWT、1 年有効) を返す。サイトから DID へ向かう側の結び付き。
- `/did/<アドレス>/credentials/<CredentialType>` (`routes/did/[address]/credentials/[type].ts`、`credentialTypeDocument`) は、その発行者が出す資格の種類 1 つの意味を W3C VC (`application/ld+json`) で返す。`proof` は DID 文書の VC の鍵で署名した JWT (`JwtProof2020`、1 年有効)。持ち主は書かず、台帳の Credential の `Subject` が持ち主を示す。その発行者が出さない種類は 404。XLS-70 の `URI` は「関連する VC 文書を引ける URL」なので、救援金の資格 (`ECO_RISAI_<event>`、`ECO_DAIRI`) の `URI` はここを指す (`credentialDocumentUri`、`src/xrpl/credential.ts`)。ほかの資格の `URI` は [資格 (`CredentialType`)](#資格-credentialtype) の表の書式のまま (読み手がその書式を解いているため)。
- この文書は VC Data Model v2.0 ではなく v1.1 に従う。context は `https://www.w3.org/2018/credentials/v1`、日付は `issuanceDate` と `expirationDate`。JWT は v1.1 の JWT の決まり (§6.3.1) に従い、`iss`・`nbf`・`exp` と、`credentialSubject.id` と同じ `sub` を持つ。`JwtProof2020` は JWT のライブラリの慣習で、W3C の定めた証明の型ではない。Data Integrity の証明は付けない。`credentialType`・`meaning`・`XrplCredentialType` はどの `@context` にも定義が無いので、JSON-LD の処理系はこれらを展開しない。文書は JSON として読み、JWT を確かめる。
- 検証用口座の DID は毎時の掃除が合わせる ([検証用口座の掃除と Domain 同期 (cron)](#検証用口座の掃除と-domain-同期-cron))。模擬自治体と住民名簿は `tools/demo/issuer-did.ts` で送る (`URI` と `Data`。`--apply` が無ければ simulate だけ)。模擬自治体はマスターキーを無効にした 2-of-3 なので、1 人の署名では `tefBAD_QUORUM` で断られ、2 人で通る。

### xrpeco を使わずに発行者の VC を確かめる

第三者に要るのは、台帳のノード、HTTPS、Ed25519 の検証 (WebCrypto にある) だけだ。xrpeco のコードも API も使わない。

1. DID を解く (XLS-40 §3.1.4)。検証済みの台帳に `ledger_entry` を `did: <発行者>` で送る。`URI` (16 進の UTF-8) が DID 文書の場所、`Data` が VC の鍵。
2. `URI` から文書を取る。`id` は `did:xrpl:<ネットワーク ID>:<発行者>` であること。`assertionMethod` に載る `Multikey` を選び、その `publicKeyMultibase` が `Data` と一致すること。先頭の `z` を外して base58btc で解き、前置き `0xed 0x01` を確かめる。残りの 32 バイトが鍵。
3. 資格を読む。`ledger_entry` を `credential: { subject, issuer, credential_type }` で送る。`lsfAccepted` (`0x00010000`) と `Expiration` (2000-01-01 UTC からの秒) を確かめる。`URI` が VC 文書の場所。testnet に残る以前の資格の URI は開発時の `localhost:<port>` を指すので、この手順で VC を確かめられるのは `/did/…` を指す資格だけ。
4. VC を取り、`proof.jwt` を分ける。ヘッダーは `alg: EdDSA` で、`kid` が鍵の `id` と一致すること。署名は `<ヘッダー>.<ペイロード>` に対し、2 の鍵で検証できること。`iss` が DID、`nbf` ≤ 今 < `exp`、`sub` が `credentialSubject.id` と一致し、`vc` が `proof` を除いた文書と一致すること。`credentialSubject.credentialType` が台帳の `CredentialType` と一致すること。
5. ドメインは、文書の `LinkedDomains` の origin から `<origin>/.well-known/did-configuration.json` を取る。`linked_dids` の JWT のどれか 1 つが同じ鍵で検証でき、`iss` と `sub` が DID、`credentialSubject.origin` がその origin であること。

2 で頼るのはサイトではなく台帳だ。ほかの鍵を名乗る文書は通らない。VC が示すのは種類の意味で、誰が持つかは台帳にしか無い。

### 発行者の信頼の 3 層

`readIssuerTrust` (`src/xrpl/issuers.ts`) は発行者ごとに 3 つを別々に返す (`IssuerTrust`)。

| 層         | 意味                                                                                                                              |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `did`      | DID の `URI` が `https://` の文書を指し、その `id` が発行者自身の DID で、VC の鍵を持つ                                           |
| `domain`   | 文書の `LinkedDomains` の origin が、`did-configuration.json` で DID を指し返す。結び付いた origin を返す                         |
| `accepted` | このデプロイが `/api/issuers` に載せている。資格を xrpeco が名指しで扱うのはこれだけ。前の 2 つが揃っても `accepted` にはならない |

`IssuerTrust` はほかに `anchored` を持つ。DID の `Data` が文書と同じ VC の鍵を名乗るとき `true` で、鍵が台帳に固定されていることを示す。

- 画面: `/relief` は模擬自治体の 3 層を出す (`src/ui/IssuerTrust.tsx`)。
- MCP とチャット: `explain_tx` は資格の取引 (`CredentialCreate` は `Account`、`CredentialAccept` と `CredentialDelete` は `Issuer`) に `issuerTrust: { accepted, did, domain }` を付け、ほかの取引では `null`。読みに行くのは資格の取引で、発行者がこのデプロイの一覧にあるときだけ。一覧に無い発行者は台帳も読まず `{accepted: false, did: false, domain: null}` を返す (URL は台帳から来るので、誰でも好きなホストをこの公開のツールに読ませられないようにする)。このサイト自身の文書はサーバーの中で答え、ほかの文書は 5 秒で打ち切る HTTPS で読む (`issuerTrustOf`、`routes/api/issuers.ts`)。画面の `IssuerTrust` は利用者のブラウザで読むので、この制限は無い。
- `ipfs://` の DID 文書はまだ読まない (読み手が信じるゲートウェイが要る)。

### 主体ごとの DID

| 主体                                            | DID                                                                                                      | 理由                                                                                                          |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 資格の発行者 (検証用口座、模擬自治体、住民名簿) | DID オブジェクトの `URI` が文書を指す                                                                    | 誰でも台帳から、発行者の鍵・ドメイン・役割を辿れる。2-of-3 の模擬自治体は暗黙の DID 文書 (鍵 1 つ) で表せない |
| 募金箱                                          | `DIDDocument` に `service`、`URI` に説明の `ipfs://` ([ドメイン設定と箱の DID](#ドメイン設定と箱の-did)) | 箱の説明を台帳から辿れる。DID だけでは主催者が誰かは示さない                                                  |
| 個人 (住民、世帯、代理人、受取人、寄付者)       | DID オブジェクトを作らず、暗黙の DID `did:xrpl:1:<アドレス>` を使う                                      | DID 文書は公開で消せず、行動を結び付けられる。所有者準備金 0.2 XRP もかかる                                   |

- 台帳の Credential は印として残す。`DepositPreauth` が読むのはこれだからだ。`URI` の書式も変えない。読み手が解いている書式で、変えると古い資格が読めなくなる。
- 主催者の団体が DID とドメインを持って箱へ資格を出す形は、まだ無い。
- VC (後の段階、未実装): 住所や罹災の中身を、本人が端末に持つ W3C の VC (VCDM 2.0) にする。`issuer` は発行者の `did:xrpl`、`credentialSubject.id` は本人の暗黙の DID、署名は発行者の `assertionMethod` の鍵 (Data Integrity の `eddsa-rdfc-2022`)。失効は台帳の Credential が消えたことで示す。これは標準の状態リストではないので、`credentialStatus` には xrpeco の型を書く。見せる項目を選べる仕組み (ZKP) は ROADMAP の長期の項目にある。

### テストネットでの確認

| 口座                                                     | 結果                                                                                                                                                 |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 模擬自治体 `rHdpvXnCaV2Wx55uLfBWJfscLQVnvoE7fu` (2-of-3) | 1 人の署名は `tefBAD_QUORUM`。2 人の署名の `DIDSet` (URI と Data) は `AFF0E58FDBA700D53DD85E29C25E43CDAB617BBEB5E1D7704750D1F741F3D14F` (tesSUCCESS) |
| 住民名簿 `rKPwcCUANwJYGm9gQJLwQkatMTo82wTayk`            | `DIDSet` (URI と Data) は `8613D53DA38DC2A16BA0BD44470FE2E4D79AC2294D55697D9F54AED2E3D0AD7E` (tesSUCCESS)                                            |
| 検証用口座 `rfZ3kL6Brtwqbhay2W2snfpQo2qwZjzaMA`          | `DIDSet` (URI と Data) は `85035E7656B574EED7827D836100648E1D8D66CA984254AD6809C3D6C0F185EB` (tesSUCCESS)                                            |
