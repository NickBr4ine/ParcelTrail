# Record parcel events exactly once per key

The HTTP layer validates JSON and identifiers. SQLite stores an ordered history for each parcel. Creation starts at created. A parcel can move to in_transit then delivered, or directly from created to cancelled.

## Acceptance criteria

Replay the pickup after delivery, then reopen the database. Delivery must remain the last event and no row may be duplicated. Reusing a key with a different status must return 409. Both final states reject new transitions.

[Usage and limits](README.md) · [Security](SECURITY.md)
