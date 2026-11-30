---
'@commercetools/cli-topic-integration-layer': minor
---

`extension push`, `validate` and `status` say when the Experience API isn't activated, so nothing loads the bundle yet. `push` then stores the bundle without waiting for it to load. `status` shows the runtime and no longer reports a pending version as served. With a Commerce Integration Layer that can't report its runtime yet, they show a hint instead.
