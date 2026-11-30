---
'@commercetools/cli-topic-integration-layer': patch
---

`extension status` no longer reports a pending version as served. While a version is pending, `status` and `push` say that the bundle loads only once the Experience API is activated in the Merchant Center.
