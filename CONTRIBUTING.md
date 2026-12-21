# Contributing to Organic Marketing OS

## Set up a local copy

Use Node.js 24 and Docker with Compose. On Windows, use Docker Desktop in Linux container mode. From the repository root:

```sh
npm run setup
docker compose up -d --build
```

Open http://localhost:3000. See [Setup](docs/SETUP.md) for host development, local service ports, and troubleshooting links. Use local or synthetic data only. Never add real credentials, generated `.env` files, or customer data to a commit, issue, screenshot, or CI artifact.

## Propose a focused change

1. Read [the current handoff](START_HERE.md) and check existing pull requests so you don't duplicate work.
2. Use a separate branch. Keep unrelated formatting, dependency, and workflow edits out of the change.
3. Run `npm ci` and the relevant checks for code changes. Start with `npm test` for unit tests; see the [test strategy](docs/TEST_STRATEGY.md) for integration, browser, and recovery checks.
4. In the pull request, explain what changed, how to reproduce the original problem if relevant, which checks passed, and what remains unverified. Don't describe local or CI results as a production deployment.

For a public issue, include the affected area, expected and observed behavior, and a minimal example using synthetic data. Check [the security documentation](docs/SECURITY.md) before sharing anything that might expose private information or affect production access.

## Source and licensing

Public visibility is not a grant of an open-source license. Do not assume you have permission to redistribute or relicense the repository; verify the licensing terms with the maintainers.
