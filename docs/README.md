# Documentation

Agent Replay documentation is split by purpose:

- [Plan](../PLAN.md) — scope, architecture, milestones, risks, and definition of
  done.
- [Megaprompt](MEGAPROMPT.md) — original build brief and completion criteria.
- [Core contract](CORE_CONTRACT.md) — `ReplayStore` API, error codes, and storage
  invariants.
- [Build queue](BUILD_QUEUE.md) — implementation order and stop conditions.
- [Evidence checklist](evidence/README.md) — runtime proof required before
  release claims.

## Current status

The plugin assets, demo, build/package/smoke scripts, CI workflow, server
implementation, and tests are present. Script syntax, demo, temporary build,
smoke, package, and archive checks pass. `npm test` currently fails before test
discovery, and clean import plus UI evidence remain pending. See the
[evidence checklist](evidence/README.md) for exact commands and output.
