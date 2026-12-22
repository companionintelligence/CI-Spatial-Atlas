import { isInstalledApp } from './bridge.js';

/** Where Atlas keeps things, in the words that fit: an installed app has no browser around it. */
export const thisDevice = (): string => (isInstalledApp() ? 'this device' : 'this browser');
