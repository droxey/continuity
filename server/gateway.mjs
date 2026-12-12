import {classification, digest, model, receipt} from './contract.mjs';
import {openLedger} from './ledger.mjs';
import {invalid, upstream} from './errors.mjs';

const readBody = async (req, limit) => {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) { const e = new Error('The Jev packet is too large.'); e.safeStatus = 413; e.safeMessage = e.message; throw e; }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
};

export function createGateway({env = process.env, fetchImpl = fetch} = {}) {
  let ledger;
  let configured = true;
  try {
    if (!env.TYPESAFE_API_KEY || env.JEV_ENABLED !== 'true' || env.JEV_UPSTREAM_CAP_CONFIRMED !== 'true' || env.JEV_BOUND_CONFIRMED !== 'true' || env.JEV_SINGLE_INSTANCE !== 'true' || env.JEV_DURABLE_VOLUME !== 'true' || (env.APP_ORIGIN && (!/^https:\/\//.test(env.APP_ORIGIN) || !env.APP_ACCESS_TOKEN?.trim()))) configured = false;
    if (configured) ledger = openLedger({path: env.JEV_LEDGER_PATH, requests: Number(env.JEV_REQUESTS_24H), tokens: Number(env.JEV_TOKENS_24H), bound: Number(env.JEV_INPUT_BOUND)});
  } catch { configured = false; }
  const status = () => ({available: configured && Boolean(ledger), model, requiresToken: Boolean(env.APP_ACCESS_TOKEN), ...(configured && ledger ? {} : {reason: 'Jev is not configured. Local review remains available.'})});
  const handle = async (req, route) => {
    if (!ledger) { const e = new Error('Jev is not configured.'); e.safeStatus = 503; e.safeMessage = 'Jev is not configured. Local review remains available.'; throw e; }
    if (env.APP_ACCESS_TOKEN && req.headers.authorization !== `Bearer ${env.APP_ACCESS_TOKEN}`) { const e = new Error('Gateway access is required.'); e.safeStatus = 401; e.safeMessage = e.message; throw e; }
    if (route !== '/api/jev/classify') { const e = new Error('Evaluation is not available.'); e.safeStatus = 501; e.safeMessage = e.message; throw e; }
    const raw = await readBody(req, 64 * 1024);
    let packet; try { packet = JSON.parse(raw); } catch { throw invalid(); }
    const providerPacket = classification(packet);
    const packetFingerprint = digest(raw);
    const reservation = ledger.reserve(String(req.headers['x-continuity-client'] || 'local'), packetFingerprint);
    try {
      const response = await fetchImpl('https://api.typesafe.ai/v1/systemone', {method:'POST', redirect:'error', headers:{Authorization:`Bearer ${env.TYPESAFE_API_KEY}`,'Content-Type':'application/json'}, body:JSON.stringify({model, state:providerPacket.state, questions:providerPacket.questions}), signal:AbortSignal.timeout(30000)});
      if (!response.ok) throw upstream();
      const value = receipt(await response.json(), providerPacket.questions, response.headers.get('x-typesafe-request-id'), packetFingerprint);
      ledger.settle(reservation, value.usage.input_tokens, value.usage.output_tokens);
      return value;
    } catch (error) {
      ledger.settle(reservation, null, null);
      if (error?.safeStatus) throw error;
      throw upstream();
    }
  };
  return {status, handle, close(){ledger?.close();}};
}
