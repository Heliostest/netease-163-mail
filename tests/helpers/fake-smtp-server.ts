import tls from 'node:tls';
import selfsigned from 'selfsigned';

export interface CapturedMail {
  mailFrom: string;
  rcptTo: string[];
  data: string;
}

export interface FakeSmtpOptions {
  user: string;
  pass: string;
}

export class FakeSmtpServer {
  readonly messages: CapturedMail[] = [];
  readonly authAttempts: { mechanism: string; user: string; pass: string }[] = [];
  connectionCount = 0;

  private readonly sockets = new Set<tls.TLSSocket>();

  private constructor(
    private readonly server: tls.Server,
    readonly port: number,
    private readonly options: FakeSmtpOptions,
  ) {}

  static async start(options: FakeSmtpOptions): Promise<FakeSmtpServer> {
    const pems = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
      notAfterDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
      keySize: 2048,
      algorithm: 'sha256',
      extensions: [
        { name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }] },
      ],
    });

    const server = tls.createServer({ key: pems.private, cert: pems.cert });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Fake SMTP server did not bind a TCP port');
    }

    const fake = new FakeSmtpServer(server, address.port, options);
    server.on('connection', (socket) => {
      fake.sockets.add(socket as tls.TLSSocket);
      socket.on('close', () => fake.sockets.delete(socket as tls.TLSSocket));
    });
    server.on('secureConnection', (socket) => {
      fake.connectionCount += 1;
      fake.handleConnection(socket);
    });
    return fake;
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) {
      socket.destroy();
    }
    this.sockets.clear();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private handleConnection(socket: tls.TLSSocket): void {
    let buffer = Buffer.alloc(0);
    let inData = false;
    let mailFrom = '';
    let rcptTo: string[] = [];
    let authenticated = false;
    let pendingAuth: { mechanism: string; stage: 'user' | 'pass' | 'plain'; user: string } | null = null;

    const send = (text: string): void => {
      socket.write(text);
    };

    const checkCredentials = (mechanism: string, user: string, pass: string): void => {
      this.authAttempts.push({ mechanism, user, pass });
      if (user === this.options.user && pass === this.options.pass) {
        authenticated = true;
        send('235 2.7.0 Authentication successful\r\n');
      } else {
        send('535 5.7.8 Authentication credentials invalid\r\n');
      }
    };

    const handleLine = (line: string): void => {
      const upper = line.toUpperCase();

      if (pendingAuth) {
        const decoded = Buffer.from(line, 'base64').toString('utf8');
        const auth = pendingAuth;
        pendingAuth = null;
        if (auth.stage === 'user') {
          send('334 UGFzc3dvcmQ6\r\n');
          pendingAuth = { mechanism: auth.mechanism, stage: 'pass', user: decoded };
        } else if (auth.stage === 'plain') {
          const fields = decoded.split('\0');
          checkCredentials(auth.mechanism, fields[1] ?? '', fields[2] ?? '');
        } else {
          checkCredentials(auth.mechanism, auth.user, decoded);
        }
        return;
      }

      if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
        send('250-fake.smtp.test\r\n250-AUTH PLAIN LOGIN\r\n250-8BITMIME\r\n250 SIZE 52428800\r\n');
        return;
      }
      if (upper.startsWith('AUTH PLAIN')) {
        const parts = line.split(/\s+/);
        if (parts.length >= 3) {
          const decoded = Buffer.from(parts[2]!, 'base64').toString('utf8').split('\0');
          checkCredentials('PLAIN', decoded[1] ?? '', decoded[2] ?? '');
        } else {
          send('334 \r\n');
          pendingAuth = { mechanism: 'PLAIN', stage: 'plain', user: '' };
        }
        return;
      }
      if (upper.startsWith('AUTH LOGIN')) {
        const parts = line.split(/\s+/);
        if (parts.length >= 3) {
          const user = Buffer.from(parts[2]!, 'base64').toString('utf8');
          send('334 UGFzc3dvcmQ6\r\n');
          pendingAuth = { mechanism: 'LOGIN', stage: 'pass', user };
        } else {
          send('334 VXNlcm5hbWU6\r\n');
          pendingAuth = { mechanism: 'LOGIN', stage: 'user', user: '' };
        }
        return;
      }
      if (upper.startsWith('AUTH')) {
        send('504 5.5.4 Unrecognized authentication type\r\n');
        return;
      }
      if (upper.startsWith('MAIL FROM:')) {
        if (!authenticated) {
          send('530 5.7.0 Authentication required\r\n');
          return;
        }
        mailFrom = /^MAIL FROM:\s*<([^>]*)>/i.exec(line)?.[1] ?? '';
        rcptTo = [];
        send('250 2.1.0 Ok\r\n');
        return;
      }
      if (upper.startsWith('RCPT TO:')) {
        rcptTo = [...rcptTo, /^RCPT TO:\s*<([^>]*)>/i.exec(line)?.[1] ?? ''];
        send('250 2.1.5 Ok\r\n');
        return;
      }
      if (upper === 'DATA') {
        inData = true;
        send('354 End data with <CR><LF>.<CR><LF>\r\n');
        return;
      }
      if (upper === 'RSET') {
        mailFrom = '';
        rcptTo = [];
        send('250 2.0.0 Ok\r\n');
        return;
      }
      if (upper === 'NOOP') {
        send('250 2.0.0 Ok\r\n');
        return;
      }
      if (upper === 'QUIT') {
        send('221 2.0.0 Bye\r\n');
        socket.end();
        return;
      }
      send('500 5.5.2 Command unrecognized\r\n');
    };

    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);

      for (;;) {
        if (inData) {
          const terminator = buffer.indexOf('\r\n.\r\n');
          if (terminator === -1) {
            return;
          }
          const raw = buffer.subarray(0, terminator + 2);
          buffer = buffer.subarray(terminator + 5);
          inData = false;
          this.messages.push({
            mailFrom,
            rcptTo,
            data: raw.toString('utf8').replace(/\r\n\.\./g, '\r\n.'),
          });
          send('250 2.0.0 Ok: queued as FAKE0001\r\n');
          continue;
        }

        const index = buffer.indexOf('\r\n');
        if (index === -1) {
          return;
        }
        const line = buffer.subarray(0, index).toString('utf8');
        buffer = buffer.subarray(index + 2);
        handleLine(line);
      }
    });

    socket.on('error', () => socket.destroy());
    send('220 fake.smtp.test ESMTP ready\r\n');
  }
}
