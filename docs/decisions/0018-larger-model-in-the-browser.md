# 0018 The larger model in the browser, organizations by rule, and a clearer warning

Date: 2026-12-23
Status: accepted. Changes the "browser build never has it" part of [0015](0015-desktop-app.md).

## Context

On our synthetic Spanish documents the browser app covered 91% of the personal characters with its model on and
54% without it. What it missed was mostly company, court and town council names (35% covered whole) and
10% of person names. Without the model, a small line of text was the only sign that names were left in.

## Decision

- **Organizations by rule.** Three Spanish rules: a company with its legal form, a local administration or
  court, and a proper name after a word such as Hospital or Banco. National bodies stay readable.
- **A warning next to the result** while no model is on, with the button that turns it on. Copying,
  downloading and redacting wait until every detector has finished.
- **The desktop app's larger model as an option in the browser.** It runs in its own worker and is never turned on by
  itself, not even when stored. It shows its progress, and after an edit only the changed pieces run again.
- **Its file comes from a third party.** Ours is not published where a page may fetch it (a GitHub release
  does not allow requests from other sites). `blinzl/gliner_multi_pii-v1-q8w` (Apache-2.0) is the same model with
  8-bit weights. The commit and every SHA-256 are pinned, so nobody can change it under us. On the nine
  parity texts it gives the 106 entities of the original, plus one more. A 293 MB build
  (`greg-gajda/gliner_multi_pii-v1-onnx-q8-emb4`) missed one, was as slow, and was not chosen.
- **No new network code.** transformers.js downloads it through the same verified cache. Chromium refused one
  394 MB cache entry, so files above 200 MB are stored in parts.
- **Several threads where the host allows it.** `_headers` now also sends COOP and COEP, which let
  WebAssembly use up to four threads. GitHub Pages cannot send headers, so there it uses one.

## Consequences

- Measured in headless Chromium on an 8-thread laptop, for 2,600 characters: 12 s with four threads, 20 s with
  one. The page used up to 1.7 GB of memory. The download is 411 MB.
- Not tried in Firefox, Safari or on phones. The panel says it is not for phones.
- With COEP the page cannot embed resources of other sites that do not allow it. It embeds none.
- If the project publishes its own file on Hugging Face, only the pins in `extended.ts` change.
