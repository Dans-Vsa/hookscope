# hookscope

A self-hosted webhook inspector. Create an inbox, point a webhook at its URL, and see exactly what was sent: method, path, query, headers and body.

Everything stays on your machine, in one SQLite file. There are no npm dependencies.

## Features

- [x] Inboxes with unguessable capture URLs that accept any HTTP method and sub-path
- [x] Headers stored with their original order, case and duplicates
- [x] Text and binary bodies kept byte for byte, with a raw download
- [x] JSON API to list, page through, read and clear captured requests
- [x] Limits: 1 MB per body, newest 500 requests per inbox
- [ ] Live web dashboard
- [ ] Replay a request to another URL, custom responses, signature checks
- [ ] CI and v1.0.0 release

## Tech stack

Node.js 22.13 or newer, using only built-in modules: `node:http`, `node:sqlite` and `node:test`.

## Setup

```powershell
git clone https://github.com/Dans-Vsa/hookscope.git
cd hookscope
npm start
```

The server listens on `http://127.0.0.1:4600`. There is nothing to install.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `4600` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on |
| `HOOKSCOPE_DB` | `data/hookscope.db` | Path of the SQLite file |

## Usage

With the server running, open a second PowerShell window.

Create an inbox:

```powershell
$inbox = Invoke-RestMethod http://127.0.0.1:4600/api/inboxes -Method Post -Body '{"name":"Orders"}'
```

Send it a webhook:

```powershell
Invoke-RestMethod "http://127.0.0.1:4600/in/$($inbox.id)/orders?test=1" -Method Post -ContentType 'application/json' -Body '{"total":5}'
```

See what arrived:

```powershell
Invoke-RestMethod "http://127.0.0.1:4600/api/inboxes/$($inbox.id)/requests"
```

## API

| Method | Path | Result |
| --- | --- | --- |
| any | `/in/:inbox` and `/in/:inbox/*` | Captures the request |
| `GET` | `/api/inboxes` | Lists inboxes with request counts |
| `POST` | `/api/inboxes` | Creates an inbox; optional JSON body `{"name": "..."}` |
| `DELETE` | `/api/inboxes/:inbox` | Deletes an inbox and its requests |
| `GET` | `/api/inboxes/:inbox/requests` | Lists requests, newest first; `limit` (1 to 200) and `before` (a request id) page through them |
| `DELETE` | `/api/inboxes/:inbox/requests` | Clears an inbox |
| `GET` | `/api/requests/:id` | One request with headers and body; `bodyEncoding` is `utf8` or `base64` |
| `GET` | `/api/requests/:id/body` | Downloads the raw body |

Errors are JSON: `{"error": "..."}`.

## Security

The API has no login. It only answers requests whose `Host` is `localhost`, `127.0.0.1` or `[::1]`, so a tunnel that keeps its public host name exposes the capture URLs but not the API. Do not let the tunnel rewrite `Host` to `localhost`, and keep `HOST` on `127.0.0.1`: a client that can reach the port directly can send any `Host` it likes.

Captured requests can contain secrets such as tokens. They are stored unencrypted in the SQLite file.

## Project structure

```
src/server.js   Reads the settings, opens the database, listens
src/app.js      Routes and validation
src/http.js     Body, header and JSON helpers
src/store.js    SQLite schema and queries
test/           Tests for the store and the HTTP server
```

## Tests

```powershell
npm test
```

## License

[MIT](LICENSE)
