/* Alpha Produções — avisos de novidades já vistos por cada pessoa (Cloudflare Pages Function)
   Endereço: https://alphaproducoes.app.br/api/novidades

   Cada atualização do sistema ganha um aviso (lista NOVIDADES no index.html). Na primeira vez que a pessoa
   entra depois da atualização, o aviso aparece; ao tocar em "Entendi", fica marcado aqui como visto
   (por e-mail, vale em qualquer aparelho).
   - GET           → { vistos: ["id", ...] }
   - POST { ids }  → marca esses avisos como vistos
*/
import { who } from './bloqueios.js';
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const kv = (env) => env.AGENDA || env.VENDAS || null;
const ID = /^[a-z0-9][a-z0-9\-]{2,60}$/;

async function ler(K, email) { try { const v = await K.get('nov:' + email, { type: 'json' }); return Array.isArray(v) ? v : []; } catch (e) { return []; } }

export async function onRequestGet({ request, env }) {
    const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
    const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
    return J({ ok: true, vistos: await ler(K, w.email) });
}

export async function onRequestPost({ request, env }) {
    const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
    const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
    let b = {}; try { b = await request.json(); } catch (e) { return J({ error: 'Dados inválidos' }, 400); }
    const novos = (Array.isArray(b.ids) ? b.ids : []).map(String).filter(x => ID.test(x)).slice(0, 50);
    const atual = await ler(K, w.email);
    const todos = Array.from(new Set(atual.concat(novos))).slice(-300);
    await K.put('nov:' + w.email, JSON.stringify(todos));
    return J({ ok: true, vistos: todos });
}
