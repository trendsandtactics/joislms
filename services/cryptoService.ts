/**
 * CryptoService
 * Provides client-side AES-256-GCM encryption using Web Crypto API:
 * - E2EE v2: PBKDF2-SHA256 (100,000 iterations) with per-message random salt + authenticated school key + threadId
 * - E2EE v1: Backward-compatible decryption for legacy messages
 * - Encrypted localStorage cache helper for PII protection at rest
 * - CSPRNG password generator using crypto.getRandomValues
 */

const PREFIX_V1 = 'ENC:v1:';
const PREFIX_V2 = 'ENC:v2:';
const CACHE_PREFIX = 'ENC_CACHE:v1:';
const E2EE_SESSION_KEY = 'JOIS_E2EE_KEY';

let inMemoryE2eeKey: string | null = null;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export const cryptoService = {
  setSessionKey(key: string | null) {
    inMemoryE2eeKey = key;
    try {
      if (key) {
        sessionStorage.setItem(E2EE_SESSION_KEY, key);
      } else {
        sessionStorage.removeItem(E2EE_SESSION_KEY);
      }
    } catch {}
  },

  getSessionKey(): string | null {
    if (inMemoryE2eeKey) return inMemoryE2eeKey;
    try {
      const stored = sessionStorage.getItem(E2EE_SESSION_KEY);
      if (stored) {
        inMemoryE2eeKey = stored;
        return stored;
      }
    } catch {}
    return null;
  },

  clearSessionKey() {
    this.setSessionKey(null);
  },

  async derivePbkdf2Key(secretMaterial: string, salt: Uint8Array, usage: KeyUsage[]): Promise<CryptoKey> {
    const encoder = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      'raw',
      encoder.encode(secretMaterial),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations: 100000,
        hash: 'SHA-256'
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      usage
    );
  },

  /**
   * Encrypts a plaintext string using AES-256-GCM + PBKDF2-SHA256 with a random salt & IV.
   */
  async encrypt(text: string, threadId: string): Promise<string> {
    const sessionKey = this.getSessionKey();
    if (!sessionKey) {
      throw new Error('Encryption key unavailable for active session');
    }

    const encoder = new TextEncoder();
    const data = encoder.encode(text);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await this.derivePbkdf2Key(`${sessionKey}:${threadId}`, salt, ['encrypt']);

    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      data
    );

    return `${PREFIX_V2}${toBase64(salt)}:${toBase64(iv)}:${toBase64(new Uint8Array(ciphertext))}`;
  },

  /**
   * Decrypts v2 (PBKDF2 + authenticated session key) or legacy v1 cipher strings.
   */
  async decrypt(cipher: string, threadId: string): Promise<string> {
    if (!cipher) return cipher;

    if (cipher.startsWith(PREFIX_V2)) {
      try {
        const sessionKey = this.getSessionKey();
        if (!sessionKey) return '[Encrypted Content - Sign in to decrypt]';

        const rest = cipher.substring(PREFIX_V2.length);
        const [saltB64, ivB64, ctB64] = rest.split(':');
        if (!saltB64 || !ivB64 || !ctB64) return '[Encrypted Content]';

        const salt = fromBase64(saltB64);
        const iv = fromBase64(ivB64);
        const ciphertext = fromBase64(ctB64);

        const key = await this.derivePbkdf2Key(`${sessionKey}:${threadId}`, salt, ['decrypt']);
        const decrypted = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv },
          key,
          ciphertext
        );
        return new TextDecoder().decode(decrypted);
      } catch {
        return '[Encrypted Content]';
      }
    }

    if (cipher.startsWith(PREFIX_V1)) {
      try {
        const base64 = cipher.substring(PREFIX_V1.length);
        const combined = fromBase64(base64);
        const iv = combined.slice(0, 12);
        const ciphertext = combined.slice(12);

        const encoder = new TextEncoder();
        const keyBuffer = encoder.encode(threadId.padEnd(32, '0').substring(0, 32));
        const key = await crypto.subtle.importKey(
          'raw',
          keyBuffer,
          { name: 'AES-GCM' },
          false,
          ['decrypt']
        );

        const decrypted = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv },
          key,
          ciphertext
        );
        return new TextDecoder().decode(decrypted);
      } catch {
        return '[Encrypted Content]';
      }
    }

    return cipher;
  },

  async encryptCache(plaintext: string): Promise<string | null> {
    const secret = this.getSessionKey();
    if (!secret || typeof crypto?.subtle === 'undefined') return null;
    try {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const key = await this.derivePbkdf2Key(`cache:${secret}`, salt, ['encrypt']);
      const ct = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        new TextEncoder().encode(plaintext)
      );
      return `${CACHE_PREFIX}${toBase64(salt)}:${toBase64(iv)}:${toBase64(new Uint8Array(ct))}`;
    } catch {
      return null;
    }
  },

  async decryptCache(stored: string): Promise<string | null> {
    if (!stored || !stored.startsWith(CACHE_PREFIX)) return null;
    const secret = this.getSessionKey();
    if (!secret || typeof crypto?.subtle === 'undefined') return null;
    try {
      const [saltB64, ivB64, ctB64] = stored.substring(CACHE_PREFIX.length).split(':');
      if (!saltB64 || !ivB64 || !ctB64) return null;
      const key = await this.derivePbkdf2Key(`cache:${secret}`, fromBase64(saltB64), ['decrypt']);
      const pt = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromBase64(ivB64) },
        key,
        fromBase64(ctB64)
      );
      return new TextDecoder().decode(pt);
    } catch {
      return null;
    }
  },

  generateSecurePassword(length = 12): string {
    const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
    const values = crypto.getRandomValues(new Uint32Array(length));
    let out = '';
    for (let i = 0; i < length; i++) {
      out += charset[values[i] % charset.length];
    }
    return out;
  }
};
