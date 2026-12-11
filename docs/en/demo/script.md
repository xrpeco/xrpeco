# Demo video script (scene by scene)

> English translation of [script.md](../../demo/script.md). The Japanese file is the source; where they differ, it wins.

> The submitted video is v3 (`tools/demo/assemble-v2.ts --style v3`, 15 scenes, 294.5 s Japanese, 285.8 s English), in `docs/media/demo.{ja,en}.mp4`. Its wording and scenes are defined by `beatsJa` / `beatsEn` in `assemble-v2.ts` with the v3 overrides (`V3_TEXT`, `V3_CLIPS`), and its chapters are in [youtube.md](youtube.md). This document records the scenes the video films with `record.ts` and how to film them.

- Protagonist: Mrs. Sato (78), who lives alone in Sumida Ward (household `hh-sato`). The on-screen name is "Sumida ward household model A (78, single)". She is not comfortable with phones, so an accredited proxy claims for her.
- The four official layer names appear on each v2 beat's badge (`badge`, e.g. "Layer 1 · Verified eligibility · …") and on the `/relief` card headings ("Layer 1 · Verified eligibility: …" to "Layer 4 · Expiry and reversion: …").
- Recording target: production `https://xrp.eco` (testnet only). Do not touch mainnet. Only `anpi`, which writes a safety report, is recorded on a build you start yourself (so that no public report is left on production).
- Screen language: one video shows the app in one language. The Japanese video uses recordings of the Japanese screens (`film<N>`). The English video uses recordings of the English screens (`film<N>-en`, the same command plus `--locale en-US`) and is built with `--lang en`. `assemble-v2.ts` does not check a recording's language, so check that each `clip.file` in `beatsJa` / `beatsEn` points at the right run.
- A wallet's recovery words (the key itself) are never shown. `createWallet` in `record.ts` keeps the whole creation of a wallet out of the recording.
- Slogan: 「安全に託し、台帳で確かめ、直接届ける。」/ "Safe to give. Open to verify. Direct to reach."
- Narration: `assemble-v2.ts` synthesizes each sentence with edge-tts (`uvx`): `ja-JP-NanamiNeural` (`-3%`) for Japanese, `en-US-AndrewMultilingualNeural` (`-2%`) for English, pitch unchanged. It keeps leading and trailing silence and puts 0.42 s between Japanese sentences (0.55 s after one of 20 characters or fewer) and 0.38 s between English ones. `normalizeSpeech` fixes pronunciation for speech only; subtitles keep the original text. The master is normalized with `loudnorm` to `-15 LUFS`. No BGM.

## How to record

Recording is split into runs. The scenes run in order within one command. They pass along what stays in the browser (the claim code) to the next scene, so `escrow` → `claim` → `expiry` are recorded in the same run. For the detailed steps, see [checklist.md](checklist.md). Which run each scene is recorded in is each beat's `clip.file` in `tools/demo/assemble-v2.ts`.

`record.ts` writes one 1920×1080 mp4 per scene and a `.json` with the same name. The page keeps its 1280×720 layout and is drawn 1.5 times larger, so text stays sharp when enlarged. The `.json` holds what the pointer went to and the language of the screens when filmed. `assemble-v2.ts` does not read the `.json`; it uses each recording as cut by `clip.start` and `clip.end`. While something is being pointed at, it gets an orange frame and the rest of the page is a little darker.

Preparation and ledger waiting are cut out of the recording (`offCamera` in `record.ts`). That covers creating a wallet, issuing credentials, waiting for transactions to appear on the ledger, waiting for a page to finish drawing from a blank screen (`openReady`), and waiting for the explorer to finish drawing a transaction (`showTransaction`). So scenes play at the speed they were recorded.

```bash
vp run fbtee:all                       # tools will not start unless src/translations exists
vpx tools/demo/record.ts --preflight   # Read-only. If there is a FAIL, do not record
# film34: credential, alerts, box. When the credential is already issued, the take shows the CredentialCreate that issued it on the explorer (--credential-tx)
# credential: the issuer is 2-of-3, so while the household holds no credential yet the take shows the first staff member's request, the second one's approval and the two signers on the explorer
# On a local instance the seeded admin and organizer are the two staff members. On production, pass the second member's signed-in state with --storage-state-2
vpx tools/demo/record.ts --out tools/demo/out/film34 --storage-state tools/demo/out/staff.json --storage-state-2 tools/demo/out/staff2.json --scenes credential,alerts --credential-tx <CredentialCreate hash>
# film36: escrow, refusal, claim, expiry. Adds escrows (2 for Mrs. Sato). refusal sends a claim from a new wallet with no credential, and the ledger refuses it
vpx tools/demo/record.ts --out tools/demo/out/film36 --storage-state tools/demo/out/staff.json --scenes escrow,refusal,claim,expiry
# film43 / film41 / film40: eligibility, verify. verify picks film36's national escrow (its memo carries the AI record's hash, orc) with --verify-tx
vpx tools/demo/record.ts --out tools/demo/out/film43 --storage-state tools/demo/out/staff.json --scenes eligibility
vpx tools/demo/record.ts --out tools/demo/out/film41 --storage-state tools/demo/out/staff.json --scenes verify --verify-tx <EscrowCreate hash>
vpx tools/demo/record.ts --out tools/demo/out/film40 --scenes box
# film37: creates escrows, then a visitor returns an expired grant from their own wallet. That wallet is new and funded from the testnet faucet
vpx tools/demo/record.ts --out tools/demo/out/film37 --storage-state tools/demo/out/staff.json --scenes escrow,self-return
# film41a: the safety check. Recorded on a build of your own (vp run build, then vp preview; only a build has the Service Worker)
vpx tools/demo/record.ts --url <URL of your build> --out tools/demo/out/film41a --scenes anpi
vpx tools/audit.ts --out public/audit/report.json   # Grants were added, so rebuild the audit report
vpx tools/demo/assemble-v2.ts --lang ja  # demo-v2.ja.mp4 and demo-v2.ja.srt. For English use --lang en
```

If an open escrow for `hh-sato` remains, `credential` stops. Return it with "Return all expired" on `/relief`, then record again. The explorer can wait up to 60 seconds for a transaction to show Success. Until then, it is cut from the recording (`showTransaction` in `record.ts`).

`anpi` creates a new wallet with a virtual passkey (not in the recording), sends one safety report, opens the page the family sees, then cuts the signal, opens a saved page, sends one more report, and restores the signal until the report arrives. It needs the Service Worker, so it is recorded on a build, not on the development server.

### Scenes that are not in the video now

`offline-claim` (a proxy signs a Ticket without signal and another device relays it) and `voucher` (issuing vouchers, handing them out, paying at a shop) have scenes in `record.ts` but are not in the video now. Both drive the screens by their English words, so they can only be recorded on the English screens. `voucher` still issues on the box page and cannot be filmed on the current screens. To film `offline-claim`, record it to `--out tools/demo/out/film12-en` (`escrow,offline-claim`), point a `clip.file` in `beatsEn` at it, and build with `--lang en`.

- `offline-claim` takes 67 to 90 seconds to set up. During that time the 60-second international escrow passes its deadline and is returned by cron, so it cannot be recorded in the same run as `expiry`. The proxy's `ECO_DAIRI` expires after 24 hours, and at most 3 proxies can be valid across the issuer (409 `proxy_limit`). To get past the faucet, set `TURNSTILE_E2E_TOKEN` in the environment (the value is in the `xrpeco-infra` state).

## How to get transaction hashes

| Transaction                                               | Where to get it                                                                                                                      |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `CredentialCreate` / `CredentialAccept`, `DepositPreauth` | `credential` and `credential:api` in `hashes.json` under out/, written by record.ts. On screen, the green link under the step button |
| Mrs. Sato's 2 `EscrowCreate`                              | `escrow` / `escrow:api` in `hashes.json`. On screen, the `Seq #…` link on each row of the monitor table                              |
| `EscrowFinish` (with `CredentialIDs`)                     | `claim:api` in `hashes.json`. The link on the "Paid out (EscrowFinish)" row of the monitor table (`settleHash`)                      |
| `EscrowCancel`                                            | `expiry:api` in `hashes.json`. The link on the "Returned to the donor (EscrowCancel)" row of the monitor table                       |
| All of them, later                                        | `curl -s https://xrp.eco/api/relief-ledger \| jq '.grants[] \| select(.householdId=="hh-sato")'`                                     |

Explorer: `https://testnet.xrpl.org/transactions/<hash>`.

## Scenes

The recordings each `assemble-v2.ts` beat uses (`clip.file` is the source). The English video takes the same scenes from `film<N>-en`.

| v2 beat                                          | Recording (`clip.file`)                                                    |
| ------------------------------------------------ | -------------------------------------------------------------------------- |
| 01-open, 06b-repeat, 09-offline-arch, 12-closing | none (card)                                                                |
| 02-alerts, 05-credential                         | `film34/02-alerts.mp4`, `film34/01-credential.mp4`                         |
| 03-anpi                                          | `film41a/01-anpi.mp4`                                                      |
| 04-statute                                       | `film43/01-eligibility.mp4`                                                |
| 06-escrow, 07a-refusal, 07-claim, 08-expiry      | `film36/01-escrow.mp4` to `04-expiry.mp4` (escrow, refusal, claim, expiry) |
| 08b-return                                       | `film37/02-self-return.mp4` (escrow, self-return)                          |
| 10-verify                                        | `film41/03-verify.mp4`                                                     |
| 11-box                                           | `film40/01-box.mp4`                                                        |
| 13-outro                                         | none (the closing card from `wafu.ts`)                                     |

v3 (`--style v3`) writes `tools/demo/out/demo-v3.{ja,en}.mp4` (compressed into `docs/media/demo.{ja,en}.mp4`). The opening three walls and the closing trust boundary stay cards; every other scene shows the app full screen with captions. Besides the recordings above it needs two more takes (scenes proxy / return are in `record.ts`; neither sends anything to the ledger):

- `film51`: `--scenes proxy`, filmed with a fresh wallet on the device. Used for 09-offline-arch, whose narration then tells of proxy safety reports and paper vouchers (`V3_TEXT`).
- `film52`: `--scenes return --return-tx 1A4D0566D1070C4A588763FE156F677B9CF8AEF67A41CF8B89FA5735C9EC48D2`. Shows the repeat-disaster top-up's EscrowCreate on the explorer, for 06b-repeat.
- `film53`: `--storage-state tools/demo/out/staff.json --scenes eligibility`. Films the damage map, then the oracle table with its score bars. Used for 04-statute.
