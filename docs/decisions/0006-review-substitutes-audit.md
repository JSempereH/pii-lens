# 0006 Manual review, substitutes and audit export

Date: 2026-11-08
Status: accepted

## Context

Automated detection is imperfect, so a person must be able to correct it, choose how values
are replaced, and keep a record of what was decided without keeping the data itself.

## Decision

- **Review works on values, not offsets.** Ignoring "Madrid" ignores every occurrence, and the
  decision survives edits to the text. The key is `type + normalized value`
  (`src/core/review.ts`). Ignored findings stay visible (struck through) and can be restored.
- **Adding what was missed** is done with a list of terms (`user` layer) or a selection marked
  in the text (`manual` layer). Both match whole words, case-insensitively, everywhere, and
  both outrank rules and model in the merge ([0004](0004-merge-policy.md)). Terms live in
  memory only and are never persisted, because they are themselves sensitive.
- **Coherent substitutes** (`src/core/mask/substitute.ts`) are deterministic for
  (session seed, type, value): the same value always becomes the same fake, different values
  never share one, and the original is never emitted. IBANs and card numbers stay
  checksum-valid, phone and ID numbers keep their shape, numeric dates are shifted, email and
  URLs use `example.org`, IPs use documentation ranges. Types without a safe substitute
  (custom terms, written-out dates, unknown IBAN shapes) fall back to a tag.
  The seed is random per session and is never stored.
- **Audit export** (`src/core/audit.ts`) records versions, layers used, the mask configuration,
  and per finding: offsets, length, type, detector, rule, score, status, operator and a value
  group number. It contains no original text, **no hashes of values** (hashes of short strings
  can be guessed) and no substitute values. A test asserts this against the synthetic sample.

## Consequences and limits

- Substituted text is pseudonymized at best. Quasi-identifiers that remain (an employer, a rare
  job title, a date) can still identify a person, and anyone who obtains the seed can
  regenerate the mapping. The UI says so next to the option.
- A fake that happens to be a real person's name or a valid-looking number is possible. The
  first names and surnames come from a small fixed list of common names, and card and IBAN
  substitutes use test ranges or random digits.
- Reviewing by value cannot express "mask this occurrence but not that one". That is a
  deliberate simplification: partial masking of the same value inside one document is rarely
  what privacy review needs, and it would make the audit ambiguous.
