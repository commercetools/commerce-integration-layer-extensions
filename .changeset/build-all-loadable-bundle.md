---
'@commercetools/cli-topic-integration-layer': patch
---

`extension build --all` produces a bundle that the extension can load. Before, the combined bundle carried the federation `_service` field, and loading failed with "Field "Query._service" can only be defined once". `extension validate` now also refuses such a bundle.
