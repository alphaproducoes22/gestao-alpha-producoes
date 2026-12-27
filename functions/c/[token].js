/* Alpha Produções — link curto do cadastro do evento (Cloudflare Pages Function)
   Endereço: https://alphaproducoes.app.br/c/<token>            (cadastro.html)
             https://alphaproducoes.app.br/c/<token>?p=m        (cadastro-mothe.html)
             https://alphaproducoes.app.br/c/<token>?p=n        (cadastro-nc.html)
             https://alphaproducoes.app.br/c/<token>.jpg        (imagem da prévia do WhatsApp)
   Serve as etiquetas da prévia (nome e FOTO do artista — escolhida em Documentos → Fotos; sem foto, a logo) para o WhatsApp e leva a pessoa direto ao formulário. */
const PROJECT = 'gestao-alpha-producoes';
const KEY = 'AIzaSyBR6gD3Bjo57qNhQqKE1rWb2LgmhJoWY9E';
const PAGES = { m: 'cadastro-mothe.html', n: 'cadastro-nc.html' };
const e = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function prefill(tok) {
  try {
    const r = await fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents/alpha_intake_v1/' + encodeURIComponent(tok) + '?key=' + KEY, { cf: { cacheTtl: 300 } });
    if (!r.ok) return null;
    const j = await r.json(); const f = (((j.fields || {}).prefill || {}).mapValue || {}).fields || {};
    const S = (k) => (f[k] && (f[k].stringValue || '')) || '';
    const top = j.fields || {}; const aid = (top.artistId && top.artistId.stringValue) || '';
    return { artistName: S('artistName'), logo: S('logo'), artistId: aid };
  } catch (err) { return null; }
}

export async function onRequestGet({ params, request, env }) {
  const raw = String(params.token || ''); const isImg = /\.(jpg|png)$/i.test(raw);
  const tok = raw.replace(/\.(jpg|png)$/i, '').replace(/[^a-z0-9_-]/gi, '');
  const url = new URL(request.url); const origin = url.origin;
  if (tok.length < 16) return Response.redirect(origin + '/cadastro.html', 302);
  const pf = await prefill(tok);

  /* imagem da prévia: a foto/logo do artista (ou a logo da Alpha) */
  if (isImg) {
    /* 1º a foto do artista escolhida em Documentos → Fotos (⭐ prévia do link) */
    try { const K = env.AGENDA || env.VENDAS; if (K && pf && /^[A-Za-z0-9_\-]{1,80}$/.test(pf.artistId)) { const ph = await K.get('og:' + pf.artistId, { type: 'arrayBuffer' }); if (ph) return new Response(ph, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=3600' } }); } } catch (err) {}
    const src = pf && pf.logo;
    const m = /^data:(image\/[a-z+.-]+);base64,(.+)$/i.exec(src || '');
    if (m) { const bin = Uint8Array.from(atob(m[2]), c => c.charCodeAt(0)); return new Response(bin, { headers: { 'content-type': m[1], 'cache-control': 'public, max-age=3600' } }); }
    if (/^https:\/\//i.test(src || '')) return Response.redirect(src, 302);
    return Response.redirect(origin + '/logo-alpha.png', 302);
  }

  const page = PAGES[url.searchParams.get('p') || ''] || 'cadastro.html';
  const qs = new URLSearchParams(url.search); qs.delete('p'); qs.delete('t'); const extra = qs.toString();
  const dest = origin + '/' + page + '?t=' + encodeURIComponent(tok) + (extra ? '&' + extra : '');
  const nome = (pf && pf.artistName) || '';
  const title = 'Cadastro do evento' + (nome ? ' — ' + nome : '');
  const img = origin + '/c/' + tok + '.jpg';
  const html = '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow">' +
    '<title>' + e(title) + '</title>' +
    '<meta property="og:title" content="' + e(title) + '">' +
    '<meta property="og:description" content="Preencha os dados do seu evento (leva apenas 1 minutinho)">' +
    '<meta property="og:type" content="website"><meta property="og:url" content="' + e(url.href) + '">' +
    '<meta property="og:image" content="' + e(img) + '"><meta property="og:image:alt" content="' + e(nome || 'Alpha Produções') + '">' +
    '<meta name="twitter:card" content="summary_large_image">' +
    '<meta http-equiv="refresh" content="0;url=' + e(dest) + '">' +
    '<script>location.replace(' + JSON.stringify(dest) + ');</script></head>' +
    '<body style="font-family:Arial,sans-serif;padding:24px;text-align:center"><a href="' + e(dest) + '">Abrir o cadastro do evento</a></body></html>';
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
