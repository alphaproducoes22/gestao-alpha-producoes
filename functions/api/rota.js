/* Alpha Produções — distância e tempo médio de um trecho (Cloudflare Pages Function)
   Endereço: https://alphaproducoes.app.br/api/rota?de=...&para=...
   "de" e "para" podem ser um endereço em texto ou "lat,lon".
   Usa serviços gratuitos do mapa aberto (OpenStreetMap): Photon para achar o endereço e OSRM para a rota de carro.
   Resultado guardado por 60 dias (KV), para não consultar de novo o mesmo trecho.
   Resposta: { ok, km, min, de: {lat, lon, nome}, para: {...} }   (min = tempo de carro sem trânsito)
*/
import { who } from './bloqueios.js';
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const kv = (env) => env.AGENDA || env.VENDAS || null;
const UA = { 'user-agent': 'AlphaProducoes/1.0 (alphaproducoes.app.br)' };
const COORD = /^\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$/;

async function hash(t) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)); return Array.from(new Uint8Array(b)).slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join(''); }

/* procura o endereço em mais de um serviço do mapa aberto; se um estiver fora do ar ou bloquear, tenta o outro */
async function photon(txt) {
    const r = await fetch('https://photon.komoot.io/api/?limit=1&lat=-15.8&lon=-47.9&q=' + encodeURIComponent(txt), { headers: UA });
    if (!r.ok) throw new Error('photon ' + r.status);
    const j = await r.json(); const f = j && j.features && j.features[0]; if (!f) return null;
    const p = f.properties || {}; const c = f.geometry && f.geometry.coordinates; if (!c) return null;
    if (p.countrycode && p.countrycode !== 'BR') return null;
    return { lat: c[1], lon: c[0], nome: [p.name, p.street, p.city || p.county, p.state].filter(Boolean).join(', ') };
}
async function nominatim(txt) {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=br&q=' + encodeURIComponent(txt), { headers: UA });
    if (!r.ok) throw new Error('nominatim ' + r.status);
    const j = await r.json(); const f = j && j[0]; if (!f) return null;
    return { lat: +f.lat, lon: +f.lon, nome: String(f.display_name || txt).split(',').slice(0, 3).join(',') };
}
const limpa = (t) => String(t).replace(/\s+-\s+([A-Z]{2})\b/g, ', $1').replace(/\s*\/\s*/g, ', ');
async function achar(q, log) {
    const m = COORD.exec(q); if (m) return { lat: +m[1], lon: +m[2], nome: q };
    /* tenta o texto inteiro; se não achar, vai tirando o começo (nome do local, número) até achar */
    const partes = limpa(q).split(',').map(x => x.trim()).filter(Boolean);
    const servicos = [photon, nominatim]; const fora = new Set();
    for (let i = 0; i < partes.length; i++) {
        const txt = partes.slice(i).join(', ') + ', Brasil';
        for (const sv of servicos) {
            if (fora.has(sv)) continue;
            try { const r = await sv(txt); if (log) log.push(sv.name + ': ' + txt + ' -> ' + (r ? 'ok' : 'nada')); if (r) return r; }
            catch (e) { fora.add(sv); if (log) log.push(String(e.message || e)); }
        }
        if (fora.size === servicos.length) throw new Error('mapa_fora');
    }
    return null;
}
/* rota de carro: servidor OSRM principal e, se falhar, o espelho da FOSSGIS */
async function rota(a, b, log) {
    const urls = ['https://router.project-osrm.org/route/v1/driving/', 'https://routing.openstreetmap.de/routed-car/route/v1/driving/'];
    for (const base of urls) {
        try {
            const r = await fetch(base + a.lon + ',' + a.lat + ';' + b.lon + ',' + b.lat + '?overview=false', { headers: UA });
            if (log) log.push(base.split('/')[2] + ' ' + r.status);
            if (!r.ok) continue; const j = await r.json(); const rt = j && j.routes && j.routes[0]; if (rt) return rt;
        } catch (e) { if (log) log.push(base.split('/')[2] + ' erro ' + (e.message || e)); }
    }
    return null;
}

export async function onRequestGet({ request, env }) {
    const u = new URL(request.url);
    /* teste dos serviços do mapa (sem dados de ninguém): /api/rota?teste=1 */
    if (u.searchParams.get('teste') === '1') {
        const log = [];
        try { const a = await achar('Barra da Tijuca, Rio de Janeiro - RJ', log), b = await achar('Estrada Francisco da Cruz Nunes 10666, Niterói - RJ', log); const rt = a && b ? await rota(a, b, log) : null; return J({ ok: !!rt, km: rt ? Math.round(rt.distance / 100) / 10 : null, min: rt ? Math.round(rt.duration / 60) : null, log }); }
        catch (e) { return J({ ok: false, erro: String(e.message || e), log }); }
    }
    const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
    const de = String(u.searchParams.get('de') || '').slice(0, 300), para = String(u.searchParams.get('para') || '').slice(0, 300);
    if (!de || !para) return J({ error: 'Informe de e para' }, 400);
    const K = kv(env); const chave = 'rota:' + await hash(de.toLowerCase() + '|' + para.toLowerCase());
    if (K) { try { const c = await K.get(chave, { type: 'json' }); if (c) return J(Object.assign({ ok: true, cache: true }, c)); } catch (e) {} }
    try {
        const a = await achar(de), b = await achar(para);
        if (!a || !b) return J({ ok: false, error: 'endereco', msg: 'Não encontrei ' + (!a ? 'o ponto de saída' : 'o destino') + ' no mapa.' });
        const rt = await rota(a, b);
        if (!rt) return J({ ok: false, error: 'rota', msg: 'Não consegui calcular a rota.' });
        const out = { km: Math.round(rt.distance / 100) / 10, min: Math.round(rt.duration / 60), de: a, para: b };
        if (K) { try { await K.put(chave, JSON.stringify(out), { expirationTtl: 60 * 86400 }); } catch (e) {} }
        return J(Object.assign({ ok: true }, out));
    } catch (e) { return J({ ok: false, error: 'falha', msg: 'Serviço de mapa indisponível agora.' }, 502); }
}
