/* Alpha Produções — backup semanal na nuvem (Cloudflare Pages Function)
   Endereço: https://alphaproducoes.app.br/api/backup

   - PUT  /api/backup          : o sistema (administrador logado) guarda a cópia da semana (arquivo compactado).
   - GET  /api/backup          : lista as cópias guardadas (só administrador).
   - GET  /api/backup?id=bk:…  : baixa uma cópia (só administrador).
   - PUT  /api/backup?antes=1 : cópia feita logo antes de uma restauração (não substitui a da semana).

   Usa o mesmo KV da agenda (AGENDA ou VENDAS). Guarda as 35 cópias mais recentes (~30 dias).
*/
const PROJECT = 'gestao-alpha-producoes';
const ADMINS_PADRAO = ['alphaproducoes22@gmail.com', 'viviannyassis94@gmail.com'];
const KEEP = 35;
const MAX = 24 * 1024 * 1024;
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const kv = (env) => env.AGENDA || env.VENDAS || null;

let JWKS = null, JWKS_AT = 0;
const b64u = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
async function verify(idToken) {
  const parts = String(idToken || '').split('.'); if (parts.length !== 3) return null;
  const head = JSON.parse(new TextDecoder().decode(b64u(parts[0]))); const body = JSON.parse(new TextDecoder().decode(b64u(parts[1])));
  if (head.alg !== 'RS256') return null;
  const now = Math.floor(Date.now() / 1000);
  if (body.aud !== PROJECT || body.iss !== 'https://securetoken.google.com/' + PROJECT || !(body.exp > now) || !(body.iat <= now + 300)) return null;
  if (!JWKS || Date.now() - JWKS_AT > 3600e3) { const r = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'); JWKS = (await r.json()).keys || []; JWKS_AT = Date.now(); }
  const jwk = JWKS.find(k => k.kid === head.kid); if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  return ok ? body : null;
}
async function admin(request, env) {
  const t = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  let u = null; try { u = await verify(t); } catch (e) { u = null; }
  if (!u || !u.email) return null;
  const list = (env.ADMINS ? String(env.ADMINS).split(',') : ADMINS_PADRAO).map(x => x.trim().toLowerCase()).filter(Boolean);
  return list.indexOf(String(u.email).toLowerCase()) >= 0 ? u : null;
}
const dateSP = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

async function all(K) {
  const out = []; let cursor;
  do { const r = await K.list({ prefix: 'bk:', cursor }); out.push(...r.keys); cursor = r.list_complete ? null : r.cursor; } while (cursor);
  return out.sort((a, b) => b.name.localeCompare(a.name));
}

export async function onRequestGet({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  if (!(await admin(request, env))) return J({ error: 'Sem permissão' }, 403);
  const id = new URL(request.url).searchParams.get('id');
  const part = new URL(request.url).searchParams.get('part');
  if (part) {   /* pedaço de um backup feito pelo robô (formato do Firebase) */
    if (!/^bkp:\d{4}-\d{2}-\d{2}-robo:[A-Za-z]+:\d+$/.test(part)) return J({ error: 'parte inválida' }, 400);
    const t = await K.get(part); if (t == null) return J({ error: 'Não encontrado' }, 404);
    return new Response(t, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  }
  if (id) {
    if (!/^bk:\d{4}-\d{2}-\d{2}(-antes|-robo)?$/.test(id)) return J({ error: 'id inválido' }, 400);
    const r = await K.getWithMetadata(id, { type: 'arrayBuffer' });
    if (!r || !r.value) return J({ error: 'Não encontrado' }, 404);
    return new Response(r.value, { headers: { 'content-type': 'application/octet-stream', 'x-meta': JSON.stringify(r.metadata || {}), 'cache-control': 'no-store' } });
  }
  const keys = await all(K);
  return J({ ok: true, list: keys.map(k => ({ id: k.name, ...(k.metadata || {}) })) });
}

export async function onRequestPut({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const u = await admin(request, env); if (!u) return J({ error: 'Sem permissão' }, 403);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) return J({ error: 'Vazio' }, 400);
  if (buf.byteLength > MAX) return J({ error: 'Backup grande demais (' + Math.round(buf.byteLength / 1048576) + ' MB)' }, 413);
  let meta = {}; try { meta = JSON.parse(request.headers.get('x-meta') || '{}') || {}; } catch (e) { meta = {}; }
  const id = 'bk:' + dateSP() + (new URL(request.url).searchParams.get('antes') ? '-antes' : '');
  const md = { at: new Date().toISOString(), by: u.email, bytes: buf.byteLength, raw: Math.max(0, +meta.raw || 0), gz: !!meta.gz, cont: (meta.cont && typeof meta.cont === 'object') ? meta.cont : {} };
  if (JSON.stringify(md).length > 1000) md.cont = {};
  await K.put(id, buf, { metadata: md });
  try { const keys = await all(K); for (const k of keys.slice(KEEP)) { if ((k.metadata || {}).robot) { const v = await K.get(k.name, { type: 'json' }); for (const p of ((v && v.parts) || [])) await K.delete(p.k); } await K.delete(k.name); } } catch (e) {}
  return J({ ok: true, id, ...md });
}
