import path from 'node:path';
import { MailMcpError } from '../errors.js';

const ILLEGAL_CHARS =
  /[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const TRAILING_DOTS_OR_SPACES = /[\s.]+$/u;
const LEADING_DOTS = /^\.+/;
const MAX_FILENAME_BYTES = 200;
const MAX_EXTENSION_LENGTH = 32;

function truncateFilename(name: string, maxBytes: number): string {
  if (Buffer.byteLength(name, 'utf8') <= maxBytes) {
    return name;
  }
  const rawExtension = path.extname(name);
  const extension = rawExtension.length <= MAX_EXTENSION_LENGTH ? rawExtension : '';
  const stem = extension ? name.slice(0, -extension.length) : name;
  let kept = '';
  let used = Buffer.byteLength(extension, 'utf8');
  for (const char of stem) {
    const size = Buffer.byteLength(char, 'utf8');
    if (used + size > maxBytes) {
      break;
    }
    kept += char;
    used += size;
  }
  kept = kept.replace(TRAILING_DOTS_OR_SPACES, '');
  return (kept || 'attachment') + extension;
}

export function sanitizeFilename(input: string | null | undefined, fallback = 'attachment'): string {
  let name = typeof input === 'string' ? input : '';
  name = name.normalize('NFC');
  name = name.split(/[\\/]/).pop() ?? '';
  name = name.replace(ILLEGAL_CHARS, '_');
  name = name.replace(TRAILING_DOTS_OR_SPACES, '').replace(LEADING_DOTS, '').trim();
  if (!name || name === '.' || name === '..') {
    name = fallback;
  }
  if (WINDOWS_RESERVED.test(name)) {
    name = `_${name}`;
  }
  return truncateFilename(name, MAX_FILENAME_BYTES);
}

export function resolveWithinDir(dir: string, filename: string): string {
  const base = path.resolve(dir);
  const full = path.resolve(base, filename);
  const relative = path.relative(base, full);
  if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new MailMcpError('VALIDATION', 'Refusing to use a path outside the attachment directory.');
  }
  return full;
}
