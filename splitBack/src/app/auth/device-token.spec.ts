import { DEVICE_TOKEN_MAX_AGE_SECONDS, issueDeviceToken, verifyDeviceToken } from './device-token';

const SECRET = 'x'.repeat(40);
const T0 = new Date('2026-12-19T10:00:00Z');
const later = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

describe('token del dispositivo', () => {
  it('vale per la sua email, scritta in qualunque modo', () => {
    const token = issueDeviceToken(SECRET, 'pippo@example.com', T0);
    const deviceId = verifyDeviceToken(SECRET, ' Pippo@Example.COM ', token, later(60));
    expect(deviceId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(token.split('.')[1]).toBe(deviceId);
  });

  it('non vale per un\'altra email ne\' con un altro segreto', () => {
    const token = issueDeviceToken(SECRET, 'pippo@example.com', T0);
    expect(verifyDeviceToken(SECRET, 'pluto@example.com', token, T0)).toBeNull();
    expect(verifyDeviceToken('y'.repeat(40), 'pippo@example.com', token, T0)).toBeNull();
  });

  it('rinnovato con lo stesso id resta lo stesso dispositivo', () => {
    const first = issueDeviceToken(SECRET, 'pippo@example.com', T0);
    const deviceId = verifyDeviceToken(SECRET, 'pippo@example.com', first, T0) ?? undefined;
    const renewed = issueDeviceToken(SECRET, 'pippo@example.com', later(86400), deviceId);
    expect(renewed).not.toBe(first);
    expect(verifyDeviceToken(SECRET, 'pippo@example.com', renewed, later(86400))).toBe(deviceId);
  });

  it('ogni token nuovo e\' un dispositivo diverso', () => {
    const a = issueDeviceToken(SECRET, 'pippo@example.com', T0);
    const b = issueDeviceToken(SECRET, 'pippo@example.com', T0);
    expect(verifyDeviceToken(SECRET, 'pippo@example.com', a, T0)).not.toBe(
      verifyDeviceToken(SECRET, 'pippo@example.com', b, T0),
    );
  });

  it('scade dopo un anno', () => {
    const token = issueDeviceToken(SECRET, 'pippo@example.com', T0);
    expect(verifyDeviceToken(SECRET, 'pippo@example.com', token, later(DEVICE_TOKEN_MAX_AGE_SECONDS))).not.toBeNull();
    expect(verifyDeviceToken(SECRET, 'pippo@example.com', token, later(DEVICE_TOKEN_MAX_AGE_SECONDS + 1))).toBeNull();
    // Uno "dal futuro" oltre pochi minuti non vale.
    expect(verifyDeviceToken(SECRET, 'pippo@example.com', token, later(-3600))).toBeNull();
  });

  it('rifiuta token modificati o malformati', () => {
    const token = issueDeviceToken(SECRET, 'pippo@example.com', T0);
    const [version, deviceId, issued, signature] = token.split('.');
    const otherId = deviceId.startsWith('A') ? `B${deviceId.slice(1)}` : `A${deviceId.slice(1)}`;
    const tampered = [
      `${version}.${otherId}.${issued}.${signature}`,
      `${version}.${deviceId}.${Number(issued) + 1}.${signature}`,
      `${version}.${deviceId}.${issued}.${signature.slice(0, -1)}`,
      `v2.${deviceId}.${issued}.${signature}`,
      `${token}.x`,
      '',
      'abc',
      `${version}.${deviceId}.${issued}.${signature}${'a'.repeat(200)}`,
    ];
    for (const value of tampered) {
      expect(verifyDeviceToken(SECRET, 'pippo@example.com', value, T0)).toBeNull();
    }
    for (const value of [undefined, null, 42, ['x'], { token }]) {
      expect(verifyDeviceToken(SECRET, 'pippo@example.com', value, T0)).toBeNull();
    }
  });
});
