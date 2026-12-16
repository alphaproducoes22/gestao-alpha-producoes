/* Alpha Produções — assinatura eletrônica de contrato pelo celular (Cloudflare Pages Function)
   Endereço: https://alphaproducoes.app.br/api/assinatura

   Escritório (com login):
   - POST   ?acao=criar        corpo { artistId, eventoId, showId, titulo, html }  → cria o link { t }
   - GET    ?lista=1&ids=a,b   devolve a situação de cada link (pendente / assinado)
   - DELETE ?t=…               cancela um link ainda não assinado
   Contratante (sem login, só com o link):
   - GET    ?t=…               devolve o contrato
   - POST   ?t=…&acao=assinar  corpo { nome, cpf, assinatura (imagem PNG em base64), aceite: true }

   Na hora da assinatura o servidor guarda: nome, CPF, a imagem da assinatura, data e hora (do servidor),
   endereço de internet (IP), cidade aproximada, aparelho/navegador e o código SHA-256 do texto do contrato.
   O texto assinado nunca muda depois: qualquer alteração mudaria o código.
*/
import { who, canWrite } from './bloqueios.js';
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const kv = (env) => env.AGENDA || env.VENDAS || null;
const TOK = /^[A-Za-z0-9]{20,40}$/;
const AID = /^[A-Za-z0-9_\-]{1,80}$/;
const MAX_HTML = 3 * 1024 * 1024;
const MAX_SIG = 400 * 1024;

async function sha256(txt) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
  return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, '0')).join('');
}
function token() { const a = new Uint8Array(18); crypto.getRandomValues(a); return Array.from(a).map(x => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'[x % 56]).join(''); }
const cpfOk = (c) => {
  c = String(c || '').replace(/\D/g, ''); if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  let s = 0; for (let i = 0; i < 9; i++) s += +c[i] * (10 - i); let d = (s * 10) % 11 % 10; if (d !== +c[9]) return false;
  s = 0; for (let i = 0; i < 10; i++) s += +c[i] * (11 - i); d = (s * 10) % 11 % 10; return d === +c[10];
};
const resumo = (r) => r ? { t: r.t, status: r.status, criadoEm: r.criadoEm, titulo: r.titulo, eventoId: r.eventoId, showId: r.showId, artistId: r.artistId, hash: r.hash, assinatura: r.assinatura ? { nome: r.assinatura.nome, cpf: r.assinatura.cpf, em: r.assinatura.em, ip: r.assinatura.ip } : null } : null;

export async function onRequestGet({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const q = new URL(request.url).searchParams;
  if (q.get('lista')) {
    const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
    const ids = String(q.get('ids') || '').split(',').filter(x => TOK.test(x)).slice(0, 200);
    const out = {};
    for (const t of ids) { const r = await K.get('sig:' + t, { type: 'json' }); if (r && canWrite(w, r.artistId)) out[t] = resumo(r); }
    return J({ ok: true, items: out });
  }
  const t = String(q.get('t') || ''); if (!TOK.test(t)) return J({ error: 'Link inválido' }, 400);
  const r = await K.get('sig:' + t, { type: 'json' });
  if (!r || r.status === 'cancelado') return J({ error: 'Este link não existe mais. Peça um novo à Alpha Produções.' }, 404);
  return J({ ok: true, titulo: r.titulo, html: r.html, hash: r.hash, status: r.status, criadoEm: r.criadoEm, assinatura: r.assinatura || null });
}

export async function onRequestPost({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const q = new URL(request.url).searchParams; const acao = q.get('acao');
  let b = {}; try { b = await request.json(); } catch (e) { return J({ error: 'Dados inválidos' }, 400); }

  if (acao === 'criar') {
    const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
    const artistId = String(b.artistId || ''); if (!AID.test(artistId) || !canWrite(w, artistId)) return J({ error: 'Sem permissão para este artista' }, 403);
    const html = String(b.html || ''); if (!html || html.length > MAX_HTML) return J({ error: 'Contrato vazio ou grande demais' }, 400);
    const t = token();
    const rec = { t, status: 'pendente', criadoEm: new Date().toISOString(), por: w.email, artistId, eventoId: String(b.eventoId || '').slice(0, 80), showId: String(b.showId || '').slice(0, 80), titulo: String(b.titulo || 'Contrato').slice(0, 200), html, hash: await sha256(html) };
    await K.put('sig:' + t, JSON.stringify(rec));
    return J({ ok: true, t, hash: rec.hash });
  }

  if (acao === 'assinar') {
    const t = String(q.get('t') || ''); if (!TOK.test(t)) return J({ error: 'Link inválido' }, 400);
    const r = await K.get('sig:' + t, { type: 'json' });
    if (!r || r.status === 'cancelado') return J({ error: 'Este link não existe mais.' }, 404);
    if (r.status === 'assinado') return J({ error: 'Este contrato já foi assinado.', assinatura: r.assinatura }, 409);
    const nome = String(b.nome || '').replace(/\s+/g, ' ').trim();
    const cpf = String(b.cpf || '').replace(/\D/g, '');
    const img = String(b.assinatura || '');
    if (nome.split(' ').length < 2 || nome.length < 5) return J({ error: 'Digite o nome completo.' }, 400);
    if (!cpfOk(cpf)) return J({ error: 'CPF inválido. Confira os números.' }, 400);
    if (b.aceite !== true) return J({ error: 'É preciso marcar que leu e concorda com o contrato.' }, 400);
    if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(img) || img.length > MAX_SIG || img.length < 800) return J({ error: 'Faça a assinatura no quadro.' }, 400);
    if (await sha256(r.html) !== r.hash) return J({ error: 'O contrato foi alterado. Peça um novo link.' }, 409);
    const cf = request.cf || {};
    r.assinatura = {
      nome, cpf: cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4'), img, em: new Date().toISOString(),
      ip: request.headers.get('cf-connecting-ip') || '', local: [cf.city, cf.region, cf.country].filter(Boolean).join(', '),
      aparelho: String(request.headers.get('user-agent') || '').slice(0, 300), fuso: String(b.fuso || '').slice(0, 60), hash: r.hash
    };
    r.status = 'assinado';
    await K.put('sig:' + t, JSON.stringify(r));
    return J({ ok: true, assinatura: Object.assign({}, r.assinatura, { img: undefined }) });
  }
  return J({ error: 'Ação inválida' }, 400);
}

export async function onRequestDelete({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
  const t = String(new URL(request.url).searchParams.get('t') || ''); if (!TOK.test(t)) return J({ error: 'Link inválido' }, 400);
  const r = await K.get('sig:' + t, { type: 'json' }); if (!r) return J({ ok: true });
  if (!canWrite(w, r.artistId)) return J({ error: 'Sem permissão' }, 403);
  if (r.status === 'assinado') return J({ error: 'Contrato já assinado não pode ser cancelado.' }, 409);
  r.status = 'cancelado'; r.html = ''; await K.put('sig:' + t, JSON.stringify(r));
  return J({ ok: true });
}
