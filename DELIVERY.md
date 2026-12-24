# DELIVERY

## What was built

A local MCP server over stdio for NetEase 163 mail, written in TypeScript on Node.js:

- `@modelcontextprotocol/sdk` 1.32.3 for the MCP server and stdio transport
- `imapflow` for IMAP (read), `nodemailer` for SMTP (send)
- `mailparser` for MIME parsing, `html-to-text` for HTML-to-text conversion, `zod` for tool schemas

Scope: the INBOX only. There are no Sent, Drafts or other folder tools, and no delete, move or flag operations.

Layout:

```
src/
  index.ts              stdio entry point
  server.ts             registers the six tools
  deps.ts               default wiring (env config, IMAP reader, SMTP sender)
  config.ts             environment variables -> config
  errors.ts             error type, secret redaction
  imap/inbox-reader.ts  IMAP session: login, ID, read-only inbox, list/search/fetch
  smtp/sender.ts        SMTP transport and error mapping
  mail/                 headers, summary, message parsing, search criteria,
                        filenames, storage, compose, reply planning
  tools/                one module per tool plus shared helpers
scripts/verify-stdio.mjs  standalone stdio probe (initialize + tools/list)
tests/                  Vitest suite with fake IMAP server and loopback SMTP sink
```

Other deliverables: `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.test.json`, `vitest.config.ts`, `.gitignore`, `README.md`, and the built `dist/`.

## Tool list

| Tool | Purpose |
|---|---|
| `list_inbox_messages` | Recent INBOX messages, newest first (`limit`, `offset`, `since`) |
| `search_inbox` | Search by `from`, `subject`, `keyword` (IMAP `TEXT`), `since` / `before`, with `limit` / `offset` |
| `read_message` | Headers, text body, optional HTML, attachment list; never marks the message as read |
| `download_attachment` | Saves one attachment by index or filename under the attachment directory |
| `send_email` | New email with `to` / `cc` / `bcc`, subject, text, optional HTML and attachments |
| `reply_email` | Reply by uid with `In-Reply-To`, `References`, `Re:` subject and optional `reply_all` |

Sending safety:

- Both send tools refuse to send unless `confirm: true`.
- `dry_run: true` returns the composed draft, MIME headers and size without opening any SMTP connection.
- The tool descriptions state that the client must show the full draft and get explicit confirmation first.
- There is no automatic or background sending.

## How to run

```bash
npm ci
npm run build
node /path/to/netease-163-mail/dist/index.js
```

Credentials come from `NETEASE_163_EMAIL` and `NETEASE_163_AUTH_CODE` (optional host, port and attachment directory overrides are documented in `README.md`). The server starts without credentials; tool calls then report the missing variables.

## How to run the tests

```bash
npm test              # build + vitest run
npm run typecheck     # tsc over src/ and tests/
npm run verify:stdio  # stdio initialize + tools/list without credentials
```

## Test results

`npm test` (Node v24.24.0, Vitest 5.1.2): **12 test files, 164 tests, all passing**.

| Test file | Covers |
|---|---|
| `config.test.ts` | Defaults, overrides, trimming, validation, no secret in errors |
| `errors.test.ts` | Secret redaction and error description |
| `filenames.test.ts` | Filename sanitization, path containment, safe saving |
| `search.test.ts` | Date parsing, criteria building, rendered IMAP search |
| `parsing.test.ts` | Header decoding (UTF-8, MIME words, GB18030), summaries, body and attachment parsing |
| `compose.test.ts` | Address parsing, draft composition, attachment limits, MIME rendering |
| `reply.test.ts` | `Re:` subject, reply recipients, reference chain |
| `tools.test.ts` | All six tool handlers with mocked reader and sender |
| `server.test.ts` | MCP protocol over an in-memory transport: tool list, schemas, errors |
| `imap-protocol.test.ts` | Real IMAP client against a scripted in-process server |
| `smtp-loopback.test.ts` | Real SMTP client against a loopback TLS sink |
| `stdio.test.ts` | Spawned `dist/index.js`: raw JSON-RPC exchange and official MCP client |

`npm run typecheck` passes. `npm run verify:stdio` prints `OK: stdio initialize + tools/list succeeded without credentials` and lists the six tools.

What the tests establish:

- The IMAP client logs in with the authorization code, sends `ID` (name, version, vendor, contact) after login when the server advertises `ID`, opens INBOX with `EXAMINE` and fetches only with `BODY.PEEK`. No `SELECT` or `STORE` command is ever sent, so reading cannot mark a message as read.
- A 163-style `NO Unsafe Login` response is turned into a clear error; so are rejected logins and refused connections.
- Search criteria reach the wire as expected, including `SINCE` / `BEFORE` and `CHARSET UTF-8` for non-ASCII terms.
- Attachment filenames such as `../../../../etc/passwd` are saved as `passwd` inside the attachment directory; existing files are not overwritten by default.
- A confirmed send reaches the loopback sink with the right envelope (Bcc in `RCPT TO`, no `Bcc` header) and the right headers; dry runs and unconfirmed sends open no connection.

No email was sent, no mailbox was logged into, and no test connects to `imap.163.com` or `smtp.163.com`. The SMTP tests deliver to a sink on `127.0.0.1` that captures the message and never relays it. No real credentials exist anywhere in the project; tests use obvious placeholders.

## Decisions worth knowing

- **Read-only by construction.** The inbox is opened with `EXAMINE` and every body or header fetch uses `BODY.PEEK`.
- **IMAP ID.** The server sends `ID` itself right after login when the server advertises the capability. The IMAP library also sends one before login with the same fields. If the server does not advertise `ID`, none is sent.
- **Dates.** `since` and `before` are calendar days in China Standard Time (UTC+8), the zone 163 uses for arrival dates. `since` is inclusive, `before` is exclusive.
- **Sending.** `confirm: true` is mandatory for a real send; the `From` address is always the configured account. Attachments are limited to 20 files, 25 MB each and 50 MB in total, and obvious credential or key files are refused.
- **Full-message fetch.** `read_message` and `download_attachment` fetch the whole message source; messages over 64 MB are refused with a clear error.
- **Connection per call.** Each tool call opens its own IMAP connection and logs out afterwards; there is no long-lived session.
- **Credentials.** Read from the environment at call time, never written to disk or logged. Error text is scrubbed of the authorization code before it is returned or written to stderr.

## Not verified

Nothing was run against a live 163 account. Server-specific behaviour that could not be checked here includes the authentication mechanism 163 offers (`LOGIN` or `AUTHENTICATE PLAIN`, both are supported by the client), 163's support for `CHARSET UTF-8` searches, and the exact wording of 163's error responses. The error mapping covers the common cases, and unknown failures are reported with the server's own response text.
