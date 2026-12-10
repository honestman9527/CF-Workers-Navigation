import type { Context } from 'hono';

import type { AppEnv } from './types';

import { z } from 'zod';

import { jsonError } from './errors';
import { ServiceError } from './services/errors';

export async function parseJson(c: Context<AppEnv>) {
  const contentType = c.req.header('Content-Type') ?? '';
  const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return {
      ok: false as const,
      response: jsonError(c, 415, 'validation_error', 'Content-Type must be application/json'),
    };
  }
  try {
    return { ok: true as const, body: (await c.req.json()) as unknown };
  } catch {
    return { ok: false as const, response: jsonError(c, 400, 'validation_error', 'Invalid JSON') };
  }
}

export function handleServiceError(c: Context<AppEnv>, error: unknown): Response {
  if (error instanceof ServiceError) return jsonError(c, error.status, error.code, error.message);
  throw error;
}

export const idParamSchema = z.coerce.number().int().positive();

export const cursorSchema = z.string().trim().min(1).max(256).optional();
export const limitSchema = z.coerce.number().int().min(1).max(100).default(24);
/** 分页偏移：缺省 undefined 表示游标模式；提供后进入页码分页并返回 total。 */
export const offsetSchema = z.coerce.number().int().min(0).max(100_000).optional();

export function parseBooleanQuery(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  if (value === '1' || value === 'true') return true;
  if (value === '0' || value === 'false') return false;
  throw new ServiceError(400, 'validation_error', 'Expected boolean query value');
}
