import { describe, expect, it } from 'vitest';

import { timingSafeEqual } from '../../../src/worker/auth';
import { decodeListCursor, encodeListCursor } from '../../../src/worker/cursor';
import { safeFailure } from '../../../src/worker/observability';

describe('worker primitives', () => {
  describe('timingSafeEqual', () => {
    it('accepts equal non-empty strings and rejects unequal or empty strings', async () => {
      expect(await timingSafeEqual('dev-password', 'dev-password')).toBe(true);
      expect(await timingSafeEqual('dev-password', 'wrong-password')).toBe(false);
      expect(await timingSafeEqual('', '')).toBe(false);
      expect(await timingSafeEqual('dev-password', '')).toBe(false);
    });
  });

  describe('cursor UTF-8 encoding', () => {
    it('encodes and decodes UTF-8 cursors without throwing on non-ASCII timestamps', () => {
      const encoded = encodeListCursor({ createdAt: '2026年01月01日', id: 42 });
      expect(decodeListCursor(encoded)).toEqual({ createdAt: '2026年01月01日', id: 42 });
    });
  });

  describe('safeFailure', () => {
    it('does not extract private SQL parameters as diagnostic codes', () => {
      expect(
        safeFailure(new Error('Failed query: insert into bookmarks; params: SQLITE_PRIVATE_TITLE')),
      ).toEqual({ type: 'Error' });
    });
  });
});
