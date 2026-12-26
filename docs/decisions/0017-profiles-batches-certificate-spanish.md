# 0017 Profiles, batches, certificate and Spanish interface

Date: 2026-12-23
Status: accepted

## Context

The products people pay for in this field share four things this project lacked (`docs/similar-tools.md`):
settings per purpose, several documents at once, a readable record of what was done and, in Spain, identity
numbers masked the way the data protection authority (AEPD) recommends. The interface was only in English.

## Decision

- **AEPD masking** (`src/core/mask/aepd.ts`): four digits of the document stay, always the same ones, as in
  the authority's own examples, which are the unit tests. It applies to values shaped like a DNI, NIE or
  Spanish passport. Every other number (Social Security, case, plate) gets a bar.
- **Profiles** (`src/core/profiles.ts`): how each type is hidden, which types stay readable, and optionally
  the user's lists. A readable type is not dropped: its findings are listed, counted and can be masked one by
  one. The file never holds anything found in a document. The lists can name people, so saving them is a
  separate choice, off by default. A file with anything unknown in it is refused.
- **Batches, desktop app only** (`src/core/batch.ts`, `src/components/BatchPanel.tsx`): files or ZIPs in, one ZIP
  out. The export stays disabled until every document is reviewed or somebody accepts it. A document with
  no findings also has to be accepted, because nothing found is not the same as nothing there. A
  detector that fails makes its document fail. A document that does not pass its final check is left out and named.
  Changing the detectors or the lists analyses everything again and withdraws the acceptance.
- **File names** can hold personal data. In a batch, a name that shares a word with a masked value, or in
  which a rule finds something, becomes `document-001`.
- **Certificate** (`src/core/certificate.ts`): one HTML page without scripts, with the hash of both files, the
  check, the totals, and for each value its type, pages, reason, result and who decided. No original value.
- **Spanish** (`src/i18n`): the key of each text is the English sentence. The core still writes English, and
  its complete sentences are recognized by their fixed parts, so detection code knows nothing about languages.
  A test reads the source and fails when a sentence has no translation.

## Consequences

- In PDFs and images the AEPD style is a solid box over the whole number: the output has no text to put the
  four digits in. It hides more than the criterion asks for.
- Batches have no page view, so boxes cannot be drawn there. What was missed goes in the list of terms, or
  the document is opened on its own.
- A batch stays in memory: at most 100 files and 300 MB.
- The certificate is made by the program on the user's computer and is not signed. It is a record, not proof
  against somebody who edits it. The hash of a short, guessable original could be used to confirm a guess.
- Changing an English sentence means changing its key in `src/i18n/es.ts`; the test says which.
