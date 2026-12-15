---
'@commercetools/cli-topic-integration-layer': minor
---

`extension push --force` sends `x-extension-allow-breaking-changes: true` on `PUT /extension/bundle`, so forced pushes carry the breaking-change authorization required by the server-side publish gate.
