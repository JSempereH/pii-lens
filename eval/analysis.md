## Reading the results

These are the conclusions we draw, and the ones we deliberately do not.

### What the numbers support

1. **The two layers are complementary, and the combination is much better than either.**
   Rules alone mask 58% of the personal characters and the model alone 41%, together 97.4% (95% interval
   97.3 to 97.6), at 98% precision. A naive "regexes plus capitalized words" script reaches 74.5%
   recall but at 63% entity precision (the rules reach 95%): checksums and validators are what make
   the rules usable without drowning the reviewer.
2. **Quantization is free here.** int8, fp16 and fp32 give the same recall and F1 to within a tenth of a
   point, far inside the intervals. int8 is 4 times smaller than fp32 and about 35% faster in the same
   runtime. We ship int8.
3. **On properly cased text the model is strong, and the default threshold is already near its ceiling.**
   Person recall is 99.8%, organizations 99.2%, places 100%. Lowering the threshold to the floor
   (the "Maximum recall" profile) buys at most 0.3 points on cased text. What remains missed are
   entities the model scores at about zero, and no threshold reaches those. Review, the term list and
   the rules are the tools for them.
4. **Casing was the model's blind spot, and recasing fixes most of it on this data.**
   The cased model scored about zero on person names in all-lowercase text, so character recall for the
   combined system was 57.6% for lowercase and 63.9% for uppercase text, and no threshold could change
   that. Showing the model each word in Title Case in sentences that have no capitals (ADR 0009) lifts
   those to 93.8% and 92.6%, at a cost of 0.4 points of precision on normally cased text. A fresh split
   (seed 303, generated after the change) gives the same picture: lowercase 60.6% to 93.6%, uppercase
   68.9% to 94.4% (`docs/results.md`). Deciding per sentence, and not for the whole text, is what makes
   a short phrase such as "maria sanchez" work. A lowercase name inside a normally cased sentence
   ("Hola, soy maria sanchez y vivo en Madrid") is only caught by the two recall profiles, which also
   read every lowercase word in Title Case: on the test split that left recall unchanged and lowered
   entity precision from 95.9% to 92.2%, and reading Title Case words everywhere without keeping the
   original reading cost recall (98.1% to 95.7%), so it is not the default. Lowercase and uppercase
   text is still 4 to 6 points behind normally cased text, and the test text was produced by
   lowercasing or uppercasing normal sentences. Real lowercase text is messier, so the app still warns.
5. **The conformal calibration works as theory says, and the evidence is in the re-split table.**
   Averaged over 500 random re-splits the miss rate equals the target (for example 0.99% against a 1%
   target for persons). But a _single_ calibration lands within the target only 53 to 64% of the time, with
   a 5th to 95th percentile of roughly 0.6% to 1.5% at a 1% target. Our one fixed split for persons at
   1% landed at 1.8% (interval 1.3 to 2.4), past the 95th percentile of that range, and is reported as
   a failure above rather than hidden. The reason for the wide spread is that the synthetic names come
   from small lists, so entities are strongly correlated inside the data. Expect real calibrations to
   be as lumpy or lumpier, and treat any single calibration as an estimate.

### What the numbers do not support

- **Real-world accuracy.** The data is synthetic, written by the same author as the rules, with
  templates and name lists that are far less varied than real text. Structured types (email, IBAN,
  cards, IP, URL: 99 to 100% recall) are flattered. Treat this as a regression test and a way to
  compare variants.
- **Generalization of the model numbers.** The model was trained on news corpora. On real emails,
  contracts or medical notes we expect lower recall, and have not measured it.
- **Calibration outside this data.** The guarantee needs exchangeability. It is verified here only for
  new documents drawn from the same generator, and it visibly fails for lowercase and uppercase text.
- **Comparison with other tools.** Presidio (default configuration) was run on the same documents in
  English, Spanish and French (`eval/comparison/README.md`). Its configuration is untuned, German was
  not compared, and the data was written for this tool, so the gap is an upper bound. No spaCy pipeline
  of our own and no commercial service was run, and we make no claim about them.
- **Browser speed.** Latency was measured with native onnxruntime in Node. The browser (WASM, one thread)
  is slower and was not benchmarked.
- **Places and street addresses.** The `LOC` precision above (about 59%) is computed against place names
  only. The model also tags street names inside full addresses, which are personal data but are not
  counted as correct in that column. Whole street addresses are mostly not detected: ADDRESS recall is
  99% only because overlapping a place or street name counts, and rules alone find 17%.
- **Other languages and formats.** French dates and phone numbers were added after the first
  evaluation showed them missing (French went from 85.2% to 96.7% character recall). Italian, Portuguese
  and other formats are still not covered. The context rules (`id.keyword`, `phone.context-digits`) were
  tested on phrases from the same generator that wrote them, so their numbers are flattering.
- **DOCX and PDF output.** These are tested with small synthetic files (see `docs/decisions/0007`), not
  with a corpus of real office documents, and PDF box placement is estimated.

### Known follow-ups

Italian and Portuguese rules; an independent licensed real-data test set; browser latency
numbers; a tuned open-source baseline; a more diverse generator so calibration
spreads shrink.
