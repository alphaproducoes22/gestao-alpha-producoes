/* Alpha Produções — "Meus documentos" de cada artista (mídia kit, fotos, logos, rider, release, outros)
   Mídia Kit tem link público (functions/kit/[a]/[id].js) para mandar no WhatsApp.
   Endereço: https://alphaproducoes.app.br/api/docs

   - GET    ?artistId=…                 : lista (só os dados de cada arquivo, sem o arquivo)
   - GET    ?artistId=…&id=…[&thumb=1]  : baixa o arquivo (ou a miniatura)
   - POST   ?artistId=…&cat=…&name=…    : envia um arquivo (corpo = o arquivo). Cabeçalho x-thumb opcional (miniatura em base64)
   - DELETE ?artistId=…&id=…            : apaga
   - POST   ?artistId=…&og=1&src=…      : guarda a foto da prévia do link do cliente (WhatsApp)
   Quem vê: administrador, o próprio artista e quem tem acesso de visualização ao artista.
   Quem envia/apaga: administrador, o próprio artista e quem pode editar o artista.
   Fotos ficam na QUALIDADE ORIGINAL (só a miniatura é reduzida); limite de 25 MB por arquivo.
   Também aceita LINK (Drive, WeTransfer…): POST com cabeçalho content-type application/json e corpo {link, name}.
*/
import { who, canWrite } from './bloqueios.js';
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const kv = (env) => env.AGENDA || env.VENDAS || null;
const AID = /^[A-Za-z0-9_\-]{1,80}$/;
const FID = /^d[a-z0-9]{6,30}$/;
const CATS = ['midiakit', 'fotos', 'logos', 'rider', 'release', 'outros'];
const MAX = 25 * 1024 * 1024 - 1024;
const canRead = (w, a) => w.admin || (w.artist && w.artist === a) || (w.view || []).indexOf('artist:' + a) >= 0 || (w.edit || []).indexOf('artist:' + a) >= 0;

export async function onRequestGet({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
  const q = new URL(request.url).searchParams; const a = String(q.get('artistId') || ''); const id = String(q.get('id') || '');
  if (!AID.test(a) || !canRead(w, a)) return J({ error: 'Sem permissão' }, 403);
  if (id) {
    if (!FID.test(id)) return J({ error: 'id inválido' }, 400);
    const key = (q.get('thumb') ? 'dth:' : 'doc:') + a + ':' + id;
    const r = await K.getWithMetadata(key, { type: 'arrayBuffer' });
    if (!r || !r.value) return J({ error: 'Não encontrado' }, 404);
    const md = r.metadata || {};
    return new Response(r.value, { headers: { 'content-type': md.type || 'application/octet-stream', 'cache-control': 'private, max-age=86400' } });
  }
  const out = []; let cursor;
  do { const r = await K.list({ prefix: 'doc:' + a + ':', cursor }); r.keys.forEach(k => out.push(Object.assign({ id: k.name.split(':').pop() }, k.metadata || {}))); cursor = r.list_complete ? null : r.cursor; } while (cursor);
  out.sort((x, y) => String(y.at || '').localeCompare(String(x.at || '')));
  let og = ''; try { const m = await K.getWithMetadata('og:' + a, { type: 'arrayBuffer' }); og = (m && m.metadata && m.metadata.src) || ''; } catch (e) { og = ''; }
  return J({ ok: true, items: out, canWrite: canWrite(w, a), og });
}

export async function onRequestPost({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
  const q = new URL(request.url).searchParams; const a = String(q.get('artistId') || '');
  if (!AID.test(a) || !canWrite(w, a)) return J({ error: 'Sem permissão para enviar arquivos deste artista' }, 403);
  /* foto da prévia do link do cliente (WhatsApp): cópia leve em JPEG, até 1 MB */
  if (q.get('og') === '1') {
    const b = await request.arrayBuffer(); if (!b.byteLength || b.byteLength > 1024 * 1024) return J({ error: 'Foto grande demais para a prévia' }, 413);
    const src = String(q.get('src') || '').replace(/[^a-z0-9]/gi, '').slice(0, 40);
    await K.put('og:' + a, b, { metadata: { type: 'image/jpeg', src, at: new Date().toISOString(), by: w.email } });
    return J({ ok: true, og: src });
  }
  const cat = CATS.indexOf(String(q.get('cat'))) >= 0 ? String(q.get('cat')) : 'outros';
  const name = String(q.get('name') || 'arquivo').replace(/[\r\n\t]/g, ' ').slice(0, 120);
  const id0 = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  if (/application\/json/.test(request.headers.get('content-type') || '')) {
    let b = {}; try { b = await request.json(); } catch (e) { b = {}; }
    const url = String(b.link || '').trim();
    if (!/^https?:\/\/[^\s]{3,}$/i.test(url) || url.length > 600) return J({ error: 'Link inválido' }, 400);
    const md = { name: String(b.name || '').replace(/[\r\n\t]/g, ' ').slice(0, 120) || url.replace(/^https?:\/\//, '').slice(0, 60), cat, type: 'link', url, size: 0, at: new Date().toISOString(), by: w.email };
    await K.put('doc:' + a + ':' + id0, '1', { metadata: md });
    return J({ ok: true, item: Object.assign({ id: id0 }, md) });
  }
  const type = String(request.headers.get('content-type') || 'application/octet-stream').slice(0, 80);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) return J({ error: 'Arquivo vazio' }, 400);
  if (buf.byteLength > MAX) return J({ error: 'Arquivo grande demais (máximo 25 MB). Para arquivos maiores, use + Link.' }, 413);
  const id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  let thumb = null; try { const t = request.headers.get('x-thumb'); if (t && t.length < 200000) thumb = Uint8Array.from(atob(t), c => c.charCodeAt(0)); } catch (e) { thumb = null; }
  const md = { name, cat, type, size: buf.byteLength, at: new Date().toISOString(), by: w.email, thumb: !!thumb, w: Number(q.get('w')) || 0, h: Number(q.get('h')) || 0 };
  await K.put('doc:' + a + ':' + id, buf, { metadata: md });
  if (thumb) await K.put('dth:' + a + ':' + id, thumb, { metadata: { type: 'image/jpeg' } });
  return J({ ok: true, item: Object.assign({ id }, md) });
}

export async function onRequestDelete({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
  const q = new URL(request.url).searchParams; const a = String(q.get('artistId') || ''); const id = String(q.get('id') || '');
  if (!AID.test(a) || !FID.test(id) || !canWrite(w, a)) return J({ error: 'Sem permissão' }, 403);
  await K.delete('doc:' + a + ':' + id); await K.delete('dth:' + a + ':' + id);
  return J({ ok: true });
}
