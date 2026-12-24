import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MailMcpError } from '../src/errors.js';
import { resolveWithinDir, sanitizeFilename } from '../src/mail/filenames.js';
import { saveFileInDir } from '../src/mail/storage.js';

describe('sanitizeFilename', () => {
  it('keeps ordinary names, including Chinese ones', () => {
    expect(sanitizeFilename('report.pdf')).toBe('report.pdf');
    expect(sanitizeFilename('季度报告 2024.xlsx')).toBe('季度报告 2024.xlsx');
    expect(sanitizeFilename('archive.tar.gz')).toBe('archive.tar.gz');
  });

  it('strips directory components from POSIX and Windows paths', () => {
    expect(sanitizeFilename('../../../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('/etc/shadow')).toBe('shadow');
    expect(sanitizeFilename('..\\..\\Windows\\System32\\evil.exe')).toBe('evil.exe');
    expect(sanitizeFilename('C:\\Users\\me\\secret.doc')).toBe('secret.doc');
    expect(sanitizeFilename('dir/sub/file.txt')).toBe('file.txt');
  });

  it('removes traversal-only and dot-only names', () => {
    expect(sanitizeFilename('..')).toBe('attachment');
    expect(sanitizeFilename('.')).toBe('attachment');
    expect(sanitizeFilename('../')).toBe('attachment');
    expect(sanitizeFilename('...')).toBe('attachment');
    expect(sanitizeFilename('.hidden')).toBe('hidden');
    expect(sanitizeFilename('')).toBe('attachment');
    expect(sanitizeFilename(null)).toBe('attachment');
    expect(sanitizeFilename(undefined, 'fallback.bin')).toBe('fallback.bin');
  });

  it('replaces control characters, null bytes and reserved characters', () => {
    expect(sanitizeFilename('a\u0000b.txt')).toBe('a_b.txt');
    expect(sanitizeFilename('line\nbreak.txt')).toBe('line_break.txt');
    expect(sanitizeFilename('tab\there.txt')).toBe('tab_here.txt');
    expect(sanitizeFilename('a:b*c?d"e<f>g|h.txt')).toBe('a_b_c_d_e_f_g_h.txt');
    expect(sanitizeFilename('rtl\u202Etxt.exe')).toBe('rtl_txt.exe');
    expect(sanitizeFilename('zero\u200bwidth.txt')).toBe('zero_width.txt');
  });

  it('trims leading and trailing dots and spaces', () => {
    expect(sanitizeFilename('  spaced name.txt  ')).toBe('spaced name.txt');
    expect(sanitizeFilename('trailing...')).toBe('trailing');
    expect(sanitizeFilename('name. ')).toBe('name');
  });

  it('escapes Windows device names', () => {
    expect(sanitizeFilename('CON')).toBe('_CON');
    expect(sanitizeFilename('con.txt')).toBe('_con.txt');
    expect(sanitizeFilename('LPT1.log')).toBe('_LPT1.log');
    expect(sanitizeFilename('console.txt')).toBe('console.txt');
  });

  it('truncates very long names while keeping the extension', () => {
    const long = `${'a'.repeat(500)}.pdf`;
    const result = sanitizeFilename(long);
    expect(Buffer.byteLength(result, 'utf8')).toBeLessThanOrEqual(200);
    expect(result.endsWith('.pdf')).toBe(true);
    expect(result.startsWith('aaa')).toBe(true);

    const longChinese = `${'中'.repeat(200)}.txt`;
    const chinese = sanitizeFilename(longChinese);
    expect(Buffer.byteLength(chinese, 'utf8')).toBeLessThanOrEqual(200);
    expect(chinese.endsWith('.txt')).toBe(true);
    expect(chinese.includes('\ufffd')).toBe(false);
  });

  it('never returns a name that contains a path separator', () => {
    const inputs = ['a/b', 'a\\b', '../x', '..\\x', '/', '\\', 'C:', 'a:b'];
    for (const input of inputs) {
      const result = sanitizeFilename(input);
      expect(result).not.toMatch(/[\\/]/);
      expect(result).not.toBe('..');
      expect(result.length).toBeGreaterThan(0);
    }
  });
});

describe('resolveWithinDir', () => {
  it('resolves a plain name inside the directory', () => {
    expect(resolveWithinDir('/data/downloads', 'file.txt')).toBe('/data/downloads/file.txt');
  });

  it('refuses paths that escape the directory', () => {
    for (const name of ['../outside.txt', '../../etc/passwd', '/etc/passwd', 'sub/../../x', '..']) {
      expect(() => resolveWithinDir('/data/downloads', name)).toThrow(MailMcpError);
    }
  });
});

describe('saveFileInDir', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'generic-mail-storage-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('creates the directory and writes the file', async () => {
    const target = path.join(dir, 'nested', 'deeper');
    const saved = await saveFileInDir(target, 'report.pdf', Buffer.from('hello'));
    expect(saved.path).toBe(path.join(target, 'report.pdf'));
    expect(saved.filename).toBe('report.pdf');
    expect(saved.overwritten).toBe(false);
    expect(await fs.readFile(saved.path, 'utf8')).toBe('hello');
  });

  it('keeps a traversal filename inside the directory', async () => {
    const saved = await saveFileInDir(dir, '../../../../etc/passwd', Buffer.from('x'));
    expect(saved.path).toBe(path.join(dir, 'passwd'));
    expect(path.dirname(saved.path)).toBe(dir);
  });

  it('adds a numeric suffix instead of overwriting', async () => {
    const first = await saveFileInDir(dir, 'file.txt', Buffer.from('one'));
    const second = await saveFileInDir(dir, 'file.txt', Buffer.from('two'));
    const third = await saveFileInDir(dir, 'file.txt', Buffer.from('three'));

    expect(first.filename).toBe('file.txt');
    expect(second.filename).toBe('file (1).txt');
    expect(third.filename).toBe('file (2).txt');
    expect(await fs.readFile(first.path, 'utf8')).toBe('one');
    expect(await fs.readFile(second.path, 'utf8')).toBe('two');
    expect(await fs.readFile(third.path, 'utf8')).toBe('three');
  });

  it('overwrites only when asked', async () => {
    await saveFileInDir(dir, 'file.txt', Buffer.from('one'));
    const saved = await saveFileInDir(dir, 'file.txt', Buffer.from('two'), { overwrite: true });
    expect(saved.path).toBe(path.join(dir, 'file.txt'));
    expect(saved.overwritten).toBe(true);
    expect(await fs.readFile(saved.path, 'utf8')).toBe('two');
  });

  it('refuses to overwrite a symbolic link', async () => {
    const outside = path.join(dir, 'outside.txt');
    await fs.writeFile(outside, 'outside');
    await fs.symlink(outside, path.join(dir, 'link.txt'));

    await expect(saveFileInDir(dir, 'link.txt', Buffer.from('x'), { overwrite: true })).rejects.toThrow(MailMcpError);
    expect(await fs.readFile(outside, 'utf8')).toBe('outside');
  });
});
