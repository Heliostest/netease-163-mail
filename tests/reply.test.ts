import { describe, expect, it } from 'vitest';
import { EMPTY_HEADERS, type HeaderInfo } from '../src/mail/headers.js';
import { normalizeMessageId, planReply, replySubject } from '../src/mail/reply.js';

function headers(overrides: Partial<HeaderInfo> = {}): HeaderInfo {
  return {
    ...EMPTY_HEADERS,
    from: { name: 'Alice', address: 'alice@example.com' },
    to: [{ name: 'Me', address: 'tester@163.com' }],
    subject: 'Quarterly report',
    message_id: '<orig-1@example.com>',
    references: ['<root@example.com>'],
    ...overrides,
  };
}

describe('replySubject', () => {
  it('prefixes Re: once', () => {
    expect(replySubject('Quarterly report')).toBe('Re: Quarterly report');
    expect(replySubject('Re: Quarterly report')).toBe('Re: Quarterly report');
    expect(replySubject('RE:Quarterly report')).toBe('RE:Quarterly report');
    expect(replySubject('re : Quarterly report')).toBe('re : Quarterly report');
    expect(replySubject('Re：季度报告')).toBe('Re：季度报告');
    expect(replySubject('  Quarterly report  ')).toBe('Re: Quarterly report');
    expect(replySubject('')).toBe('Re:');
    expect(replySubject('Report re: notes')).toBe('Re: Report re: notes');
  });
});

describe('normalizeMessageId', () => {
  it('keeps or adds angle brackets', () => {
    expect(normalizeMessageId('<a@b.com>')).toBe('<a@b.com>');
    expect(normalizeMessageId('a@b.com')).toBe('<a@b.com>');
    expect(normalizeMessageId('  <a@b.com>  ')).toBe('<a@b.com>');
  });

  it('rejects empty and malformed ids', () => {
    expect(normalizeMessageId(null)).toBeNull();
    expect(normalizeMessageId('')).toBeNull();
    expect(normalizeMessageId('   ')).toBeNull();
    expect(normalizeMessageId('<a b@c.com>')).toBeNull();
    expect(normalizeMessageId('<a@b.com>\r\nX: y')).toBeNull();
  });
});

describe('planReply', () => {
  it('replies to the original sender by default', () => {
    const plan = planReply({ original: headers(), selfAddress: 'tester@163.com', replyAll: false });
    expect(plan.to).toEqual([{ name: 'Alice', address: 'alice@example.com' }]);
    expect(plan.cc).toEqual([]);
    expect(plan.bcc).toEqual([]);
    expect(plan.subject).toBe('Re: Quarterly report');
    expect(plan.inReplyTo).toBe('<orig-1@example.com>');
    expect(plan.references).toEqual(['<root@example.com>', '<orig-1@example.com>']);
    expect(plan.warnings).toEqual([]);
  });

  it('honours explicit recipients', () => {
    const plan = planReply({
      original: headers(),
      selfAddress: 'tester@163.com',
      to: 'override@example.com',
      cc: ['cc1@example.com', 'cc2@example.com'],
      bcc: 'hidden@example.com',
      replyAll: false,
    });
    expect(plan.to).toEqual([{ name: '', address: 'override@example.com' }]);
    expect(plan.cc).toEqual([
      { name: '', address: 'cc1@example.com' },
      { name: '', address: 'cc2@example.com' },
    ]);
    expect(plan.bcc).toEqual([{ name: '', address: 'hidden@example.com' }]);
  });

  it('adds the original To and Cc recipients for reply_all without self or duplicates', () => {
    const original = headers({
      to: [
        { name: 'Me', address: 'Tester@163.com' },
        { name: 'Bob', address: 'bob@example.net' },
        { name: 'Alice again', address: 'ALICE@example.com' },
      ],
      cc: [
        { name: 'Carol', address: 'carol@example.org' },
        { name: 'Bob again', address: 'bob@example.net' },
      ],
    });

    const plan = planReply({ original, selfAddress: 'tester@163.com', replyAll: true });

    expect(plan.to).toEqual([
      { name: 'Alice', address: 'alice@example.com' },
      { name: 'Bob', address: 'bob@example.net' },
    ]);
    expect(plan.cc).toEqual([{ name: 'Carol', address: 'carol@example.org' }]);
  });

  it('merges explicit cc with reply_all recipients', () => {
    const original = headers({
      to: [{ name: 'Bob', address: 'bob@example.net' }],
      cc: [{ name: 'Carol', address: 'carol@example.org' }],
    });
    const plan = planReply({
      original,
      selfAddress: 'tester@163.com',
      cc: 'extra@example.com',
      replyAll: true,
    });
    expect(plan.to.map((address) => address.address)).toEqual(['alice@example.com', 'bob@example.net']);
    expect(plan.cc.map((address) => address.address)).toEqual(['extra@example.com', 'carol@example.org']);
  });

  it('caps the reference chain and never repeats the replied-to id', () => {
    const chain = Array.from({ length: 15 }, (_value, index) => `<m${index}@example.com>`);
    const plan = planReply({
      original: headers({ references: [...chain, '<orig-1@example.com>'] }),
      selfAddress: 'tester@163.com',
      replyAll: false,
    });
    expect(plan.references).toHaveLength(10);
    expect(plan.references[0]).toBe('<m6@example.com>');
    expect(plan.references.slice(-2)).toEqual(['<m14@example.com>', '<orig-1@example.com>']);
    expect(plan.references.filter((id) => id === '<orig-1@example.com>')).toHaveLength(1);
  });

  it('warns when the original has no usable Message-ID', () => {
    const plan = planReply({
      original: headers({ message_id: null, references: ['<root@example.com>'] }),
      selfAddress: 'tester@163.com',
      replyAll: false,
    });
    expect(plan.inReplyTo).toBeNull();
    expect(plan.references).toEqual([]);
    expect(plan.warnings).toHaveLength(1);
    expect(plan.warnings[0]).toContain('Message-ID');
  });

  it('fails when there is no sender and no explicit recipient', () => {
    expect(() => planReply({ original: headers({ from: null }), selfAddress: 'tester@163.com', replyAll: false })).toThrow(
      /no usable From address/,
    );
    expect(() =>
      planReply({ original: headers({ from: { name: 'No address', address: '' } }), selfAddress: 'tester@163.com', replyAll: false }),
    ).toThrow(/no usable From address/);
    expect(() => planReply({ original: headers(), selfAddress: 'tester@163.com', to: 'bad', replyAll: false })).toThrow(
      /invalid email address/,
    );
  });
});
