# Our Forever Museum — hardened Three.js + Node.js build

This project is a browser-based 3D museum using Three.js, Node.js and Socket.IO. It is **not a Unity project**.

## Requirements
- Node.js 18 or newer
- npm
- A host that supports long-lived Node.js processes and WebSocket connections

## Run locally

```bash
npm install
```

PowerShell:
```powershell
$env:ADMIN_KEY="replace-with-a-long-random-secret"
npm start
```

macOS/Linux:
```bash
ADMIN_KEY="replace-with-a-long-random-secret" npm start
```

Open `http://localhost:3001/admin`, enter the same admin key, and create the two invitation links. Send the male link to the male player and the female link to the female player. For two phones, deploy the server and use its public HTTPS URL.

## Environment variables

| Variable | Required | Default | Purpose |
|---|---:|---|---|
| `ADMIN_KEY` | Yes for link creation | empty | Protects the admin API |
| `PORT` | No | `3001` | HTTP port |
| `INVITE_DAYS` | No | `30` | Invitation lifetime |
| `ROOMS_FILE` | No | `./rooms.json` | Persistent room data file |
| `ALLOWED_ORIGIN` | No | `*` | Socket.IO CORS origin |
| `MAX_MOVE_SPEED` | No | `9` | Server-side movement sanity limit |
| `PAIR_TIMEOUT_MS` | No | `30000` | Paired-action request timeout |

Use a strong unique `ADMIN_KEY`. In production, set `ALLOWED_ORIGIN` to your exact site origin, e.g. `https://museum.example.com`. Use HTTPS. Do not commit secrets or `rooms.json` to source control.

## Invitation security changes
- Invitation tokens are SHA-256 hashed before being stored.
- Legacy `rooms.json` files containing raw tokens are migrated to hashes when loaded.
- Server role is derived from the invitation token; client role cannot override it.
- Server rejects implausible movement jumps.
- Paired interaction requests expire.
- Room writes use a temporary file and atomic rename where supported.

**Important:** The raw invitation links are shown only once when a room is created. If you lose them, create a new room. Keep the `rooms.json` file and persistent disk protected because it contains hashed invitation credentials and private room state.

## Tests

```bash
npm test
npm run check
```

The tests cover admin authorization, distinct invitation links and hashed-token persistence. They are a baseline, not a complete browser or two-phone end-to-end test.

## Deployment
Deploy this folder to a Node host such as Render, Railway or a VPS:
- Build command: `npm install`
- Start command: `npm start`
- Set `ADMIN_KEY` and `ALLOWED_ORIGIN`
- Attach a persistent disk and set `ROOMS_FILE` to a path on that disk
- Ensure WebSocket connections are supported

Do not rely on an ephemeral filesystem for persistent rooms. A free host may sleep or restart, interrupting live sessions.

## Current limitations — do not mistake these for completed features
The current client still uses stylized procedural placeholder characters rather than finished custom rigged avatars. Uploaded photos, music and videos are currently browser-local and are **not** stored in shared cloud storage. Memory captions are also client-side, not database-backed. The project does not yet include PostgreSQL, a cloud media bucket, production monitoring, or a verified mobile/browser end-to-end test. Those require additional implementation and deployment credentials/assets.
