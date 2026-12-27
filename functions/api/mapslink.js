/* Alpha Produções — lê um link do Google Maps (inclusive o curto maps.app.goo.gl) e devolve o nome do lugar e as coordenadas.
   GET /api/mapslink?u=<link>  ->  { ok, name, lat, lon, url }
   Usado na busca de local do evento: a pessoa cola o link "Compartilhar" do Google Maps e o sistema preenche o endereço. */
const OK_HOST = /^(maps\.app\.goo\.gl|goo\.gl|(www\.)?google\.[a-z.]+|maps\.google\.[a-z.]+)$/i;
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
function parse(href) {
  let u; try { u = new URL(href); } catch (e) { return {}; }
  const out = {}; const p = decodeURIComponent(u.pathname.replace(/\+/g, ' '));
  let m = /\/maps\/place\/([^/@]+)/.exec(p); if (m) out.name = m[1].trim();
  m = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(u.href) || /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(u.href); if (m) { out.lat = Number(m[1]); out.lon = Number(m[2]); }
  const q = u.searchParams.get('q') || u.searchParams.get('query') || u.searchParams.get('destination') || '';
  if (q) { const c = /^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/.exec(q); if (c) { out.lat = out.lat || Number(c[1]); out.lon = out.lon || Number(c[2]); } else if (!out.name) out.name = q.trim(); }
  return out;
}
export async function onRequestGet({ request }) {
  const q = new URL(request.url).searchParams; let href = String(q.get('u') || '').trim();
  try { const h = new URL(href).hostname; if (!OK_HOST.test(h)) return J({ ok: false, error: 'Cole um link do Google Maps' }, 400); } catch (e) { return J({ ok: false, error: 'Link inválido' }, 400); }
  for (let i = 0; i < 6; i++) {
    const info = parse(href); if (info.name || info.lat != null) { if (info.lat != null || i > 0 || !/goo\.gl/i.test(href)) return J(Object.assign({ ok: true, url: href }, info)); }
    let r; try { r = await fetch(href, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'accept-language': 'pt-BR' } }); } catch (e) { break; }
    const loc = r.headers.get('location'); if (!loc) break;
    href = new URL(loc, href).href; try { if (!OK_HOST.test(new URL(href).hostname) && !/consent\.google/i.test(href)) break; } catch (e) { break; }
    if (/consent\.google/i.test(href)) { const cont = new URL(href).searchParams.get('continue'); if (cont) href = cont; }
  }
  const info = parse(href);
  if (info.name || info.lat != null) return J(Object.assign({ ok: true, url: href }, info));
  return J({ ok: false, error: 'Não consegui ler esse link' }, 422);
}
