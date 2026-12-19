const encoder = new TextEncoder();

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function signingKey(secret: string): Promise<CryptoKey> {
  return await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function createPetugasToken(petugasId: string, secret: string, sessionId?: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncode(encoder.encode(JSON.stringify({
    sub: petugasId,
    sid: sessionId || null,
    iat: now,
    exp: now + 7 * 24 * 60 * 60,
  })));
  const key = await signingKey(secret);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
  return payload + "." + base64UrlEncode(signature);
}

export async function verifyPetugasToken(
  token: string,
  secret: string,
): Promise<{ sub: string; exp: number; sid?: string | null } | null> {
  if (!token || token.length > 2048) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  try {
    const key = await signingKey(secret);
    const signature = new Uint8Array(base64UrlDecode(parts[1]));
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      signature.buffer as ArrayBuffer,
      encoder.encode(parts[0]),
    );
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0])));
    if (
      typeof payload?.sub !== "string" || !payload.sub.trim() ||
      !Number.isSafeInteger(payload?.exp) || payload.exp <= Math.floor(Date.now() / 1000)
    ) return null;
    // Preserve the signed single-device session id so authenticated requests and logout
    // can verify/revoke the exact session created during login.
    const sid = typeof payload?.sid === "string" && payload.sid.trim() ? payload.sid : null;
    return { sub: payload.sub, exp: payload.exp, sid };
  } catch {
    return null;
  }
}
