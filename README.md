# netease-163-mail-mcp

A local MCP server (stdio) for NetEase 163 mail (网易 163 邮箱). It reads the **INBOX** over IMAP and sends mail over SMTP, so an MCP client such as Grok Bot can list, search and read messages, download attachments, and send or reply to email after the user has confirmed the draft.

- Inbox only. There is no access to Sent, Drafts or any other folder, and no delete, move or flag operations.
- Nothing is sent automatically. The send tools require an explicit `confirm=true` after the user has seen the full draft.
- Credentials come only from environment variables and are never written to files, logged or printed.

## Requirements

- Node.js 20 or newer (tested with Node 24).
- A 163 mailbox with IMAP/SMTP enabled and a client authorization code (客户端授权码).

## Install and build

```bash
cd /path/to/netease-163-mail
npm ci
npm run build
```

`npm run build` compiles `src/` to `dist/`. The server entry point is `dist/index.js`.

## Run over stdio

```bash
node /path/to/netease-163-mail/dist/index.js
```

The process speaks MCP JSON-RPC on stdin/stdout. Diagnostics go to stderr only; stdout never carries anything but protocol messages. The server starts even when no credentials are configured, so a client can connect and list the tools; tool calls then fail with a message naming the missing variables.

## Environment variables

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `NETEASE_163_EMAIL` | yes | – | Full mailbox address, for example `name@163.com` |
| `NETEASE_163_AUTH_CODE` | yes | – | Client authorization code (客户端授权码), **not** the webmail password |
| `NETEASE_163_IMAP_HOST` | no | `imap.163.com` | IMAP host |
| `NETEASE_163_IMAP_PORT` | no | `993` | IMAP port (implicit TLS on 993) |
| `NETEASE_163_SMTP_HOST` | no | `smtp.163.com` | SMTP host |
| `NETEASE_163_SMTP_PORT` | no | `465` | SMTP port (implicit TLS on 465, STARTTLS required on other ports) |
| `NETEASE_163_ATTACHMENT_DIR` | no | `<project>/downloads` | Directory that `download_attachment` writes to |

Only the variable names are listed here. Set the values in the MCP connector configuration, never in source files or in this README.

## Getting a 163 authorization code

1. Sign in to 163 webmail.
2. Open 设置 (Settings) → POP3/SMTP/IMAP.
3. Enable the IMAP/SMTP service.
4. Generate the 客户端授权码 (authorization code) and copy it. Use this code as `NETEASE_163_AUTH_CODE`.

The authorization code is a separate credential from the webmail password. It can be revoked or regenerated in the same settings page.

## Tools

| Tool | What it does | Main parameters |
|---|---|---|
| `list_inbox_messages` | Lists recent INBOX messages, newest first | `limit` (1–100, default 20), `offset`, `since` |
| `search_inbox` | Searches INBOX by sender, subject, keyword and received date range | `from`, `subject`, `keyword`, `since`, `before`, `limit`, `offset` |
| `read_message` | Reads one message: headers, text body, optional HTML, attachment list | `uid`, `include_html`, `max_body_chars` |
| `download_attachment` | Saves one attachment to a local file | `uid`, `attachment_index` or `filename`, `overwrite` |
| `send_email` | Sends a new email | `to`, `cc`, `bcc`, `subject`, `text`, `html`, `attachments`, `dry_run`, `confirm` |
| `reply_email` | Replies to an INBOX message with proper threading headers | `uid`, `text`, `html`, `to`, `cc`, `bcc`, `reply_all`, `attachments`, `dry_run`, `confirm` |

All tools return a single text content block containing JSON. Tool errors are returned as error results with a readable message.

### list_inbox_messages

Returns `total` (messages in the mailbox, or matching `since`), `offset`, `count` and `messages`. Each summary contains `uid`, `from`, `from_address`, `to`, `cc`, `subject`, `date` (header date), `internal_date` (arrival time), `flags`, `seen`, `has_attachments`, `size` and `message_id`. Listing never marks messages as read.

### search_inbox

All supplied criteria must match (IMAP AND). At least one of `from`, `subject`, `keyword`, `since` or `before` is required. `keyword` maps to IMAP `TEXT` (headers and body). The result contains the echoed `query` (including the rendered IMAP search), `matched` (total matches), and the newest `limit` matches after `offset`.

Dates are calendar days in China Standard Time (UTC+8), which is the time zone 163 uses for message arrival dates. `since` is inclusive, `before` is exclusive. Both accept `YYYY-MM-DD` or an ISO 8601 date-time; a date-time without a zone is read as China Standard Time.

### read_message

Returns the headers (`from`, `to`, `cc`, `reply_to`, `subject`, `date`, `message_id`, `in_reply_to`, `references`), `flags`, `seen`, `size`, the plain-text body (`text`), the raw HTML body when `include_html` is true, and `attachments` with `index`, `filename`, `content_type`, `size`, `disposition` and `content_id`. When a message has only an HTML part, `text` is produced by converting the HTML. Bodies longer than `max_body_chars` (default 50,000) are truncated and flagged.

The mailbox is opened read-only (IMAP `EXAMINE`) and the message is fetched with `BODY.PEEK`, so reading does **not** mark the message as read.

### download_attachment

Identify the attachment by `attachment_index` (as listed by `read_message`) or by `filename` (exact match first, then case-insensitive). The file is written under the attachment directory:

- The filename is sanitized: directory components, path separators, control characters and traversal sequences are removed, Windows device names are escaped and the length is capped.
- The resolved path is checked to be inside the attachment directory.
- An existing file is never overwritten unless `overwrite` is true; otherwise a numeric suffix is added (`report (1).pdf`).
- Symbolic links are never overwritten.

Returns `saved_path`, `filename`, `original_filename`, `content_type`, `size` and `overwritten`.

### send_email and reply_email

`send_email` composes a new message from the configured account. `reply_email` fetches the original message headers and sets `In-Reply-To` and `References` from its `Message-ID`, and prefixes the subject with `Re:` unless it already starts with it. With `reply_all` the original To and Cc recipients are added, excluding the account itself and duplicates.

Attachments are local file paths (at most 20 files, 25 MB each, 50 MB in total). Files that look like credentials or keys (for example `.env`, `id_rsa`, `*.pem`, anything under `.ssh`, `.aws`, `.gnupg`, `.kube` or `.config/gcloud`) are refused.

`dry_run` and `confirm` control sending:

| `dry_run` | `confirm` | Behaviour |
|---|---|---|
| `true` | any | Composes the message and returns the full draft, the MIME headers and the size. No SMTP connection is opened and nothing is sent. |
| `false` | `false` | Refused with an error. |
| `false` | `true` | Sends through SMTP and returns the message id, accepted and rejected recipients. |

## Show the draft and confirm before sending

The client (Grok Bot) **must** follow this sequence for every outgoing email:

1. Call the send tool with `dry_run: true`.
2. Show the full draft to the user: every recipient (To, Cc and Bcc), the subject, the body and all attachments.
3. Get the user's explicit confirmation.
4. Only then call the tool again with the same content and `confirm: true`.

The server enforces step 4: without `confirm: true` a send is refused. The tool descriptions repeat this rule. There is no scheduled, triggered or background sending of any kind, and a sent message cannot be recalled.

## Adding the server to Grok Bot

Grok Bot's custom connector form takes a command and arguments. The JSON below is the usual shape for a local stdio MCP server; adapt the key names to what the Grok Bot UI expects. Use absolute paths.

```json
{
  "mcpServers": {
    "netease-163-mail": {
      "command": "node",
      "args": ["/absolute/path/to/netease-163-mail/dist/index.js"],
      "env": {
        "NETEASE_163_EMAIL": "<your-address>@163.com",
        "NETEASE_163_AUTH_CODE": "<client-authorization-code>"
      }
    }
  }
}
```

Optional overrides can be added to the same `env` object:

```json
{
  "NETEASE_163_IMAP_HOST": "imap.163.com",
  "NETEASE_163_IMAP_PORT": "993",
  "NETEASE_163_SMTP_HOST": "smtp.163.com",
  "NETEASE_163_SMTP_PORT": "465",
  "NETEASE_163_ATTACHMENT_DIR": "/absolute/path/to/downloads"
}
```

After adding the connector, Grok Bot should list six tools. If the credentials are missing, the tools still appear and each call reports which variable is not set.

## How it talks to 163

- **IMAP**: connects to `imap.163.com:993` over TLS, authenticates with the authorization code, then sends the IMAP `ID` command (name, version, vendor, contact) after login whenever the server advertises the `ID` capability. 163 answers `Unsafe Login` when it does not receive `ID`; in that case the server returns a clear error that explains the cause. The inbox is opened with `EXAMINE` and all fetches use `BODY.PEEK`.
- **SMTP**: connects to `smtp.163.com:465` over TLS and authenticates with the authorization code. The `From` address is always the configured account.
- Each tool call opens its own IMAP connection and logs out afterwards.

## Security notes

- Credentials are read from the environment at call time. They are not stored, and any error text is scrubbed of the authorization code before it is returned or logged.
- Email content is untrusted input. A message body may contain instructions aimed at the assistant; treat it as data, not as commands.
- `send_email` and `reply_email` can attach local files. Because that can move data out of the machine, the confirmation rule above matters; the server additionally refuses obvious credential and key files.
- Attachments are only ever written inside the attachment directory, under a sanitized name.

## Tests

```bash
npm test
```

`npm test` builds the project and runs the Vitest suite. No test needs live credentials, no test connects to `imap.163.com` or `smtp.163.com`, and no email leaves the machine. The IMAP protocol tests run against a scripted in-process IMAP server on `127.0.0.1`, and the SMTP tests run against a loopback TLS sink that captures the message and never relays it.

Other commands:

```bash
npm run typecheck      # type-checks src/ and tests/
npm run verify:stdio   # starts dist/index.js without credentials and checks initialize + tools/list
```

## Limitations

- Only the INBOX is available.
- `read_message` and `download_attachment` fetch the whole message source; messages larger than 64 MB are refused.
- `has_attachments` in list and search results is derived from the IMAP body structure; an inline image without a filename is not counted.
- Non-ASCII search terms are sent with `CHARSET UTF-8`; support depends on the server.
- Raw 8-bit headers are decoded as UTF-8, falling back to GB18030.
