import {classification, digest, evaluationReceipt, evaluationRequest, model, receipt} from './contract.mjs';
import {openLedger} from './ledger.mjs';
import {SafeError, invalid, upstream} from './errors.mjs';

const inputCostCapUsd = tokens => {
  // TypeSafe lists input at $0.042 per million tokens. Output tokens are free.
  const nanoDollars=BigInt(tokens)*42n;
  return `${nanoDollars/1_000_000_000n}.${(nanoDollars%1_000_000_000n).toString().padStart(9,'0')}`;
};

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

// A bearer that can spend provider money must be long and free of whitespace.
export const strongAccessToken = token => typeof token === 'string' && token.length >= 32 && !/\s/.test(token);

export function createGateway({env = process.env, fetchImpl = fetch} = {}) {
  let ledger;
  let configured = true;
  try {
    if (!env.TYPESAFE_API_KEY || env.JEV_ENABLED !== 'true' || env.JEV_UPSTREAM_CAP_CONFIRMED !== 'true' || env.JEV_BOUND_CONFIRMED !== 'true' || env.JEV_SINGLE_INSTANCE !== 'true' || env.JEV_DURABLE_VOLUME !== 'true' || (env.APP_ORIGIN && (!/^https:\/\//.test(env.APP_ORIGIN) || !strongAccessToken(env.APP_ACCESS_TOKEN)))) configured = false;
    if (configured) ledger = openLedger({path: env.JEV_LEDGER_PATH, requests: Number(env.JEV_REQUESTS_24H), tokens: Number(env.JEV_TOKENS_24H), bound: Number(env.JEV_INPUT_BOUND), initialize: env.JEV_LEDGER_INITIALIZE === 'true'});
  } catch { configured = false; }
  const status = () => ({available: configured && Boolean(ledger) && !ledger.ambiguous(), model, requiresToken: Boolean(env.APP_ACCESS_TOKEN),
    ...(configured && ledger ? {inputTokenBound:Number(env.JEV_INPUT_BOUND),requestInputCostCapUsd:inputCostCapUsd(Number(env.JEV_INPUT_BOUND)),priceUsdPerMillion:'0.042',priceVersion:env.JEV_PRICE_VERSION||'typesafe-input-v1'} : {}),
    ...(configured && ledger && ledger.ambiguous() ? {reason:'Provider usage is unresolved. Reconcile the private ledger before another request.'} : {}),
    ...(!configured || !ledger ? {reason: 'Jev is not configured. Local review remains available.'} : {})});
  const handle = async (req, route) => {
    if (!ledger) { const e = new Error('Jev is not configured.'); e.safeStatus = 503; e.safeMessage = 'Jev is not configured. Local review remains available.'; throw e; }
    if (env.APP_ACCESS_TOKEN && req.headers.authorization !== `Bearer ${env.APP_ACCESS_TOKEN}`) { const e = new Error('Gateway access is required.'); e.safeStatus = 401; e.safeMessage = e.message; throw e; }
    const evaluating=route==='/api/jev/evaluate';
    if (route !== '/api/jev/classify' && !evaluating) { const e = new Error('The route is not available.'); e.safeStatus = 404; e.safeMessage = e.message; throw e; }
    if (evaluating && env.JEV_EVALUATION_ENABLED !== 'true') { const e = new Error('Jev evaluation is not enabled.'); e.safeStatus = 503; e.safeMessage = e.message; throw e; }
    const raw = await readBody(req, 64 * 1024);
    let providerBody, providerQuestions, packetFingerprint, consent;
    if (evaluating) {
      const prepared=evaluationRequest(raw);
      providerBody=prepared.providerBody;
      providerQuestions=prepared.request.questions;
      packetFingerprint=prepared.packetFingerprint;
      consent=prepared.request.consent;
    } else {
      let packet; try { packet = JSON.parse(raw); } catch { throw invalid(); }
      const providerPacket = classification(packet);
      providerQuestions=providerPacket.questions;
      providerBody=JSON.stringify({model,state:providerPacket.state,questions:providerPacket.questions});
      packetFingerprint = digest(raw);
      consent=packet.consent;
    }
    // The packet must carry the exact cap, price, and model the user reviewed.
    // Field order in the packet does not matter; the values must all match.
    const currentConsent={inputTokenBound:Number(env.JEV_INPUT_BOUND),priceUsdPerMillion:'0.042',priceVersion:env.JEV_PRICE_VERSION||'typesafe-input-v1',model};
    if(!consent || Object.keys(consent).length!==Object.keys(currentConsent).length || Object.keys(currentConsent).some(key=>consent[key]!==currentConsent[key]))
      throw new SafeError(409,'The Jev approval is stale. Review the current cap and price before retrying.');
    // Reject before reservation or upstream I/O. UTF-8 request bytes conservatively bound
    // the visible serialized input tokens without relying on post-call usage reports.
    if(Buffer.byteLength(providerBody,'utf8')>Number(env.JEV_INPUT_BOUND))
      throw new SafeError(413,'The Jev request exceeds the configured per-request input cap.');
    const reservation = ledger.reserve('gateway', packetFingerprint);
    try {
      const response = await fetchImpl('https://api.typesafe.ai/v1/systemone', {method:'POST', redirect:'error', headers:{Authorization:`Bearer ${env.TYPESAFE_API_KEY}`,'Content-Type':'application/json'}, body:providerBody, signal:AbortSignal.timeout(30000)});
      if (!response.ok) throw upstream();
      const reader=response.body?.getReader(); if(!reader) throw upstream();
      const chunks=[]; let bytes=0;
      for(;;){const {done,value}=await reader.read(); if(done)break; bytes+=value.byteLength; if(bytes>1024*1024){await reader.cancel(); throw upstream();} chunks.push(value);}
      const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const requestId=response.headers.get('x-typesafe-request-id');
      const value=evaluating
        ? evaluationReceipt(data,raw,requestId)
        : receipt(data,providerQuestions,requestId,packetFingerprint);
      ledger.settle(reservation, value.usage.input_tokens, value.usage.output_tokens);
      if(value.usage.input_tokens>Number(env.JEV_INPUT_BOUND)) throw upstream();
      return value;
    } catch (error) {
      ledger.settle(reservation, null, null);
      if (error?.safeStatus) throw error;
      throw upstream();
    }
  };
  return {status, handle, close(){ledger?.close();}};
}
