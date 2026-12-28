/* Alpha Produções — LUMIA, a assistente de IA do sistema (Cloudflare Pages Function)
   Endereço: https://alphaproducoes.app.br/api/lumia

   - POST { pergunta, historico: [{de:'eu'|'lumia', txt}], contexto: "texto com os dados" }
   - Só responde para quem está logado (login conferido com o Firebase, igual às outras funções).
   - Os dados vêm do próprio sistema aberto no aparelho da pessoa, que já só recebe o que ela pode ver
     (as regras do Firebase filtram). Aqui ainda tiramos qualquer valor da Alpha de quem não é administrador.
   - A IA é a do próprio Cloudflare (Workers AI), ligada no painel com o nome "AI". Cota grátis diária.
   - Limite de perguntas por pessoa por dia, para a cota grátis não acabar.
*/
import { who } from './bloqueios.js';

const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const kv = (env) => env.AGENDA || env.VENDAS || null;
const MODELOS = ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/meta/llama-3.3-70b-instruct-fp8-fast'];
const LIMITE_ADMIN = 120, LIMITE_OUTROS = 40;   /* perguntas por pessoa por dia */
const hojeSP = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

/* linhas marcadas como sigilosas pelo sistema: só administrador vê */
function limpar(ctx, admin) {
    let t = String(ctx || '').slice(0, 60000);
    if (!admin) t = t.split('\n').filter(l => !/\[ALPHA\]/.test(l) && !/meu ganho|comiss[aã]o da alpha|receita da alpha/i.test(l)).join('\n');
    return t.replace(/\[ALPHA\]\s?/g, '');
}

function instrucoes(papel, nome, hoje) {
    return [
        'Você é a LUMIA, assistente de IA da Alpha Produções, dentro do sistema de gestão da Alpha (gestão de artistas, agendas, turnês e eventos). Quando se apresentar ou perguntarem quem você é, diga exatamente: "Olá, eu sou a LUMIA, assistente de IA da Alpha Produções."',
        'Hoje é ' + hoje + ' (horário de Brasília). Quem está falando com você: ' + (nome || 'usuário') + ' — perfil: ' + papel + '.',
        'Regras:',
        '1. Responda SEMPRE em português do Brasil, de forma curta, simpática e direta, como uma secretária eficiente. Chame a pessoa pelo primeiro nome só na primeira resposta.',
        '2. Use SOMENTE as informações da seção DADOS DO SISTEMA. Nunca invente datas, valores, nomes, endereços ou telefones. Se a informação não estiver nos dados, diga que não encontrou no sistema e sugira onde cadastrar (ex.: "cadastre o motorista na Logística do evento").',
        '3. Valores: use os totais já calculados na seção RESUMOS sempre que existirem, em vez de somar por conta própria. Escreva em reais no formato R$ 1.234,56.',
        '4. Telefones: escreva o número completo com DDD, exatamente como está nos dados (o sistema transforma em botão de WhatsApp).',
        '5. "Reservado" quer dizer data separada, ainda não confirmada. Avise quando um evento estiver reservado.',
        '6. Nunca fale de artistas, eventos ou valores que não estejam nos dados. Se perguntarem algo fora do sistema, responda em uma frase que você só ajuda com as informações do sistema da Alpha.',
        '7. Não use tabelas nem títulos. No máximo uma lista curta quando houver vários itens.'
    ].join('\n');
}

export async function onRequestPost({ request, env }) {
    const w = await who(request, env);
    if (!w) return J({ error: 'Entre no sistema para falar com a LUMIA.' }, 403);
    if (!env.AI || typeof env.AI.run !== 'function') return J({ error: 'sem_ia', msg: 'A LUMIA ainda não foi ativada no Cloudflare.' }, 503);

    let b = {}; try { b = await request.json(); } catch (e) { return J({ error: 'Pergunta inválida' }, 400); }
    const pergunta = String(b.pergunta || '').trim().slice(0, 600);
    if (!pergunta) return J({ error: 'Escreva sua pergunta.' }, 400);

    /* limite diário por pessoa */
    const K = kv(env); const hoje = hojeSP();
    if (K) {
        const chave = 'lumia:' + hoje + ':' + w.email;
        const n = Number(await K.get(chave) || 0);
        const lim = w.admin ? LIMITE_ADMIN : LIMITE_OUTROS;
        if (n >= lim) return J({ error: 'limite', msg: 'Você já fez muitas perguntas hoje. A LUMIA volta a responder amanhã.' }, 429);
        try { await K.put(chave, String(n + 1), { expirationTtl: 2 * 86400 }); } catch (e) {}
    }

    const papel = w.admin ? 'administrador geral (vê tudo, inclusive comissões e ganhos da Alpha)' : (w.artist ? 'artista (vê apenas os próprios eventos e o próprio financeiro)' : 'colaborador (vê apenas os eventos liberados para ele, sem valores da Alpha)');
    const nome = String(b.nome || '').slice(0, 60);
    const ctx = limpar(b.contexto, !!w.admin);

    const msgs = [{ role: 'system', content: instrucoes(papel, nome, hoje) + '\n\n=== DADOS DO SISTEMA ===\n' + (ctx || '(nenhum dado disponível)') + '\n=== FIM DOS DADOS ===' }];
    (Array.isArray(b.historico) ? b.historico : []).slice(-6).forEach(m => {
        const t = String((m && m.txt) || '').slice(0, 1200); if (!t) return;
        msgs.push({ role: m.de === 'lumia' ? 'assistant' : 'user', content: t });
    });
    msgs.push({ role: 'user', content: pergunta });

    let ultimoErro = '';
    for (const modelo of MODELOS) {
        try {
            const r = await env.AI.run(modelo, { messages: msgs, max_tokens: 700, temperature: 0.2 });
            const txt = String((r && (r.response || (r.result && r.result.response))) || '').trim();
            if (txt) return J({ ok: true, resposta: txt });
        } catch (e) {
            ultimoErro = String((e && e.message) || e);
            if (/neuron|quota|limit|429|capacity/i.test(ultimoErro)) return J({ error: 'cota', msg: 'A LUMIA atingiu o limite gratuito de hoje. Ela volta a responder amanhã.' }, 429);
        }
    }
    return J({ error: 'falha', msg: 'A LUMIA não conseguiu responder agora. Tente de novo em instantes.', detalhe: ultimoErro.slice(0, 200) }, 502);
}

export async function onRequestGet({ request, env }) {
    const w = await who(request, env);
    return J({ ok: true, logado: !!w, ativa: !!(env.AI && typeof env.AI.run === 'function') });
}
