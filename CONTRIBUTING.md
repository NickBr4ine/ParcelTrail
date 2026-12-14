# Contributing

Open a focused pull request against `main`. Describe the problem and verify the [acceptance criteria](SPEC.md). Keep examples synthetic and follow the [security policy](SECURITY.md).

Cover fixes with a regression test and update the README for contract changes. Run from the project root on Node.js 22.14 or newer.

```sh
npm ci --ignore-scripts
npm audit --audit-level=high
npm test
npm run build
```

Use a disposable database. Repeat the pickup in the README after delivery and verify the history after restarting.
