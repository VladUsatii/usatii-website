import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

export function quoConfigured() { return Boolean(process.env.QUO_API_KEY); }
export async function quoRequest(path, { query = {}, method = 'GET', body, signal } = {}) {
  if (!quoConfigured()) throw new Error('Quo is not connected.');
  const url = new URL(`https://api.quo.com/v1/${path}`);
  for (const [key,value] of Object.entries(query)) for (const entry of Array.isArray(value) ? value : [value]) if (entry != null && entry !== '') url.searchParams.append(key,String(entry));
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(url, { method, headers: { Authorization: process.env.QUO_API_KEY, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', signal: signal || AbortSignal.timeout(20000) });
    if (response.status === 429 && attempt < 2) { await new Promise(resolve => setTimeout(resolve,Math.min(10000,Math.max(1000,Number(response.headers.get('retry-after') || 1)*1000)))); continue; }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(`Quo request failed (${response.status}).`), { status: response.status });
    return data;
  }
}
export function quoDirection(value) { return ['outgoing','outbound'].includes(value) ? 'outbound' : 'inbound'; }
export function quoCallStatus(call) {
  if (['ringing','initiated','queued'].includes(call.status)) return 'ringing';
  if (['in-progress','answered','ongoing'].includes(call.status)) return 'answered';
  if (['failed','busy'].includes(call.status)) return 'failed';
  if (['missed','no-answer','canceled'].includes(call.status)) return 'missed';
  return call.answeredAt || Number(call.duration) > 0 ? 'ended' : 'missed';
}
export function verifyQuoSignature(raw, headers, keys, now = Date.now()) {
  const id = headers.get('webhook-id'), timestamp = headers.get('webhook-timestamp'), signature = headers.get('webhook-signature');
  if (!id || !timestamp || !signature || !Number.isFinite(Number(timestamp)) || Math.abs(now/1000-Number(timestamp)) > 300) return false;
  return keys.filter(Boolean).some(key => {
    const expected = createHmac('sha256',Buffer.from(key.replace(/^whsec_/,''),'base64')).update(`${id}.${timestamp}.${raw}`).digest();
    return signature.split(' ').some(entry => { const [version,value] = entry.split(','); const actual = Buffer.from(value || '', 'base64'); return version === 'v1' && actual.length === expected.length && timingSafeEqual(actual,expected); });
  });
}
export const quoProvider = {
  id: 'quo', supportsSmsSend: true, supportsVoiceDial: false, supportsWebhook: true, supportsBrowserSoftphone: false,
  async sendMessage({ fromNumber, toNumber, body }) {
    if (body.length > 1600) throw new Error('Please keep this text under 1,600 characters.');
    const { data } = await quoRequest('messages', { method: 'POST', body: { from: fromNumber, to: [toNumber], content: body } });
    return { status: data.status || 'sent', externalMessageId: `quo:${data.id}` };
  },
};
