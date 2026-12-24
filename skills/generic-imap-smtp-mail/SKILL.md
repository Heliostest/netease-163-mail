---
name: generic-imap-smtp-mail
description: How to use the generic IMAP/SMTP mail tools (list_inbox_messages, search_inbox, read_message, download_attachment, send_email, reply_email) safely. Read this before calling send_email or reply_email.
---

# Generic IMAP/SMTP mail

The server exposes six tools for one mailbox. The mailbox is opened read-only and messages are
fetched with `BODY.PEEK`, so nothing you read is marked as read. Only the INBOX is available:
there is no delete, move or flag operation.

## Reading

- `list_inbox_messages` — newest INBOX messages (`limit`, `offset`, `since`).
- `search_inbox` — search by `from`, `subject`, `keyword`, `since`, `before` (at least one criterion).
- `read_message` — headers, text body, optional HTML and the attachment list for one `uid`.
- `download_attachment` — save one attachment of a message to a local file.

Always take the `uid` from `list_inbox_messages` or `search_inbox`; never guess a uid.

## Sending: draft first, confirm second

`send_email` and `reply_email` refuse to send unless `confirm=true`, and `dry_run=true` returns the
composed draft without connecting to SMTP. Follow this order every single time:

1. Call the tool with `dry_run=true` and the intended content.
2. Show the **full draft** to the user: from, to, cc, bcc, subject, body and attachments. Bcc
   recipients are not in the headers, so list them explicitly.
3. Wait for the user to approve it explicitly.
4. Only then call the tool again with the same content and `confirm=true`.

Never send without that explicit approval, never set `confirm=true` on the first call, and never
re-use an earlier approval for different content. If the user changes anything, run `dry_run=true`
again and show the new draft. Sending cannot be undone.

## Errors

Tool errors come back as readable messages that name the `MAIL_*` environment variables. Never
print, log or echo the mailbox password; if a credential problem is reported, tell the user which
variable to fix (`MAIL_EMAIL` or `MAIL_PASSWORD`, the password being the client authorization code
or app password for providers that use one).
