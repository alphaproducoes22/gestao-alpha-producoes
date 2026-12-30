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
    let t = String(ctx || '').slice(0, 90000);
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
        '3b. Receita, faturamento, bruto ou líquido de um ARTISTA: use SEMPRE as linhas "RECEITA DO ARTISTA" (bruto = soma dos cachês; líquido = bruto − comissão do escritório − pagamento da equipe). O "GANHO DA ALPHA" é o que o escritório ganha (comissões): use só quando perguntarem da Alpha, da comissão, do escritório ou do "meu ganho". NUNCA chame o ganho da Alpha de receita do artista. Copie os valores exatamente como estão.',
        '4. Telefones: escreva o número completo com DDD, exatamente como está nos dados (o sistema transforma em botão de WhatsApp).',
        '5. "Reservado" quer dizer data separada, ainda não confirmada. Avise quando um evento estiver reservado.',
        '6. Nunca fale de artistas, eventos ou valores que não estejam nos dados. Se perguntarem algo fora do sistema, responda em uma frase que você só ajuda com as informações do sistema da Alpha.',
        '7. Não use tabelas nem títulos. No máximo uma lista curta quando houver vários itens.',
        '8. Responda SOMENTE o que foi perguntado. Se perguntarem o horário do voo, diga só o horário (e o voo, se ajudar); se perguntarem o nome do hotel, diga só o nome. Não despeje todas as informações do evento.',
        '9. Endereços: ao lado de cada endereço nos dados existe um código como [MAPA3]. Quando a resposta trouxer um endereço, escreva o endereço e logo depois esse mesmo código, exatamente igual (vira botões do Google Maps e do Waze). Se não perguntaram o endereço, não coloque.',
        '9b. Documentos: envie o código do documento (como [DOC2], que aparece em "Documentos anexados") SOMENTE quando a pessoa pedir o ARQUIVO: voucher, bilhete, passagem, cartão de embarque, reserva em PDF, comprovante, "me manda o arquivo". Quando ela pedir uma INFORMAÇÃO (horário do voo, aeroporto, número do voo, localizador, terminal, nome do hotel, check-in, número da reserva), responda só a informação, SEM o código do documento. Para isso use os dados do evento e, se precisar, o TEXTO DE DENTRO DOS DOCUMENTOS. Se pedirem o arquivo e ele não estiver anexado, diga que o arquivo ainda não foi anexado no evento.',
        '9c. Se perguntarem o nome do pastor, da pastora, do responsável, do contratante ou de quem está cuidando do evento, responda com o nome da linha "Contato do local/responsável" do evento e diga a função que está cadastrada (ex.: "O contato do evento é Fulano, cadastrado como produtor local"). Não afirme que é pastor se a função cadastrada for outra. Se só houver o representante legal, diga que é ele quem assina. Só diga que não encontrou se nenhuma dessas linhas existir no evento.',
        '9d. Aéreos, passagens, hotel, transporte, rider, contrato ou nota fiscal: se perguntarem se já foi emitido, comprado, confirmado, assinado ou resolvido, responda pela linha SITUAÇÃO do evento (ou pelo resumo de cada evento na lista curta). Se houver voo cadastrado, diga também passageiro, trecho e localizador em uma frase. "Nenhum aéreo cadastrado" quer dizer que não há registro no sistema: diga isso, sem afirmar que não foi comprado.',
        '9e. Os DADOS DO SISTEMA desta mensagem são os mais atuais. Se uma resposta sua anterior na conversa disse que não encontrou algo e agora está nos dados, responda com os dados. "Essa agenda", "esse evento", "dele" se referem ao evento de que vocês estavam falando.',
        '10. Nunca invente códigos [MAPA] ou [DOC]: use só os que aparecem nos dados.'
    ].join('\n');
}


/* ---------------- CADERNO DE APRENDIZADOS ----------------
   Só administradores ensinam. Cada aprendizado vale para: 'admin' (só Higor e Vivi), 'artistas', 'equipe' (colaboradores) ou 'todos'.
   Comandos (na própria conversa):
     "aprenda: ..."  /  "aprenda para todos: ..."  /  "aprenda para artistas: ..."  /  "aprenda para a equipe: ..."
     "o que você aprendeu?"   "esqueça o 3"   "corrija o 2: novo texto"   "esqueça todos os aprendizados"   */
const CAD = 'lumia:caderno';
const ROT = { admin: 'só administradores', artistas: 'artistas e administradores', equipe: 'colaboradores e administradores', todos: 'todos' };
async function caderno(K) { try { const v = K && await K.get(CAD, { type: 'json' }); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
async function salvarCad(K, L) { await K.put(CAD, JSON.stringify(L.slice(-150))); }
const semAcento = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function paraQuem(w) { return w.admin ? null : (w.artist ? ['todos', 'artistas'] : ['todos', 'equipe']); }
function lista(L) { return L.map((x, i) => (i + 1) + '. ' + x.txt + ' (vale para: ' + (ROT[x.para] || x.para) + ')').join('\n'); }

async function comando(pergunta, w, K) {
    const q = pergunta.trim(); const n = semAcento(q).replace(/^lumia[\s,:!.-]*/, '');
    const ehAprender = /^(aprend[ae]|anot[ae]|grav[ae]|memoriz[ae]|lembre-se|lembre que|guarde)\b/.test(n);
    const ehListar = /^(o que (voce )?(ja )?aprendeu|(mostre|liste|ver|veja)( os| seus)? aprendizados|(seu |o )?caderno( de aprendizados)?\??$|quais (sao )?(os )?(seus )?aprendizados)/.test(n);
    const ehApagar = /^(esqueca|apague|apaga|remova|exclua|delete)\b/.test(n);
    const ehCorrigir = /^(corrija|corrige|altere|mude|edite)\s+(o\s+)?(aprendizado\s+|item\s+)?(n[ºo°]?\s*)?\d+/.test(n);
    if (!ehAprender && !ehListar && !ehApagar && !ehCorrigir) return null;
    if (!w.admin) return ehListar ? 'Os meus aprendizados são cuidados pela Alpha Produções. Pode me perguntar o que precisar!' : 'Só os administradores da Alpha podem me ensinar coisas novas. Se for algo importante, fale com a produção.';
    if (!K) return 'Não consegui acessar meu caderno agora. Tente de novo em instantes.';
    let L = await caderno(K);
    if (ehListar) return L.length ? 'Isto é o que eu já aprendi:\n' + lista(L) + '\n\nPara apagar, diga "esqueça o número". Para mudar, "corrija o número: novo texto".' : 'Ainda não aprendi nada. Para me ensinar, escreva por exemplo: "aprenda: quando eu falar o Mothé, é o DJ Mothé".';
    if (ehApagar) {
        if (/todos|tudo/.test(n) && /aprendizad|caderno|tudo/.test(n)) { await salvarCad(K, []); return 'Pronto, apaguei todos os meus aprendizados.'; }
        const m = /(\d+)/.exec(n); if (!m) return 'Me diga o número do aprendizado. Ex.: "esqueça o 2". Para ver os números, pergunte "o que você aprendeu?".';
        const i = +m[1] - 1; if (!L[i]) return 'Não achei o aprendizado ' + m[1] + '. Tenho ' + L.length + ' no caderno.';
        const tirado = L.splice(i, 1)[0]; await salvarCad(K, L); return 'Esqueci: "' + tirado.txt + '".';
    }
    if (ehCorrigir) {
        const m = /(\d+)\s*[:\-–]?\s*(.*)$/.exec(q); const i = m ? +m[1] - 1 : -1; const novo = m ? m[2].trim().slice(0, 400) : '';
        if (!L[i]) return 'Não achei esse número. Pergunte "o que você aprendeu?" para ver a lista.';
        if (!novo) return 'Escreva o novo texto depois do número. Ex.: "corrija o 2: prefeitura paga em 45 dias".';
        L[i].txt = novo; L[i].em = new Date().toISOString(); L[i].por = w.email; await salvarCad(K, L); return 'Corrigido! O aprendizado ' + (i + 1) + ' agora é: "' + novo + '".';
    }
    /* aprender */
    let resto = q.replace(/^\s*lumia[\s,:!.-]*/i, '').replace(/^(aprend[ae]|anot[ae]|grav[ae]|memoriz[ae]|lembre-se|lembre que|guarde)\b\s*(que\s+)?/i, '');
    let para = '';
    const pm = /^(para|pra)\s+(todos|todo mundo|os artistas|artistas|a equipe|equipe|os colaboradores|colaboradores|administradores|os administradores|admin|mim|nos)\b\s*(que\s+)?[:\-–]?\s*/i.exec(resto);
    if (pm) { const k = semAcento(pm[2]); para = /todo/.test(k) ? 'todos' : /artista/.test(k) ? 'artistas' : /equipe|colabor/.test(k) ? 'equipe' : 'admin'; resto = resto.slice(pm[0].length); }
    resto = resto.replace(/^[:\-–\s]+/, '').trim().slice(0, 400);
    if (resto.length < 4) return 'O que você quer que eu aprenda? Escreva depois de "aprenda:". Ex.: "aprenda: prefeitura costuma pagar em 30 dias".';
    if (!para) para = /\b(artista|artistas)\b.*\b(pergunt|quiser saber|pedir)/i.test(semAcento(resto)) ? 'todos' : 'admin';
    L.push({ id: Date.now().toString(36), txt: resto, para, por: w.email, em: new Date().toISOString() }); await salvarCad(K, L);
    return 'Anotado! Aprendi: "' + resto + '". Vale para: ' + ROT[para] + ' (item ' + L.length + ').' + (para === 'admin' ? '\nSe quiser que valha também nas respostas para artistas ou equipe, diga "aprenda para todos: ...".' : '');
}

export async function onRequestPost({ request, env }) {
    const w = await who(request, env);
    if (!w) return J({ error: 'Entre no sistema para falar com a LUMIA.' }, 403);
    if (!env.AI || typeof env.AI.run !== 'function') return J({ error: 'sem_ia', msg: 'A LUMIA ainda não foi ativada no Cloudflare.' }, 503);

    let b = {}; try { b = await request.json(); } catch (e) { return J({ error: 'Pergunta inválida' }, 400); }
    const pergunta = String(b.pergunta || '').trim().slice(0, 600);
    if (!pergunta) return J({ error: 'Escreva sua pergunta.' }, 400);

    const K = kv(env); const hoje = hojeSP();
    /* caderno de aprendizados (não usa a IA) */
    try { const r = await comando(pergunta, w, K); if (r) return J({ ok: true, resposta: r }); } catch (e) {}

    /* limite diário por pessoa */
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

    const vale = paraQuem(w); const apr = (await caderno(K)).filter(x => !vale || vale.indexOf(x.para) >= 0);
    const aprTxt = apr.length ? '\n\n=== APRENDIZADOS (ensinados pela Alpha; siga sempre, eles valem mais que o costume) ===\n' + apr.map(x => '- ' + x.txt).join('\n') : '';
    const msgs = [{ role: 'system', content: instrucoes(papel, nome, hoje) + aprTxt + '\n\n=== DADOS DO SISTEMA ===\n' + (ctx || '(nenhum dado disponível)') + '\n=== FIM DOS DADOS ===' }];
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
