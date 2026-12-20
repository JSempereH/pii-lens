# 0003 License

Date: 2026-11-08
Status: accepted (supersedes the initial MIT choice)

## Context

The project is a European, privacy-focused tool. The author prefers a copyleft licence
that is native to EU law, available in all EU languages, and still compatible with
widely used licences.

## Decision

European Union Public Licence v. 1.2 (EUPL-1.2, SPDX identifier `EUPL-1.2`) for the
source code. The full text is in `LICENSE`.

Model weights and datasets keep their own licences, which are documented per asset in
their decision records and in the evaluation docs. Anything with a non-commercial or
share-alike restriction must be called out in the README.

## Consequences

- Modified versions that are distributed, or offered as a network service, must make their source available under EUPL-1.2 or a compatible licence listed in its Appendix.
- Dependencies must be compatible. Current runtime dependencies are permissive (MIT and similar) and the bundled fonts are under the SIL OFL 1.1, which is compatible with bundling in a EUPL work. Check every new dependency, and every model, before adding it.
- Contributions are accepted under the same licence.
