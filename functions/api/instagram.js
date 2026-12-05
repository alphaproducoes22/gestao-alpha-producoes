/* Alpha Produções — Instagram informado pelo cliente no link de cadastro do evento
   Endereço: https://alphaproducoes.app.br/api/instagram

   - POST { id, ig:[{l,u}] } : a página do cliente manda o(s) Instagram logo depois de enviar o cadastro.
                               Só aceita se o cadastro (alpha_intake_v1/<id>) existir e tiver sido enviado há pouco.
   - Junto vai (igreja) o contato responsável: ct { nome, funcao, contrato: 'Sim'|'Não' }, e a autorização para receber novidades (LGPD): ct.optin 'Sim'|'Não'.
   - GET  ?id=<id>           : o sistema (administrador logado) busca para colocar no evento.
   Fica no mesmo KV da agenda (AGENDA ou VENDAS) por 120 dias.
*/
const PROJECT = 'gestao-alpha-producoes';
const ADMINS_PADRAO = ['alphaproducoes22@gmail.com', 'viviannyassis94@gmail.com'];
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const kv = (env) => env.AGENDA || env.VENDAS || null;
const ID = /^[a-z0-9]{10,40}$/;
const LABELS = ['Noiva', 'Noivo', 'Debutante', 'Aniversariante', 'Homenageado', 'Igreja', 'Organização', 'Cliente'];
const clean = (u) => String(u || '').trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/[/?#].*$/, '').replace(/^@+/, '').replace(/[^A-Za-z0-9._]/g, '').slice(0, 30);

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

export async function onRequestPost({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  let b = {}; try { b = await request.json(); } catch (e) { return J({ error: 'dados inválidos' }, 400); }
  const id = String(b.id || ''); if (!ID.test(id)) return J({ error: 'id inválido' }, 400);
  const ig = (Array.isArray(b.ig) ? b.ig : []).slice(0, 3).map(x => ({ l: LABELS.indexOf(String(x && x.l)) >= 0 ? String(x.l) : 'Cliente', u: clean(x && x.u) })).filter(x => x.u);
  const c = b.ct && typeof b.ct === 'object' ? b.ct : null;
  const T = (v, n) => String(v || '').replace(/[\r\n\t<>]/g, ' ').trim().slice(0, n);
  const ct = c ? { nome: T(c.nome, 120), funcao: T(c.funcao, 40), contrato: c.contrato === 'Sim' ? 'Sim' : (c.contrato === 'Não' ? 'Não' : ''), optin: c.optin === 'Sim' ? 'Sim' : (c.optin === 'Não' ? 'Não' : '') } : null;
  if (!ig.length && !(ct && (ct.nome || ct.contrato || ct.optin))) return J({ ok: true, vazio: true });
  if (await K.get('ig:' + id)) return J({ error: 'já recebido' }, 409);
  /* confere se o cadastro existe e acabou de ser enviado (leitura pública do Firebase) */
  const r = await fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents/alpha_intake_v1/' + id);
  if (!r.ok) return J({ error: 'cadastro não encontrado' }, 404);
  const f = ((await r.json()) || {}).fields || {};
  const kind = (f.kind || {}).stringValue || ''; const filled = Number((f.filledAt || {}).integerValue || (f.filledAt || {}).doubleValue || 0);
  if (kind !== 'novo_evento' || !filled || Date.now() - filled > 2 * 3600e3) return J({ error: 'cadastro inválido' }, 403);
  await K.put('ig:' + id, JSON.stringify({ ig, ct, at: Date.now() }), { expirationTtl: 120 * 86400 });
  return J({ ok: true });
}

export async function onRequestGet({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  if (!(await admin(request, env))) return J({ error: 'Sem permissão' }, 403);
  const id = String(new URL(request.url).searchParams.get('id') || ''); if (!ID.test(id)) return J({ error: 'id inválido' }, 400);
  const v = await K.get('ig:' + id, { type: 'json' });
  return J({ ok: true, ig: (v && v.ig) || [], ct: (v && v.ct) || null });
}
