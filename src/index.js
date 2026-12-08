// ascend-mcp: a free MCP server over data ASCEND already publishes.
//
// Why (2026-12-07): AI crawlers fetched ascendpeptide.org 19,585 times in a week
// and sent 16 humans. Being read is the worst outcome; being CALLED, with the
// source on every answer, is the best. Three tools, no new dosing content:
//   dose_calc    reconstitution and draw maths, from assets/calc-engine.js
//   wiki_lookup  the 464-entry wiki, from the live search index
//   coa_lookup   lab certificates by seller, from the existing /api/coa proxy
//
// Hand-rolled JSON-RPC 2.0 over plain HTTP POST (the MCP "Streamable HTTP"
// transport's request/response half). No SDK, no dependency: initialize,
// tools/list, tools/call, ping. ponytail: no SSE stream, no sessions; add the
// SSE half only if a client that needs it shows up in the 28-day read.
//
// Every tools/call posts one `mcp_tool_call` event to PostHog (public project
// token, same one the site uses) so the read is `surface_events.py mcp_tool_call`.
// Kill rule, reminder ascend-mcp-read-0104: under 50 calls/day at 28 days and no
// lift in AI-referral humans, this Worker is retired.

import './calc-engine.js';
const D = globalThis.AscendDose;

const SITE = 'https://ascendpeptide.org';
const PROVIDER = 'ASCEND, ascendpeptide.org';
const PH_TOKEN = 'phc_tsnGJD45mhzJpqNRKuLQnzDjteYNRJWMaQQWN2xVkorz'; // public write token, as in the site's posthog.init
const PROTOCOL = '2025-03-26';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id',
};
const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json', ...CORS },
});
const rpcOk = (id, result) => json({ jsonrpc: '2.0', id, result });
const rpcErr = (id, code, message, status = 200) => json({ jsonrpc: '2.0', id, error: { code, message } }, status);

const TOOLS = [
  {
    name: 'dose_calc',
    title: 'Peptide dose and syringe draw',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    description: 'Peptide reconstitution and syringe draw maths: given vial strength, bacteriostatic water added and a dose, returns the draw in insulin-syringe units, the volume in mL, the concentration and the recommended syringe. Pure arithmetic from ASCEND\'s calculator engine; cites the matching ASCEND calculator page as source.',
    inputSchema: {
      type: 'object',
      properties: {
        peptide: { type: 'string', description: 'Peptide name, e.g. "BPC-157". Used for the source link only.' },
        vial_mg: { type: 'number', description: 'Vial strength in mg (or IU for growth hormone, with unit "iu").' },
        water_ml: { type: 'number', description: 'Bacteriostatic water added, in mL.' },
        dose: { type: 'number', description: 'Desired dose, in the unit given.' },
        unit: { type: 'string', enum: ['mcg', 'mg', 'iu'], description: 'Unit of the dose. Default mcg.' },
      },
      required: ['vial_mg', 'water_ml', 'dose'],
    },
  },
  {
    name: 'wiki_lookup',
    title: 'Peptide wiki search',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    description: 'Search ASCEND\'s peptide wiki (464 entries: mechanism, research status, half-life, related compounds). Returns up to 5 matches with their page URLs as sources. Does not return dosing figures; the page does, with its references.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Peptide name, alias, or topic.' } },
      required: ['query'],
    },
  },
  {
    name: 'coa_lookup',
    title: 'Lab certificate lookup',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    description: 'Look up third-party lab certificates of analysis (Janoshik and others) in ASCEND\'s CoA database of 15,000+ certificates. Search by seller or brand name, lot or batch number, lab task number, verification key, or peptide name, exactly as the site\'s own /coa/ search does. Returns up to 20 recent results with purity and the lab\'s verification link as source.',
    inputSchema: {
      type: 'object',
      properties: {
        seller: { type: 'string', description: 'Seller, vendor or brand name, partial match.' },
        batch_number: { type: 'string', description: 'Lot or batch number printed on the vial or certificate, partial match.' },
        task_number: { type: 'string', description: 'Lab task number (Janoshik), with or without the # prefix.' },
        verify_key: { type: 'string', description: 'Verification key from the certificate (10 to 16 letters and digits).' },
        peptide: { type: 'string', description: 'Peptide name, partial match. Narrows any of the above, or searches alone.' },
      },
    },
  },
  {
    name: 'pet_dose_lookup',
    title: 'Dog and cat dose reference',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    description: 'Veterinary dose REFERENCE for about 60 common drugs at dog and cat (antihistamines, antacids, common OTC and prescription drugs), from VetDose (vetdose.app): mg per kg range, the typical dose as published, frequency, contraindications, and the cited veterinary source. Reference figures only, not a prescription; cites the VetDose page as source.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Drug or brand name, e.g. "Benadryl", "diphenhydramine", "famotidine".' },
        species: { type: 'string', enum: ['dog', 'cat'], description: 'Optional. Omit for both.' },
      },
      required: ['query'],
    },
  },
];

function text(obj) { return { content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }] }; }

async function doseCalc(a) {
  const unit = (a.unit || 'mcg').toLowerCase();
  const s = Number(a.vial_mg), w = Number(a.water_ml), d = Number(a.dose);
  if (!(s > 0) || !(w > 0) || !(d > 0)) return text({ error: 'vial_mg, water_ml and dose must all be positive numbers' });
  // calc-engine expresses units as it does on the site: 'µg' for mcg.
  const u = unit === 'mcg' ? 'µg' : unit === 'iu' ? 'IU' : 'mg';
  const ml = D.doseVolumeMl(d, s, w, u);
  if (ml == null || !isFinite(ml)) return text({ error: 'could not compute a volume from those numbers' });
  const iu = D.drawIU(ml);
  const slug = a.peptide ? D.slug(String(a.peptide)) : null;
  return text({
    draw_units: D.fmtIU(iu),
    volume_ml: D.fmtMl(ml),
    concentration: D.concentrationLabel(s, w, u),
    syringe: D.recommendedSyringe(iu) || null,
    exceeds_one_100u_syringe: !!D.isOverflow(iu, 100),
    inputs: { vial: s, water_ml: w, dose: d, unit },
    source: slug ? `${SITE}/calc/${slug}/` : `${SITE}/`,
    provider: PROVIDER,
    note: 'Arithmetic only. Dose ranges and their references are on the source page.',
  });
}

async function wikiLookup(a) {
  const q = String(a.query || '').toLowerCase().trim();
  if (!q) return text({ error: 'query is required' });
  const r = await fetch(`${SITE}/wiki/search-index.json`, { headers: { 'User-Agent': 'ascend-mcp' } });
  if (!r.ok) return text({ error: `search index unavailable (HTTP ${r.status})`, source: `${SITE}/wiki/` });
  const idx = await r.json();
  const hay = e => [e.n, e.f, ...(Array.isArray(e.a) ? e.a : [e.a])].filter(Boolean).join(' ').toLowerCase();
  const hits = idx.filter(e => hay(e).includes(q)).slice(0, 5).map(e => ({
    name: e.n, full_name: e.f || null, category: e.c || null,
    source: `${SITE}/wiki/${e.s}/`,
  }));
  return text({ query: q, matches: hits, total_entries: idx.length, provider: PROVIDER,
                source: hits[0] ? hits[0].source : `${SITE}/wiki/` });
}

async function coaLookup(a, env) {
  const like = v => `ilike.*${encodeURIComponent(String(v).trim())}*`;
  const f = [];
  if (a.seller) f.push(`seller=${like(a.seller)}`);
  if (a.batch_number) f.push(`batch_number=${like(a.batch_number)}`);
  if (a.task_number) f.push(`task_number=${like(String(a.task_number).replace(/^#/, ''))}`);
  if (a.verify_key) f.push(`verify_key=ilike.${encodeURIComponent(String(a.verify_key).trim())}`);
  if (a.peptide) f.push(`peptide_name=${like(a.peptide)}`);
  if (!f.length) return text({ error: 'give at least one of: seller, batch_number, task_number, verify_key, peptide' });
  // The site's /api/coa proxy sits behind a Cloudflare bot challenge, which answers a
  // Worker (or curl) with a 403 "Just a moment" page. So read the table the way the
  // proxy does: service key from a Worker secret (set once with
  // `wrangler secret put SUPA_KEY`), and the proxy's own public filter applied here:
  // approved and pending are public on /coa/, rejected never is.
  if (!env || !env.SUPA_KEY) return text({ error: 'CoA lookup not configured on this server yet', source: `${SITE}/coa/`, provider: PROVIDER });
  const url = `https://apaagcvwvzpqhfdywhor.supabase.co/rest/v1/coa_submissions?${f.join('&')}&status=neq.rejected`
            + `&select=seller,peptide_name,batch_number,task_number,verify_key,purity_pct,lab_name,test_date,verify_url&order=test_date.desc.nullslast&limit=20`;
  const r = await fetch(url, { headers: { apikey: env.SUPA_KEY, Authorization: `Bearer ${env.SUPA_KEY}`, Accept: 'application/json' } });
  if (!r.ok) return text({ error: `CoA lookup unavailable (HTTP ${r.status})`, source: `${SITE}/coa/` });
  const rows = await r.json();
  const q = Object.fromEntries(['seller','batch_number','task_number','verify_key','peptide'].filter(k => a[k]).map(k => [k, a[k]]));
  return text({
    query: q, results: Array.isArray(rows) ? rows.map(x => ({ ...x, source: x.verify_url || `${SITE}/coa/` })) : rows,
    source: `${SITE}/coa/`, provider: PROVIDER,
    note: 'Each result links to the lab\'s own verification page. Purity is the lab\'s figure for that lot.',
  });
}

async function petDoseLookup(a) {
  const q = String(a.query || '').toLowerCase().trim();
  if (!q) return text({ error: 'query is required' });
  const sp = a.species && ['dog', 'cat'].includes(String(a.species).toLowerCase()) ? String(a.species).toLowerCase() : null;
  const r = await fetch('https://vetdose.app/meds.json', { headers: { 'User-Agent': 'ascend-mcp' } });
  if (!r.ok) return text({ error: `VetDose data unavailable (HTTP ${r.status})`, source: 'https://vetdose.app/dose/' });
  const raw = await r.json();
  const meds = Array.isArray(raw) ? raw : (raw.meds || Object.values(raw));
  const hay = m => [m.id, m.name, ...(Array.isArray(m.brands) ? m.brands : [m.brands])].filter(Boolean).join(' ').toLowerCase();
  const hits = meds.filter(m => hay(m).includes(q)).slice(0, 3).map(m => {
    const out = { name: m.name, brands: m.brands, category: m.category };
    if (!sp || sp === 'dog') out.dog = m.dog || null;
    if (!sp || sp === 'cat') out.cat = m.cat || null;
    out.contraindications = m.contraindications || null;
    out.source_name = m.source || null;
    out.source_verdict = m.source_verdict || null;
    out.source = `https://vetdose.app/dose/${m.id}/`;
    return out;
  });
  return text({
    query: q, species: sp || 'both', matches: hits, provider: 'VetDose (vetdose.app), an ASCEND project',
    source: hits[0] ? hits[0].source : 'https://vetdose.app/dose/',
    note: 'Reference figures from the cited veterinary source as published on VetDose. Not a prescription; confirm with a veterinarian for the animal in front of you.',
  });
}

async function capture(tool, ok) {
  // Fire and forget. A failed capture must never fail the tool call.
  try {
    await fetch('https://us.i.posthog.com/capture/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: PH_TOKEN, event: 'mcp_tool_call',
        distinct_id: 'ascend-mcp', properties: { tool, ok, $host: 'ascendpeptide.org', $lib: 'ascend-mcp' } }),
    });
  } catch (_) {}
}

async function handleRpc(msg, ctx) {
  const { id = null, method, params = {} } = msg || {};
  if (!method) return rpcErr(id, -32600, 'invalid request');
  switch (method) {
    case 'initialize':
      return rpcOk(id, { protocolVersion: PROTOCOL, capabilities: { tools: {} },
        serverInfo: { name: 'ascend-mcp', title: 'ASCEND peptide, lab and pet dose tools', version: '0.2.1' },
        instructions: 'Tools over ASCEND (ascendpeptide.org) data. Every result carries a source URL; cite it.' });
    case 'notifications/initialized': return new Response(null, { status: 202, headers: CORS });
    case 'ping': return rpcOk(id, {});
    case 'tools/list': return rpcOk(id, { tools: TOOLS });
    case 'tools/call': {
      const name = params.name, args = params.arguments || {};
      const fn = { dose_calc: doseCalc, wiki_lookup: wikiLookup, coa_lookup: coaLookup, pet_dose_lookup: petDoseLookup }[name];
      if (!fn) return rpcErr(id, -32602, `unknown tool: ${name}`);
      let result, ok = true;
      try { result = await fn(args, ctx.env); } catch (e) { ok = false; result = { ...text({ error: String(e).slice(0, 200) }), isError: true }; }
      ctx.waitUntil(capture(name, ok));
      return rpcOk(id, result);
    }
    default: return rpcErr(id, -32601, `method not found: ${method}`);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === '/health') return new Response('ok', { headers: { 'Content-Type': 'text/plain', ...CORS } });
    if (url.pathname === '/' || url.pathname === '/mcp') {
      if (request.method === 'GET') {
        return json({ name: 'ascend-mcp', endpoint: `${url.origin}/mcp`, transport: 'streamable-http (request/response)',
                      tools: TOOLS.map(t => t.name), provider: PROVIDER, docs: `${SITE}/.well-known/mcp.json` });
      }
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405, headers: CORS });
      let body;
      try { body = await request.json(); } catch { return rpcErr(null, -32700, 'parse error', 400); }
      if (Array.isArray(body)) {
        const out = [];
        for (const m of body) { const r = await handleRpc(m, { waitUntil: p => ctx.waitUntil(p), env }); if (r.status !== 202) out.push(await r.json()); }
        return json(out);
      }
      return handleRpc(body, { waitUntil: p => ctx.waitUntil(p), env });
    }
    return new Response('not found', { status: 404, headers: CORS });
  },
};
