import { ENV_VARS, loadConfig } from './config.js';
import { ImapInboxReader } from './imap/inbox-reader.js';
import { SmtpMailSender } from './smtp/sender.js';
import type { ToolDeps } from './tools/common.js';

export function createDefaultDeps(log: (message: string) => void): ToolDeps {
  return {
    getConfig: () => loadConfig(process.env),
    connectReader: (config) => ImapInboxReader.connect(config),
    createSender: (config) => SmtpMailSender.fromConfig(config),
    secrets: () => {
      const code = (process.env[ENV_VARS.authCode] ?? '').trim();
      return code.length > 0 ? [code] : [];
    },
    log,
  };
}
