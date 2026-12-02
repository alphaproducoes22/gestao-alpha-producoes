/* Alpha Produções — agenda do artista para o calendário do celular (Cloudflare Pages Function)
   Endereço: https://alphaproducoes.app.br/agenda/<link-secreto>.ics

   - GET    : o iPhone / Google Agenda busca o calendário (link secreto, sem senha).
   - PUT    : o sistema Alpha (aparelho de ADMINISTRADOR logado) publica o calendário atualizado.
   - DELETE : o sistema apaga um link antigo.

   Precisa no Cloudflare (Pages > projeto > Configurações > Vinculações):
     - Namespace KV vinculado com o nome  AGENDA
   Opcional (Variáveis): ADMINS = e-mails que podem publicar, separados por vírgula.
*/
const PROJECT = 'gestao-alpha-producoes';
const ADMINS_PADRAO = ['alphaproducoes22@gmail.com', 'viviannyassis94@gmail.com'];
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const tokOf = (p) => String((p && p.token) || '').replace(/\.ics$/i, '').replace(/[^a-z0-9]/gi, '');
const kv = (env) => env.AGENDA || env.VENDAS || null;

/* ---- confere o login do Firebase (token assinado pelo Google) ---- */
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

export async function onRequestGet({ params, env }) {
  const tok = tokOf(params); const K = kv(env);
  if (!K) return new Response('Agenda ainda não configurada (KV AGENDA).', { status: 503 });
  if (tok.length < 16) return new Response('Link inválido.', { status: 404 });
  const ics = await K.get('ics:' + tok);
  if (!ics) return new Response('Agenda não encontrada.', { status: 404 });
  return new Response(ics, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'inline; filename="agenda.ics"', 'cache-control': 'no-cache, max-age=0' } });
}
export async function onRequestPut({ params, request, env }) {
  const K = kv(env); if (!K) return J({ ok: false, erro: 'KV AGENDA não ligado no Cloudflare' }, 503);
  const tok = tokOf(params); if (tok.length < 16) return J({ ok: false, erro: 'link inválido' }, 400);
  if (!(await admin(request, env))) return J({ ok: false, erro: 'sem permissão' }, 401);
  const ics = await request.text();
  if (!/^BEGIN:VCALENDAR/.test(ics) || ics.length > 2e6) return J({ ok: false, erro: 'calendário inválido' }, 400);
  await K.put('ics:' + tok, ics);
  return J({ ok: true });
}
export async function onRequestDelete({ params, request, env }) {
  const K = kv(env); if (!K) return J({ ok: false, erro: 'KV AGENDA não ligado' }, 503);
  if (!(await admin(request, env))) return J({ ok: false, erro: 'sem permissão' }, 401);
  await K.delete('ics:' + tokOf(params)); return J({ ok: true });
}
