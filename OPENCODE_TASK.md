# Task: Build a NetEase 163 mail MCP server (local, stdio)

Work ONLY inside the current directory (/workspace/netease-163-mail). Do not touch other directories.
Do not send any email during development or testing. Do not log into any mailbox.
Never hardcode, write to files, or print credentials.

## Requirements (agreed with the user)
- A local MCP server over stdio that Grok Bot can later add as a custom connector (command + args). Language: your choice (Node.js/TypeScript with @modelcontextprotocol/sdk, or Python with the mcp SDK). Prefer something simple and robust.
- Use IMAP to read and SMTP to send. Inbox only; do NOT implement Sent, Drafts, or other folders.
- 163 IMAP/SMTP uses a client "authorization code" (客户端授权码), not the web login password.
- Credentials only from environment variables:
  - NETEASE_163_EMAIL (full address, e.g. name@163.com)
  - NETEASE_163_AUTH_CODE (client authorization code)
  - optional overrides: NETEASE_163_IMAP_HOST (default imap.163.com), NETEASE_163_IMAP_PORT (default 993), NETEASE_163_SMTP_HOST (default smtp.163.com), NETEASE_163_SMTP_PORT (default 465), NETEASE_163_ATTACHMENT_DIR (default ./downloads inside project or a sensible absolute dir)
- Known endpoints (defaults): IMAP imap.163.com:993 SSL/TLS, SMTP smtp.163.com:465 SSL/TLS.
- 163 IMAP often requires the IMAP ID command after login (otherwise it returns "Unsafe Login"). Send IMAP ID (name/version/vendor/contact) after login when the server supports it, and give a clear error if 163 rejects with Unsafe Login.

## Tools the MCP server must expose
1. list_inbox_messages: list recent inbox messages (limit, optional offset/since), returns uid, from, to, subject, date, flags/seen, has_attachments.
2. search_inbox: search inbox by sender, subject, keyword (text), date range (since/before). Returns the same summary fields.
3. read_message: read one message by uid: headers, text body (and HTML converted/stripped or returned separately), and list attachments (index, filename, content type, size). Marking as read: do not mark as seen (use BODY.PEEK / readonly select).
4. download_attachment: download an attachment of a message by uid + attachment index (or filename) to a local file under the attachment dir; sanitize filenames to prevent path traversal; return the saved path and size.
5. send_email: send a new email (to, cc, bcc, subject, text body, optional html, optional attachment file paths). 
6. reply_email (optional but nice): reply to an inbox message by uid, with proper In-Reply-To/References and "Re:" subject.
Sending safety: the send tools must be explicit; tool descriptions must state that the client (Grok Bot) MUST show the full draft (recipients, subject, body, attachments) to the user and get explicit confirmation before calling send. Optionally require a confirm=true parameter, and support dry_run=true that returns the composed message without connecting to SMTP. Do not implement any automatic sending.

## Deliverables
- The MCP server source code, package/dependency manifest, lockfile if produced.
- README.md (Chinese or English) describing: what it is, install, how to run over stdio, env var names (never values), how to obtain a 163 authorization code (163 webmail settings -> POP3/SMTP/IMAP -> enable IMAP/SMTP and generate 授权码) as a short description, the tool list, the "show draft and confirm before sending" rule, and a JSON example of how it would be added to Grok Bot as a custom stdio MCP connector. Do not actually install it anywhere.
- Tests that do not send mail and do not need live credentials: mock the IMAP/SMTP layers or use protocol-level unit tests (e.g. MIME parsing, attachment extraction, filename sanitization, search criteria building, dry-run compose). Tests must never connect to smtp.163.com to send.
- Run the tests and make them pass. Also verify the server starts over stdio and responds to an MCP initialize + tools/list request (e.g. with a small script), without credentials.

When done, write DELIVERY.md summarizing what you built, the tool list, how to run tests, and test results.
