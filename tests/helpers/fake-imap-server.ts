import net from 'node:net';
import tls from 'node:tls';
import selfsigned from 'selfsigned';
import { parseHeaderBlock } from '../../src/mail/headers.js';

export interface FakeMessage {
  uid: number;
  flags?: string[];
  internalDate?: string;
  raw: string;
  bodyStructure?: string;
}

export interface FakeImapOptions {
  capabilities?: string[];
  messages?: FakeMessage[];
  requireId?: boolean;
  login?: { status: 'OK' | 'NO'; text: string };
  idResponse?: 'ok' | 'refuse' | 'silent';
  searchRefuse?: string;
  /** Advertise STARTTLS and upgrade the connection when the client asks for it (default true). */
  startTls?: boolean;
}

export interface LoggedCommand {
  tag: string;
  name: string;
  args: string[];
}

interface PreparedMessage {
  uid: number;
  seq: number;
  flags: string[];
  internalDate: string;
  raw: string;
  size: number;
  headersRaw: string;
  bodyStructure: string;
  internalDay: number;
  from: string;
  to: string;
  subject: string;
  searchText: string;
}

const DEFAULT_CAPABILITIES = ['IMAP4rev1', 'ID', 'NAMESPACE', 'UIDPLUS', 'MOVE', 'UNSELECT', 'LITERAL+', 'CHILDREN', 'STARTTLS'];
const DEFAULT_INTERNAL_DATE = '01-Jan-2024 10:00:00 +0800';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseImapDay(value: string): number {
  const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(value.trim());
  if (!match) {
    throw new Error(`Invalid IMAP date: ${value}`);
  }
  const month = MONTHS.findIndex((name) => name.toLowerCase() === match[2]!.toLowerCase());
  if (month === -1) {
    throw new Error(`Invalid IMAP date: ${value}`);
  }
  return Date.UTC(Number(match[3]), month, Number(match[1]));
}

function splitHeaders(raw: string): { headersRaw: string; body: string } {
  const separator = raw.indexOf('\r\n\r\n');
  if (separator === -1) {
    return { headersRaw: raw.endsWith('\r\n') ? raw : `${raw}\r\n`, body: '' };
  }
  return { headersRaw: raw.slice(0, separator + 2), body: raw.slice(separator + 4) };
}

function defaultBodyStructure(message: { size: number; raw: string }): string {
  const lines = message.raw.split('\r\n').length;
  return `("text" "plain" ("charset" "utf-8") NIL NIL "7bit" ${message.size} ${lines})`;
}

function selectHeaderFields(headersRaw: string, fields: string[]): string {
  const wanted = new Set(fields.map((field) => field.toLowerCase()));
  const lines = headersRaw.split('\r\n');
  const kept: string[] = [];
  let current: string | null = null;

  for (const line of lines) {
    if (/^[ \t]/.test(line)) {
      if (current !== null) {
        kept.push(line);
      }
      continue;
    }
    const match = /^([^\s:]+):/.exec(line);
    const name = match ? match[1]!.toLowerCase() : null;
    current = name !== null && wanted.has(name) ? name : null;
    if (current !== null) {
      kept.push(line);
    }
  }

  return kept.length > 0 ? `${kept.join('\r\n')}\r\n` : '\r\n';
}

function expandSet(set: string, max: number): number[] {
  const result = new Set<number>();
  for (const part of set.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const range = /^(\d+|\*):(\d+|\*)$/.exec(trimmed);
    if (range) {
      const first = range[1] === '*' ? max : Number(range[1]);
      const second = range[2] === '*' ? max : Number(range[2]);
      if (first > 0 && second > 0) {
        for (let value = Math.min(first, second); value <= Math.max(first, second); value += 1) {
          result.add(value);
        }
      }
      continue;
    }
    if (trimmed === '*') {
      if (max > 0) {
        result.add(max);
      }
      continue;
    }
    const single = Number(trimmed);
    if (Number.isInteger(single) && single > 0) {
      result.add(single);
    }
  }
  return [...result].sort((a, b) => a - b);
}

function tokenizeLine(piece: string): { tokens: string[]; literalSize: number | null } {
  const tokens: string[] = [];
  let literalSize: number | null = null;
  let index = 0;

  while (index < piece.length) {
    const char = piece[index]!;
    if (char === ' ') {
      index += 1;
      continue;
    }
    if (char === '"') {
      let value = '';
      index += 1;
      while (index < piece.length && piece[index] !== '"') {
        if (piece[index] === '\\' && index + 1 < piece.length) {
          value += piece[index + 1];
          index += 2;
        } else {
          value += piece[index];
          index += 1;
        }
      }
      index += 1;
      tokens.push(value);
      continue;
    }
    if (char === '{' && piece.endsWith('}')) {
      literalSize = Number(piece.slice(index + 1, -1).replace(/\+$/, ''));
      break;
    }
    if (char === '(' || char === ')') {
      tokens.push(char);
      index += 1;
      continue;
    }
    let value = '';
    while (index < piece.length && piece[index] !== ' ') {
      value += piece[index];
      index += 1;
    }
    tokens.push(value);
  }

  return { tokens, literalSize };
}

function extractQuotedStrings(text: string): string[] {
  const values: string[] = [];
  const pattern = /"((?:[^"\\]|\\.)*)"/g;
  let match = pattern.exec(text);
  while (match !== null) {
    values.push(match[1]!.replace(/\\(.)/g, '$1'));
    match = pattern.exec(text);
  }
  return values;
}

function pairsToRecord(values: string[]): Record<string, string> {
  const record: Record<string, string> = {};
  for (let index = 0; index + 1 < values.length; index += 2) {
    record[values[index]!.toLowerCase()] = values[index + 1]!;
  }
  return record;
}

export class FakeImapServer {
  readonly commands: LoggedCommand[] = [];
  readonly idCommands: Record<string, string>[] = [];
  loginCredentials: { user: string; pass: string } | null = null;
  /** Number of connections that completed a STARTTLS upgrade. */
  startTlsUpgrades = 0;

  private readonly sockets = new Set<net.Socket | tls.TLSSocket>();

  private constructor(
    private readonly server: net.Server,
    readonly port: number,
    private readonly options: FakeImapOptions,
    private readonly messages: PreparedMessage[],
    private readonly credentials: { key: string; cert: string } | null,
  ) {}

  static async start(options: FakeImapOptions = {}): Promise<FakeImapServer> {
    const prepared: PreparedMessage[] = [];
    const source = options.messages ?? [];

    for (let index = 0; index < source.length; index += 1) {
      const message = source[index]!;
      const raw = message.raw;
      const size = Buffer.byteLength(raw, 'utf8');
      const { headersRaw } = splitHeaders(raw);
      const decoded = await parseHeaderBlock(Buffer.from(headersRaw, 'utf8'));
      const internalDate = message.internalDate ?? DEFAULT_INTERNAL_DATE;
      prepared.push({
        uid: message.uid,
        seq: index + 1,
        flags: message.flags ?? [],
        internalDate,
        raw,
        size,
        headersRaw,
        bodyStructure: message.bodyStructure ?? defaultBodyStructure({ size, raw }),
        internalDay: parseImapDay(internalDate.split(' ')[0]!),
        from: decoded.from ? `${decoded.from.name} ${decoded.from.address}` : '',
        to: decoded.to.map((address) => `${address.name} ${address.address}`).join(' '),
        subject: decoded.subject,
        searchText: `${decoded.subject} ${decoded.to.map((address) => address.address).join(' ')} ${raw}`.toLowerCase(),
      });
    }

    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Fake IMAP server did not bind a TCP port');
    }

    let credentials: { key: string; cert: string } | null = null;
    if (options.startTls !== false) {
      const pems = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
        notAfterDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
        keySize: 2048,
        algorithm: 'sha256',
        extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }] }],
      });
      credentials = { key: pems.private, cert: pems.cert };
    }

    const fake = new FakeImapServer(server, address.port, options, prepared, credentials);
    server.on('connection', (socket) => fake.handleConnection(socket));
    return fake;
  }

  commandNames(): string[] {
    return this.commands.map((command) => command.name);
  }

  findCommands(name: string): LoggedCommand[] {
    return this.commands.filter((command) => command.name === name);
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) {
      socket.destroy();
    }
    this.sockets.clear();
    await new Promise<void>((resolve) => closeServer(this.server, resolve));
  }

  private handleConnection(socket: net.Socket): void {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => socket.destroy());

    const capabilities = (this.options.capabilities ?? DEFAULT_CAPABILITIES).join(' ');
    let channel: net.Socket | tls.TLSSocket = socket;
    let buffer = Buffer.alloc(0);
    let accumulated: string[] = [];
    let pendingLiteral: number | null = null;
    let idReceived = false;

    const send = (text: string): void => {
      channel.write(text);
    };

    const onData = (chunk: Buffer): void => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (pendingLiteral !== null) {
          if (buffer.length < pendingLiteral) {
            return;
          }
          accumulated.push(buffer.subarray(0, pendingLiteral).toString('utf8'));
          buffer = buffer.subarray(pendingLiteral);
          pendingLiteral = null;
          continue;
        }
        const index = buffer.indexOf('\r\n');
        if (index === -1) {
          return;
        }
        const line = buffer.subarray(0, index).toString('utf8');
        buffer = buffer.subarray(index + 2);
        const { tokens, literalSize } = tokenizeLine(line);
        accumulated = [...accumulated, ...tokens];
        if (literalSize !== null) {
          pendingLiteral = literalSize;
          continue;
        }
        const command = accumulated;
        accumulated = [];
        if (command.length > 0) {
          handleCommand(command);
        }
      }
    };

    const upgradeToTls = (): void => {
      const credentials = this.credentials;
      if (!credentials) {
        return;
      }
      // Nothing may be written in cleartext after the tagged OK, and the plain socket must stop
      // feeding the line parser before the TLS handshake starts.
      socket.removeListener('data', onData);
      buffer = Buffer.alloc(0);
      accumulated = [];
      pendingLiteral = null;
      const secure = new tls.TLSSocket(socket, { isServer: true, key: credentials.key, cert: credentials.cert });
      secure.on('close', () => this.sockets.delete(secure));
      secure.on('error', () => secure.destroy());
      secure.on('data', onData);
      channel = secure;
      this.sockets.add(secure);
      this.startTlsUpgrades += 1;
    };

    const handleCommand = (tokens: string[]): void => {
      const tag = tokens[0] ?? '*';
      const name = (tokens[1] ?? '').toUpperCase();
      const args = tokens.slice(2);
      this.commands.push({ tag, name, args });
      const uidMode = name === 'UID';
      const actualName = uidMode ? (args[0] ?? '').toUpperCase() : name;
      const actualArgs = uidMode ? args.slice(1) : args;

      switch (actualName) {
        case 'CAPABILITY':
          send(`* CAPABILITY ${capabilities}\r\n${tag} OK CAPABILITY completed\r\n`);
          return;
        case 'STARTTLS': {
          if (!this.credentials) {
            send(`${tag} NO STARTTLS not supported\r\n`);
            return;
          }
          send(`${tag} OK Begin TLS negotiation now\r\n`);
          upgradeToTls();
          return;
        }
        case 'ID': {
          const text = actualArgs.join(' ');
          const values = text.includes('"') ? extractQuotedStrings(text) : actualArgs.filter((token) => token !== '(' && token !== ')');
          this.idCommands.push(pairsToRecord(values));
          const mode = this.options.idResponse ?? 'ok';
          if (mode === 'ok') {
            idReceived = true;
            send(`* ID ("name" "fake-imap" "version" "1.0" "vendor" "tests")\r\n${tag} OK ID completed\r\n`);
          } else if (mode === 'refuse') {
            send(`${tag} NO ID not allowed\r\n`);
          } else {
            send(`${tag} OK ID completed\r\n`);
          }
          return;
        }
        case 'LOGIN': {
          this.loginCredentials = { user: actualArgs[0] ?? '', pass: actualArgs[1] ?? '' };
          const login = this.options.login ?? { status: 'OK', text: 'LOGIN completed' };
          send(`${tag} ${login.status} ${login.text}\r\n`);
          return;
        }
        case 'NAMESPACE':
          send(`* NAMESPACE (("" "/")) NIL NIL\r\n${tag} OK NAMESPACE completed\r\n`);
          return;
        case 'LIST':
          send(`* LIST (\\HasNoChildren) "/" "INBOX"\r\n${tag} OK LIST completed\r\n`);
          return;
        case 'LSUB':
          send(`* LSUB (\\HasNoChildren) "/" "INBOX"\r\n${tag} OK LSUB completed\r\n`);
          return;
        case 'EXAMINE':
        case 'SELECT': {
          if (this.options.requireId && !idReceived) {
            send(`${tag} NO Unsafe Login. Please contact kefu@188.com for help\r\n`);
            return;
          }
          const nextUid = this.messages.reduce((max, message) => Math.max(max, message.uid), 0) + 1;
          send('* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)\r\n');
          send(`* ${this.messages.length} EXISTS\r\n`);
          send('* 0 RECENT\r\n');
          send('* OK [UIDVALIDITY 1] UIDs valid\r\n');
          send(`* OK [UIDNEXT ${nextUid}] Predicted next UID\r\n`);
          send(`${tag} OK [READ-ONLY] ${actualName} completed\r\n`);
          return;
        }
        case 'SEARCH': {
          if (this.options.searchRefuse) {
            send(`${tag} NO ${this.options.searchRefuse}\r\n`);
            return;
          }
          const matched = this.messages.filter((message) => this.matchesSearch(message, actualArgs));
          const ids = matched.map((message) => (uidMode ? message.uid : message.seq));
          send(`* SEARCH${ids.length > 0 ? ` ${ids.join(' ')}` : ''}\r\n${tag} OK SEARCH completed\r\n`);
          return;
        }
        case 'FETCH': {
          const set = actualArgs[0] ?? '';
          const items = actualArgs.slice(1).join(' ');
          const max = uidMode ? this.messages.reduce((value, message) => Math.max(value, message.uid), 0) : this.messages.length;
          for (const id of expandSet(set, max)) {
            const message = this.messages.find((candidate) => (uidMode ? candidate.uid : candidate.seq) === id);
            if (message) {
              send(this.buildFetchResponse(message, items));
            }
          }
          send(`${tag} OK FETCH completed\r\n`);
          return;
        }
        case 'LOGOUT':
          send(`* BYE Logging out\r\n${tag} OK LOGOUT completed\r\n`);
          channel.end();
          return;
        case 'NOOP':
          send(`${tag} OK NOOP completed\r\n`);
          return;
        default:
          send(`${tag} BAD Unsupported command ${actualName}\r\n`);
      }
    };

    socket.on('data', onData);

    send(`* OK [CAPABILITY ${capabilities}] Fake IMAP ready\r\n`);
  }

  private matchesSearch(message: PreparedMessage, tokens: string[]): boolean {
    let index = 0;
    if ((tokens[index] ?? '').toUpperCase() === 'CHARSET') {
      index += 2;
    }

    for (; index < tokens.length; index += 1) {
      const key = tokens[index]!.toUpperCase();
      switch (key) {
        case 'ALL':
        case '(':
        case ')':
          break;
        case 'SINCE': {
          const day = parseImapDay(tokens[++index]!);
          if (message.internalDay < day) {
            return false;
          }
          break;
        }
        case 'BEFORE': {
          const day = parseImapDay(tokens[++index]!);
          if (message.internalDay >= day) {
            return false;
          }
          break;
        }
        case 'ON': {
          const day = parseImapDay(tokens[++index]!);
          if (message.internalDay !== day) {
            return false;
          }
          break;
        }
        case 'FROM': {
          const value = (tokens[++index] ?? '').toLowerCase();
          if (!message.from.toLowerCase().includes(value)) {
            return false;
          }
          break;
        }
        case 'TO': {
          const value = (tokens[++index] ?? '').toLowerCase();
          if (!message.to.toLowerCase().includes(value)) {
            return false;
          }
          break;
        }
        case 'SUBJECT': {
          const value = (tokens[++index] ?? '').toLowerCase();
          if (!message.subject.toLowerCase().includes(value)) {
            return false;
          }
          break;
        }
        case 'TEXT':
        case 'BODY': {
          const value = (tokens[++index] ?? '').toLowerCase();
          if (!message.searchText.includes(value)) {
            return false;
          }
          break;
        }
        case 'UNSEEN':
          if (message.flags.some((flag) => flag.toLowerCase() === '\\seen')) {
            return false;
          }
          break;
        case 'SEEN':
          if (!message.flags.some((flag) => flag.toLowerCase() === '\\seen')) {
            return false;
          }
          break;
        default:
          throw new Error(`Fake IMAP server does not support the search key ${key}`);
      }
    }

    return true;
  }

  private buildFetchResponse(message: PreparedMessage, items: string): string {
    const upper = items.toUpperCase();
    const parts: string[] = [];

    if (/\bUID\b/.test(upper)) {
      parts.push(`UID ${message.uid}`);
    }
    if (/\bFLAGS\b/.test(upper)) {
      parts.push(`FLAGS (${message.flags.join(' ')})`);
    }
    if (/\bINTERNALDATE\b/.test(upper)) {
      parts.push(`INTERNALDATE "${message.internalDate}"`);
    }
    if (/\bRFC822\.SIZE\b/.test(upper)) {
      parts.push(`RFC822.SIZE ${message.size}`);
    }
    if (/BODYSTRUCTURE/.test(upper)) {
      parts.push(`BODYSTRUCTURE ${message.bodyStructure}`);
    }
    if (/BODY(?:\.PEEK)?\[\]/.test(upper)) {
      const bytes = Buffer.from(message.raw, 'utf8');
      parts.push(`BODY[] {${bytes.length}}\r\n${message.raw}`);
    }
    if (/BODY(?:\.PEEK)?\[HEADER\]/.test(upper)) {
      const bytes = Buffer.from(message.headersRaw, 'utf8');
      parts.push(`BODY[HEADER] {${bytes.length}}\r\n${message.headersRaw}`);
    }
    const fields = /BODY(?:\.PEEK)?\[HEADER\.FIELDS \(([^)]*)\)\]/.exec(upper);
    if (fields) {
      const names = fields[1]!.trim().split(/\s+/);
      const selected = selectHeaderFields(message.headersRaw, names);
      const bytes = Buffer.from(selected, 'utf8');
      parts.push(`BODY[HEADER.FIELDS (${names.join(' ')})] {${bytes.length}}\r\n${selected}`);
    }

    return `* ${message.seq} FETCH (${parts.join(' ')})\r\n`;
  }
}

function closeServer(server: net.Server, callback: () => void): void {
  server.close(() => callback());
}
