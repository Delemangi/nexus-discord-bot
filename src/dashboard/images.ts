import { readFileSync } from 'node:fs';

// For previews of links to the website.
export const OG_IMAGE = readFileSync('assets/og-image.png');

// For phones that have the website on their home screen.
export const APPLE_TOUCH_ICON = readFileSync('assets/apple-touch-icon.png');
