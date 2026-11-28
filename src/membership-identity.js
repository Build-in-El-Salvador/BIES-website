// Only an authenticated BIES app session can issue these application-scoped claims.
export async function verifiedApplicant(proof, id, site, key, now = Date.now()) {
  if (typeof key !== 'string' || key.length < 32 || typeof proof !== 'string' || proof.length > 2048) return null;
  const parts = /^([\w-]{20,1600})\.([a-f0-9]{64})$/.exec(proof);
  if (!parts) return null;
  const encoder = new TextEncoder();
  const hmac = await crypto.subtle.importKey('raw', encoder.encode(key), {name:'HMAC',hash:'SHA-256'}, false, ['verify']);
  const signature = Uint8Array.from(parts[2].match(/../g), byte => parseInt(byte,16));
  if (!await crypto.subtle.verify('HMAC',hmac,signature,encoder.encode(parts[1]))) return null;
  try {
    const c = JSON.parse(atob(parts[1].replace(/-/g,'+').replace(/_/g,'/')));
    if (c.purpose !== 'bies-membership-application-v1' || c.id !== id || c.site !== site ||
        !Number.isSafeInteger(c.exp) || c.exp <= now/1000 || c.exp > now/1000+3660 ||
        !/^[a-f0-9]{64}$/.test(c.pubkey)) return null;
    return c.pubkey;
  } catch { return null; }
}
