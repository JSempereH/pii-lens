# 0004 Merge policy for overlapping spans

Date: 2026-11-08
Status: accepted

## Context

Several rules, and later the model and the user list, can flag overlapping text. For
example an IBAN contains digit groups that look like a phone number, and a URL can
contain an email address. The policy must be explicit, deterministic and safe for recall.

## Decision

Implemented in `src/core/merge.ts` and covered by `src/core/merge.test.ts`.

1. Spans that overlap, directly or through a chain, form a cluster. Spans that only touch stay separate.
2. A cluster becomes one span covering the **union** of its range. No character flagged by any layer is left uncovered.
3. The union takes its attributes from the cluster winner, chosen in this order:
   1. Only spans of the highest layer present compete: manual, then user, then rules, then model.
   2. If one of those spans contains every other span of the cluster, it wins. Containment means it is the more complete reading, so an IBAN with a typo still beats the phone-like digits inside it.
   3. Higher score.
   4. Longer span.
   5. Type precedence: IBAN, CREDIT_CARD, ID_NUMBER, EMAIL, URL, IP, PHONE, DATE, ADDRESS, PERSON, ORG, CUSTOM.
   6. Earlier start.

## Consequences

- Recall is preserved by construction (tested). The cost is that a partial overlap can mask slightly more text than either span alone.
- A chain of overlaps can produce a long union with the type of its winner. The user reviews it in the findings list.
- The layer order (rules above model) is a starting point. Milestone 2 re-checks it against measured behavior.
