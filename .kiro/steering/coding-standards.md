# Coding standards

- TypeScript strict mode. No `any` without a comment explaining why.
- Prefer pure functions over classes in `/core`. Return new immutable objects.
- Keep files small and focused. One concept per module.
- Use Prettier (`npm run format`) and ESLint (`npm run lint`). Both must pass before work is considered done.
- Plain-English UI labels sit next to Git terms, for example "Scenario (branch)" and "Save version (commit)".
- Never commit secrets. API keys live in server-side environment variables only.
