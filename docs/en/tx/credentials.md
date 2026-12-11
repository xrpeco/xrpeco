# Credentials and identity

> English translation of [credentials.md](../../tx/credentials.md). The Japanese file is the source; where they differ, it wins.

Flows of the Credential (XLS-70), DID (XLS-40) and domain transactions, and the credential types. The residence credential's design is in [identity.md](../identity.md), the common rules in [transactions.md](../transactions.md), and the diagrams read as described in [Transaction flows](../transactions.md#transaction-flows).

## Disaster relief: eligibility credentials

```mermaid
sequenceDiagram
  participant C as Simulated municipality (issuer)
  participant H as Household account
  participant P as Proxy account
  participant L as XRPL ledger
  C->>L: CredentialCreate ECO_RISAI_<event> (per disaster. Expiration 37 months after the disaster. Older credentials have none)
  Note over C,L: Fee: issuer / Reserve: 1 object held on issuer while unaccepted
  alt The same account still holds the same issuer's credential of the same type
    L-->>C: tecDUPLICATE. The app treats it as already issued
  end
  H->>L: CredentialAccept (with the household's key)
  Note over H,L: Fee: household / Reserve: 1 object moves from issuer to household (freed by CredentialDelete)
  opt Elderly or low-signal household
    C->>L: CredentialCreate ECO_DAIRI (24 hours. the demo proxy has no expiry. URI `<host>/did/<issuer>/credentials/ECO_DAIRI`, older ones `<host>/proxy`)
    P->>L: CredentialAccept
    Note over P,L: Fee: issuer (Create), proxy (Accept) / Reserve: Accept moves 1 object from issuer to proxy (freed on delete)
    H->>L: AccountSet asfDepositAuth and DepositPreauth (issuer of ECO_DAIRI)
    Note over H,L: Fee: household / Reserve: AccountSet adds 0, DepositPreauth holds 1 object on household (freed on unauthorize)
  end
  opt Staff revoke a proxy (revokeProxy on POST /api/relief-ledger)
    C->>L: CredentialDelete ECO_DAIRI (the issuer deletes it before its term. Offline QRs signed earlier stop working too)
    Note over C,L: Fee: issuer / Reserve: frees 1 object on whichever side held it. With a SignerList on the issuer, it waits for 2-of-3 approval
  end
  Note over C,L: While the issuer has 2-of-3, CredentialCreate is not sent until the second signature arrives ("2-of-3 for the issuer" below)
```

Code: `src/relief/ledger.ts` (`issueEligibility`, `setUpProxyClaims`, `revokeProxy`), `src/relief/cosign.ts` (`revokeOrRequestCosign`), `src/relief/engine.ts` (`buildEligibilityCredentialTx`, `eligibilityExpiry`), `src/xrpl/credential.ts` (`credentialCreateTx`, `credentialAcceptTx`, `credentialDeleteTx`, `requireDepositAuthTx`, `preauthorizeCredentialTx`).

The `Expiration` of `ECO_RISAI_<event>` is midnight JST after the 37-month window from the disaster day closes. Article 4(2) of the Support Act Order (被災者生活再建支援法施行令 第4条第2項) sets the last application (the additional support payment) within those 37 months. The ledger does not accept an expired credential as a condition, and anyone may delete it. A disaster the scenario gives no date (the aftershock) is counted from the issue day, so it can end later than the true date but never earlier. Credentials issued before this expiry was added (hh-tanaka's, hh-nguyen's and hh-suzuki's `ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2` among them, with a URI of `<host>/relief?zone=`) carry no `Expiration` and stay until deleted.

The flow of the repeat-disaster top-up (the aftershock's credential and the top-up escrow) is in [architecture.md](../architecture.md#repeat-disaster-top-up).

## 2-of-3 for the issuer

```mermaid
sequenceDiagram
  actor A as Staff member A (requester)
  actor B as Staff member B (approver)
  participant S as Server
  participant L as XRPL ledger
  opt Initial setup (once, setup CLI)
    S->>L: SignerListSet (Quorum 2, 3 signers) and AccountSet (asfDisableMaster)
    Note over S,L: Fee: issuer / Reserve: 1 SignerList object held on issuer (freed if removed with Quorum 0)
  end
  A->>S: Request credential issuance (server key adds the 1st signature)
  S->>S: Save the request (expires in 15 minutes)
  B->>S: Approve (2nd signature, an external device signature is also accepted)
  alt Same staff member, expired, same signer, and so on
    S-->>B: Refuse. Nothing is sent
  else Two signatures are ready
    S->>L: Submit both signatures together (CredentialCreate)
    Note over S,L: Fee: issuer pays baseFee * (1 + signatures) / Reserve: 1 Credential object held on issuer (moves to household on Accept)
    L-->>S: tesSUCCESS. Close the request
    S->>L: Follow with the household's CredentialAccept and proxy setup
  end
```

The design reasons and procedures are in [architecture.md](../architecture.md#2-of-3-multisig-for-the-issuer) and are not repeated here.

Code: `src/relief/cosign.ts`, `routes/api/relief-cosign.ts`, `src/xrpl/multisig.ts` (`signerListSetTx`, `multisignFee`), `tools/demo/relief-accounts.ts`.

## Issuing and accepting credentials (residence, shop, recipient)

```mermaid
sequenceDiagram
  participant I as Issuer (simulated resident register, voucher issuer)
  participant U as Holder (resident, merchant, recipient)
  participant L as XRPL ledger
  I->>L: CredentialCreate (ECO_JUMIN, ECO_SHOP, ECO_UKETORI. expiry depends on kind)
  Note over I,L: Fee: issuer / Reserve: 1 object held on issuer while unaccepted
  U->>L: CredentialAccept (holder's key)
  Note over U,L: Fee: holder / Reserve: 1 object moves from issuer to holder
  opt Revocation or move-out expiry (crons/_residence.ts, holder, or issuer)
    I->>L: CredentialDelete (issuer deletes, holder can also delete)
    Note over I,L: Fee: submitter / Reserve: frees 1 object on whoever currently holds it (issuer before Accept, holder after Accept)
  end
```

`ECO_RISAI_<event>` and `ECO_DAIRI` are in the disaster relief diagrams above; `ECO_SENBAZURU` and `ECO_KIGAN` are in the diagrams below. `ECO_JUMIN` issuance and wallet replacement (deleting the previous wallet's credential) are sent by `routes/api/authority.ts`, and daily certificate-revocation cleanup is sent by `crons/_residence.ts`.

Code: `src/xrpl/credential.ts` (`credentialCreateTx`, `credentialAcceptTx`, `credentialDeleteTx`), `src/demo/authority.ts` (`residenceCreateTx`), `routes/api/authority.ts`, `crons/_residence.ts`.

Issuing, replacing and deleting `ECO_JUMIN` (`/api/authority`).

```mermaid
sequenceDiagram
  actor H as Resident (own wallet)
  actor T as Counter staff (staff)
  participant S as Server (/api/authority)
  participant DB as D1 (register_binding)
  participant R as Resident register account (simulated)
  participant L as XRPL ledger
  alt The person uses an identity document (POST)
    H->>S: The wallet's challenge signature, the document number (document) and the PIN (pin)
    S->>S: Check the signature is from their own wallet and check the document (verifyDocument)
  else At the counter with a copy of the resident record (PUT)
    T->>S: The record's contents and the wallet address the resident showed
    S->>S: Check the record (verifyJuminhyo). No wallet signature is required
  end
  S->>L: Read whether the resident's wallet is activated on the ledger (400 unfunded if not)
  S->>DB: Write the new wallet and a 60-second lock into the person's row (name and birth date as an HMAC). Only one request can take it, otherwise 409 busy
  S->>L: Read the ECO_JUMIN of the current wallet and of the previous wallet
  R->>L: CredentialDelete (the previous wallet's ECO_JUMIN, when the wallet changed)
  R->>L: CredentialCreate ECO_JUMIN (not sent if an identical one remains. A different or lapsed one is deleted first)
  S->>DB: If another person's row points at this wallet, delete it, and release the lock
  S-->>H: The hash and whether it is already accepted
  H->>L: CredentialAccept (with their own key. Not valid until accepted)
  opt Forget (DELETE)
    H->>S: The challenge signature for "forget"
    R->>L: CredentialDelete ECO_JUMIN
    S->>DB: Delete the binding row
  end
```

## Thank-you crane (`ECO_SENBAZURU`)

```mermaid
sequenceDiagram
  actor O as Box organizer (box wallet)
  participant S as Server (/api/senbazuru)
  participant V as Verifier account (XRPL_VERIFIER_SEED)
  participant L as XRPL ledger
  O->>S: Fetch challenge and sign request with the box wallet (campaign.senbazuru)
  S->>L: Re-check on the ledger that a payout cited in the spending report left the box
  alt Signature mismatch, unverified payout, or already busy
    S-->>O: Refuse with 403 / 409 (nothing sent to the ledger)
  else Verified (once per box, reserved in server_signing)
    V->>L: CredentialCreate ECO_SENBAZURU (URI with box ID, payout hash, donor count)
    Note over V,L: Fee: verifier / Reserve: 1 object held on verifier while unaccepted
    S-->>O: Return issued status
    O->>L: CredentialAccept (with the box's own passkey)
    Note over O,L: Fee: box / Reserve: 1 object moves from verifier to box (freed by CredentialDelete)
  end
  Note over V,L: Any crane left unaccepted for over 1 hour is deleted by the hourly verifier sweep cron (diagram below) to free the verifier's reserve
```

Code: `src/campaign/senbazuru.ts` (`senbazuruCreateTx`, `senbazuruAcceptTx`), `routes/api/senbazuru.ts`, `src/campaign/ui/SenbazuruBox.tsx`.

## Thousand cranes fulfilled (`ECO_KIGAN`)

```mermaid
sequenceDiagram
  actor O as Box organizer (box wallet)
  participant A as App
  participant L as XRPL ledger
  A->>L: Read the box's history and count 1000 gifts of at least 1 XRP
  A->>A: Build SHA-256 of the first 1000 gift hashes and the 1000th hash
  O->>L: CredentialCreate ECO_KIGAN (Issuer = Subject = box itself, URI with digest and last gift hash)
  L-->>O: Self-issued, so accepted automatically on creation (no CredentialAccept needed)
  Note over O,L: Fee: box / Reserve: 1 object held only on box (freed by CredentialDelete)
```

Code: `src/campaign/kigan.ts` (`kiganTx`, `checkKigan`, `readKigan`), `src/ui/Senbazuru.tsx` (`KiganRecordButton`).

## Pledge release (`ECO_KAIHO`)

```mermaid
sequenceDiagram
  participant Q as Quake cron (crons/_quake.ts) or drill
  participant S as Server (D1)
  participant V as Verifier account (XRPL_VERIFIER_SEED)
  participant L as XRPL ledger
  Q->>S: Release the box at JMA intensity 6- or more (D1 releasedAt and triggerNote are written first)
  V->>L: Check whether an ECO_KAIHO already exists
  opt Not yet
    V->>L: CredentialCreate (Subject box, ECO_KAIHO, URI xrp.eco/kaiho/v1/<box ID>/<trigger>)
    Note over V,L: Fee: verifier / Reserve: 1 object held by the verifier (the box does not accept)
  end
  Note over Q,L: A box whose credential failed is picked up from D1 on the quake cron's next run, at most 8 boxes a run (RELEASE_BACKFILL_MAX)
```

Code: `src/campaign/release.ts` (`issueRelease`, `backfillReleases`, `releaseLink`), `crons/_quake.ts`, `src/fate/server.ts`, `src/xrpl/credential.ts` (`CREDENTIALS.KAIHO`).

- The release is written to D1 first, and the credential follows. If it cannot be sent, the box stays released and the quake cron adds it on its next run. A drill release works the same way, sending the credential with `ctx.waitUntil` so the response does not wait.
- The credential is read as the issuer's statement, whether or not the box accepted it, so the box signs nothing. The hourly sweep (diagram below) never deletes `ECO_KAIHO`: deleting it would un-release the box.
- The trigger note in `URI` is cut at a character boundary to fit 256 bytes.
- The release screens read the ledger's `ECO_KAIHO`, accepted or not. The box page and its pledge panel read it once per page load, MCP `get_campaign` per box, and `find_campaigns` and the home list read all of the verifier's credentials in one go (the home list caches it for 60 seconds). D1's `releasedAt` only makes the box page re-read until the credential lands, and, when the ledger cannot be read, marks a home card "Release not confirmed on the ledger".

## Verifier credential sweep and Domain sync (cron)

```mermaid
sequenceDiagram
  participant C as Hourly cron (crons/_verifier.ts)
  participant F as Public testnet faucet
  participant V as Verifier account (XRPL_VERIFIER_SEED)
  participant L as XRPL ledger
  C->>L: account_info to inspect verifier account
  alt Unfunded on testnet
    C->>F: Request 100 XRP funding (initial activation)
  else Active
    C->>L: Read account_objects (credential) for unaccepted credentials issued by verifier (except ECO_KAIHO)
    C->>L: Pick up to 8 unaccepted credentials older than 1 hour
    Note over V,L: Deletes go first (a DIDSet short of reserve fails the dry run and stops the whole run)
    loop Each stale unaccepted credential (up to 8)
      V->>L: CredentialDelete (verifier deletes)
      Note over V,L: Fee: verifier / Reserve: frees 1 object held on verifier
    end
    opt Domain differs from first host in AUTH_ORIGINS
      V->>L: AccountSet (update Domain)
      Note over V,L: Fee: verifier / Reserve: 0 objects
    end
    opt The verifier's DID URI is not <first AUTH_ORIGINS origin>/did/<verifier>, its Data is not the document's VC key, or there is no DID
      V->>L: DIDSet (URI and Data. Data is the VC key multibase)
      Note over V,L: Fee: verifier / Reserve: 1 DID object held by the verifier, the first time only
    end
  end
```

Code: `crons/_verifier.ts`, `src/xrpl/verifierSweep.ts` (`sweepVerifier`), `src/xrpl/domain.ts` (`accountSetDomainTx`), `src/xrpl/did.ts` (`issuerDidUri`), `src/xrpl/credential.ts` (`credentialDeleteTx`), `src/xrpl/faucet.ts` (`fundFromPublicFaucet`). Without `AUTH_ORIGINS` the DID is left alone.

## Domain setup and box DID

```mermaid
sequenceDiagram
  actor O as Box organizer
  participant L as XRPL ledger
  actor V as Checker
  opt Two-way domain verification
    O->>L: AccountSet (set Domain to organizer host while publishing /.well-known/xrp-ledger.toml)
    Note over O,L: Fee: box organizer / Reserve: 0 objects (field on AccountRoot)
  end
  opt Name the box page and description via box DID
    O->>L: DIDSet (write DIDDocument on the box account naming the box page in service; when the description was pinned to IPFS, URI ipfs://<CID> in the same transaction)
    Note over O,L: Fee: box organizer / Reserve: 1 DID object held on box (freed by DIDDelete)
  end
  V->>L: Read the box account's Domain, toml, and DIDDocument to verify
  Note over O,V: DID alone does not prove who the organizer is. An existing DID for another purpose is not replaced
```

Code: `src/xrpl/domain.ts` (`accountSetDomainTx`), `src/campaign/ui/DomainBadge.tsx`, `src/xrpl/did.ts` (`didSetTx`, `boxDidDocument`, `boxDescriptionUri`, `didPage`), `src/campaign/ui/DidBadge.tsx`.

The box DID's `URI` gets the description's `ipfs://` only when `URI` is empty or written by xrpeco (`ipfs://`, or a page on an `AUTH_ORIGINS` host) (`boxDescriptionUri`). A `URI` set for another use is kept. Old boxes that name their page only through `URI` keep doing so through `didPage`.

## Credentials (`CredentialType`)

The `CredentialType` in `CredentialCreate` is the ASCII value written in hex. `URI` can be up to 256 bytes (`credentialCreateTx` throws if it is longer).

| `CredentialType`    | Issuer → holder                                                     | `URI`                                                                                                                                                                    | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ECO_RISAI_<event>` | Municipality (simulated) → affected household                       | `<host>/did/<issuer>/credentials/ECO_RISAI_<event>` (older credentials: `<host>/relief?zone=<zone>`; on testnet their `<host>` is a dev `localhost:<port>`, unreachable) | Confirmation of disaster damage (the condition for a disaster relief payment). Each disaster has its own type (for example `ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2`, up to 64 bytes). So a second `CredentialCreate` for the same holder, issuer and disaster is rejected by the ledger with `tecDUPLICATE` while the credential exists. `Expiration` is 37 months after the disaster (older credentials have none) ([above](#disaster-relief-eligibility-credentials)). The holder or the issuer can delete it at any time, and anyone can once it has expired, so it can be created again. A double payout is stopped by the app, not the ledger, by a keyed resident ID commitment (older grants: the unkeyed `govHash`) with `hasOpenGrant` and `hasClaimedGrant` (`src/relief/ledger.ts`). The app treats `tecDUPLICATE` as "already issued for this disaster". The older `ECO_RISAI`, from before the per-disaster types existed, is read for display, for accepting in one step, and by the demo reset, but a payout does not use it (see [Migration in transactions.md](../transactions.md#read-only-forms)). |
| `ECO_DAIRI`         | Municipality (simulated) → proxy                                    | `<host>/did/<issuer>/credentials/ECO_DAIRI` (older credentials: `<host>/proxy`; on testnet their `<host>` is `localhost:<port>`)                                         | Can receive on behalf of the person. Used in `CredentialIDs` for offline receipts. Ends after 24 hours (the demo proxy has no expiry). When staff revoke it early, the issuer sends `CredentialDelete`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `ECO_JUMIN`         | Resident register (simulated, `/api/authority`) → resident's wallet | `xrp.eco/jumin/v2/<municipality code>/<mynumber\|license\|counter>/<YYYYMMDD\|->`                                                                                        | Lives in that municipality. How to check it, and the date since which they have lived there ([identity.md](../identity.md)). Expires after 1 year. One per wallet, one wallet per person.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `ECO_SHOP`          | Voucher issuer account (legacy: donation box) → merchant            | `<host>/vouchers?issuer=<issuer>` (legacy: `<host>/c/<donation box ID>`)                                                                                                 | A merchant that accepts vouchers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ECO_UKETORI`       | Voucher issuer account (legacy: donation box) → voucher recipient   | `<host>/vouchers?issuer=<issuer>` (legacy: `<host>/c/<donation box ID>`)                                                                                                 | Chosen by this voucher issuer as a recipient. It is not proof of disaster damage. Only a municipality can confirm that.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `ECO_KIGAN`         | Donation box → the donation box itself (accepted at creation)       | `xrp.eco/kigan/v1/<SHA-256 of the hashes of the thousand donations, in order>/<hash of the thousandth donation>`                                                         | kigan (the record of a senbazuru reaching one thousand). It is not a third-party guarantee. It is a record the box writes about itself. Readers recount the hashes from the donations on the ledger to check the URI, so they do not need to trust the issuer. It is a credential so that `account_objects` finds it without reading the full history. Since it is addressed to the box itself, only the box holds the reserve.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `ECO_SENBAZURU`     | xrpeco's verification account (`XRPL_VERIFIER_SEED`) → donation box | `xrp.eco/senbazuru/v1/<donation box ID>/<payment hash>/<number of donors>`                                                                                               | A thank-you after the server has checked on the ledger a payment that a spending report cites. Issued only on a signed request from the box itself (`POST /api/senbazuru`), once per box. The box accepts it with its own passkey; any left unaccepted over 1 hour are deleted by the hourly cron (`crons/_verifier.ts`). The older form, issued from the box to donors (where the URI holds only the box ID), is also read.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `ECO_KAIHO`         | xrpeco's verification account (`XRPL_VERIFIER_SEED`) → donation box | `xrp.eco/kaiho/v1/<donation box ID>/<trigger>`                                                                                                                           | A pledge release. The box does not accept it; readers treat the box as released whether or not it was accepted. The hourly sweep never deletes it ([Pledge release](#pledge-release-eco_kaiho))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## DIDs and VCs

### What the specifications say

| Source                                                                  | What it says                                                                                                                                                                                                                                                                                                               | What it means for xrpeco                                                                                                                                   |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| XLS-70 (Credentials)                                                    | The primary verification path is "resolve the DID, then reach the VC from the DID document". A `Credential`'s `URI` pointing at the VC is optional. Anyone who holds a credential is recommended to also have a DID object                                                                                                 | A ledger Credential is not itself a W3C VC but a marker that leads to one, designed to be paired with a DID                                                |
| XLS-40 (DID)                                                            | `DIDSet` and `DIDDelete` create and delete it. `URI` points at the DID document or related data, `Data` holds public attestations, `DIDDocument` holds a W3C DID document (each up to 256 bytes, contents unchecked). Without a DID object an implicit DID document is used, and only its single key can update it or sign | A person can be `did:xrpl:1:<address>` without creating a DID object. An account with its master key disabled cannot be described by the implicit document |
| W3C DID Core v1.0 (Recommendation), DID v1.1 (Candidate Recommendation) | A DID document's `verificationMethod`, `assertionMethod`, `service` and `alsoKnownAs`. v1.1 moves these definitions to Controlled Identifiers v1.0 (Recommendation). A document is public and is no means of protecting personal data                                                                                      | Issuers' documents carry their verification keys and domains. No documents for people                                                                      |
| W3C VC Data Model v2.0 (Recommendation)                                 | A VC must have `@context`, `type`, `issuer` and `credentialSubject`. `validFrom`, `validUntil`, `credentialSubject.id` and `credentialStatus` are optional. It is secured with Data Integrity (Recommendation) or JOSE/COSE (Recommendation). Revocation can use Bitstring Status List v1.0 (Recommendation)               | Contents such as the residence or damage class can sit in a VC the person holds, with only the marker on the ledger                                        |
| DIF Well Known DID Configuration                                        | A DID document's `LinkedDomains` service and the domain's `/.well-known/did-configuration.json` link the DID and the domain in both directions                                                                                                                                                                             | The same two-way check as `Domain` and `xrp-ledger.toml`, expressed for DIDs                                                                               |
| W3C's DID registry (`methods/` in `w3c/did-extensions`)                 | `did:xrpl` is not listed. The method text is XLS-40 §3.1 (status Final)                                                                                                                                                                                                                                                    | Generic resolvers may not resolve `did:xrpl`; xrpeco resolves it by reading the ledger itself                                                              |

### Issuer DIDs

- Credential issuers (the verifier account, the mock municipality and the mock resident register) hold a DID object. Its `URI` names their DID document, `<first AUTH_ORIGINS origin>/did/<address>` (`issuerDidUri`), and its `Data` holds that document's VC key as a multibase (`vcKeyMultibase`, 48 bytes). No `DIDDocument` is written. XLS-40 says `Data` should hold public attestations; a key in it is xrpeco's own convention, and a generic `did:xrpl` resolver does not read it.
- When `Data` holds a key, a reader refuses a document that names any other key (`issuerKey`). Whoever runs the website cannot swap the document's key, because it would not match the ledger. A DID without `Data` (set before keys were anchored) takes the document's key as it is.
- `/did/<address>` (`routes/did/[address].ts`) serves documents only for issuers this deployment accepts and holds the secret of (`application/did+json`). Any other address, people included, gets 404.
- The document (`issuerDidDocument`, `src/xrpl/did.ts`) has `id` `did:xrpl:<network ID>:<address>`, an Ed25519 Multikey under `assertionMethod`, the site origin in `alsoKnownAs`, a `LinkedDomains` service, and the credential types it issues (`credentialTypes`). It never names anyone it issued to.
- The VC key is derived as a separate key from the same secret as the issuer's ledger key (`src/xrpl/issuerDid.ts`). No new secret is needed, and a VC signature cannot sign a transaction; but whoever holds the secret holds both.
- `/.well-known/did-configuration.json` returns, per issuer, a Domain Linkage Credential (JWT, valid one year) signed with its VC key: the link from the site back to the DID.
- `/did/<address>/credentials/<CredentialType>` (`routes/did/[address]/credentials/[type].ts`, `credentialTypeDocument`) returns what one credential type of that issuer means, as a W3C VC (`application/ld+json`). Its `proof` is a JWT signed with the VC key of the DID document (`JwtProof2020`, valid one year). It names no holder: the ledger Credential's `Subject` does. A type the issuer does not issue is 404. XLS-70 defines `URI` as "the URL where users can look up an associated Verifiable Credential document", so the relief credentials (`ECO_RISAI_<event>`, `ECO_DAIRI`) point their `URI` here (`credentialDocumentUri`, `src/xrpl/credential.ts`). Other credentials keep the URI formats in the credential type table, because readers parse those formats.
- This document follows VC Data Model v1.1, not v2.0: the `https://www.w3.org/2018/credentials/v1` context, `issuanceDate` and `expirationDate`. The JWT follows v1.1's JWT encoding (§6.3.1): `iss`, `nbf`, `exp`, and `sub` equal to `credentialSubject.id`. `JwtProof2020` is a convention of JWT libraries, not a W3C proof type, and no Data Integrity proof is attached. `credentialType`, `meaning` and `XrplCredentialType` are defined in no `@context`, so a JSON-LD processor does not expand them. Read the document as JSON and check the JWT.
- The verifier's DID is kept in place by the hourly sweep ([Verifier credential sweep and Domain sync (cron)](#verifier-credential-sweep-and-domain-sync-cron)). The mock municipality and the register are sent with `tools/demo/issuer-did.ts` (`URI` and `Data`; it only simulates without `--apply`). The mock municipality is a 2-of-3 with its master key disabled, so one signature is refused with `tefBAD_QUORUM` and two go through.

### Checking an issuer VC without xrpeco

A third party needs a ledger node, HTTPS and an Ed25519 verifier (WebCrypto has one). No xrpeco code or API is involved.

1. Resolve the DID (XLS-40 §3.1.4): `ledger_entry` with `did: <issuer>` on a validated ledger. `URI` (hex UTF-8) names the DID document. `Data` holds the VC key.
2. Fetch the document from `URI`. Its `id` must be `did:xrpl:<network ID>:<issuer>`. Take the `Multikey` listed in `assertionMethod`. Its `publicKeyMultibase` must equal `Data`. Strip `z`, decode base58btc, check the prefix `0xed 0x01`; the remaining 32 bytes are the key.
3. Read the credential: `ledger_entry` with `credential: { subject, issuer, credential_type }`. Check `lsfAccepted` (`0x00010000`) and `Expiration` (seconds since 2000-01-01 UTC). `URI` names the VC document. On testnet the older credentials' URI points at a dev `localhost:<port>`, so only credentials pointing at `/did/…` can be checked this way.
4. Fetch the VC. Split `proof.jwt`. The header must be `alg: EdDSA` with `kid` equal to the key's `id`. The signature must verify over `<header>.<payload>` with the key from step 2. `iss` must be the DID, `nbf` ≤ now < `exp`, `sub` must equal `credentialSubject.id`, and `vc` must equal the document without `proof`. `credentialSubject.credentialType` must equal the ledger's `CredentialType`.
5. For the domain, take the `LinkedDomains` origin from the document and fetch `<origin>/.well-known/did-configuration.json`. One JWT in `linked_dids` must verify with the same key and carry `iss` = `sub` = the DID and `credentialSubject.origin` = that origin.

Step 2 trusts the ledger, not the website: a document naming another key fails. The VC says what the type means. Who holds it is only on the ledger.

### Issuer trust in three layers

`readIssuerTrust` (`src/xrpl/issuers.ts`) returns three separate answers per issuer (`IssuerTrust`).

| Layer      | Meaning                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `did`      | The DID's `URI` names an `https://` document whose `id` is the issuer's own DID and which holds a VC key                              |
| `domain`   | The document's `LinkedDomains` origin points back at the DID in its `did-configuration.json`; the linked origin is returned           |
| `accepted` | This deployment lists it in `/api/issuers`. Only this makes xrpeco name a credential; the first two together never make it `accepted` |

`IssuerTrust` also has `anchored`. It is `true` when the DID's `Data` names the same VC key as the document, so the key is fixed on the ledger.

- Screens: `/relief` shows the mock municipality's three layers (`src/ui/IssuerTrust.tsx`).
- MCP and chat: `explain_tx` adds `issuerTrust: { accepted, did, domain }` to credential transactions (the issuer is `Account` on `CredentialCreate`, `Issuer` on `CredentialAccept` and `CredentialDelete`), and `null` to any other. It reads only for credential transactions whose issuer is on this deployment's list. An unlisted issuer gets `{accepted: false, did: false, domain: null}` without any read (the URLs come from the ledger, so no one can make this public tool fetch a host of their choosing). This site's own documents are answered in-process; others are fetched over HTTPS with a 5-second timeout (`issuerTrustOf`, `routes/api/issuers.ts`). The on-screen `IssuerTrust` reads in the user's browser and has no such limit.
- `ipfs://` DID documents are not read yet (that needs a gateway the reader trusts).

### DIDs by party

| Party                                                               | DID                                                                                                                      | Why                                                                                                                                                     |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Credential issuers (verifier, mock municipality, resident register) | A DID object whose `URI` names the document                                                                              | Anyone can trace an issuer's keys, domain and role from the ledger. The 2-of-3 mock municipality cannot be described by the implicit document (one key) |
| Donation boxes                                                      | `service` in `DIDDocument`, the description's `ipfs://` in `URI` ([Domain setup and box DID](#domain-setup-and-box-did)) | The box description is reachable from the ledger. A DID alone does not name the organizer                                                               |
| People (residents, households, proxies, recipients, donors)         | No DID object; the implicit DID `did:xrpl:1:<address>`                                                                   | A DID document is public and permanent and links activity together. It also costs a 0.2 XRP owner reserve                                               |

- Ledger Credentials stay as markers: `DepositPreauth` reads them. The `URI` formats stay too: readers parse them, and changing them would make older credentials unreadable.
- Organizing groups with their own DID and domain issuing credentials to their boxes do not exist yet.
- VCs (a later stage, not implemented): residence and damage details become W3C VCs (VCDM 2.0) the person keeps on the device. `issuer` is the issuer's `did:xrpl`, `credentialSubject.id` the person's implicit DID, and the proof uses the issuer's `assertionMethod` key (Data Integrity `eddsa-rdfc-2022`). Revocation is the ledger Credential being deleted. That is not a standard status list, so `credentialStatus` names an xrpeco type. Selective disclosure (ZKP) is a long-term ROADMAP item.

### Testnet check

| Account                                                         | Result                                                                                                                                                       |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Mock municipality `rHdpvXnCaV2Wx55uLfBWJfscLQVnvoE7fu` (2-of-3) | One signature: `tefBAD_QUORUM`. The two-signature `DIDSet` (URI and Data) is `AFF0E58FDBA700D53DD85E29C25E43CDAB617BBEB5E1D7704750D1F741F3D14F` (tesSUCCESS) |
| Resident register `rKPwcCUANwJYGm9gQJLwQkatMTo82wTayk`          | `DIDSet` (URI and Data) is `8613D53DA38DC2A16BA0BD44470FE2E4D79AC2294D55697D9F54AED2E3D0AD7E` (tesSUCCESS)                                                   |
| Verifier `rfZ3kL6Brtwqbhay2W2snfpQo2qwZjzaMA`                   | `DIDSet` (URI and Data) is `85035E7656B574EED7827D836100648E1D8D66CA984254AD6809C3D6C0F185EB` (tesSUCCESS)                                                   |
