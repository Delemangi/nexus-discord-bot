import { randomBytes } from 'node:crypto';

import {
  MAX_SESSIONS,
  MAX_SESSIONS_PER_PERSON,
  SESSION_LIFETIME,
} from '@/constants/dashboard.js';

export type Visitor = {
  // The servers they can manage, as of when they logged in. Only for listing
  // them: what they may do is checked with Discord each time.
  guildIds: string[];
  id: string;
  name: string;
};

// Kept in memory only, so that nothing about logins is stored. The oldest ones
// come first.
const sessions = new Map<string, Visitor>();

const deleteOldest = (sessionIds: string[], maxCount: number) => {
  const oldest = sessionIds.slice(0, Math.max(sessionIds.length - maxCount, 0));

  for (const id of oldest) {
    sessions.delete(id);
  }
};

export const createSession = (visitor: Visitor) => {
  const sessionId = randomBytes(32).toString('hex');

  sessions.set(sessionId, visitor);
  setTimeout(() => {
    sessions.delete(sessionId);
  }, SESSION_LIFETIME).unref();

  const ownIds = [...sessions]
    .filter(([, { id }]) => id === visitor.id)
    .map(([id]) => id);

  deleteOldest(ownIds, MAX_SESSIONS_PER_PERSON);
  deleteOldest(sessions.keys().toArray(), MAX_SESSIONS);

  return sessionId;
};

export const getSession = (sessionId = '') => sessions.get(sessionId);

export const deleteSession = (sessionId = '') => {
  sessions.delete(sessionId);
};
