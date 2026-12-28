/* Alpha Produções — datas bloqueadas pelos artistas (Cloudflare Pages Function)
   Endereço: https://alphaproducoes.app.br/api/bloqueios

   - GET    : administrador e escritório recebem os bloqueios de todos; o artista recebe só os dele.
   - POST   : grava (ou altera) um bloqueio  { artistId, id, ini, fim, motivo }.
   - DELETE : ?artistId=…&id=…  apaga um bloqueio.
   Quem pode gravar: administrador (qualquer artista) e o próprio artista (só as datas dele).
   O login é conferido com o Firebase; o vínculo artista ↔ e-mail vem da equipe (alpha_team_v1).
*/
const PROJECT = 'gestao-alpha-producoes';
const ADMINS_PADRAO = ['alphaproducoes22@gmail.com', 'viviannyassis94@gmail.com'];
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const kv = (env) => env.AGENDA || env.VENDAS || null;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const AID = /^[A-Za-z0-9_\-]{1,80}$/;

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

/* quem é: admin / artista (com artistId) / escritório */
export async function who(request, env) {
  const tok = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  let u = null; try { u = await verify(tok); } catch (e) { u = null; }
  if (!u || !u.email) return null;
  const email = String(u.email).toLowerCase();
  const admins = (env.ADMINS ? String(env.ADMINS).split(',') : ADMINS_PADRAO).map(x => x.trim().toLowerCase()).filter(Boolean);
  if (admins.indexOf(email) >= 0) return { email, admin: true };
  /* lê o cadastro dele na equipe usando o próprio login (as regras do Firebase deixam cada um ler o seu) */
  try {
    const r = await fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents/alpha_team_v1/' + encodeURIComponent(email), { headers: { authorization: 'Bearer ' + tok } });
    if (!r.ok) return null;
    const f = ((await r.json()) || {}).fields || {};
    const s = (k) => (f[k] && (f[k].stringValue != null ? f[k].stringValue : '')) || '';
    const active = !f.active || f.active.booleanValue !== false;
    if (!active) return null;
    const role = s('role');
    const arr = (k) => (((f[k] || {}).arrayValue || {}).values || []).map(v => v.stringValue).filter(Boolean);
    if (role === 'admin') return { email, admin: true };
    return { email, admin: false, artist: s('kind') === 'artist' ? s('artistId') : '', edit: arr('scopesEdit'), view: arr('scopesView') };
  } catch (e) { return null; }
}
export const canWrite = (w, artistId) => w.admin || (w.artist && w.artist === artistId) || (w.edit || []).indexOf('artist:' + artistId) >= 0;

async function readOne(K, artistId) { try { const v = await K.get('blk:' + artistId, { type: 'json' }); return Array.isArray(v) ? v : []; } catch (e) { return []; } }

export async function onRequestGet({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
  const out = {};
  if (w.artist) { out[w.artist] = await readOne(K, w.artist); return J({ ok: true, items: out }); }
  let cursor; const names = [];
  do { const r = await K.list({ prefix: 'blk:', cursor }); names.push(...r.keys.map(k => k.name)); cursor = r.list_complete ? null : r.cursor; } while (cursor);
  for (const n of names) out[n.slice(4)] = await readOne(K, n.slice(4));
  return J({ ok: true, items: out });
}

export async function onRequestPost({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
  let b = {}; try { b = await request.json(); } catch (e) { return J({ error: 'Dados inválidos' }, 400); }
  const artistId = String(b.artistId || ''); if (!AID.test(artistId)) return J({ error: 'Artista inválido' }, 400);
  if (!canWrite(w, artistId)) return J({ error: 'Sem permissão para este artista' }, 403);
  const ini = String(b.ini || ''), fim = String(b.fim || b.ini || '');
  if (!DAY.test(ini) || !DAY.test(fim) || fim < ini) return J({ error: 'Datas inválidas' }, 400);
  const days = (Date.parse(fim) - Date.parse(ini)) / 864e5; if (days > 120) return J({ error: 'Período longo demais (máximo 4 meses)' }, 400);
  const id = /^[a-z0-9]{6,40}$/i.test(String(b.id || '')) ? String(b.id) : 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const list = await readOne(K, artistId);
  const old = list.find(x => x.id === id);
  if (old && !w.admin && old.byAdmin) return J({ error: 'Este bloqueio foi feito pelo escritório' }, 403);
  const uf = String(b.uf || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);
  const item = { id, ini, fim, uf, cidade: String(b.cidade || '').slice(0, 80), motivo: String(b.motivo || '').slice(0, 200), by: w.email, byAdmin: !!w.admin, at: new Date().toISOString() };
  const next = list.filter(x => x.id !== id).concat([item]).sort((a, z) => a.ini.localeCompare(z.ini)).slice(-400);
  await K.put('blk:' + artistId, JSON.stringify(next));
  return J({ ok: true, item });
}

export async function onRequestDelete({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
  const q = new URL(request.url).searchParams; const artistId = String(q.get('artistId') || ''), id = String(q.get('id') || '');
  if (!AID.test(artistId) || !id) return J({ error: 'Dados inválidos' }, 400);
  if (!canWrite(w, artistId)) return J({ error: 'Sem permissão para este artista' }, 403);
  const list = await readOne(K, artistId); const old = list.find(x => x.id === id);
  if (!old) return J({ ok: true });
  if (!w.admin && old.byAdmin) return J({ error: 'Este bloqueio foi feito pelo escritório' }, 403);
  await K.put('blk:' + artistId, JSON.stringify(list.filter(x => x.id !== id)));
  return J({ ok: true });
}
