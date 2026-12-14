# ParcelTrail

A local TypeScript API for exploring what happens when parcel updates arrive twice, out of order, or after a restart. The service records fictional parcels in SQLite and uses only built-in Node.js modules at runtime.

## Run locally

Use Node.js 22.14 or newer and npm. Node 22 may print an experimental warning for `node:sqlite`.

```sh
npm ci
npm run build
npm test
npm start
```

The server binds to `127.0.0.1` on port 3100. Set `PORT` to change the port and `PARCEL_DB` to choose a database file. The default is `parcels.sqlite` in the working directory. Use `PARCEL_DB=:memory: npm start` for a disposable session.

## Retry a pickup after delivery

In another terminal, run the following against a fresh database.

```sh
url=http://127.0.0.1:3100/parcels
curl -i "$url" --json '{"id":"box-42"}'
curl -i "$url/box-42/events" --json '{"eventId":"pickup-1","status":"in_transit"}'
curl -i "$url/box-42/events" --json '{"eventId":"drop-1","status":"delivered"}'
curl -i "$url/box-42/events" --json '{"eventId":"pickup-1","status":"in_transit"}'
curl -s "$url/box-42"
```

The first three writes return 201. The retry returns 200 with `duplicate: true`. The parcel is still delivered, and its history still has three entries. Restart with the same database to repeat the GET.

## HTTP contract

| Request | JSON body | Successful response |
| --- | --- | --- |
| POST /parcels | `{"id":"box-42"}` | 201 with the new parcel |
| GET /parcels/:id | None | 200 with the current parcel |
| POST /parcels/:id/events | `{"eventId":"pickup-1","status":"in_transit"}` | 201 with the parcel and `duplicate: false`, or 200 with the current parcel and `duplicate: true` |

A newly created parcel looks like this.

```json
{
  "id": "box-42",
  "status": "created",
  "history": [
    {
      "position": 1,
      "eventId": null,
      "status": "created",
      "recordedAt": "2030-01-10T09:00:00.000Z"
    }
  ]
}
```

- IDs are lowercase ASCII letters and digits, optionally separated by single hyphens, up to 64 characters. Supply exactly the JSON fields shown.
- Allowed paths are `created → in_transit → delivered` and `created → cancelled`. Both final states are immutable.
- Retry keys belong to a single parcel. Reusing a key with the same status is safe even after subsequent changes. A different status under the same key conflicts.
- Errors have the shape `{"error":"message"}`. Invalid input returns 400, unknown parcels or routes return 404, and duplicate parcel IDs, conflicting keys or illegal transitions return 409. Bodies over 8 KiB return 413.

## Design and limits

The last history entry determines the current status. Each write starts a SQLite immediate transaction before reading the history, checks for retries before checking transitions, and appends at most one row. Per-parcel positions preserve order even when timestamps coincide. A unique constraint on the parcel and event ID prevents duplicate keys.

Tests use temporary databases and real HTTP requests, including simultaneous retries and reopening the same database. Synchronous SQLite operations block the event loop. This demo targets local use, has no authentication and does not contact carriers. Use synthetic data only.
