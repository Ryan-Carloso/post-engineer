import { describe, expect, it } from 'vitest';
import { isPublicIp } from '../public-ip';

describe('isPublicIp for IPv6', () => {
  it.each([
    '2606:4700:4700::1111',
    '2a00:1450:4001:81b::200e',
    '[2606:4700:4700::1111]',
    '2001:4860:4860::8888',
    '2001:4:112::1',
    '::ffff:93.184.215.14',
    '64:ff9b::5db8:d70e',
  ])('accepts %s', (ip) => {
    expect(isPublicIp(ip)).toBe(true);
  });

  it.each([
    '::',
    '::1',
    '::10.0.0.1',
    '::7f00:1',
    '::ffff:10.0.0.1',
    '64:ff9b::a00:1',
    '64:ff9b:1::1',
    '100::1',
    '100:0:0:1::1',
    '2001::1',
    '2001:db8::1',
    '2002:a00:1::',
    '3fff::1',
    '4000::1',
    '5f00::1',
    'fc00::1',
    'fe80::1',
    'fec0::1',
    'ff02::1',
  ])('refuses %s', (ip) => {
    expect(isPublicIp(ip)).toBe(false);
  });
});
