/* Alpha Produções — ROBÔ DE BACKUP (roda sozinho, sem ninguém abrir o sistema)
   Endereço: https://alphaproducoes.app.br/api/backup-auto

   Como funciona:
   - Uma conta só de leitura ("robô", e-mail higor37+alpharobo@gmail.com) entra no Firebase e copia
     todas as listas do sistema para o mesmo KV dos backups (aparece em "☁️ Backups" no sistema).
   - Roda no máximo 1 vez a cada 6 dias. É disparado pela agenda dos artistas no celular
     (o iPhone/Google consultam a agenda várias vezes por dia) e por uma tarefa semanal do Claude.
   - A senha do robô é criada pelo próprio servidor e fica guardada só no KV (ninguém vê).
   - Primeira vez: o robô cria a conta e o Google manda um e-mail de confirmação; a confirmação é
     feita com  /api/backup-auto?verify=<código do e-mail>.
   - Para o robô poder ler, o sistema (aberto por um administrador) cadastra ele na equipe sozinho.

   Para gastar pouco processamento, as páginas do Firebase são guardadas como vieram;
   o sistema converte na hora de baixar/restaurar.
*/
const PROJECT = 'gestao-alpha-producoes';
const API_KEY = 'AIzaSyBR6gD3Bjo57qNhQqKE1rWb2LgmhJoWY9E';
export const ROBO = 'higor37+alpharobo@gmail.com';
const ORIGIN = 'https://alphaproducoes.app.br';
const EVERY = 20 * 3600e3;   /* backup TODO DIA (dez/2026: era semanal) */
const KEEP = 35;            /* ~30 dias + cópias de antes das atualizações */
export const COLS = [['data', 'alpha_productions_v42'], ['suppliers', 'alpha_suppliers_v42'], ['collaborators', 'alpha_office_collaborators_v42'], ['globalCrew', 'alpha_road_crew_v42'], ['sponsors', 'alpha_sponsors_v42'], ['artistsRoster', 'alpha_artists_roster_v42'], ['artistClients', 'alpha_artist_clients_v42']];
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const kv = (env) => env.AGENDA || env.VENDAS || null;
const dateSP = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const H = { 'content-type': 'application/json', referer: ORIGIN + '/', origin: ORIGIN };

async function idt(path, body) {
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/' + path + '?key=' + API_KEY, { method: 'POST', headers: H, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); return { ok: r.ok, j, err: (j && j.error && j.error.message) || '' };
}
async function password(K) {
  let pw = await K.get('robot:pw');
  if (!pw) { const a = new Uint8Array(24); crypto.getRandomValues(a); pw = Array.from(a, b => b.toString(16).padStart(2, '0')).join(''); await K.put('robot:pw', pw); }
  return pw;
}
async function setStatus(K, st) { try { await K.put('robot:status', JSON.stringify(Object.assign({ at: new Date().toISOString() }, st))); } catch (e) {} }

/* entra como robô; cria a conta na primeira vez */
async function login(K) {
  const pw = await password(K);
  let s = await idt('accounts:signInWithPassword', { email: ROBO, password: pw, returnSecureToken: true });
  if (!s.ok) {
    if (/EMAIL_EXISTS/.test(s.err)) return { error: 'robot_password_mismatch' };
    const c = await idt('accounts:signUp', { email: ROBO, password: pw, returnSecureToken: true });
    if (!c.ok) return { error: /EMAIL_EXISTS/.test(c.err) ? 'robot_password_mismatch' : 'signup: ' + c.err };
    await idt('accounts:sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: c.j.idToken });
    await K.put('robot:verifySent', String(Date.now()));
    return { error: 'verify_pending' };
  }
  const look = await idt('accounts:lookup', { idToken: s.j.idToken });
  const u = ((look.j && look.j.users) || [])[0] || {};
  if (!u.emailVerified) {
    const last = +(await K.get('robot:verifySent')) || 0;
    if (Date.now() - last > 864e5) { await idt('accounts:sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: s.j.idToken }); await K.put('robot:verifySent', String(Date.now())); }
    return { error: 'verify_pending' };
  }
  return { token: s.j.idToken };
}

async function lastBackupAt(K) {
  const r = await K.list({ prefix: 'bk:' }); let best = 0;
  for (const k of r.keys) { if (/-antes$/.test(k.name)) continue; const t = Date.parse((k.metadata || {}).at || ''); if (t > best) best = t; }
  return best;
}

/* faz o backup (se já passou a semana) */
export async function autoBackup(env, force) {
  const K = kv(env); if (!K) return { error: 'kv' };
  if (!force && Date.now() - (+(await K.get('robot:lastTry')) || 0) < 3600e3) return { skipped: 'tentou há pouco' };
  const last = await lastBackupAt(K);
  if (!force && Date.now() - last < EVERY) return { skipped: 'backup recente', last: new Date(last).toISOString() };
  if (await K.get('robot:lock')) return { skipped: 'em andamento' };
  await K.put('robot:lock', '1', { expirationTtl: 300 });
  await K.put('robot:lastTry', String(Date.now()));
  try {
    const L = await login(K); if (L.error) { await setStatus(K, { ok: false, error: L.error }); return { error: L.error }; }
    const day = dateSP(); const id = 'bk:' + day + '-robo'; const parts = []; const cont = {}; let bytes = 0;
    for (const [name, col] of COLS) {
      let tok = ''; let n = 0; cont[name] = 0;
      do {
        const u = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents/' + col + '?pageSize=300' + (tok ? '&pageToken=' + encodeURIComponent(tok) : '');
        const r = await fetch(u, { headers: { authorization: 'Bearer ' + L.token } });
        const txt = await r.text();
        if (!r.ok) { const err = r.status === 403 ? 'robot_not_in_team' : 'firestore ' + r.status; await setStatus(K, { ok: false, error: err }); return { error: err }; }
        const pk = 'bkp:' + day + '-robo:' + name + ':' + n++;
        await K.put(pk, txt); parts.push({ k: pk, col: name }); bytes += txt.length;
        cont[name] += (txt.match(/"name":\s*"projects\//g) || []).length;
        const i = txt.lastIndexOf('"nextPageToken"'); tok = i >= 0 ? ((/"nextPageToken":\s*"([^"]+)"/.exec(txt.slice(i)) || [])[1] || '') : '';
      } while (tok && parts.length < 40);
    }
    const md = { at: new Date().toISOString(), by: 'robô de backup', robot: true, bytes, raw: bytes, cont };
    await K.put(id, JSON.stringify({ robot: true, parts }), { metadata: md });
    /* guarda só os mais recentes (KEEP) e apaga as partes dos que saem */
    try {
      const all = (await K.list({ prefix: 'bk:' })).keys.sort((a, b) => b.name.localeCompare(a.name));
      for (const k of all.slice(KEEP)) {
        if ((k.metadata || {}).robot) { const v = await K.get(k.name, { type: 'json' }); for (const p of ((v && v.parts) || [])) await K.delete(p.k); }
        await K.delete(k.name);
      }
    } catch (e) {}
    await setStatus(K, { ok: true, id, cont });
    return { ok: true, id, cont, bytes };
  } catch (e) { await setStatus(K, { ok: false, error: String(e && e.message || e) }); return { error: String(e && e.message || e) }; }
  finally { try { await K.delete('robot:lock'); } catch (e) {} }
}

export async function onRequestGet({ request, env, waitUntil }) {
  const K = kv(env); if (!K) return J({ error: 'KV não configurado' }, 503);
  const q = new URL(request.url).searchParams;
  if (q.get('verify')) {   /* confirma o e-mail do robô com o código do e-mail do Google */
    const r = await idt('accounts:update', { oobCode: String(q.get('verify')).slice(0, 400) });
    await K.delete('robot:lastTry');
    return J(r.ok ? { ok: true, verified: r.j.email === ROBO || !!r.j.emailVerified } : { ok: false, error: r.err });
  }
  if (q.get('status')) {   /* só mostra como está (sem dados) */
    const st = await K.get('robot:status', { type: 'json' }); const last = await lastBackupAt(K);
    return J({ ok: true, robo: ROBO, status: st || null, ultimoBackup: last ? new Date(last).toISOString() : null });
  }
  if (q.get('pre')) {   /* cópia de segurança logo antes de uma atualização do sistema entrar em uso (no máximo 1 a cada 30 min) */
    const lp = +(await K.get('robot:lastPre')) || 0;
    if (Date.now() - lp < 30 * 60e3) return J({ ok: true, skipped: 'cópia recente' });
    await K.put('robot:lastPre', String(Date.now()));
    const r = await autoBackup(env, true);
    return J(Object.assign({ ok: !r.error, pre: true }, r));
  }
  const res = await autoBackup(env, false);
  return J(Object.assign({ ok: !res.error }, res));
}
