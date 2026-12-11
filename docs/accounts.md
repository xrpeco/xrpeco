# アカウントと鍵の管理

xrpeco には 3 種類の「アカウント」があります。

- アプリのアカウント (Better Auth)
- 利用者のウォレット (端末のパスキー)
- サーバーが持つ XRPL の口座

このページは、それぞれを誰が持ち、どう守り、`xrp.eco` へ移るときに何が変わるかを決めます。秘密が漏れたときの影響は [security.md](security.md#秘密の一覧)、操作の手順は [maintenance.md](maintenance.md#手順書) にあります。

## アプリのアカウント

- 入口はパスキーだけです。`/signup` でメールアドレス、名前、パスキーを登録し、Turnstile の確認を通るとアカウントができます。メールアドレス 1 つにつき 1 アカウントです (`PASSKEY_EMAIL_TAKEN`)。メールアドレスは後から変えられません。HTTP のメールでの sign-up は `EMAIL_SIGN_UP_DISABLED` で断ります。パスワードもメールでの復旧も無く、パスワードを持つのは seed で作るローカルのアカウントだけです。
- メールアドレスを確かめるのは `EMAIL_FROM` を設定した環境だけです。設定が無ければ `emailVerified` は `false` のままで、メールも送りません。
- サインアップのパスキーは、既定では端末内蔵のものです (`auth.ts` の `authenticatorAttachment: 'platform'`)。`/signup` で「別の端末 / セキュリティキー」を選ぶと、電話や USB キーのパスキーも登録できます。rpID はリクエストのホスト名なので、パスキーは作ったホストでしか使えません。
- ログイン用のパスキーと、ウォレットのパスキー (名前は `xrpeco wallet`) は別のものです。OS のパスキーの一覧には両方が出ます。ログインでウォレットのパスキーを選ぶと、アカウントに結び付いていないので断られます (`PASSKEY_NOT_FOUND`)。
- 役割は `user`・`staff`・`admin` の 3 つです。それぞれにできることは下の「役割と権限」の表にあります。`staff` の付け外しは `admin` が `/admin` で行い、`admin` の付け外しは D1 で直接行います ([maintenance.md](maintenance.md#救援の職員を決める))。`/account` の「あなたの役割」は、役割と、ほかの職員の依頼で自分の承認を待つ件数を見せます。`admin` には `/admin` への入口も出します。パスキーが 1 つしかない職員には、パスキーの欄で注意を出します。
- パスキーが 1 つしかないと、パスキーの欄に 2 つ目の足し方を出します。ほかの端末でログインし (電話の QR を読む方法でもよい)、その端末で「この端末のパスキーを追加」を押します。
- 端末をなくしたとき。`/account` の「ほかの端末」から、この端末以外のセッションをすべて終わらせます (Better Auth の `revokeOtherSessions`、確認のポップアップつき)。署名済みのセッション cookie は最大 5 分残ります。その端末のパスキーもパスキーの欄で外し、端末の設定からも消します (Web からは端末のパスキー一覧を消せません)。ウォレットはセッションと別なので、この操作では消えません。
- 共用の端末を離れるとき。`/account` と `/wallet` の「この端末から xrpeco のデータを消す」は、確認のポップアップのあとで、このサイトがこのブラウザに持つものをすべて消します: ログイン、localStorage と sessionStorage (ウォレット、送信待ち、設定)、Cache Storage、IndexedDB (fate の保存)、service worker (push の購読も切れる)。ウォレットがあるときは「バックアップを保存した」に印を付けるまで押せません。パスキーは OS やパスワード管理に残るので、そこで消すよう案内します。

サインアップ、サインイン、メールの確認の流れです (`auth.ts`、`src/user/emailVerification.ts`)。

```mermaid
sequenceDiagram
  actor U as 利用者
  participant B as ブラウザ (/signup と /login)
  participant A as Better Auth (/api/auth)
  participant T as Cloudflare Turnstile
  participant DB as D1
  participant M as メール送信 (EMAIL_FROM があるときだけ)
  alt サインアップ (/signup)
    U->>B: 名前とメールアドレスを入れ、パスキーを作る (既定は端末内蔵)
    B->>A: /passkey/generate-register-options (名前とメールアドレスを context に)
    A->>DB: そのメールアドレスのユーザーがいるか読む (いれば PASSKEY_EMAIL_TAKEN)
    A-->>B: 登録の options
    B->>A: /passkey/verify-registration (createSession を付け、Turnstile のトークンを添える)
    A->>T: siteverify (action は signup)
    alt 確認が通らない
      A-->>B: 403、または Turnstile が使えないときは 503 (TURNSTILE_...)
    else 通った
      A->>DB: ユーザー (emailVerified は false) とパスキーを作り、セッションを作る
      opt EMAIL_FROM がある
        A->>M: 確認リンク (1 時間有効、画面の言語の本文。送れなくても登録は成立)
      end
      A-->>B: 登録完了。ログインした状態になる
    end
  else サインイン (/login)
    U->>B: パスキーで認証
    B->>A: /passkey/generate-authenticate-options
    B->>A: /passkey/verify-authentication
    A->>DB: セッションを作る (cookie は最大 5 分キャッシュ)
  end
  opt メールの確認 (EMAIL_FROM があるとき)
    U->>A: 確認リンクを開く (/verify-email)
    A->>DB: emailVerified を true にする (ログインには使わない)
    Note over U,A: 届かなければ /verify-email から送り直す。ログイン中の本人だけが、同じアドレスへ 1 分に 1 通
  end
```

パスキーの削除とアカウントの削除が断られる条件です。

```mermaid
flowchart TD
  P["/account でパスキーを 1 つ削除 (/passkey/delete-passkey)"] --> L{"1 つの文で数えて、そのユーザーのパスキーが 2 つ以上ある"}
  L -->|はい| R["削除する"]
  L -->|いいえ| E{"指定したパスキーがそのユーザーのものとして残っている"}
  E -->|はい| X1["400 LAST_PASSKEY: 先に別のパスキーを足す"]
  E -->|いいえ| X2["404 PASSKEY_NOT_FOUND"]
  A["/account でアカウントを削除 (deleteUser)"] --> F{"セッションが新しい (パスキーで入ってまもない)"}
  F -->|いいえ| X3["断る: パスキーで入り直す"]
  F -->|はい| O{"閉じていない募金箱を持っている (ownsOpenDonationBox)"}
  O -->|はい| X4["400 OWNS_DONATION_BOX: 先に箱を閉じる。閉じた箱は公開のまま残る"]
  O -->|いいえ| H["閉じた箱の持ち主を、誰もログインできない closed-box-keeper に付け替える (handOverClosedBoxes)"]
  H --> D["ユーザーを削除する。箱を持つユーザーの削除は、トリガー user_keeps_boxes が止める"]
```

### 役割と権限

`admin` は `staff` の操作もすべてできます。確認メールを入れている環境 (`EMAIL_FROM`) では、メールを確認するまで `staff` と `admin` のどちらとしても通りません (`src/lib/staff.ts`)。

| 操作                                                                                                                                                         | できる役割                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `/relief` の受け取り (`claim`) と、期限切れの返還 (`cancel`)                                                                                                 | 誰でも (ログイン不要)                                         |
| `/account` (パスキーの追加と削除、ほかの端末のログアウト、アカウントの削除)、募金箱を開く (`/new`)、箱の写真 (`/api/campaign-photo`)                         | ログインした全員                                              |
| IPFS へのピン留め (`POST /api/ipfs`)                                                                                                                         | ログインした全員。`EMAIL_FROM` があるときはメールの確認が要る |
| `/relief` の資格の発行、Escrow の作成、余震、上乗せ、受け取りコード、代理人の資格の取り消し (`POST /api/relief-ledger`)、2 人目の承認 (`/api/relief-cosign`) | `staff`・`admin`                                              |
| 窓口での住民票の資格の発行 (`PUT /api/authority`)、掲示板の通報の判定 (`/api/post-reports` の `GET`・`PUT`)                                                  | `staff`・`admin`                                              |
| `staff` の付け外し (`/admin`、`/api/staff-roles`)                                                                                                            | `admin` だけ                                                  |
| デモの保守 (`POST /api/relief-demo` の `refill`・`open-accounts`・`prod-seed`。`prod-seed` の `undo` は D1 の行を消す)                                       | `admin` だけ                                                  |
| Better Auth の admin プラグインの API (`/api/auth/admin/*`。なりすまし、パスワードの設定、役割の設定、利用停止、削除)                                        | 誰もできない (HTTP では 404)                                  |

### 職員アカウントの決まり

1. 職員は常に 2 人以上、できれば 3 人にします。testnet の発行者は 2-of-3 のマルチシグなので、資格の発行には別々の職員 2 人の承認が要ります ([architecture.md](architecture.md#発行者の-2-of-3-マルチシグ))。1 人が休んでも発行が止まらないように、3 人目を置きます。
2. アカウントを共有しません。依頼した職員は自分の依頼を承認できません。1 つのアカウントを 2 人で使うと、その決まりが意味を失います。
3. 職員はパスキーを 2 つ以上登録します。同期されるパスキーと、別の端末のパスキーを 1 つずつです。パスワードもメールでの復旧も無いので、パスキーをすべて失うと、そのアカウントには二度と入れません。
4. `admin` は 1 人か 2 人にします。`admin` は職員の付け外しとデモの保守ができるので、職員の仕事に要る権限より広くなります。`admin` を付けるのと外すのは D1 の直接の書き換えで、`role_change` に記録が残らないので、誰にいつ付けたかを別に控えます。
5. 辞めた職員は、その日のうちに `/admin` の「職員から外す」で `user` に戻します。付け替えが効くのは、セッションのキャッシュ (5 分) が切れてからです。
6. 職員のメールアドレスは、受け取れるものにします。`EMAIL_FROM` を設定してメール確認を有効にすると、確認を済ませていない職員は職員として通りません (`src/lib/staff.ts`)。有効にする前に、職員全員にメールを確認してもらいます。

## 利用者のウォレット

パスキーで作ったウォレットの鍵は、端末のパスキーの WebAuthn PRF から導きます。英単語で作ったウォレットと取り込んだウォレットの秘密は、同じ PRF で暗号化して端末に置きます。どちらもサーバーには届きません ([security.md](security.md#ウォレットの鍵-端末のパスキー))。パスキーと端末の保存はホスト名に結び付くので、別のホストで開けるのはバックアップだけです。バックアップは、パスキーで作ったウォレットなら Secret Numbers (数字の 8 組)、英単語で作ったウォレットならその単語、取り込んだウォレットなら取り込んだ形式 (Secret Numbers、family seed、英単語) です。箱の受け取り口座もこのウォレットです。

## サーバーが持つ鍵

| 秘密                 | 何を動かすか                                                                                        | 正本の置き場                                             | 使う前の確かめ方                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------- |
| `RELIEF_DEMO_SEED`   | `/relief` のデモの全口座 (寄付者・発行者・keeper・代理人・世帯)、住民票の窓口、2-of-3 の署名者 3 つ | Cloudflare の秘密と、所有者のパスワード管理の 2 か所だけ | `src/demo/keys.ts` の `reliefWallet(seed, 'issuer')` が例外を出さないこと |
| `XRPL_VERIFIER_SEED` | 検証用口座。千羽鶴の資格 (`ECO_SENBAZURU`) を出し、`xrp-ledger.toml` に載る                         | 同上                                                     | 導いたアドレスが `xrp-ledger.toml` の `[[ACCOUNTS]]` と同じこと           |
| `XRPL_FAUCET_SEED`   | testnet の faucet                                                                                   | 同上                                                     | faucet のアドレスの残高が読めること                                       |
| `RLUSD_FAUCET_SEED`  | testnet の RLUSD を持つ口座。`relief-accounts.ts --fund` が寄付者に配る                             | 所有者のパスワード管理だけ (Worker には入れない)         | 導いたアドレスが testnet の RLUSD のトラストラインを持ち、残高があること  |

- Cloudflare の秘密は書き込みだけで、値は読み出せません。正本の写しは所有者のパスワード管理に 1 つだけ置き、手元の `.env` はそこから作ります。
- `RELIEF_DEMO_SEED` を入れ替えると、デモの口座と署名者の鍵がすべて変わります。発行者は 2-of-3 を適用済みなので、入れ替える前に `--multisig --rollback --apply` で戻します ([demo/data.md](demo/data.md#発行者を-2-of-3-にする-1-回だけ))。

### 2-of-3 の署名者

| 署名者            | testnet のデモ                                    | 実運用の設計                                                                                            |
| ----------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `cosign-server`   | `RELIEF_DEMO_SEED` から導く                       | xrpeco の Worker の秘密                                                                                 |
| `cosign-reviewer` | 同上。職員 B の承認で、サーバーがこの鍵で署名する | 確認者が自分の端末に持つ。承認では、その端末で作った `Signer` を `POST /api/relief-cosign` の本文で渡す |
| `cosign-oracle`   | 同上                                              | オラクルの運営者が持つ                                                                                  |

testnet の発行者 `rHdpvXnCaV2Wx55uLfBWJfscLQVnvoE7fu` は、この 3 つを署名者とする 2-of-3 の SignerList を持ち、マスターキーは無効です。ただし 3 つの鍵はどれも `RELIEF_DEMO_SEED` から導き、サーバーが持ちます。手順は 2 人がかりでも、鍵を握るのは 1 者のままです。

## ホスト名とアカウント

パスキー (ログイン用もウォレット用も) と端末の保存はホスト名 (`xrp.eco`) に結び付き、`xrp-ledger.toml` の置き場もホストで決まります ([maintenance.md](maintenance.md#ホスト名))。

| 対象                   | 決まり                                                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 職員のアカウント       | パスキーだけのアカウント。別のホストのアカウントでは `xrp.eco` にログインできないので、`xrp.eco` で作ったアカウントに `admin` が役割を付ける。メールアドレスは 1 アカウントに 1 つで変更できない |
| 箱の主催者のアカウント | 同じく `xrp.eco` で作ったアカウントだけがログインできる。箱をアカウントの間で引き継ぐ仕組みは無い (未実装)                                                                                       |
| 利用者のウォレット     | 別のホストで作ったウォレットは、バックアップ (Secret Numbers など) で `xrp.eco` に戻す                                                                                                           |
| 検証用口座の `Domain`  | `AUTH_ORIGINS` の先頭のホスト (`xrp.eco`)。毎時の検証用口座掃除 cron (`crons/_verifier.ts`) が `AccountSet` で書く (手で送らない)                                                                |
| 発行者の `Domain`      | 付いていない。testnet の発行者は 2-of-3 適用済みなので、付けるには 2 人の署名が要り、設定ツールが共同署名で作れるのは資格の削除とマスターキーを戻す `AccountSet` だけ                            |
| サーバーの鍵と署名者   | ホストに結び付かない                                                                                                                                                                             |

WebAuthn の Related Origin Requests を使うと、別の origin から `xrp.eco` を rpID にしたパスキーを作れるかもしれません。ただし rpID の違う既存のパスキーは救えず、ブラウザの対応も確かめていないので、採っていません。
