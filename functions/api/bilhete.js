/* Alpha Produções — leitor de bilhete aéreo com IA (Cloudflare Pages Function)
   Endereço: https://alphaproducoes.app.br/api/bilhete

   - POST { texto, esperado: { passageiros, tipo: 'ida'|'ida_volta', conexoesIda, conexoesVolta } }
   - O texto vem do próprio aparelho (PDF lido no navegador, ou foto lida por OCR).
   - A IA do Cloudflare (binding "AI") devolve os dados do bilhete organizados.
     O sistema confere o formato de tudo (aeroporto com 3 letras, data, hora) antes de preencher.
   - Só para quem está logado. Limite diário por pessoa.
*/
import { who } from './bloqueios.js';

const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const kv = (env) => env.AGENDA || env.VENDAS || null;
const MODELOS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-4-scout-17b-16e-instruct'];
const LIMITE = 60;
const hojeSP = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

const INSTRUCAO = [
    'Você lê bilhetes aéreos brasileiros (LATAM, GOL, Azul, Voepass, agências, Smiles, Decolar, 123milhas etc.) e devolve SOMENTE um JSON válido, sem texto antes ou depois.',
    'Formato exato:',
    '{"localizador":"","companhia":"","passageiros":["NOME COMPLETO"],"ida":[{"de":"GIG","para":"BSB","voo":"LA3456","data":"2027-05-21","saida":"08:15","chegada":"10:05"}],"volta":[{"de":"","para":"","voo":"","data":"","saida":"","chegada":""}]}',
    'Regras:',
    '- "ida" e "volta" são listas de TRECHOS (cada decolagem é um trecho). Voo com conexão tem 2 ou mais trechos. Se o bilhete for só de ida, "volta" é [].',
    '- "de" e "para": código IATA de 3 letras do aeroporto (GIG, SDU, GRU, CGH, VCP, BSB, CNF, MAO, CGB, REC, SSA, FOR etc.). Se só houver o nome da cidade ou do aeroporto, converta para o código.',
    '- "voo": código da companhia + número, sem espaço (LA3456, G31234, AD4567).',
    '- "data": formato AAAA-MM-DD. Datas como "21 MAI" ou "21/05" ficam no ano da emissão ou no próximo, o que fizer sentido.',
    '- "saida" e "chegada": HH:MM em 24 horas.',
    '- "passageiros": nomes completos, um por pessoa, em maiúsculas, sem "SR", "SRA", "ADT", "MR", "MRS".',
    '- "localizador": código da reserva (5 a 8 letras/números, ex.: "ABC123"). Não confunda com número do bilhete (13 dígitos) nem com o número do voo.',
    '- Use SÓ o que está no texto. O que não encontrar, deixe "" (vazio). Nunca invente.'
].join('\n');

function pegaJson(t) {
    t = String(t || '').trim(); const i = t.indexOf('{'), j = t.lastIndexOf('}');
    if (i < 0 || j <= i) return null;
    try { return JSON.parse(t.slice(i, j + 1)); } catch (e) { return null; }
}
const S = (v, n) => String(v == null ? '' : v).trim().slice(0, n || 80);
function trecho(x) {
    x = x || {};
    const iata = (v) => { const m = /\b([A-Z]{3})\b/.exec(S(v).toUpperCase()); return m ? m[1] : ''; };
    const data = (v) => { const m = /(\d{4})-(\d{2})-(\d{2})/.exec(S(v)); return m ? m[0] : ''; };
    const hora = (v) => { const m = /(\d{1,2})[:hH](\d{2})/.exec(S(v)); return m ? String(+m[1]).padStart(2, '0') + ':' + m[2] : ''; };
    const voo = S(x.voo).toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9]/g, '').slice(0, 8);
    return { de: iata(x.de), para: iata(x.para), voo: voo, data: data(x.data), saida: hora(x.saida), chegada: hora(x.chegada) };
}
function limpa(o) {
    o = o || {};
    const L = (a) => (Array.isArray(a) ? a : []).map(trecho).filter(t => t.de || t.para || t.voo || t.data).slice(0, 6);
    const pax = (Array.isArray(o.passageiros) ? o.passageiros : []).map(p => S(p, 70).replace(/\b(SRA?|MRS?|MS|ADT|CHD|INF)\b\.?/gi, '').replace(/\s+/g, ' ').trim().toUpperCase()).filter(p => p.length >= 3).slice(0, 20);
    return { localizador: S(o.localizador, 10).toUpperCase().replace(/[^A-Z0-9]/g, ''), companhia: S(o.companhia, 30), passageiros: pax, ida: L(o.ida), volta: L(o.volta) };
}

export async function onRequestPost({ request, env }) {
    const w = await who(request, env); if (!w) return J({ error: 'Sem permissão' }, 403);
    if (!w.admin && !w.edit) return J({ error: 'Sem permissão' }, 403);
    if (!env.AI || typeof env.AI.run !== 'function') return J({ error: 'sem_ia', msg: 'A IA ainda não está ativada no Cloudflare.' }, 503);
    let b = {}; try { b = await request.json(); } catch (e) {}
    const texto = S(b.texto, 14000); if (texto.length < 20) return J({ error: 'sem_texto', msg: 'Não consegui ler texto nesse arquivo.' }, 400);
    const K = kv(env); const ch = 'bilhete:' + hojeSP() + ':' + w.email;
    if (K) { const n = +(await K.get(ch) || 0); if (n >= LIMITE) return J({ error: 'limite', msg: 'Limite de leituras de hoje atingido. Preencha manualmente.' }, 429); try { await K.put(ch, String(n + 1), { expirationTtl: 2 * 86400 }); } catch (e) {} }
    const e = b.esperado || {};
    const dica = 'O usuário informou: ' + (+e.passageiros || '?') + ' passageiro(s); ' + (e.tipo === 'ida' ? 'só ida' : 'ida e volta') + '; ' + (+e.conexoesIda || 0) + ' conexão(ões) na ida' + (e.tipo === 'ida' ? '' : ' e ' + (+e.conexoesVolta || 0) + ' na volta') + '. Use isso como referência, mas só devolva o que estiver no texto.';
    const msgs = [{ role: 'system', content: INSTRUCAO }, { role: 'user', content: dica + '\n\nTEXTO DO BILHETE:\n' + texto }];
    for (const m of MODELOS) {
        try {
            const r = await env.AI.run(m, { messages: msgs, max_tokens: 1200, temperature: 0 });
            const o = pegaJson(r && (r.response || (r.result && r.result.response)));
            const resp = (r && typeof r.response === 'object') ? r.response : null;
            const d = o || resp; if (d) return J({ ok: true, dados: limpa(d), modelo: m });
        } catch (err) {}
    }
    return J({ error: 'falha', msg: 'Não consegui entender esse bilhete. Preencha manualmente.' }, 502);
}
