import {
  DEVICE_HEADER,
  deviceHeaders,
  forgetDeviceToken,
  needsRenewal,
  readDeviceToken,
  saveDeviceToken,
} from './device-token';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 19, 10);
const issuedDaysAgo = (days: number) => `v1.${'a'.repeat(22)}.${Math.floor((NOW - days * DAY) / 1000)}.firma`;

describe('device-token', () => {
  beforeEach(() => localStorage.clear());

  it('salva un token per email, senza distinguere le maiuscole', () => {
    saveDeviceToken('Pippo@Example.com ', 'token-pippo');
    saveDeviceToken('pluto@example.com', 'token-pluto');
    expect(readDeviceToken('pippo@example.com')).toBe('token-pippo');
    expect(readDeviceToken('PLUTO@example.com')).toBe('token-pluto');
    expect(readDeviceToken('paperino@example.com')).toBeNull();
  });

  it('manda l\'header solo se c\'e\' un token per quell\'email', () => {
    saveDeviceToken('pippo@example.com', 'token-pippo');
    expect(deviceHeaders('pippo@example.com')).toEqual({ [DEVICE_HEADER]: 'token-pippo' });
    expect(deviceHeaders('pluto@example.com')).toEqual({});
  });

  it('tiene solo gli ultimi 5', () => {
    for (let i = 1; i <= 6; i++) {
      saveDeviceToken(`utente${i}@example.com`, `token-${i}`);
    }
    // Risalvare il secondo lo rende il piu' recente.
    saveDeviceToken('utente2@example.com', 'token-2b');
    saveDeviceToken('utente7@example.com', 'token-7');
    expect(readDeviceToken('utente1@example.com')).toBeNull();
    expect(readDeviceToken('utente3@example.com')).toBeNull();
    expect(readDeviceToken('utente2@example.com')).toBe('token-2b');
    expect(readDeviceToken('utente7@example.com')).toBe('token-7');
  });

  it('dimentica il token di un\'email', () => {
    saveDeviceToken('pippo@example.com', 'token-pippo');
    forgetDeviceToken('PIPPO@example.com');
    expect(readDeviceToken('pippo@example.com')).toBeNull();
  });

  it('ignora quello che non riesce a leggere', () => {
    localStorage.setItem('split.deviceTokens', '{rotto');
    expect(readDeviceToken('pippo@example.com')).toBeNull();
    localStorage.setItem('split.deviceTokens', JSON.stringify({ 'pippo@example.com': 42 }));
    expect(readDeviceToken('pippo@example.com')).toBeNull();
    localStorage.setItem('split.deviceTokens', JSON.stringify(['x']));
    saveDeviceToken('pippo@example.com', 'token-pippo');
    expect(readDeviceToken('pippo@example.com')).toBe('token-pippo');
  });

  it('va rinnovato se manca, non si legge o ha piu\' di una settimana', () => {
    expect(needsRenewal(null, NOW)).toBe(true);
    expect(needsRenewal('qualcosa', NOW)).toBe(true);
    expect(needsRenewal(issuedDaysAgo(1), NOW)).toBe(false);
    expect(needsRenewal(issuedDaysAgo(6.9), NOW)).toBe(false);
    expect(needsRenewal(issuedDaysAgo(7.1), NOW)).toBe(true);
  });
});
