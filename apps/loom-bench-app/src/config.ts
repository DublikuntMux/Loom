import {launchConfig} from './bench/probe';

export const SERVER = launchConfig.server.replace(/\/$/, '');
export const WS_URL = SERVER.replace(/^http/, 'ws') + '/ws';

/** A server-relative image URL (as the server returns it) at a given width. */
export function img(url: string, size: number, ratio = 1): string {
  return `${SERVER}${url}${size}.png${ratio !== 1 ? `?r=${ratio}` : ''}`;
}
export function abs(url: string): string {
  return `${SERVER}${url}`;
}
