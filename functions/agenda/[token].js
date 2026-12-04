/* Alpha Produções — agenda do artista para o calendário do celular (Cloudflare Pages Function)
   Endereço: https://alphaproducoes.app.br/agenda/<link-secreto>.ics

   - GET    : o iPhone / Google Agenda busca o calendário (link secreto, sem senha).
   - PUT    : o sistema Alpha (aparelho de ADMINISTRADOR logado) publica o calendário atualizado.
   - DELETE : o sistema apaga um link antigo.

   Precisa no Cloudflare (Pages > projeto > Configurações > Vinculações):
     - Namespace KV vinculado com o nome  AGENDA
   Opcional (Variáveis): ADMINS = e-mails que podem publicar, separados por vírgula.
*/
import { autoBackup } from '../api/backup-auto.js';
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

/* página bonitinha (link clicável no WhatsApp) com os botões para assinar no iPhone e no Google Agenda */
function page(tok, nome, ok) {
  const host = 'alphaproducoes.app.br'; const https = 'https://' + host + '/agenda/' + tok + '.ics'; const webcal = 'webcal://' + host + '/agenda/' + tok + '.ics';
  const google = 'https://calendar.google.com/calendar/r?cid=' + encodeURIComponent(webcal);
  const e = (v) => String(v || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const apple = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" style="vertical-align:-2px;margin-right:7px"><path d="M16.37 12.6c-.02-2.3 1.88-3.4 1.96-3.46-1.07-1.56-2.73-1.78-3.32-1.8-1.41-.14-2.76.83-3.48.83-.72 0-1.82-.81-3-.79-1.54.02-2.96.9-3.76 2.28-1.6 2.78-.41 6.9 1.15 9.16.76 1.1 1.67 2.34 2.86 2.3 1.15-.05 1.58-.74 2.97-.74 1.38 0 1.78.74 2.99.72 1.24-.02 2.02-1.12 2.77-2.23.88-1.28 1.24-2.52 1.26-2.59-.03-.01-2.4-.92-2.4-3.68zM14.1 5.86c.63-.77 1.06-1.83.94-2.89-.91.04-2.02.61-2.67 1.37-.58.67-1.1 1.76-.96 2.8 1.02.08 2.06-.52 2.69-1.28z"/></svg>';
  const gcal = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:-2px;margin-right:7px"><rect x="3" y="4.5" width="18" height="16.5" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/></svg>';
  return '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#141414"><title>Agenda • Alpha Produções</title>' +
    '<style>*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:#f6f4ef;color:#1a1a1a;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}' +
    '.c{width:100%;max-width:360px;background:#fff;border:1px solid #ece7dc;border-radius:18px;padding:30px 26px 24px;text-align:center;box-shadow:0 1px 2px rgba(0,0,0,.03),0 12px 32px rgba(20,20,20,.06)}' +
    '.logo{height:34px;width:auto;display:block;margin:0 auto 22px}' +
    '.k{font-size:10.5px;letter-spacing:.18em;text-transform:uppercase;color:#b8902f;font-weight:700;margin:0 0 6px}' +
    'h1{font-size:19px;font-weight:700;letter-spacing:-.01em;margin:0 0 8px}' +
    'p{font-size:13px;line-height:1.55;color:#6b6b6b;margin:0 auto 22px;max-width:270px}' +
    '.line{height:1px;background:linear-gradient(90deg,transparent,#e3c77a,transparent);margin:0 0 22px}' +
    'a.b{display:flex;align-items:center;justify-content:center;text-decoration:none;font-size:13.5px;font-weight:600;border-radius:10px;padding:11px 14px;margin-top:9px;transition:opacity .15s}a.b:active{opacity:.75}' +
    '.i{background:#141414;color:#fff;border:1px solid #141414}.i:hover{background:#000}' +
    '.g{background:#fff;color:#141414;border:1px solid #d9d2c3}.g:hover{border-color:#b8902f}' +
    '.w{font-size:11.5px;line-height:1.5;color:#8a6d1f;background:#fbf4df;border:1px solid #efdfae;border-radius:9px;padding:8px 10px;margin-top:12px;text-align:left}.w b{color:#5c4810}' +
    '.x{background:none;color:#8a8a8a;border:none;font-weight:500;font-size:12px;text-decoration:underline;padding:6px}' +
    '.s{font-size:11.5px;color:#9a9a9a;line-height:1.6;margin-top:18px}.s b{color:#6b6b6b;font-weight:600}' +
    '.f{font-size:12px;letter-spacing:.04em;font-style:italic;color:#a9a294;margin-top:20px}.f span{color:#b8902f}</style></head><body><div class="c">' +
    '<img class="logo" src="/logo-alpha.png" alt="Alpha Produções">' +
    '<div class="k">Agenda no celular</div><h1>' + (nome ? e(nome) : 'Minha agenda') + '</h1>' +
    (ok ? '<p>Seus eventos aparecem no calendário do celular e se atualizam sozinhos.</p>' : '<p>Esta agenda ainda está sendo preparada. Tente novamente em alguns minutos.</p>') +
    '<div class="line"></div>' +
    '<a id="bi" class="b i" href="' + webcal + '">' + apple + 'Adicionar no iPhone</a><a id="bg" class="b g" href="' + google + '">' + gcal + 'Adicionar no Google Agenda</a>' +
    '<div class="w">⚠️ Toque em <b>apenas um</b> dos botões. Se adicionar nos dois (ou duas vezes), os eventos aparecem <b>duplicados</b>.</div>' +
    '<div class="s">iPhone: confirme em <b>Assinar</b> e depois em <b>Adicionar</b>.<br>Google Agenda: confirme em <b>Adicionar</b>.</div>' +
    '<script>(function(){var u=navigator.userAgent||"";var i=document.getElementById("bi"),g=document.getElementById("bg");if(/iPhone|iPad|iPod/.test(u)){g.className="b x";g.innerHTML="Uso o Google Agenda no iPhone";}else if(/Android/.test(u)){i.style.display="none";g.className="b i";}})();</script>' +
    '<div class="f"><span>Servir</span> com Excelência</div></div></body></html>';
}

export async function onRequestGet({ params, env, waitUntil }) {
  const tok = tokOf(params); const K = kv(env);
  /* aproveita as consultas da agenda (o celular consulta várias vezes por dia) para o robô de backup semanal */
  try { if (K && waitUntil) waitUntil(autoBackup(env, false).catch(() => {})); } catch (e) {}
  if (!/\.ics$/i.test(String(params.token || '')) && tok.length >= 16) {
    const ics = K ? await K.get('ics:' + tok) : null; const m = ics ? /X-WR-CALNAME:Agenda (.*?) • Alpha/.exec(ics) : null;
    return new Response(page(tok, m ? m[1].replace(/\\([,;\\])/g, '$1') : '', !!ics), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }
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
