// Jev qualification harness: run labeled synthetic cases through the local
// gateway, tune per-category thresholds on the tuning split, and score the
// held-out split against the release rubric.
//
//   APP_ACCESS_TOKEN=... node scripts/jev-qualification.mjs run --dataset FILE --out RUNS.jsonl --url http://127.0.0.1:PORT [--pass N] [--limit N] [--interval-ms N]
//   node scripts/jev-qualification.mjs tune --dataset TUNING.json --runs RUNS.jsonl --out THRESHOLDS.json
//   node scripts/jev-qualification.mjs score --dataset HELDOUT.json --runs RUNS.jsonl --thresholds THRESHOLDS.json [--out REPORT.json]
//
// `run` makes paid provider calls through the gateway, one at a time, and
// stops at the first non-200 answer without retrying. It records receipts
// (answers and usage), never passage text, and skips (case, pass) pairs that
// RUNS.jsonl already holds, so a stopped run resumes where it ended. The
// gateway's own ledger still enforces the request and token budget.
import {createHash} from 'node:crypto';
import {appendFileSync, existsSync, readFileSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {categories, model} from '../server/contract.mjs';

export const labelKey = category => 'label_' + category.replaceAll(' ', '_');
const roles = ['user', 'assistant', 'system', 'tool', 'unknown'];
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const sha256 = data => createHash('sha256').update(data).digest('hex');

export function wilson(success, total) {
  if (!total) return null;
  const z = 1.959963984540054, p = success / total, d = 1 + z * z / total;
  const center = (p + z * z / (2 * total)) / d, margin = z * Math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / d;
  return [Math.max(0, center - margin), Math.min(1, center + margin)];
}

export function validateDataset(data, split) {
  if (!isObject(data) || typeof data.datasetId !== 'string' || !data.datasetId || !Array.isArray(data.cases) || !data.cases.length)
    throw new Error('The dataset needs a datasetId and a non-empty cases array.');
  const ids = new Set();
  for (const c of data.cases) {
    const where = `Case ${c?.id ?? '?'}`;
    if (!isObject(c) || typeof c.id !== 'string' || !/^[IU][1-9]\d{0,8}$/.test(c.id)) throw new Error(`${where}: the id must match [IU][1-9]\\d{0,8}.`);
    if (ids.has(c.id)) throw new Error(`${where}: duplicate id.`);
    ids.add(c.id);
    if (!roles.includes(c.role)) throw new Error(`${where}: unknown role.`);
    if (typeof c.text !== 'string' || !c.text.trim() || Buffer.byteLength(c.text) > 8192) throw new Error(`${where}: the text must be 1 to 8192 bytes.`);
    if (c.primary !== 'other' && !categories.includes(c.primary)) throw new Error(`${where}: unknown primary category.`);
    if (!isObject(c.labels) || Object.keys(c.labels).length !== categories.length || !categories.every(k => typeof c.labels[k] === 'boolean'))
      throw new Error(`${where}: labels must give a boolean for each of the ${categories.length} categories.`);
    if (c.split !== split) throw new Error(`${where}: split is ${c.split}, expected ${split}.`);
  }
  return data.cases;
}

const loopback = new Set(['127.0.0.1', '[::1]', 'localhost']);
export async function runCases({cases, url, token, policyFingerprint, pass, done, append, limit = Infinity, intervalMs = 6500,
  fetchImpl = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)), consent}) {
  const base = new URL(url);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback.has(base.hostname)))
    throw new Error('The gateway URL must be https or a loopback http address.');
  if (typeof token !== 'string' || token.length < 32) throw new Error('APP_ACCESS_TOKEN must be set to the gateway token.');
  if (!/^[a-f0-9]{64}$/.test(policyFingerprint)) throw new Error('The policy fingerprint must be 64 hex characters.');
  if (!Number.isSafeInteger(pass) || pass < 1) throw new Error('The pass must be a positive integer.');
  const endpoint = new URL('/api/jev/classify', base).href;
  let sent = 0;
  for (const c of cases) {
    if (done.has(`${c.id}#${pass}`)) continue;
    if (sent >= limit) break;
    if (sent > 0) await sleep(intervalMs);
    sent++;
    const response = await fetchImpl(endpoint, {method: 'POST', redirect: 'error',
      headers: {Authorization: `Bearer ${token}`, Origin: base.origin, 'Content-Type': 'application/json'},
      body: JSON.stringify({purpose: 'classify', model, policyFingerprint, ...(consent ? {consent} : {}), candidate: {id: c.id, role: c.role, text: c.text}})});
    const body = await response.json().catch(() => ({}));
    if (response.status !== 200) throw new Error(`Stopped at ${c.id}: HTTP ${response.status} ${typeof body.error === 'string' ? body.error : ''}`.trim());
    append({caseId: c.id, pass, at: new Date().toISOString(), model: body.model, requestId: body.requestId ?? null,
      usage: body.usage, packetFingerprint: body.packetFingerprint, answers: body.answers});
  }
  return {sent};
}

// One record per case: the lowest pass, so repeats feed stability only.
function firstPass(records) {
  const byCase = new Map();
  for (const r of records) if (!byCase.has(r.caseId) || r.pass < byCase.get(r.caseId).pass) byCase.set(r.caseId, r);
  return byCase;
}
const noul = (record, category) => {
  const value = record?.answers?.[labelKey(category)]?.noul;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};
const ratio = (a, b) => (b ? a / b : null);
function confusion(cases, byCase, category, threshold) {
  const m = {tp: 0, fp: 0, fn: 0, tn: 0, missing: 0};
  for (const c of cases) {
    const value = noul(byCase.get(c.id), category), truth = c.labels[category];
    if (value === null) { m.missing++; if (truth) m.fn++; continue; }
    const predicted = value >= threshold;
    m[truth ? (predicted ? 'tp' : 'fn') : (predicted ? 'fp' : 'tn')]++;
  }
  return {...m, precision: ratio(m.tp, m.tp + m.fp), recall: ratio(m.tp, m.tp + m.fn)};
}

export function tuneThresholds(cases, records, {datasetId, datasetDigest, precisionTarget = 0.95}) {
  const byCase = firstPass(records), thresholds = {}, metrics = {};
  for (const category of categories) {
    const candidates = [...new Set(cases.map(c => noul(byCase.get(c.id), category)).filter(v => v !== null))].sort((a, b) => a - b);
    let best = null;
    for (const t of candidates) {
      const m = confusion(cases, byCase, category, t);
      const f1 = m.precision && m.recall ? 2 * m.precision * m.recall / (m.precision + m.recall) : 0;
      const meets = m.precision !== null && m.precision >= precisionTarget;
      const key = meets ? [1, m.recall ?? 0, t] : [0, f1, t];
      if (!best || key[0] > best.key[0] || (key[0] === best.key[0] && (key[1] > best.key[1] || (key[1] === best.key[1] && key[2] > best.key[2]))))
        best = {key, t, m, rule: meets ? 'precision-target' : 'best-f1'};
    }
    thresholds[category] = best ? best.t : 1;
    metrics[category] = best ? {rule: best.rule, threshold: best.t, precision: best.m.precision, recall: best.m.recall} : {rule: 'no-answers', threshold: 1};
  }
  return {version: 1, model, tunedOn: {datasetId, datasetDigest}, precisionTarget, thresholds, metrics};
}

export function scoreRun(cases, records, frozen, {datasetId, datasetDigest, precision = 0.95, recall = 0.90, minPositives = 50, minNegatives = 50}) {
  if (frozen?.tunedOn?.datasetDigest === datasetDigest || frozen?.tunedOn?.datasetId === datasetId)
    throw new Error('These thresholds were tuned on the dataset being scored. Tune on the tuning split.');
  if (!isObject(frozen?.thresholds) || !categories.every(c => typeof frozen.thresholds[c] === 'number')) throw new Error('The thresholds file is incomplete.');
  const byCase = firstPass(records), out = {};
  for (const category of categories) {
    const m = confusion(cases, byCase, category, frozen.thresholds[category]);
    const positives = cases.filter(c => c.labels[category]).length, negatives = cases.length - positives;
    const sampleSizeSufficient = positives >= minPositives && negatives >= minNegatives;
    out[category] = {threshold: frozen.thresholds[category], positives, negatives, ...m,
      precisionInterval95: wilson(m.tp, m.tp + m.fp), recallInterval95: wilson(m.tp, m.tp + m.fn), sampleSizeSufficient,
      pass: sampleSizeSufficient && m.missing === 0 && m.precision !== null && m.precision >= precision && m.recall !== null && m.recall >= recall};
  }
  const missing = cases.filter(c => !byCase.has(c.id) || categories.some(k => noul(byCase.get(c.id), k) === null)).map(c => c.id);
  let agree = 0, total = 0;
  for (const c of cases) {
    const choice = byCase.get(c.id)?.answers?.category?.choice;
    if (typeof choice !== 'string') continue;
    total++; if (choice === c.primary) agree++;
  }
  const passes = new Map();
  for (const r of records) passes.set(r.caseId, [...(passes.get(r.caseId) ?? []), r]);
  const decision = r => JSON.stringify([r.answers?.category?.choice, ...categories.map(k => {
    const v = noul(r, k); return v === null ? null : v >= frozen.thresholds[k];
  })]);
  const repeatedIds = [...passes].filter(([, rs]) => rs.length > 1);
  const flipped = repeatedIds.filter(([, rs]) => new Set(rs.map(decision)).size > 1).map(([id]) => id);
  return {version: 1, model, datasetId, datasetDigest, thresholdsTunedOn: frozen.tunedOn, targets: {precision, recall, minPositives, minNegatives},
    cases: cases.length, missing, categories: out, primaryAgreement: {agree, total, rate: ratio(agree, total)},
    stability: {repeated: repeatedIds.length, flipped}, pass: categories.every(c => out[c].pass) && missing.length === 0};
}

function readRuns(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
}
function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) throw new Error(`Bad argument: ${argv[i]}`);
    out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}
function load(path, split) {
  const bytes = readFileSync(path);
  const data = JSON.parse(bytes.toString('utf8'));
  return {data, cases: validateDataset(data, split), digest: sha256(bytes)};
}

async function main([mode, ...rest]) {
  const a = args(rest);
  if (mode === 'run') {
    const split = a.split ?? 'heldout';
    const {data, cases, digest} = load(a.dataset, split);
    const done = new Set(readRuns(a.out).map(r => `${r.caseId}#${r.pass}`));
    // The gateway requires the reviewed cap and price in every packet. Read them
    // from its status endpoint, which is the same source the review UI uses.
    const statusResponse = await fetch(new URL('/api/jev/status', a.url).href, {headers: {Authorization: `Bearer ${process.env.APP_ACCESS_TOKEN}`}});
    const status = await statusResponse.json().catch(() => ({}));
    if (!statusResponse.ok || !status.available) throw new Error('The Jev gateway is not available for a qualification run.');
    const consent = {inputTokenBound: status.inputTokenBound, priceUsdPerMillion: status.priceUsdPerMillion, priceVersion: status.priceVersion, model: status.model};
    const {sent} = await runCases({cases, url: a.url, token: process.env.APP_ACCESS_TOKEN, policyFingerprint: a['policy-fingerprint'] ?? digest, consent,
      pass: Number(a.pass ?? 1), done, limit: a.limit ? Number(a.limit) : Infinity, intervalMs: a['interval-ms'] ? Number(a['interval-ms']) : 6500,
      append: record => appendFileSync(a.out, JSON.stringify({...record, datasetId: data.datasetId, datasetDigest: digest}) + '\n', {mode: 0o600})});
    console.log(JSON.stringify({sent, out: a.out}));
  } else if (mode === 'tune') {
    const {data, cases, digest} = load(a.dataset, a.split ?? 'tuning');
    writeFileSync(a.out, JSON.stringify(tuneThresholds(cases, readRuns(a.runs), {datasetId: data.datasetId, datasetDigest: digest}), null, 2) + '\n');
    console.log(JSON.stringify({out: a.out}));
  } else if (mode === 'score') {
    const {data, cases, digest} = load(a.dataset, a.split ?? 'heldout');
    const report = scoreRun(cases, readRuns(a.runs), JSON.parse(readFileSync(a.thresholds, 'utf8')), {datasetId: data.datasetId, datasetDigest: digest});
    const text = JSON.stringify(report, null, 2) + '\n';
    if (a.out) writeFileSync(a.out, text); else process.stdout.write(text);
    process.exitCode = report.pass ? 0 : 1;
  } else throw new Error('Usage: jev-qualification.mjs run|tune|score --dataset FILE ...');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 2; });
