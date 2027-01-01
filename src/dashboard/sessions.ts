import { randomBytes } from 'node:crypto';

import {
  MAX_PAGES_PER_MINUTE,
  MAX_SESSIONS,
  SESSION_LIFETIME,
} from '@/constants/dashboard.js';

import { createLimiter } from './limiter.js';

export type Visitor = {
  // The servers they can manage, as of when they logged in. Only for listing
  // them: what they may do is checked with Discord each time.
  guildIds: string[];
  id: string;
  name: string;
};

type Session = Visitor & {
  canLoad: () => boolean;
  expiresAt: number;
};

// Kept in memory only, so that nothing about logins is stored.
const sessions = new Map<string, Session>();

export const createSession = (visitor: Visitor) => {
  for (const [id, { expiresAt }] of sessions) {
    // The oldest ones come first.
    if (expiresAt > Date.now() && sessions.size < MAX_SESSIONS) break;

    sessions.delete(id);
  }

  const sessionId = randomBytes(32).toString('hex');

  sessions.set(sessionId, {
    ...visitor,
    canLoad: createLimiter(MAX_PAGES_PER_MINUTE),
    expiresAt: Date.now() + SESSION_LIFETIME,
  });

  return sessionId;
};

export const getSession = (sessionId = '') => {
  const session = sessions.get(sessionId);

  return session !== undefined && session.expiresAt > Date.now()
    ? session
    : undefined;
};

export const deleteSession = (sessionId = '') => {
  sessions.delete(sessionId);
};
