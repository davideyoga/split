import {
  CODES_PER_HOUR,
  FAILURES_PER_DAY,
  LoginLimiter,
  deviceKey,
  emailKey,
  otpHash,
  type LoginAttemptKind,
  type LoginAttemptStore,
  type LoginBucket,
} from './login-limit';

// Il DB in memoria: stessa semantica di loginAttemptStore in auth.factory.ts.
class MemoryStore implements LoginAttemptStore {
  rows: { id: number; bucket: LoginBucket; kind: LoginAttemptKind; at: Date }[] = [];
  private nextId = 1;

  async add(bucket: LoginBucket, kind: LoginAttemptKind, at: Date) {
    const id = this.nextId++;
    this.rows.push({ id, bucket, kind, at });
    return id;
  }
  async remove(id: number) {
    this.rows = this.rows.filter((row) => row.id !== id);
  }
  async since(bucket: LoginBucket, kind: LoginAttemptKind, since: Date) {
    return this.rows
      .filter(
        (row) =>
          row.bucket.emailKey === bucket.emailKey &&
          row.bucket.deviceKey === bucket.deviceKey &&
          row.kind === kind &&
          row.at >= since,
      )
      .map((row) => row.at)
      .sort((a, b) => a.getTime() - b.getTime());
  }
  async prune(before: Date) {
    this.rows = this.rows.filter((row) => row.at >= before);
  }
}

const SECRET = 'x'.repeat(40);
const T0 = new Date('2026-12-17T10:00:00Z');
const at = (ms: number) => new Date(T0.getTime() + ms);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('emailKey / otpHash', () => {
  it('ignora maiuscole e spazi dell\'email', () => {
    expect(emailKey(SECRET, ' Pippo@Example.COM ')).toBe(emailKey(SECRET, 'pippo@example.com'));
  });

  it('dipende dal segreto e non contiene l\'email', () => {
    const key = emailKey(SECRET, 'pippo@example.com');
    expect(key).not.toBe(emailKey('y'.repeat(40), 'pippo@example.com'));
    expect(key).not.toContain('pippo');
  });

  it('non e\' lo SHA-256 semplice del codice', () => {
    expect(otpHash(SECRET, '123456')).not.toBe(otpHash('y'.repeat(40), '123456'));
    expect(otpHash(SECRET, '123456')).not.toBe(otpHash(SECRET, '123457'));
  });
});

describe('LoginLimiter', () => {
  it(`manda al massimo ${CODES_PER_HOUR} codici l'ora per email`, async () => {
    const store = new MemoryStore();
    const limiter = new LoginLimiter(store, SECRET);
    for (let i = 0; i < CODES_PER_HOUR; i++) {
      expect(await limiter.beforeCode('pippo@example.com', null, at(i * MINUTE))).toBeNull();
    }
    const refused = await limiter.beforeCode('PIPPO@example.com', null, at(10 * MINUTE));
    expect(refused).toEqual({ code: 'TOO_MANY_CODES', retryAfterSeconds: 50 * 60 });
    // Il rifiutato non si conta: dopo un'ora dal primo si riapre un posto.
    expect(await limiter.beforeCode('pippo@example.com', null, at(HOUR + 1000))).toBeNull();
    // Un'altra email ha il suo contatore.
    expect(await limiter.beforeCode('pluto@example.com', null, at(10 * MINUTE))).toBeNull();
  });

  it(`blocca il login dopo ${FAILURES_PER_DAY} codici sbagliati in 24 ore`, async () => {
    const store = new MemoryStore();
    const limiter = new LoginLimiter(store, SECRET);
    for (let i = 0; i < FAILURES_PER_DAY - 1; i++) {
      expect(await limiter.failed('pippo@example.com', null, at(i * MINUTE))).toBe(false);
    }
    expect(await limiter.beforeSignIn('pippo@example.com', null, at(HOUR))).toBeNull();

    // Quello che sospende il login lo dice (per l'avviso nel log).
    expect(await limiter.failed('pippo@example.com', null, at(HOUR))).toBe(true);
    const locked = await limiter.beforeSignIn('pippo@example.com', null, at(HOUR));
    expect(locked?.code).toBe('LOGIN_LOCKED');
    // Si riapre quando il primo errore esce dalle 24 ore.
    expect(locked?.retryAfterSeconds).toBe(23 * 60 * 60);
    // Bloccato anche chiedere un codice nuovo (che azzerava i 5 tentativi).
    expect((await limiter.beforeCode('pippo@example.com', null, at(HOUR)))?.code).toBe('LOGIN_LOCKED');

    expect(await limiter.beforeSignIn('pippo@example.com', null, at(24 * HOUR + 1000))).toBeNull();
    expect(await limiter.beforeSignIn('pluto@example.com', null, at(HOUR))).toBeNull();
  });

  it('cancella i tentativi piu\' vecchi di 24 ore', async () => {
    const store = new MemoryStore();
    const limiter = new LoginLimiter(store, SECRET);
    await limiter.failed('pippo@example.com', null, at(0));
    await limiter.beforeCode('pluto@example.com', null, at(0));
    await limiter.beforeCode('paperino@example.com', null, at(25 * HOUR));
    expect(store.rows).toHaveLength(1);
  });

  it('nel DB salva solo l\'HMAC dell\'email', async () => {
    const store = new MemoryStore();
    const limiter = new LoginLimiter(store, SECRET);
    await limiter.beforeCode('pippo@example.com', null, T0);
    await limiter.failed('pippo@example.com', null, T0);
    const key = { emailKey: emailKey(SECRET, 'pippo@example.com'), deviceKey: null };
    expect(store.rows.map((row) => row.bucket)).toEqual([key, key]);
  });
});

describe('LoginLimiter, dispositivi conosciuti', () => {
  const PHONE = 'a'.repeat(22);
  const LAPTOP = 'b'.repeat(22);

  // Chi attacca, da dispositivi sconosciuti, sospende il login dell'email.
  async function lockUnknownDevices(limiter: LoginLimiter) {
    for (let i = 0; i < FAILURES_PER_DAY; i++) {
      await limiter.failed('pippo@example.com', null, at(i * MINUTE));
    }
    expect((await limiter.beforeCode('pippo@example.com', null, at(HOUR)))?.code).toBe('LOGIN_LOCKED');
  }

  it('il blocco dei dispositivi sconosciuti non ferma quelli conosciuti', async () => {
    const limiter = new LoginLimiter(new MemoryStore(), SECRET);
    await lockUnknownDevices(limiter);
    expect(await limiter.beforeCode('pippo@example.com', PHONE, at(HOUR))).toBeNull();
    expect(await limiter.beforeSignIn('pippo@example.com', PHONE, at(HOUR))).toBeNull();
  });

  it('i codici per ora si contano a parte per ogni dispositivo', async () => {
    const limiter = new LoginLimiter(new MemoryStore(), SECRET);
    for (let i = 0; i < CODES_PER_HOUR; i++) {
      expect(await limiter.beforeCode('pippo@example.com', null, at(i * MINUTE))).toBeNull();
    }
    expect((await limiter.beforeCode('pippo@example.com', null, at(10 * MINUTE)))?.code).toBe('TOO_MANY_CODES');
    expect(await limiter.beforeCode('pippo@example.com', PHONE, at(10 * MINUTE))).toBeNull();
  });

  it(`anche un dispositivo conosciuto si blocca dopo ${FAILURES_PER_DAY} codici sbagliati, da solo`, async () => {
    const limiter = new LoginLimiter(new MemoryStore(), SECRET);
    for (let i = 0; i < FAILURES_PER_DAY - 1; i++) {
      expect(await limiter.failed('pippo@example.com', PHONE, at(i * MINUTE))).toBe(false);
    }
    expect(await limiter.failed('pippo@example.com', PHONE, at(HOUR))).toBe(true);
    expect((await limiter.beforeSignIn('pippo@example.com', PHONE, at(HOUR)))?.code).toBe('LOGIN_LOCKED');
    // Gli altri dispositivi, conosciuti o no, non ne risentono.
    expect(await limiter.beforeSignIn('pippo@example.com', LAPTOP, at(HOUR))).toBeNull();
    expect(await limiter.beforeSignIn('pippo@example.com', null, at(HOUR))).toBeNull();
  });

  it('salva l\'HMAC del dispositivo, sempre insieme a quello dell\'email', async () => {
    const store = new MemoryStore();
    const limiter = new LoginLimiter(store, SECRET);
    await limiter.failed('pippo@example.com', PHONE, T0);
    expect(store.rows[0].bucket).toEqual({
      emailKey: emailKey(SECRET, 'pippo@example.com'),
      deviceKey: deviceKey(SECRET, PHONE),
    });
    expect(store.rows[0].bucket.deviceKey).not.toContain(PHONE);
  });
});
