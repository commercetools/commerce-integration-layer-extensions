---
'@commercetools/cli-topic-integration-layer': patch
---

`extension validate` and `extension push` refuse a bundle whose `typeDefs` declare `Query._extensionBundle`. The platform provides that field, so such a bundle passed locally and then failed to load after the push.
