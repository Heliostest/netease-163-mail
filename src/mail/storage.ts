import fs from 'node:fs/promises';
import path from 'node:path';
import { MailMcpError } from '../errors.js';
import { resolveWithinDir, sanitizeFilename } from './filenames.js';

const MAX_NAME_ATTEMPTS = 1000;

export interface SavedFile {
  path: string;
  filename: string;
  overwritten: boolean;
}

async function lstatOrNull(target: string): Promise<import('node:fs').Stats | null> {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

export async function saveFileInDir(
  dir: string,
  filename: string,
  content: Buffer,
  options: { overwrite?: boolean } = {},
): Promise<SavedFile> {
  const overwrite = options.overwrite === true;
  const safeName = sanitizeFilename(filename);
  const base = path.resolve(dir);

  try {
    await fs.mkdir(base, { recursive: true });
  } catch (error) {
    throw new MailMcpError('FILESYSTEM', `Cannot create the attachment directory ${base}: ${(error as Error).message}`, {
      cause: error,
    });
  }

  const extension = path.extname(safeName);
  const stem = extension ? safeName.slice(0, -extension.length) : safeName;

  for (let attempt = 0; attempt <= MAX_NAME_ATTEMPTS; attempt += 1) {
    const candidateName = attempt === 0 ? safeName : `${stem} (${attempt})${extension}`;
    const candidate = resolveWithinDir(base, candidateName);

    if (overwrite) {
      const existing = await lstatOrNull(candidate);
      if (existing?.isSymbolicLink()) {
        throw new MailMcpError('FILESYSTEM', `Refusing to overwrite a symbolic link: ${candidate}`);
      }
      try {
        await fs.writeFile(candidate, content, { flag: 'w' });
        return { path: candidate, filename: path.basename(candidate), overwritten: existing !== null };
      } catch (error) {
        throw new MailMcpError('FILESYSTEM', `Cannot write ${candidate}: ${(error as Error).message}`, { cause: error });
      }
    }

    try {
      await fs.writeFile(candidate, content, { flag: 'wx' });
      return { path: candidate, filename: path.basename(candidate), overwritten: false };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EEXIST') {
        continue;
      }
      throw new MailMcpError('FILESYSTEM', `Cannot write ${candidate}: ${(error as Error).message}`, { cause: error });
    }
  }

  throw new MailMcpError('FILESYSTEM', `Too many files named like "${safeName}" already exist in ${base}.`);
}
