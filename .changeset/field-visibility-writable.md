---
'@commercetools/cli-topic-integration-layer': minor
---

Support opt-in writable custom fields (`mode: "writable"`) in `integration-layer field-visibility`:

- Add `field-visibility allow-write` and `field-visibility read-only` to opt custom fields into shopper writes and revoke write access.
- Add `--writable` to `field-visibility list`, distinguish `hidden`, `visible`, and `writable` rows, and report non-writable `notInSchema` rules accurately.
- Update `field-visibility hide`, `show`, and `set --file` to preserve and validate `mode` (replacing writable rules on `hide`, leaving writable rules intact on `show`, and rejecting writable attributes or conflicting duplicate rules in `set`).
