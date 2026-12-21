# Public realtime load report

## Status: not run

No deployment provider credentials or public application URL were available in this environment, so the 50-client public-link measurement could not be run. No latency or delivery counts are claimed here.

The repository now has a production container definition in `Dockerfile`. Deploy it with a persistent volume mounted at `/app/data` and set `JWT_SECRET` and `ADMIN_PASSWORD` as provider environment secrets. Do not put either value in the image or source control. The server listens on `PORT` (default `3001`).

After deployment, replace `<PUBLIC_BASE_URL>` and run from the repository root:

```bash
BASE_HTTP=https://<PUBLIC_BASE_URL> CLIENTS=50 EDITIONS=3 ADMIN_EMAIL=admin@krikbuzz.live ADMIN_PASSWORD=<deployment-secret> node tests/load.js
```

Record the command output here after the run:

| Measure | Result |
| --- | --- |
| p50 | not run |
| p95 | not run |
| max | not run |
| missing balls | not run |
| duplicate balls | not run |

The current `tests/load.js` runner reports latency percentiles and detects duplicate sequence numbers. Its 50-client contract test separately checks zero gaps and duplicates over loopback; that is not a public-network measurement.
