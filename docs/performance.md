# Performance

Where the time goes, and what was done about it. Measured in headless Chromium on one machine, so
read the numbers as proportions, not as what a phone or a laptop will do.

## What is slow

The rules layer and the page itself are not. With the model off, a keystroke costs about 25 ms to
draw, the same with 550 or 16,500 characters. The cost is the language model: it runs as
single-threaded WebAssembly (the larger model uses more threads where the host sends the headers for it, see
`docs/decisions/0018`), about 1.2 s for a short note and several seconds for a page.
Loading the stored model into a session takes about 9 s after the page opens, in a worker.

## What was changed

1. **Sequences already analysed are not run again** (`src/core/ner/cached-backend.ts`). A text is
   read in windows from its start, so after an edit at the end every earlier window is the same
   sequence of tokens and its answer is reused. The same applies when only a threshold, a custom
   term or the allowlist changes. The answer for a sequence never depends on anything else, so the
   output is identical to an uncached run.
2. **Windows of 256 tokens instead of 512** (overlap 32 instead of 64). A smaller window means less
   to recompute after an edit and less attention work. Same four data sets as in
   `eval/external/README.md`, window 512 against 256: character recall 84.5 to 85.0 (MultiGraSCCo),
   90.6 to 91.0 (Nemotron), 86.8 to 86.8 (Gretel), 97.45 to 97.45 (own holdout); entity precision
   80.0 to 79.2, 63.4 to 63.3, 72.9 to 72.8, 96.5 to 96.5. Model time over the sets went from 185 to
   140 s, 130 to 122 s, 30 to 40 s, 69 to 69 s.
3. **A request cancelled while it waited never starts** (`src/core/ner/job-queue.ts`). Before, typing
   during a long pass queued one full pass per pause, and the cancel message found nothing to
   cancel, so every outdated pass ran to the end before the current one began.

## Result

Time for the model to answer after typing at the end of a text that was already analysed
(includes a 0.4 s wait in the test):

| Text length    | Before | After |
| -------------- | ------ | ----- |
| 552 characters | 1.2 s  | 1.2 s |
| 2,208          | 3.3 s  | 0.8 s |
| 6,624          | 9.3 s  | 0.5 s |

A short text costs the same: it is one window. An edit in the middle recomputes the windows after
it. The first analysis of a long text costs what it always did.

## What was tried and not kept

Analysing line by line with a cache per line. It made edits cheap everywhere, but it changed what
the model finds: on MultiGraSCCo entity precision fell from 80.0 to 65.4, because short lines with no
context make the model invent organizations and places.

## Not done

Faster inference itself (a multi-threaded or WebGPU build, a smaller model) and moving the first
analysis off the critical path. Both would help most for the first pass on a long document.
