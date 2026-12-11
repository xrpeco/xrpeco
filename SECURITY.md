# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability** ([private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)). Do not open a public issue or pull request for a security problem.

Include the affected URL or file, steps to reproduce, and the impact you expect. We reply in the advisory thread.

## Scope

The app runs on the XRP Ledger testnet. Keys stay on the user's device (passkeys). The server holds only its three operational keys (`XRPL_FAUCET_SEED`, `XRPL_VERIFIER_SEED`, `RELIEF_DEMO_SEED`) and the secrets listed in [docs/en/security.md](docs/en/security.md#list-of-secrets), so reports about signing, authentication, escrow rules, and data exposure are all in scope.
