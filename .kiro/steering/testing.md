# Testing rules

- Engine code in `/core` requires property-based tests with fast-check alongside unit tests (Vitest).
- Property IDs P1 to P15 are defined in the PRD, section 14. Name tests with their property ID, for example `P5: ...`.
- Record shrunk counterexamples from real bugs as permanent regression tests.
- Run `npm test` from the repository root before finishing a task.
- Do not add UI end-to-end tests until the matching screen exists.
