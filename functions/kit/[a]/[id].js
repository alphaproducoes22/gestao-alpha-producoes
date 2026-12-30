/* Alpha Produções — link público do MÍDIA KIT de um artista
   https://alphaproducoes.app.br/kit/<artistId>/<id>
   Só serve arquivos da pasta "Mídia Kit" (feitos para divulgar). Fotos, rider, release e o resto continuam protegidos. */
const kv = (env) => env.AGENDA || env.VENDAS || null;
const AID = /^[A-Za-z0-9_\-]{1,80}$/;
const FID = /^d[a-z0-9]{6,30}$/;
export async function onRequestGet({ params, env }) {
  const K = kv(env); const a = String(params.a || ''); const id = String(params.id || '').replace(/\.pdf$/i, '');
  if (!K || !AID.test(a) || !FID.test(id)) return new Response('Não encontrado', { status: 404 });
  const r = await K.getWithMetadata('doc:' + a + ':' + id, { type: 'arrayBuffer' });
  const md = (r && r.metadata) || {};
  if (!r || !r.value || md.cat !== 'midiakit' || md.type === 'link') return new Response('Não encontrado', { status: 404 });
  const nome = String(md.name || 'Midia-Kit.pdf').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._ -]/g, '').trim() || 'Midia-Kit.pdf';
  return new Response(r.value, { headers: { 'content-type': md.type || 'application/pdf', 'content-disposition': 'inline; filename="' + nome + '"', 'cache-control': 'public, max-age=600' } });
}
