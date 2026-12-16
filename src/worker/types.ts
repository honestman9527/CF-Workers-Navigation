import type { DrizzleD1Database } from 'drizzle-orm/d1';

import type { IconProxySigner } from './icon-proxy';

export type Bindings = Env & {
  SESSION_SECRET?: string;
};

export type Db = DrizzleD1Database;

export type AuthMethod = 'bearer' | 'cookie' | 'none';

export type Variables = {
  requestId: string;
  authed: boolean;
  authMethod: AuthMethod;
  sessionId?: string;
  db: Db;
  iconSigner: IconProxySigner;
};

export type AppEnv = {
  Bindings: Bindings;
  Variables: Variables;
};
