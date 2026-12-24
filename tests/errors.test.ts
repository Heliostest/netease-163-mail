import { describe, expect, it } from 'vitest';
import { MailMcpError, describeError, redactSecrets } from '../src/errors.js';

describe('redactSecrets', () => {
  it('replaces every occurrence of a secret', () => {
    expect(redactSecrets('login failed for code abcd1234 and abcd1234', ['abcd1234'])).toBe(
      'login failed for code [REDACTED] and [REDACTED]',
    );
  });

  it('ignores empty, short and non-string secrets', () => {
    expect(redactSecrets('abc', ['', 'ab', 'abc', undefined as unknown as string])).toBe('abc');
  });
});

describe('describeError', () => {
  it('returns the message of a MailMcpError unchanged', () => {
    const error = new MailMcpError('VALIDATION', 'bad input');
    expect(describeError(error)).toBe('bad input');
  });

  it('prefixes other errors with their name', () => {
    expect(describeError(new TypeError('boom'))).toBe('TypeError: boom');
    expect(describeError(new Error(''))).toBe('Error');
    expect(describeError('plain string')).toBe('plain string');
  });

  it('redacts secrets from any error', () => {
    const error = new Error('auth failed with code abcd1234');
    expect(describeError(error, ['abcd1234'])).toBe('Error: auth failed with code [REDACTED]');
  });
});
