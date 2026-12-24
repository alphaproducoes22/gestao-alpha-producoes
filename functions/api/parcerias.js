/* Alpha Produções — "Artistas de parceiros" (Cloudflare Pages Function)
   Endereço: https://alphaproducoes.app.br/api/parcerias

   Datas que a Alpha fecha para artistas de OUTROS escritórios (a Alpha recebe uma comissão em % do cachê).
   O contrato é do escritório do artista; aqui fica só o registro do evento e da comissão.
   - GET  → { ok, ev: { id: evento } }
   - POST { set: { id: evento | null } }  (só o que mudou; null apaga aquele evento)
   Só administradores veem e gravam. Antes de cada gravação guarda uma cópia (as últimas 40) para nada se perder.
*/
import { who } from './bloqueios.js';
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const kv = (env) => env.AGENDA || env.VENDAS || null;
const KEY = 'par:all';
const ID = /^[A-Za-z0-9_\-]{1,60}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KEEP = 40;

async function load(K) { try { const v = await K.get(KEY, { type: 'json' }); return v && typeof v === 'object' && v.ev ? v : { ev: {} }; } catch (e) { return { ev: {} }; } }
const txt = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const num = (v, max) => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) && n >= 0 && n <= max ? Math.round(n * 100) / 100 : 0; };

function clean(o, old, email) {
  const e = {
    artista: txt(o.artista, 80), escritorio: txt(o.escritorio, 80), contato: txt(o.contato, 80), whats: txt(o.whats, 30),
    data: DAY.test(String(o.data || '')) ? String(o.data) : '', hora: txt(o.hora, 10),
    local: txt(o.local, 120), tipo: txt(o.tipo, 40), endereco: txt(o.endereco, 200), cidade: txt(o.cidade, 80), uf: txt(o.uf, 2).toUpperCase(),
    igrejaContato: txt(o.igrejaContato, 80), igrejaWhats: txt(o.igrejaWhats, 30),
    cache: num(o.cache, 1e7), pct: num(o.pct, 100),
    status: ['reservado', 'confirmado', 'cancelado'].indexOf(o.status) >= 0 ? o.status : 'confirmado',
    recebida: !!o.recebida, recebidaEm: o.recebida ? (DAY.test(String(o.recebidaEm || '')) ? o.recebidaEm : new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10)) : '',
    obs: txt(o.obs, 1000)
  };
  e.criadoEm = (old && old.criadoEm) || new Date().toISOString(); e.criadoPor = (old && old.criadoPor) || email;
  e.alteradoEm = new Date().toISOString(); e.alteradoPor = email;
  return e;
}

export async function onRequestGet({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const w = await who(request, env); if (!w || !w.admin) return J({ error: 'Sem permissão' }, 403);
  return J(Object.assign({ ok: true }, await load(K)));
}

export async function onRequestPost({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const w = await who(request, env); if (!w || !w.admin) return J({ error: 'Sem permissão' }, 403);
  let b = {}; try { b = await request.json(); } catch (e) { return J({ error: 'Dados inválidos' }, 400); }
  const cur = await load(K);
  const before = JSON.stringify(cur);
  Object.entries(b.set || {}).slice(0, 200).forEach(([id, v]) => {
    if (!ID.test(id)) return;
    if (v === null) { delete cur.ev[id]; return; }
    if (v && typeof v === 'object') cur.ev[id] = Object.assign({ id: id }, clean(v, cur.ev[id], w.email));
  });
  const out = JSON.stringify(cur); if (out.length > 5e6) return J({ error: 'Dados grandes demais' }, 413);
  if (out !== before) {
    /* cópia de segurança do jeito que estava antes */
    try {
      if (Object.keys(JSON.parse(before).ev || {}).length) await K.put('par:bk:' + new Date().toISOString(), before);
      const L = await K.list({ prefix: 'par:bk:' }); const names = (L.keys || []).map(k => k.name).sort().reverse();
      for (const n of names.slice(KEEP)) await K.delete(n);
    } catch (e) {}
    await K.put(KEY, out);
  }
  return J(Object.assign({ ok: true }, cur));
}
