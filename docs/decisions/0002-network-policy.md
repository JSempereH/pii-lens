# 0002 Network policy

Date: 2026-11-08
Status: accepted

## Context

The central promise is that no document or text leaves the device. A promise made only
in the README is not enough, so it is enforced mechanically at several levels.

## Decision

1. **CSP** (`config/csp.ts`, single source of truth): `default-src 'none'`, no JS eval,
   no inline scripts, `connect-src 'self'`. Delivered as a meta tag on every build and as
   a `_headers` file (with `frame-ancestors 'none'`) for hosts that support headers.
2. **Lint**: `fetch`, `XMLHttpRequest`, `WebSocket` and `EventSource` are restricted globals.
3. **Unit test** (`src/__tests__/no-network.test.ts`): parses all application code with the
   TypeScript compiler and fails on any network primitive outside an explicit allowlist.
4. **End-to-end test**: loads the production build, asserts every request is same-origin,
   and asserts the browser blocks a cross-origin POST.
5. **No analytics** that read content. None are included.

## Amendment (milestone 2)

The one exception is downloading the NER model files ([0005](0005-ner-model.md)):

- `connect-src` now also allows `https://huggingface.co` and `https://*.hf.co` (large files
  redirect to a regional CDN host such as `us.aws.cdn.hf.co`). Nothing else.
- The no-network test allowlist stays **empty**. Our code has no network primitive at all;
  transformers.js downloads inside the dependency, and the CSP bounds where it can go.
- `src/__tests__/model-containment.test.ts` restricts the inference libraries to two files
  and worker creation to one hook.
- Only files whose SHA-256 matches a pinned table are ever cached or used. Every request is
  for the pinned commit (the library's unpinned metadata probe is answered from the cache layer).
- Nothing is requested until the user clicks. E2E tests assert that the text never appears in
  any request, that model requests are GET-only, and that a tampered file is refused.
- The ONNX runtime (28 MB wasm) is self-hosted. `blob:` scripts stay forbidden, so the
  library's wasm cache (which imports the loader through a blob URL) is disabled.

## Consequences

- Adding any outbound call requires changing a test and a decision record, which makes it visible in review.
- The static scan is a guardrail, not a proof. Indirect access (for example through a dependency) is covered by the CSP.
