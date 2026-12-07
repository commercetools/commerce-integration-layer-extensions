---
'@commercetools/cli-topic-integration-layer': minor
---

`extension serve` fakes `ctx.session` from `EXTENSION_SESSION_*` (shopper, Store, Business Unit, presentment), hot-reloaded from `.env` like `EXTENSION_CONFIG_*`. It refuses a combination the platform never sends. The plugin exports the `SessionContext` type, and the `init` scaffold's `ExtensionContext` declares `session?`.
