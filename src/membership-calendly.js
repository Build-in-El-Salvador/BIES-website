// Read only fields needed to connect a signed booking to an application.
const inviteeURI = /^https:\/\/(?:api\.)?calendly\.com\/scheduled_events\/([a-z0-9-]{8,64})\/invitees\/([a-z0-9-]{8,64})$/i;
export const receiptPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function bookingID(value) {
  const match = typeof value === 'string' && inviteeURI.exec(value);
  return match ? match[1].toLowerCase() + '/' + match[2].toLowerCase() : null;
}

export async function signedDelivery(bytes, header, key, now = Date.now()) {
  if (!header || header.length > 1024) return false;
  const pairs = header.split(',').map(pair => pair.trim().split('='));
  const timestamps = pairs.filter(([label]) => label === 't');
  const time = timestamps[0]?.[1];
  if (timestamps.length !== 1 || !/^\d{10}$/.test(time) || Math.abs(now / 1000 - Number(time)) > 180) return false;
  const prefix = new TextEncoder().encode(time + '.');
  const message = new Uint8Array(prefix.length + bytes.length);
  message.set(prefix);
  message.set(bytes, prefix.length);
  const hmac = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), {name:'HMAC',hash:'SHA-256'}, false, ['verify']);
  for (const [label, hex] of pairs) {
    if (label !== 'v1' || !/^[a-f\d]{64}$/i.test(hex)) continue;
    const signature = Uint8Array.from(hex.match(/../g), part => parseInt(part, 16));
    if (await crypto.subtle.verify('HMAC', hmac, signature, message)) return true;
  }
  return false;
}

export function calendlyBooking(message, eventType) {
  if (!['invitee.created','invitee.canceled'].includes(message?.event)) return null;
  const p = message.payload;
  if (!p?.scheduled_event?.event_type) throw Error('Missing event type');
  if (p.scheduled_event.event_type !== eventType) return null;
  const id = bookingID(p.uri);
  const start = Date.parse(p.scheduled_event.start_time);
  const created = Date.parse(p.created_at || message.created_at);
  if (!id || !Number.isFinite(start) || !Number.isFinite(created)) throw Error('Invalid booking');
  const ref = p.tracking?.utm_content;
  return {id, previous:bookingID(p.old_invitee), next:bookingID(p.new_invitee),
    ref:p.tracking?.utm_source === 'bies-membership' && receiptPattern.test(ref) ? ref : null,
    created, start, canceled:message.event === 'invitee.canceled' ? 1 : 0, rescheduled:message.event === 'invitee.canceled' && p.rescheduled === true ? 1 : 0};
}

export async function boundedBytes(request, limit) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
      !request.body || Number(request.headers.get('content-length')) > limit) return null;
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
