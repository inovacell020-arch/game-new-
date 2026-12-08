import { describe, expect, it } from 'vitest';
import { findTunnelLink } from '../server/tunnel';

describe('túnel', () => {
  it('acha o link no texto do cloudflared', () => {
    const log = '2026-12-08T19:30:00Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |\n2026-12-08T19:30:00Z INF |  https://gentle-bird-river-moon.trycloudflare.com                                          |';
    expect(findTunnelLink(log)).toBe('https://gentle-bird-river-moon.trycloudflare.com');
    expect(findTunnelLink('INF Requesting new quick Tunnel on trycloudflare.com...')).toBeNull();
  });
});
