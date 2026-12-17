# Legacy SQLite fixtures

Real databases written by released versions, built by `scripts/dev/build_legacy_fixtures.py` (the tag's own code and
requirements, the tag's own `tests/fixtures/*.xlsx`; from v2.7.0 also samples and targets). Used by the legacy
export and the migration tests. Rebuild with `uv run python -m scripts.dev.build_legacy_fixtures`.

| Tag | Latest schema migration | Result |
| --- | --- | --- |
| v2.0.29 | `8` (8 applied) | {'import_batches': 2, 'order_line_versions': 4}, 200704 bytes |
| v2.3.0 | `10` (10 applied) | {'import_batches': 2, 'order_line_versions': 4}, 258048 bytes |
| v2.5.0 | `10` (10 applied) | {'import_batches': 3, 'order_line_versions': 10}, 282624 bytes |
| v2.7.0 | `12` (12 applied) | {'import_batches': 4, 'order_line_versions': 16, 'sample_tasks': 3}, 331776 bytes |
| v2.9.1 | `13` (13 applied) | {'import_batches': 4, 'order_line_versions': 16, 'sample_tasks': 3}, 331776 bytes |
