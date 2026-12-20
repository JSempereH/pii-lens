# Contributing

Thanks for helping. This project has a few hard rules because it handles personal data and makes
promises about privacy.

## Ground rules

1. **No real personal data. Ever.** Tests, fixtures, screenshots, issues and pull requests must use
   synthetic data or data with a license that allows redistribution. Do not paste real documents into
   an issue to show a bug: describe the shape instead.
2. **No network calls with user content.** The CSP, a lint rule and tests enforce this. A change that
   needs a new outbound request needs a decision record in `docs/decisions/` and a test change.
3. **Recall over precision.** When in doubt, flag more and let the person review.
4. **Honest claims.** No "GDPR compliant", no "anonymized", no unqualified accuracy numbers.
5. **English** in code, docs, and messages.

## Setup

Node 22 or newer (`.nvmrc`), Python 3.10+ for the evaluation.

```bash
npm ci
npm run dev            # dev server
npm run check          # typecheck, lint, format check, unit tests (run this before every PR)
npm run test:e2e       # Playwright against the production build
make pdf-visual        # PDF redaction checked on rendered pages, with a gallery to look at
make eval-test         # Python tests
```

The model and its end-to-end tests are opt-in because they download about 138 MB. See the README.

## How to add a detection rule

1. Add the rule in `src/core/rules/` (regexes use the Unicode-aware lookarounds `NB` and `NA`, not
   `\b`; quantifiers must be bounded so matching stays linear).
2. If the format has a checksum, add a validator to `validators.ts` with the published test vectors.
3. Give it a score: 1.0 when a checksum validates, lower for pattern-only matches.
4. Add positive, negative and adversarial cases to `rules.test.ts`. The suite has a time budget for
   hostile inputs.
5. Document it in `docs/rules.md`, including known false positives.
6. Add the format to the synthetic generator in `eval/` and run `make eval`, so the change is measured.

## How to change the model

A new or different model needs `docs/decisions/NNNN-*.md` covering license, size, ONNX availability,
pinned commit and file hashes (see 0005), an updated `src/core/ner/model.ts`, and a fresh
`make eval` and calibration run. Never reference a branch name, always a commit.

## Pull requests

- Keep them small and focused. Add or update tests with the change.
- Explain what changed and why, and say what you did **not** verify.
- Do not weaken a test to make it pass. If a test is wrong, say why.
- Match the style: strict TypeScript, no `any`, Prettier, the ESLint config as is.
- Commit messages: short imperative summary, details in the body.

## Reporting problems

Bugs and false negatives are welcome as issues, with synthetic examples. For security problems see
[SECURITY.md](SECURITY.md).

## License

By contributing you agree that your contribution is licensed under the EUPL-1.2, like the rest of
the project.
