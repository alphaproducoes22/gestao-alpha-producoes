/* Alpha Produções — "Meus documentos" de cada artista (fotos, logos, rider, release, outros)
   Endereço: https://alphaproducoes.app.br/api/docs

   - GET    ?artistId=…                 : lista (só os dados de cada arquivo, sem o arquivo)
   - GET    ?artistId=…&id=…[&thumb=1]  : baixa o arquivo (ou a miniatura)
   - POST   ?artistId=…&cat=…&name=…    : envia um arquivo (corpo = o arquivo). Cabeçalho x-thumb opcional (miniatura em base64)
   - DELETE ?artistId=…&id=…            : apaga
   Quem vê: administrador, o próprio artista e quem tem acesso de visualização ao artista.
   Quem envia/apaga: administrador, o próprio artista e quem pode editar o artista.
   Fotos chegam já reduzidas pelo sistema (leve); limite de 8 MB por arquivo.
*/
import { who, canWrite } from './bloqueios.js';
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const kv = (env) => env.AGENDA || env.VENDAS || null;
const AID = /^[A-Za-z0-9_\-]{1,80}$/;
const FID = /^d[a-z0-9]{6,30}$/;
const CATS = ['fotos', 'logos', 'rider', 'release', 'outros'];
const MAX = 8 * 1024 * 1024;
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
  return J({ ok: true, items: out, canWrite: canWrite(w, a) });
}

export async function onRequestPost({ request, env }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
  const q = new URL(request.url).searchParams; const a = String(q.get('artistId') || '');
  if (!AID.test(a) || !canWrite(w, a)) return J({ error: 'Sem permissão para enviar arquivos deste artista' }, 403);
  const cat = CATS.indexOf(String(q.get('cat'))) >= 0 ? String(q.get('cat')) : 'outros';
  const name = String(q.get('name') || 'arquivo').replace(/[\r\n\t]/g, ' ').slice(0, 120);
  const type = String(request.headers.get('content-type') || 'application/octet-stream').slice(0, 80);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) return J({ error: 'Arquivo vazio' }, 400);
  if (buf.byteLength > MAX) return J({ error: 'Arquivo grande demais (máximo 8 MB)' }, 413);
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
