# Security policy

## Reporting a vulnerability

Please do **not** open a public issue for a security problem. Report it privately through the
repository's "Report a vulnerability" feature (GitHub private security advisories) or contact the
maintainers through the address listed on the repository profile. Include steps to reproduce, the
affected version (shown in the page header) and what you think the impact is. Use synthetic data in
your reproduction.

We aim to acknowledge a report within a week. This is a small project without a bug bounty.

## Threat model

What PII Lens defends against:

- **Exfiltration of the text by the app.** There is no backend. The CSP limits outbound connections to the
  app origin and the two hosts that serve the pinned model files. Tests assert that no request contains
  the user's text and that the CSP blocks other origins.
- **A tampered model.** Model files are pinned by commit and verified against SHA-256 hashes before
  they are cached or used. A mismatch is refused and nothing is kept.
- **Residue in output files.** DOCX output is re-read and searched for masked values. PDF output is
  rebuilt as images and checked to have no text layer or metadata.
- **Hostile input.** Detection regexes are bounded (tested against adversarial inputs), archives are size
  limited against zip bombs, and files are only read in memory.

What it does **not** defend against:

- A compromised browser, device, or extension with access to the page.
- The hosting provider and Hugging Face seeing your IP address.
- A malicious dependency update (dependencies are locked, but they are third-party code).
- Misuse: sharing output without reviewing it. The tool says so repeatedly, but it cannot prevent it.

## What counts as a vulnerability here

Most relevant: any way for user text to leave the page, any way to make the app accept an unverified
model file, any way a masked value survives in an output file the app reports as verified, and CSP
bypasses. A missed name or number is a quality limitation (see [docs/limitations.md](docs/limitations.md)),
not a vulnerability, though we want to hear about it.
