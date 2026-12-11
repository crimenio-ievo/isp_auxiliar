// Ajuste de folga do /mapa (folga padrão 5 %, tela de parâmetros), como um usuário real (Chromium headless), num banco descartável
// (isp_auxiliar_mapa_sim, criado e removido aqui). REGRA: toda AÇÃO testada usa o mouse/teclado real
// (page.mouse.move/down/up com passos, cliques separados por intervalo real, coordenadas tiradas da tela, ferramentas
// escolhidas pela barra). page.evaluate só confere o resultado ou prepara dados (via API, como faria outro usuário).
// Uso: PLAYWRIGHT_PATH=<.../node_modules/playwright> CAPTURAS_DIR=/tmp/capturas/x [TILES=0] [SO=1,2,...] node tests/browser/mapa_rodada5.js
//  ANTES_REF=<commit> serve app.js/app.css/power.js/diagrama.js daquele commit (capturas "antes").
const { spawnSync, spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '../..');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const SHOTS = process.env.CAPTURAS_DIR || fs.mkdtempSync('/tmp/mapa-rodada5-');
fs.mkdirSync(SHOTS, { recursive: true });
const PORT = 8099, BASE = 'http://127.0.0.1:' + PORT;
const DBENV = { DB_HOST: 'localhost', DB_DATABASE: 'isp_auxiliar_mapa_sim', DB_USERNAME: 'root', DB_PASSWORD: '' };
const ONLY = process.env.SO ? process.env.SO.split(',') : null; const want = k => !ONLY || ONLY.indexOf(String(k)) >= 0;
let fail = 0; const ck = (l, c, x = '') => { if (!c) fail++; console.log(c ? '[OK]  ' : '[FALHA]', l, x === '' ? '' : '— ' + x); return c; };
const run = (args, env) => { const r = spawnSync('php', args, { cwd: root, encoding: 'utf8', env: Object.assign({}, process.env, env || {}) }); if (r.status !== 0) { console.error(r.stdout, r.stderr); throw new Error('falhou: ' + args.join(' ')); } return r.stdout; };
run(['tests/map/scratch_db.php', 'down']); run(['tests/map/scratch_db.php', 'up']);
run(['scripts/seed_mapa_demo.php', '--apagar-mapa-atual'], DBENV);
const ses = JSON.parse(run(['tests/browser/mapa_fase_a_sessions.php']).trim().split('\n').pop());
const server = spawn('php', ['-S', '127.0.0.1:' + PORT, 'tests/browser/router.php'], { cwd: root, env: Object.assign({}, process.env, DBENV, { SESSION_PATH: ses.sessionDir, SESSION_COOKIE_NAME: 'isp_auxiliar_session', SESSION_COOKIE_SECURE: 'false' }), stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  let browser;
  const step = async (name, fn) => { try { return await fn(); } catch (e) { fail++; if (global.__page) await global.__page.screenshot({ path: path.join(SHOTS, 'erro-' + name.replace(/\W+/g, '_') + '.png') }).catch(() => {}); console.log('[FALHA] passo "' + name + '" lançou: ' + e.message.split('\n').slice(0, 12).join(' / ')); return null; } };
  try {
    await sleep(1200);
    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    await ctx.addCookies([{ name: 'isp_auxiliar_session', value: ses.gestor, url: BASE }]);
    if (process.env.TILES === '0') await ctx.route(/arcgisonline|openstreetmap/, r => r.fulfill({ status: 204, body: '' }));
    if (process.env.ANTES_REF) for (const f of ['app.js', 'app.css', 'power.js', 'diagrama.js']) {
      const body = spawnSync('git', ['show', process.env.ANTES_REF + ':modules/isp_map/mapa/' + f], { cwd: root, encoding: 'utf8' }).stdout;
      await ctx.route(new RegExp('/mapa/js/' + f.replace('.', '\\.') + '(\\?|$)'), r => r.fulfill({ status: 200, body: body, contentType: f.endsWith('.css') ? 'text/css' : 'application/javascript' }));
    }
    const page = await ctx.newPage(); const errors = []; global.__page = page;
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
    page.on('dialog', d => d.accept());
    await page.goto(BASE + '/mapa?embed=1', { waitUntil: 'networkidle' }); await page.waitForSelector('.mk [data-node]');
    const shot = n => page.screenshot({ path: path.join(SHOTS, n + '.png') });
    const api = () => page.evaluate(async () => (await (await fetch(window.ISP_MAP.api, { credentials: 'same-origin' })).json()).data);
    const post = (p, b) => page.evaluate(async ([p, b]) => { const fd = new FormData(); Object.keys(b).forEach(k => fd.append(k, b[k])); const x = await fetch(window.ISP_MAP.api + p, { method: 'POST', body: fd, credentials: 'same-origin', headers: { 'X-CSRF-Token': window.ISP_MAP.csrf, Accept: 'application/json' } }); return x.json(); }, [p, b]);
    const reload = async () => { await page.evaluate(() => window.MapaApp.load(true)); await sleep(700); };
    let vp = await page.locator('#vp').boundingBox();
    const toScr = ll => page.evaluate(p => window.MapaApp.scr(p), ll);
    // preparar a vista (não é a ação testada): centra e ajusta o zoom
    const centerOn = async (ll, z) => { await page.evaluate(([ll, z]) => { const S = window.MapaApp.state; const w = (lat, lng) => { const s = Math.sin(lat * Math.PI / 180); return [(lng + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]; }; const q = w(ll[0], ll[1]); S.V.cx = q[0]; S.V.cy = q[1]; S.V.scale = 256 * Math.pow(2, z); window.MapaApp.setFocus(S.focus, true); }, [ll, z]); await sleep(600); };
    // ---- mouse real ----
    const press = async (x, y) => { await page.mouse.move(x, y, { steps: 4 }); await page.mouse.down(); await sleep(70); await page.mouse.up(); };
    const click = async (x, y) => { await press(x, y); await sleep(350); };
    const dbl = async (x, y) => { await press(x, y); await sleep(150); await page.mouse.down(); await sleep(60); await page.mouse.up(); await sleep(450); };
    const drag = async (a, b) => { await page.mouse.move(a[0], a[1], { steps: 3 }); await page.mouse.down(); await sleep(60); await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 8 }); await page.mouse.move(b[0], b[1], { steps: 8 }); await sleep(60); await page.mouse.up(); await sleep(400); };
    const boxC = async loc => { const b = await loc.boundingBox(); if (!b) throw new Error('elemento sem caixa na tela'); return [b.x + b.width / 2, b.y + b.height / 2]; };
    const mkXY = id => boxC(page.locator('.mk [data-node="' + id + '"]'));
    const llXY = async ll => { const p = await toScr(ll); return [vp.x + p[0], vp.y + p[1]]; };
    const pickTool = async (group, tool) => { await click(...await boxC(page.locator('#tools [data-group="' + group + '"]'))); if (tool) { await page.waitForSelector('#tools .fly [data-tool="' + tool + '"]'); await click(...await boxC(page.locator('#tools .fly [data-tool="' + tool + '"]'))); } };
    const clickSel = async sel => { await page.waitForSelector(sel); await click(...await boxC(page.locator(sel).first())); };
    const esc = async () => { await page.keyboard.press('Escape'); await sleep(200); };
    const resetView = async () => { await esc(); await page.evaluate(() => window.MapaApp.setFocus(null)); await sleep(250); };
    let d = await api();
    const byCode = c => d.nodes.find(n => n.code === c); const linkByCode = c => d.links.find(l => l.code === c);
    const cabos = x => x.links.filter(l => l.link_type !== 'cordao');
    const c1 = byCode('CTO-001');



    const kmv = t => { const m = /([\d,.]+) (km|m)\b/.exec(t); return m ? +m[1].replace(/\./g, '').replace(',', '.') * (m[2] === 'km' ? 1000 : 1) : NaN; };
    // cabo de fibra com caminho até a PON, sem reserva e sem comprimento manual (a razão cabo/traçado = 1 + folga)
    const pickK = () => page.evaluate(() => { const S = window.MapaApp.state; return S.data.links.filter(l => l.medium === 'fibra' && l.link_type !== 'cordao').map(l => ({ id: l.id, code: l.code, up: S.pw.upstream(l.id), li: S.pw.lengthInfo(l) })).filter(x => x.up && x.up.hops >= 1 && x.li.trace > 150 && x.li.reserves === 0 && !x.li.manual && x.li.hasLine).sort((a, b) => b.li.trace - a.li.trace).map(x => ({ id: x.id, code: x.code, slack: x.li.slack }))[0]; });
    // fixa o ponto no meio do cabo com o mouse e devolve [total origem→ponto no modo cabo, no modo traçado]
    const cardCabTr = async K => {
      await resetView(); await pickTool('sel');
      const ln = await page.evaluate(id => window.MapaApp.state.pw.line(window.MapaApp.state.data.links.find(x => x.id === id)), K.id);
      let L = 0; const seg = []; for (let i = 1; i < ln.length; i++) { const q = Math.hypot(ln[i][0] - ln[i - 1][0], ln[i][1] - ln[i - 1][1]); seg.push(q); L += q; }
      let t = L / 2, mid = ln[ln.length - 1]; for (let i = 0; i < seg.length; i++) { if (t <= seg[i]) { const u = t / seg[i]; mid = [ln[i][0] + (ln[i + 1][0] - ln[i][0]) * u, ln[i][1] + (ln[i + 1][1] - ln[i][1]) * u]; break; } t -= seg[i]; }
      await centerOn(mid, 16.3);
      const q = await llXY(mid); await page.mouse.move(q[0] - 4, q[1] + 2, { steps: 2 }); await page.mouse.move(q[0], q[1], { steps: 3 }); await sleep(250);
      await click(q[0], q[1]); await page.waitForSelector('#dpin:not([hidden]) svg.dmini');
      const pt = async () => kmv((await page.locator('#dpin svg .dpt').first().textContent()) || '');
      const cab = await pt();
      await clickSel('#dpin [data-act="dist-mode"][data-m="tr"]'); await sleep(250);
      const tr = await pt(); await shot('f01-cartao-tracado');
      await clickSel('#dpin [data-act="dist-mode"][data-m="cb"]'); await sleep(200);
      return [cab, tr];
    };

    if (want(1)) await step('folga 1: padrão do provedor = 5 % e o cartão de distância "cabo" = traçado × 1,05', async () => {
      await resetView(); d = await api();
      ck('folga 1: data.power.slack_pct = 5 e nenhum cabo do seed tem folga própria', d.power.slack_pct === 5 && !d.links.some(l => (l.path_json || {}).folga_pct != null), JSON.stringify([d.power.slack_pct, d.links.filter(l => (l.path_json || {}).folga_pct != null).length]));
      const K = await pickK(); ck('folga 1: há cabo de teste (sem reserva, sem comprimento manual)', !!K, K && K.code); if (!K) return;
      ck('folga 1: a folga efetiva desse cabo é 5 %', K.slack === 5, String(K.slack));
      const [cab, tr] = await cardCabTr(K);
      ck('folga 1: cartão (mouse real): cabo / traçado = 1,05', cab > 0 && tr > 0 && Math.abs(cab / tr - 1.05) < 0.02, cab + ' / ' + tr + ' = ' + (cab / tr).toFixed(4));
      await shot('f01-cartao-cabo'); await clickSel('#dpin [data-act="dist-close"]'); await resetView();
    });

    if (want(2)) await step('folga 3: engrenagem de parâmetros (gestor)', async () => {
      await resetView(); d = await api();
      ck('folga 3: engrenagem visível para o gestor, no topo', await page.locator('#btn-params').isVisible());
      await shot('f03-antes');
      await clickSel('#btn-params'); await page.waitForSelector('.modal[aria-label="Parâmetros do mapa"]'); await sleep(200);
      const vals = await page.evaluate(() => Array.from(document.querySelectorAll('#modal-wrap input[data-k]')).map(i => i.dataset.k + '=' + i.value).join(' '));
      ck('folga 3: abre com os 6 valores atuais (folga 5; 0,35; 0,1; 0,5; −27; 3)', vals === 'slack_pct=5 atten_db_km=0,35 fusion_db=0,1 connector_db=0,5 onu_min_dbm=-27 obs_threshold_db=3', vals);
      await shot('f03-modal');
      const type = async (id, txt) => { await clickSel('#' + id); await page.keyboard.press('Control+A'); await page.keyboard.type(txt, { delay: 40 }); };
      // valor fora da faixa: mensagem, nada gravado, modal continua
      await type('pm-slack_pct', '150'); await clickSel('#pm-ok'); await sleep(300);
      const msg = (await page.locator('#pm-err').innerText().catch(() => '')).trim();
      d = await api();
      ck('folga 3: folga 150 % é recusada com mensagem, o modal fica aberto e nada é gravado', /Folga padrão/.test(msg) && await page.locator('.modal[aria-label="Parâmetros do mapa"]').isVisible() && d.power.slack_pct === 5, msg);
      await shot('f03-erro');
      // valor válido (vírgula decimal): salva, fecha, avisa
      await type('pm-slack_pct', '7,5'); await type('pm-atten_db_km', '0,3'); await clickSel('#pm-ok'); await sleep(900);
      d = await api();
      ck('folga 3: salvar com 7,5 % e 0,3 dB/km: grava, fecha o modal e avisa', d.power.slack_pct === 7.5 && d.power.atten_db_km === 0.3 && !(await page.locator('#modal-wrap').isVisible()) && /salvo/.test(await page.locator('#toast').innerText()), JSON.stringify([d.power.slack_pct, d.power.atten_db_km]));
      const sv = await page.evaluate(() => window.MapaApp.state.pw && window.MapaApp.state.data.power.slack_pct);
      ck('folga 3: o mapa já usa o novo padrão (sem recarregar a página)', sv === 7.5, String(sv));
      // efeito de ponta a ponta: o cartão de distância passa a 1,075
      const K = await pickK(); const [cab, tr] = K ? await cardCabTr(K) : [0, 1];
      ck('folga 3: cartão de distância: cabo / traçado = 1,075 depois de salvar', Math.abs(cab / tr - 1.075) < 0.02, cab + ' / ' + tr + ' = ' + (cab / tr).toFixed(4));
      await shot('f03-depois'); await resetView();
      // reabrir mostra os salvos; Esc/Fechar fecha; restaura 5 % e 0,35 pela tela
      await clickSel('#btn-params'); await page.waitForSelector('#pm-ok');
      const v2 = await page.evaluate(() => document.querySelector('#pm-slack_pct').value + ' ' + document.querySelector('#pm-atten_db_km').value);
      ck('folga 3: reabrir mostra os valores salvos', v2 === '7,5 0,3', v2);
      await clickSel('#pm-close'); await sleep(200);
      ck('folga 3: Fechar fecha sem gravar', !(await page.locator('#modal-wrap').isVisible()));
      await clickSel('#btn-params'); await page.waitForSelector('#pm-ok');
      await type('pm-slack_pct', '5'); await type('pm-atten_db_km', '0,35'); await clickSel('#pm-ok'); await sleep(900);
      d = await api(); ck('folga 3: restaura 5 % e 0,35 dB/km pela tela', d.power.slack_pct === 5 && d.power.atten_db_km === 0.35, JSON.stringify([d.power.slack_pct, d.power.atten_db_km]));
    });

    if (want(3)) await step('folga 3: técnico não vê a engrenagem', async () => {
      const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      await ctx2.addCookies([{ name: 'isp_auxiliar_session', value: ses.tecnico, url: BASE }]);
      if (process.env.TILES === '0') await ctx2.route(/arcgisonline|openstreetmap/, r => r.fulfill({ status: 204, body: '' }));
      const p2 = await ctx2.newPage(); await p2.goto(BASE + '/mapa?embed=1', { waitUntil: 'networkidle' }); await p2.waitForSelector('.mk [data-node]');
      ck('folga 3: técnico: engrenagem oculta', !(await p2.locator('#btn-params').isVisible()));
      const r = await p2.evaluate(async () => { const fd = new FormData(); fd.append('slack_pct', '9'); const x = await fetch(window.ISP_MAP.api + '/parametros', { method: 'POST', body: fd, credentials: 'same-origin', headers: { 'X-CSRF-Token': window.ISP_MAP.csrf || '' } }); return x.status; });
      ck('folga 3: técnico chamando a API direto: 403', r === 403, String(r));
      await ctx2.close();
    });

    // ITENS
    if (errors.length) console.log('Erros de JS:', errors.slice(0, 8).join(' | '));
    ck('sem erro de JS na página', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) { fail++; console.error('[FALHA] exceção', e.message); }
  finally {
    if (browser) await browser.close();
    server.kill();
    spawnSync('php', ['tests/map/scratch_db.php', 'down'], { cwd: root });
    if (ses.sessionDir && /mapa_harness_/.test(ses.sessionDir)) fs.rmSync(ses.sessionDir, { recursive: true, force: true });
    console.log('capturas: ' + SHOTS);
    console.log(fail ? 'HOUVE FALHAS (' + fail + ')' : 'TUDO OK'); process.exit(fail ? 1 : 0);
  }
})();
