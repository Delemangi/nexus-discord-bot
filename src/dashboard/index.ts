import type { Client } from 'discord.js';

import { DASHBOARD_PORT } from '@/constants/dashboard.js';
import { logger } from '@/logger/index.js';

import { startDashboard } from './server.js';

const WEB_ADDRESS = /^https?:\/\//u;

// Starts the dashboard if it is set up. Returns a function that stops it.
export const startConfiguredDashboard = (client: Client<true>) => {
  const url = process.env['DASHBOARD_URL'];
  const clientSecret = process.env['CLIENT_SECRET'];

  if (!url || !clientSecret) {
    logger.info('The dashboard is off: set DASHBOARD_URL and CLIENT_SECRET');
    return async () => {};
  }

  if (!WEB_ADDRESS.test(url) || !URL.canParse(url)) {
    logger.error(
      'The dashboard is off: DASHBOARD_URL has to be like https://example.com',
    );
    return async () => {};
  }

  return startDashboard(client, {
    clientSecret,
    port: DASHBOARD_PORT,
    url: new URL(url).origin,
  }).stop;
};
