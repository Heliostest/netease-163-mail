export function buildMessage(headers: Array<[string, string]>, body: string): string {
  const head = headers.map(([name, value]) => `${name}: ${value}`).join('\r\n');
  const tail = body.endsWith('\r\n') ? body : `${body}\r\n`;
  return `${head}\r\n\r\n${tail}`;
}

function base64(value: string | Buffer): string {
  return Buffer.from(value).toString('base64');
}

export function encodedWord(value: string): string {
  return `=?UTF-8?B?${base64(value)}?=`;
}

export const PDF_BYTES = Buffer.from('%PDF-1.4 fake report content for tests\n'.repeat(4), 'utf8');
export const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03, 0x04]);

export const PLAIN_MESSAGE = buildMessage(
  [
    ['From', 'Alice Example <alice@example.com>'],
    ['To', 'tester@163.com'],
    ['Subject', 'Hello from Alice'],
    ['Date', 'Mon, 15 Jan 2024 09:30:00 +0800'],
    ['Message-ID', '<plain-001@example.com>'],
    ['MIME-Version', '1.0'],
    ['Content-Type', 'text/plain; charset="utf-8"'],
    ['Content-Transfer-Encoding', '7bit'],
  ],
  'This is the plain text body.\r\nSecond line.\r\n',
);

export const CHINESE_MESSAGE = buildMessage(
  [
    ['From', `${encodedWord('张三')} <zhangsan@example.cn>`],
    ['To', 'tester@163.com'],
    ['Cc', 'li@example.cn, "Wang, Li" <wang@example.cn>'],
    ['Subject', encodedWord('测试邮件：季度报告')],
    ['Date', 'Tue, 16 Jan 2024 14:05:00 +0800'],
    ['Message-ID', '<cn-002@example.cn>'],
    ['MIME-Version', '1.0'],
    ['Content-Type', 'text/plain; charset="utf-8"'],
    ['Content-Transfer-Encoding', 'base64'],
  ],
  `${base64('这是一封中文邮件。\r\n第二行内容。')}\r\n`,
);

export const HTML_ONLY_MESSAGE = buildMessage(
  [
    ['From', 'newsletter@example.org'],
    ['To', 'tester@163.com'],
    ['Subject', 'HTML only newsletter'],
    ['Date', 'Wed, 17 Jan 2024 08:00:00 +0800'],
    ['Message-ID', '<html-003@example.org>'],
    ['MIME-Version', '1.0'],
    ['Content-Type', 'text/html; charset="utf-8"'],
    ['Content-Transfer-Encoding', '7bit'],
  ],
  '<html><body><h1>Weekly digest</h1><p>Hello <b>world</b>.</p><p><a href="https://example.org/story">Read the story</a></p></body></html>\r\n',
);

export const ALTERNATIVE_MESSAGE = buildMessage(
  [
    ['From', 'Bob <bob@example.net>'],
    ['To', 'tester@163.com'],
    ['Subject', 'Alternative parts'],
    ['Date', 'Thu, 18 Jan 2024 18:45:00 +0800'],
    ['Message-ID', '<alt-004@example.net>'],
    ['MIME-Version', '1.0'],
    ['Content-Type', 'multipart/alternative; boundary="ALT"'],
  ],
  [
    '--ALT',
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: 7bit',
    '',
    'Plain version of the body.',
    '--ALT',
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: 7bit',
    '',
    '<p>HTML version of the <i>body</i>.</p>',
    '--ALT--',
    '',
  ].join('\r\n'),
);

export const ATTACHMENT_MESSAGE = buildMessage(
  [
    ['From', 'Carol <carol@example.com>'],
    ['To', 'tester@163.com'],
    ['Subject', 'Quarterly report'],
    ['Date', 'Fri, 19 Jan 2024 11:20:00 +0800'],
    ['Message-ID', '<att-005@example.com>'],
    ['References', '<root-000@example.com> <parent-001@example.com>'],
    ['MIME-Version', '1.0'],
    ['Content-Type', 'multipart/mixed; boundary="MIXED"'],
  ],
  [
    '--MIXED',
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: 7bit',
    '',
    'Please find the report attached.',
    '--MIXED',
    'Content-Type: application/pdf; name="report.pdf"',
    'Content-Disposition: attachment; filename="report.pdf"',
    'Content-Transfer-Encoding: base64',
    '',
    base64(PDF_BYTES),
    '--MIXED',
    'Content-Type: image/png; name="logo.png"',
    'Content-Disposition: inline; filename="logo.png"',
    'Content-ID: <logo@example.com>',
    'Content-Transfer-Encoding: base64',
    '',
    base64(PNG_BYTES),
    '--MIXED--',
    '',
  ].join('\r\n'),
);

export const TRAVERSAL_MESSAGE = buildMessage(
  [
    ['From', 'Mallory <mallory@example.com>'],
    ['To', 'tester@163.com'],
    ['Subject', 'Suspicious attachment names'],
    ['Date', 'Sat, 20 Jan 2024 12:00:00 +0800'],
    ['Message-ID', '<trav-006@example.com>'],
    ['MIME-Version', '1.0'],
    ['Content-Type', 'multipart/mixed; boundary="EVIL"'],
  ],
  [
    '--EVIL',
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: 7bit',
    '',
    'Attachment names try to escape the download directory.',
    '--EVIL',
    'Content-Type: text/plain; name="passwd"',
    'Content-Disposition: ' + 'attachment; filename="../../../../etc/passwd"',
    'Content-Transfer-Encoding: base64',
    '',
    base64('root:x:0:0:fake\n'),
    '--EVIL',
    'Content-Type: application/octet-stream; name="evil.exe"',
    'Content-Disposition: ' + 'attachment; filename="..\\\\..\\\\Windows\\\\System32\\\\evil.exe"',
    'Content-Transfer-Encoding: base64',
    '',
    base64('MZ fake executable'),
    '--EVIL--',
    '',
  ].join('\r\n'),
);

export const RFC2231_ATTACHMENT_MESSAGE = buildMessage(
  [
    ['From', 'Dave <dave@example.com>'],
    ['To', 'tester@163.com'],
    ['Subject', 'Encoded filename'],
    ['Date', 'Sun, 21 Jan 2024 16:00:00 +0800'],
    ['Message-ID', '<rfc2231-008@example.com>'],
    ['MIME-Version', '1.0'],
    ['Content-Type', 'multipart/mixed; boundary="ENC"'],
  ],
  [
    '--ENC',
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: 7bit',
    '',
    'The attachment name uses RFC 2231 encoding.',
    '--ENC',
    'Content-Type: application/pdf',
    "Content-Disposition: attachment; filename*=UTF-8''%E5%AD%A3%E5%BA%A6%E6%8A%A5%E5%91%8A.pdf",
    'Content-Transfer-Encoding: base64',
    '',
    base64(PDF_BYTES),
    '--ENC--',
    '',
  ].join('\r\n'),
);

export const ATTACHMENT_BODY_STRUCTURE =
  '(("text" "plain" ("charset" "utf-8") NIL NIL "7bit" 34 2 NIL NIL NIL NIL) ' +
  '("application" "pdf" ("name" "report.pdf") NIL NIL "base64" 128 NIL ("attachment" ("filename" "report.pdf")) NIL NIL) ' +
  '("image" "png" ("name" "logo.png") NIL NIL "base64" 16 NIL ("inline" ("filename" "logo.png")) NIL NIL) ' +
  '"MIXED" ("boundary" "MIXED") NIL NIL NIL)';

export const ALTERNATIVE_BODY_STRUCTURE =
  '(("text" "plain" ("charset" "utf-8") NIL NIL "7bit" 26 1 NIL NIL NIL NIL) ' +
  '("text" "html" ("charset" "utf-8") NIL NIL "7bit" 40 1 NIL NIL NIL NIL) ' +
  '"ALTERNATIVE" ("boundary" "ALT") NIL NIL NIL)';

export function gbkHeaderBlock(): Buffer {
  const subject = Buffer.from([0xb2, 0xe2, 0xca, 0xd4, 0xd3, 0xca, 0xbc, 0xfe]);
  const name = Buffer.from([0xd5, 0xc5, 0xc8, 0xfd]);
  return Buffer.concat([
    Buffer.from('From: '),
    name,
    Buffer.from(' <zhangsan@example.cn>\r\nTo: tester@163.com\r\nSubject: '),
    subject,
    Buffer.from('\r\nDate: Sun, 21 Jan 2024 10:00:00 +0800\r\nMessage-ID: <gbk-007@example.cn>\r\n'),
  ]);
}
