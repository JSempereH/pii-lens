# 0001 Stack

Date: 2026-11-08
Status: accepted

## Context

The app is a static site with no backend. It needs a review UI with many interactive
spans, a Web Worker for inference, and a strict CSP. The author also wants a clear,
reviewable codebase for a portfolio.

## Decision

- TypeScript in strict mode, plus `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.
- Vite for build and dev server, React for the UI, Tailwind CSS v4 for styling.
- Vitest (unit) and Playwright (end to end, run against the production build so the CSP is active).
- ESLint with type-aware strict rules, and Prettier.
- Python (pytest, scikit-learn, pandas) only for offline evaluation in `/eval`.

React over Svelte: the review view is a large, frequently updated list of spans with
shared state (accept, reject, merge, undo), where React's ecosystem and the author's
familiarity reduce risk. Bundle size is not the constraint here, since the model
weights dominate any download.

## Consequences

- The production build ships fonts and assets from the same origin, never inlined as `data:` URIs.
- Dev server has no CSP (HMR needs inline scripts), so privacy tests run on the built app.
