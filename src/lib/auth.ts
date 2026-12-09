export const ADMIN_SESSION_COOKIE = "undeFarm_admin_token";
export const ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 24; // 24 hours

interface SessionPayload {
  sub: string;
  iat: number;
  exp: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBufferBytes(str: string): Uint8Array<ArrayBuffer> {
  const encoded = encoder.encode(str);
  const bytes = new Uint8Array(new ArrayBuffer(encoded.length));
  bytes.set(encoded);
  return bytes;
}

async function sha256(value: string): Promise<Uint8Array<ArrayBuffer>> {
  const digest = await crypto.subtle.digest("SHA-256", toArrayBufferBytes(value));
  return new Uint8Array(digest);
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function getConfiguredCredentials(): { username: string; password: string } | null {
  const username = process.env.ADMIN_USERNAME?.trim();
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) {
    return null;
  }
  return { username, password };
}

async function getSigningKey(): Promise<CryptoKey | null> {
  const explicitSecret = process.env.ADMIN_SESSION_SECRET?.trim();
  let keyMaterial: Uint8Array<ArrayBuffer>;

  if (explicitSecret) {
    keyMaterial = await sha256(`unde-farm-session-secret:${explicitSecret}`);
  } else {
    const creds = getConfiguredCredentials();
    if (!creds) return null;
    keyMaterial = await sha256(
      `unde-farm-derived-secret:${creds.username}:${creds.password}`
    );
  }

  return crypto.subtle.importKey(
    "raw",
    keyMaterial,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function verifyAdminCredentials(
  username: string,
  password: string
): Promise<{ configured: boolean; valid: boolean }> {
  const creds = getConfiguredCredentials();
  if (!creds) {
    return { configured: false, valid: false };
  }

  const [inputUserHash, expectedUserHash, inputPassHash, expectedPassHash] =
    await Promise.all([
      sha256(username),
      sha256(creds.username),
      sha256(password),
      sha256(creds.password),
    ]);

  const valid =
    constantTimeEqual(inputUserHash, expectedUserHash) &&
    constantTimeEqual(inputPassHash, expectedPassHash);

  return { configured: true, valid };
}

export async function createSessionToken(username: string): Promise<string | null> {
  const key = await getSigningKey();
  if (!key) return null;

  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    sub: username,
    iat: now,
    exp: now + ADMIN_SESSION_TTL_SECONDS,
  };

  const payloadB64 = toBase64Url(toArrayBufferBytes(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    toArrayBufferBytes(payloadB64)
  );
  const sigB64 = toBase64Url(new Uint8Array(signature));

  return `${payloadB64}.${sigB64}`;
}

export async function verifySessionToken(
  token: string | undefined | null
): Promise<{ valid: boolean; username?: string }> {
  if (!token || typeof token !== "string") {
    return { valid: false };
  }

  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false };
  }

  const [payloadB64, sigB64] = parts;

  try {
    const key = await getSigningKey();
    if (!key) return { valid: false };

    const sigBytes = fromBase64Url(sigB64);
    const isSignatureValid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      toArrayBufferBytes(payloadB64)
    );

    if (!isSignatureValid) {
      return { valid: false };
    }

    const payloadJson = decoder.decode(fromBase64Url(payloadB64));
    const payload = JSON.parse(payloadJson) as Partial<SessionPayload>;
    const now = Math.floor(Date.now() / 1000);

    if (
      typeof payload.sub !== "string" ||
      typeof payload.exp !== "number" ||
      payload.exp <= now
    ) {
      return { valid: false };
    }

    const creds = getConfiguredCredentials();
    if (!creds || payload.sub !== creds.username) {
      return { valid: false };
    }

    return { valid: true, username: payload.sub };
  } catch {
    return { valid: false };
  }
}

