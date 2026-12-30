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
    '- "ida" e "volta" são listas de TRECHOS (cada decolagem é um trecho). Voo com conexão tem 2 ou mais trechos. Se o bilhete for só de ida, "volta" é []. Se o usuário disse que é só volta, coloque os trechos em "volta" e deixe "ida" [].',
    '- "de" e "para": código IATA de 3 letras do aeroporto (GIG, SDU, GRU, CGH, VCP, BSB, CNF, MAO, CGB, REC, SSA, FOR etc.). Se só houver o nome da cidade ou do aeroporto, converta para o código. NUNCA use código de cidade: RIO, SAO e BHZ não servem. No Rio é GIG (Galeão / Tom Jobim / Internacional) ou SDU (Santos Dumont); em São Paulo é GRU (Guarulhos), CGH (Congonhas) ou VCP (Viracopos); em Belo Horizonte é CNF (Confins) ou PLU (Pampulha). Procure no texto qual é.',
    '- "voo": código da companhia + número, sem espaço (LA3456, G31234, AD4567). Copie o número EXATAMENTE como está no texto, dígito por dígito: nunca encurte, nunca complete, nunca troque dígitos. Voos costumam ter 3 ou 4 dígitos.',
    '- "saida" e "chegada": copie exatamente os horários que estão no texto para aquele trecho. A chegada de um trecho vem depois da saída do mesmo trecho; não misture horários de trechos diferentes nem horário de embarque/check-in.',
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

/* ===== CONFERÊNCIA (dez/2026): a IA às vezes erra ou corta o número do voo.
   Aqui o sistema confere cada número e cada horário com o texto do próprio bilhete, sem IA:
   - número do voo que não está no texto é corrigido pelo número parecido que está lá (ex.: LA345 → LA3456);
   - se não der para ter certeza, avisa para conferir aquele trecho. ===== */
const CIAS = 'LA|JJ|G3|AD|2Z|TP|UA|DL|CM|H2|IB|AF|KL|LH|EK|QR|UX|TK|BA|LX|AZ|XL|4M';
function voosNoTexto(t) {
    const out = []; const vis = {};
    const add = (pre, num, pos) => { num = String(+num); if (num.length < 3) return; const k = num; if (vis[k]) { if (pre && !vis[k].pre) vis[k].pre = pre; return; } vis[k] = { pre: pre || '', num, pos }; out.push(vis[k]); };
    let m; const r1 = new RegExp('(?:^|[^A-Z0-9])(' + CIAS + ')\\s?-?\\s?(\\d{3,4})(?!\\d)', 'g');
    while ((m = r1.exec(t))) add(m[1], m[2], m.index);
    const r2 = /\bvoo\s*(?:n[º°o.]*\s*)?[:\-]?\s*(?:([A-Z0-9]{2})\s?)?(\d{3,4})(?!\d)/gi;
    while ((m = r2.exec(t))) { const pre = m[1] && new RegExp('^(' + CIAS + ')$').test(m[1].toUpperCase()) ? m[1].toUpperCase() : ''; add(pre, m[2], m.index); }
    return out.sort((a, b) => a.pos - b.pos);
}
function horasNoTexto(t) {
    const set = {}; let m; const r = /(?:^|[^\d])(\d{1,2})\s?[:hH]\s?(\d{2})(?!\d)/g;
    while ((m = r.exec(t))) { if (+m[1] < 24 && +m[2] < 60) set[String(+m[1]).padStart(2, '0') + ':' + m[2]] = 1; }
    return set;
}
const CID_AERO = {
    RIO: [{ cod: 'GIG', re: /\bGIG\b|GALE[AÃ]O|TOM JOBIM/ }, { cod: 'SDU', re: /\bSDU\b|SANTOS DUMONT/ }],
    SAO: [{ cod: 'GRU', re: /\bGRU\b|GUARULHOS/ }, { cod: 'CGH', re: /\bCGH\b|CONGONHAS/ }, { cod: 'VCP', re: /\bVCP\b|VIRACOPOS/ }],
    BHZ: [{ cod: 'CNF', re: /\bCNF\b|CONFINS/ }, { cod: 'PLU', re: /\bPLU\b|PAMPULHA/ }]
};
const PRE_CIA = (c) => { c = String(c || '').toLowerCase(); return /latam|tam/.test(c) ? 'LA' : /gol/.test(c) ? 'G3' : /azul/.test(c) ? 'AD' : /voepass|passaredo/.test(c) ? '2Z' : /tap/.test(c) ? 'TP' : ''; };
function confere(d, texto) {
    const T = String(texto || '').toUpperCase(); const C = voosNoTexto(T); const H = horasNoTexto(T); const avisos = [];
    const trechos = [].concat(d.ida.map((x, k) => ({ x, nome: 'ida, trecho ' + (k + 1) })), d.volta.map((x, k) => ({ x, nome: 'volta, trecho ' + (k + 1) })));
    const usados = {};
    trechos.forEach((o, idx) => {
        const x = o.x; const pre0 = (/^([A-Z0-9]{2})(?=\d)/.exec(x.voo) || [])[1] || ''; const dig = (x.voo.match(/\d+$/) || [''])[0].replace(/^0+/, '');
        const preOk = (c) => c.pre || (new RegExp('^(' + CIAS + ')$').test(pre0) ? pre0 : '') || PRE_CIA(d.companhia);
        if (!C.length) { if (x.voo) avisos.push('Não consegui confirmar o nº do voo (' + o.nome + ') no texto do bilhete. Confira.'); return; }
        let ok = dig && C.find(c => c.num === dig);
        if (!ok && dig) {
            const parecidos = C.filter(c => !usados[c.num] && (c.num.startsWith(dig) || c.num.endsWith(dig) || dig.startsWith(c.num) || (c.num.length === dig.length && [...c.num].filter((ch, i) => ch !== dig[i]).length === 1)));
            if (parecidos.length === 1) ok = parecidos[0];
        }
        if (!ok && C.length === trechos.length && !usados[C[idx].num]) ok = C[idx];
        if (ok) {
            const novo = preOk(ok) + ok.num;
            if (novo !== x.voo) avisos.push('Nº do voo (' + o.nome + '): ' + (x.voo ? 'a leitura deu ' + x.voo + ', mas no bilhete está ' + novo + '. Corrigi.' : 'preenchi com ' + novo + ', que está no bilhete.') + ' Confira.');
            x.voo = novo; usados[ok.num] = 1;
        } else if (x.voo) avisos.push('O nº do voo ' + x.voo + ' (' + o.nome + ') não aparece no bilhete. Confira esse número.');
        ['de', 'para'].forEach(c => { const op = CID_AERO[x[c]]; if (!op) return;
            const achados = op.filter(a => a.re.test(T)); 
            if (achados.length === 1) { avisos.push('O bilhete dizia "' + x[c] + '" (' + o.nome + '), que é a cidade. Pelo bilhete, o aeroporto é ' + achados[0].cod + '. Corrigi. Confira.'); x[c] = achados[0].cod; }
            else avisos.push('Na ' + o.nome + ' aparece "' + x[c] + '", que é a cidade, não o aeroporto. Escolha o aeroporto certo (' + op.map(a => a.cod).join(' ou ') + ').'); });
        if (x.saida && x.chegada && x.chegada < x.saida) avisos.push('Na ' + o.nome + ', a chegada (' + x.chegada + ') ficou antes da saída (' + x.saida + '). Algum horário foi lido errado: confira no bilhete.');
        ['saida', 'chegada'].forEach(c => { if (x[c] && !H[x[c]]) avisos.push('O horário de ' + (c === 'saida' ? 'saída' : 'chegada') + ' ' + x[c] + ' (' + o.nome + ') não aparece no bilhete. Confira.'); });
    });
    return avisos;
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
    const dica = 'O usuário informou: ' + (+e.passageiros || '?') + ' passageiro(s); ' + (e.tipo === 'ida' ? 'só ida' : e.tipo === 'volta' ? 'só volta' : 'ida e volta') + '; ' + (e.tipo === 'volta' ? (+e.conexoesVolta || 0) + ' conexão(ões) na volta' : (+e.conexoesIda || 0) + ' conexão(ões) na ida' + (e.tipo === 'ida' ? '' : ' e ' + (+e.conexoesVolta || 0) + ' na volta')) + '. Use isso como referência, mas só devolva o que estiver no texto.';
    const msgs = [{ role: 'system', content: INSTRUCAO }, { role: 'user', content: dica + '\n\nTEXTO DO BILHETE:\n' + texto }];
    for (const m of MODELOS) {
        try {
            const r = await env.AI.run(m, { messages: msgs, max_tokens: 1200, temperature: 0 });
            const o = pegaJson(r && (r.response || (r.result && r.result.response)));
            const resp = (r && typeof r.response === 'object') ? r.response : null;
            const d = o || resp; if (d) { const dados = limpa(d); if (e.tipo === 'volta' && !dados.volta.length && dados.ida.length) { dados.volta = dados.ida; dados.ida = []; } let avisos = []; try { avisos = confere(dados, texto); } catch (e2) {} return J({ ok: true, dados, avisos, modelo: m }); }
        } catch (err) {}
    }
    return J({ error: 'falha', msg: 'Não consegui entender esse bilhete. Preencha manualmente.' }, 502);
}
