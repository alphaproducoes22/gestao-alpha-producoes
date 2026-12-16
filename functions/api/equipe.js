/* Alpha Produções — pagamentos da equipe de cada artista (Cloudflare Pages Function)
   Endereço: https://alphaproducoes.app.br/api/equipe

   Quem paga a equipe é o ARTISTA. Ele marca aqui o que já pagou; o escritório acompanha.
   - GET  ?artistId=…   → { base: {membroId: valorPadrão}, pag: {"showId:membroId": {v, pago, em, fora}} }
   - POST { artistId, base?: {membroId: valor|null}, pag?: {"showId:membroId": {...}|null} }  (só o que mudou)
   Quem vê: administrador, o próprio artista e quem tem acesso ao artista. Quem grava: administrador e o próprio artista.
*/
import { who, canWrite } from './bloqueios.js';
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const kv = (env) => env.AGENDA || env.VENDAS || null;
const AID = /^[A-Za-z0-9_\-]{1,80}$/;
const KEY = /^[A-Za-z0-9_\-]{1,80}(:[A-Za-z0-9_\-]{1,80})?$/;
const canRead = (w, a) => w.admin || (w.artist && w.artist === a) || (w.view || []).indexOf('artist:' + a) >= 0 || (w.edit || []).indexOf('artist:' + a) >= 0;
async function load(K, a) { try { const v = await K.get('cpg:' + a, { type: 'json' }); return v && typeof v === 'object' ? { base: v.base || {}, pag: v.pag || {} } : { base: {}, pag: {} }; } catch (e) { return { base: {}, pag: {} }; } }

export async function onRequestGet({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
  const a = String(new URL(request.url).searchParams.get('artistId') || '');
  if (!AID.test(a) || !canRead(w, a)) return J({ error: 'Sem permissão' }, 403);
  return J(Object.assign({ ok: true, canWrite: canWrite(w, a) }, await load(K, a)));
}

export async function onRequestPost({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
  let b = {}; try { b = await request.json(); } catch (e) { return J({ error: 'Dados inválidos' }, 400); }
  const a = String(b.artistId || ''); if (!AID.test(a) || !canWrite(w, a)) return J({ error: 'Sem permissão para este artista' }, 403);
  const cur = await load(K, a);
  const num = (v) => { const n = Number(v); return isFinite(n) && n >= 0 && n < 1e7 ? Math.round(n * 100) / 100 : 0; };
  Object.entries(b.base || {}).slice(0, 300).forEach(([k, v]) => { if (!KEY.test(k)) return; if (v === null) delete cur.base[k]; else cur.base[k] = num(v); });
  Object.entries(b.pag || {}).slice(0, 500).forEach(([k, v]) => {
    if (!KEY.test(k)) return; if (v === null) { delete cur.pag[k]; return; }
    const o = cur.pag[k] || {};
    if ('v' in v) o.v = v.v === null || v.v === '' ? null : num(v.v);
    if ('pago' in v) { o.pago = !!v.pago; o.em = o.pago ? (String(v.em || '').slice(0, 10) || new Date().toISOString().slice(0, 10)) : ''; o.por = w.email; }
    if ('fora' in v) o.fora = !!v.fora;
    cur.pag[k] = o;
  });
  const txt = JSON.stringify(cur); if (txt.length > 5e6) return J({ error: 'Dados grandes demais' }, 413);
  await K.put('cpg:' + a, txt);
  return J(Object.assign({ ok: true }, cur));
}
