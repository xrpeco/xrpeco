# Identity and address verification

> English translation of [identity.md](../identity.md). The Japanese file is the source; where they differ, it wins.

This is the design for holding an address as the XRPL Credential `ECO_JUMIN` (住民票 / resident record). It follows Japan's public identity checks and disaster-victim support procedures. The ledger form is in [transactions.md](transactions.md). The remaining trust is in the "Address Credential" row of [security.md](security.md#remaining-trust-and-risks).

## What it proves

xrpeco holds no personal information. It trusts the Credential on the ledger and the certifying authority that issued it: the municipal resident register and the operators of the public personal authentication (公的個人認証). Documents, PINs, names and dates of birth go to the certifying authority. No xrpeco product code stores any of them. On testnet, the same deployment runs a stand-in for the authority (`src/demo/authority.ts`, `routes/api/authority.ts`). Product code calls only the revocation check (`certificateRevoked` in `crons/_residence.ts`). In production, an outside API replaces it.

The ledger records only `xrp.eco/jumin/v2/<municipality code>/<verification method>/<date>`. It does not record names, dates of birth, or card numbers.

| Verification method (`method`) | Source document                                                                                 | What it proves                                                                                                                                                                                                                        | Date                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `mynumber`                     | Signing certificate of the My Number Card (public personal authentication)                      | The holder's identity and current address. The signing certificate holds the four basic items (name, address, date of birth, sex), and it expires when the address changes ([Ministry of Internal Affairs and Communications][jpki]). | The certificate's issue date. The holder is treated as living there from this date. |
| `license`                      | IC chip of a driver's license                                                                   | The holder's identity. The address on the chip is the one at issue. Later moves are written on the back, so it is not necessarily the current address.                                                                                | None (`-`)                                                                          |
| `counter`                      | Copy of the resident record (住民票の写し), checked by a staff member at a city or shelter desk | The address, and the date the address was set. There is no photo, so it is checked together with a document that has one. Copies issued within the last 90 days are accepted.                                                         | The date the address was set                                                        |

- A signing certificate expires when the holder moves ([J-LIS][jpki-faq]). The daily check (`crons/_residence.ts`) removes any `ECO_JUMIN` issued from a certificate it finds expired. It does not wait for the one-year expiry.
- A license-only credential has no date. It cannot be used for benefits that ask whether the holder lived there on the day of the disaster.
- The law does not set how long a copy of the resident record stays valid. The party that receives it decides. Many desks use 3 months, so this design uses 90 days ([Bunkyo City][juminhyo]).
- Remote identity checks are moving to IC chip reads or electronic certificates. A revision to the enforcement rules of the Act on Prevention of Transfer of Criminal Proceeds is set to end the method that sends an image of the card face and a selfie in April 2027 (secondary source: [One Asia][ekyc]). For that reason, no verification by sending an image is built.

## One wallet per person

- The key the register uses to tell people apart is an HMAC of their name (in katakana) and date of birth. Every document contains these, so when a person verified with the card later verifies with a license on another wallet, the old wallet's credential is removed as the same person.
- This HMAC exists only in the certifying authority's records (`register_binding`, and on testnet a simulated table in the same D1). It does not appear on the ledger or in xrpeco product tables. Two people with the same name and date of birth collide. A real register tells them apart by the resident's municipal number.
- When checks for the same person arrive at the same time, a lock on the row (`pendingUntil`) lets only one through.

## Mapping to government procedures

| Public procedure                                                                                                                                | Form in xrpeco                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Basic Resident Register (住民票)                                                                                                                | `ECO_JUMIN`. Issued by the municipal resident register (simulated, `/api/authority`)            |
| Disaster victim certificate (罹災証明書, the municipal head certifies the extent of damage to a home)                                           | `ECO_RISAI_<event>`. One per disaster                                                           |
| Livelihood recovery support money for disaster victims (applied for with a disaster victim certificate and resident record, paid to an account) | Donor's Escrow (`/relief`). The recipient is the household's wallet                             |
| Shelter reception (My Number Card, driver's license, reception IC card)                                                                         | The counter path (`/relief`, "counter") and the proxy flow for people without a card (`/proxy`) |

- The damage classes on a disaster victim certificate are: total collapse (全壊), large-scale semi-collapse (大規模半壊), medium-scale semi-collapse (中規模半壊), semi-collapse (半壊), quasi-semi-collapse (準半壊), and below quasi-semi-collapse (partial damage, 一部損壊) ([Cabinet Office operating guidelines][shishin]). A disaster victim certificate waits for a survey of each home, so issuing it takes time.
- The amounts of the livelihood recovery support payment are in the table at [architecture.md#statute-based-payment-rules](architecture.md#statute-based-payment-rules) ([Cabinet Office][shienkin]). The application deadline is 13 months after the disaster for the base payment and 37 months for the add-on payment.
- `/relief` does not replace the public payments. It pays the amounts in Article 3 of the Act on Support for Livelihood Recovery of Disaster Victims early, through each donor's own Escrow. It fills the gap until a disaster victim certificate is issued.
- A municipality can look up its own resident register directly, so issuing `ECO_RISAI` does not need `ECO_JUMIN`. `ECO_JUMIN` is useful to parties that cannot see the register: donors, reception for people who evacuated to another city, and shops. In the list of uses of a donation box, if the recipient holds this credential, it shows "<ward> resident (method)".

## What is replaced with real systems

| Simulated part                             | Real system                                                                                                                                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verifyDocument` (`src/demo/authority.ts`) | API of the operator of the public personal authentication platform. The card, password and name do not reach xrpeco. Only the ward and date are returned      |
| `certificateRevoked`                       | Revocation check from the same operator                                                                                                                       |
| Resident register key (`JUMIN_ROLE`)       | Key that the municipality's resident office holds on its own device or in an HSM. The issuer address is published in the municipal domain's `xrp-ledger.toml` |
| Test documents (`TEST_DOCUMENTS`)          | Delete                                                                                                                                                        |

For a private operator to verify signing certificates, it must go through procedures such as certification by the competent minister. The testnet app here has not gone through those procedures.

[jpki]: https://www.soumu.go.jp/kojinbango_card/kojinninshou-01.html
[jpki-faq]: https://www.jpki.go.jp/faq/digital_id.html
[juminhyo]: https://www.city.bunkyo.lg.jp/b013/p000301.html
[ekyc]: https://oneasia.legal/18132
[shishin]: https://www.bousai.go.jp/taisaku/pdf/r605shishin_all.pdf
[shienkin]: https://www.bousai.go.jp/taisaku/hisaisyagyousei/pdf/kakusyuseido_tsuujou.pdf
