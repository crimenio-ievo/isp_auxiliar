// Rodada 4 do /mapa (ajustes do teste manual), como um usuário real (Chromium headless), num banco descartável
// (isp_auxiliar_mapa_sim, criado e removido aqui). REGRA DESTA RODADA: toda AÇÃO testada usa o mouse/teclado real
// (page.mouse.move/down/up com passos, cliques separados por intervalo real, coordenadas tiradas da tela, ferramentas
// escolhidas pela barra). page.evaluate só confere o resultado ou prepara dados (via API, como faria outro usuário).
// Uso: PLAYWRIGHT_PATH=<.../node_modules/playwright> CAPTURAS_DIR=/tmp/capturas/x [TILES=0] [SO=1,2,...] node tests/browser/mapa_rodada4.js
//  ANTES_REF=<commit> serve app.js/app.css/power.js/diagrama.js daquele commit (capturas "antes").
const { spawnSync, spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '../..');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const SHOTS = process.env.CAPTURAS_DIR || fs.mkdtempSync('/tmp/mapa-rodada4-');
fs.mkdirSync(SHOTS, { recursive: true });
const PORT = 8098, BASE = 'http://127.0.0.1:' + PORT;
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


    const looseCable = async (fromId, ll, name) => (await post('/links', { link_type: 'distribuicao', code: name || '', from_node_id: fromId, fiber_count: '12', to_lat: String(ll[0]), to_lng: String(ll[1]) })).data.link;
    const newCto = async (name, ll, spl) => { const n = (await post('/nos', { node_type: 'cto', name: name, lat: String(ll[0]), lng: String(ll[1]) })).data.node; if (spl) await post('/nos', { node_type: 'splitter', name: 'Splitter 1x8', parent_node_id: n.id, attrs: JSON.stringify({ razao: '1x8' }), ligar_portas: '1' }); return n; };
    if (want(1)) await step('item 1a: ligar cabo numa CTO solta', async () => {
      await resetView(); const spot = [+c1.lat - 0.0022, +c1.lng - 0.0030]; await centerOn([+c1.lat - 0.0011, +c1.lng - 0.0015], 17.2); await shot('m01a-antes');
      await pickTool('ponto', 'cto'); await click(...await llXY(spot)); await page.waitForSelector('[data-form="box"]');
      const sub = await page.locator('[data-form="box"] .fsub').innerText();
      ck('item 1a: CTO no vazio abre o formulário sem sangria', !/Perto do cabo|ponta solta/.test(sub), sub);
      await page.fill('#name', 'R4 solta'); await clickSel('[data-act="form-save"]'); await sleep(1800); d = await api(); const X = d.nodes.find(n => n.name === 'R4 solta');
      ck('item 1a: CTO solta criada', !!X); const n0 = cabos(d).length;
      await pickTool('lig', 'fibra'); await click(...await mkXY(c1.id)); await sleep(200); await click(...await mkXY(X.id));
      const okForm = await page.locator('[data-form="cable"]').count();
      ck('item 1a: clicar na CTO solta como destino abre o formulário do cabo', okForm === 1, okForm ? await page.locator('[data-form="cable"] .fsub').innerText() : 'sem formulário');
      if (okForm) { await clickSel('[data-act="form-save"]'); await sleep(1800); }
      d = await api(); const into = (x, id) => cabos(x).filter(l => l.from_node_id != null && [l.to_node_id, (x.nodes.find(n => n.id === l.to_node_id) || {}).parent_node_id].includes(id)); const L = into(d, X.id)[0];
      ck('item 1a: cabo criado e ligado na CTO solta', cabos(d).length === n0 + 1 && !!L, L ? L.code + ' → ' + L.to_node_id : 'nenhum'); await shot('m01a-depois');
      // zoom afastado (≈15): o círculo é pequeno; clicar no RÓTULO do código, e depois a 18 px do centro, também liga
      const Y = await newCto('R4 solta 2', [spot[0] - 0.0030, spot[1] + 0.0012]); await reload(); await resetView(); await centerOn([+c1.lat - 0.0016, +c1.lng - 0.0016], 15);
      await pickTool('lig', 'fibra'); await click(...await mkXY(c1.id)); await click(...await boxC(page.locator('.mk .code[data-nl="' + Y.id + '"]')));
      ck('item 1a: em zoom afastado, clicar no rótulo da CTO de destino abre o formulário do cabo', (await page.locator('[data-form="cable"]').count()) === 1);
      if (await page.locator('[data-form="cable"]').count()) { await clickSel('[data-act="form-save"]'); await sleep(1800); }
      await pickTool('lig', 'fibra'); await click(...await mkXY(X.id)); const ym = await mkXY(Y.id); await click(ym[0] + 13, ym[1] - 12);
      ck('item 1a: clique a 18 px do centro (fora do círculo) também liga (ímã)', (await page.locator('[data-form="cable"]').count()) === 1);
      if (await page.locator('[data-form="cable"]').count()) { await clickSel('[data-act="form-save"]'); await sleep(1800); }
      d = await api(); ck('item 1a: dois cabos (de CTO-001 e da primeira CTO solta) ligados na segunda CTO solta', into(d, Y.id).length === 2, String(into(d, Y.id).length)); await resetView();
    });
    if (want(1)) await step('item 1b: arrastar a ponta solta até uma CTO', async () => {
      await resetView(); const o = [+c1.lat + 0.0030, +c1.lng - 0.0040];
      const P = await newCto('R4 b origem', o); const Qs = await newCto('R4 b com splitter', [o[0] - 0.0010, o[1] + 0.0016], true); const Qn = await newCto('R4 b sem splitter', [o[0] + 0.0010, o[1] + 0.0018]);
      const La = await looseCable(P.id, [o[0] - 0.0003, o[1] + 0.0012], 'R4-LA'); const Lb = await looseCable(P.id, [o[0] + 0.0004, o[1] + 0.0010], 'R4-LB');
      await reload(); await centerOn([o[0], o[1] + 0.0010], 17.6); await shot('m01b-antes');
      // (1) com Selecionar: arrastar o "?" do LA até a CTO com splitter → encaixa e pede a porta (há escolha)
      await pickTool('sel'); let q = await boxC(page.locator('.loose[data-link="' + La.id + '"]')); await drag(q, await mkXY(Qs.id)); await sleep(1500);
      d = await api(); ck('item 1b: "?" arrastado até a CTO encaixa a ponta', d.links.find(l => l.id === La.id).to_node_id === Qs.id, String(d.links.find(l => l.id === La.id).to_node_id));
      ck('item 1b: com splitter na caixa (há escolha), pede a porta', (await page.locator('[data-form="ports"]').count()) === 1);
      if (await page.locator('[data-form="ports"]').count()) await clickSel('[data-act="form-cancel"]');
      // (2) modo de edição (duplo clique no cabo) e arrastar a ponta B até a CTO sem splitter → encaixa sem perguntar porta
      await resetView(); const mid = await page.evaluate(id => { const S = window.MapaApp.state; const l = S.data.links.find(x => x.id === id); const ln = S.pw.line(l); const a = ln[0], b = ln[ln.length - 1]; return [a[0] * 0.6 + b[0] * 0.4, a[1] * 0.6 + b[1] * 0.4]; }, Lb.id);
      { const q2 = await llXY(mid); await page.mouse.move(q2[0], q2[1], { steps: 3 }); await page.mouse.down({ button: 'right' }); await sleep(60); await page.mouse.up({ button: 'right' }); await sleep(300); }
      await clickSel('#menu [data-mi]:text("Editar traçado")'); const ed = await page.evaluate(() => { const e = window.MapaApp.state.edit; return e ? e.id : null; });
      ck('item 1b: botão direito › Editar traçado entra na edição', ed === Lb.id, String(ed));
      if (ed === Lb.id) { q = await boxC(page.locator('#handles [data-h="end"][data-side="to"]')); await drag(q, await mkXY(Qn.id)); await clickSel('#band [data-act="trace-save"]'); await sleep(1800); }
      d = await api(); ck('item 1b: ponta B arrastada (edição) encaixa na CTO', d.links.find(l => l.id === Lb.id).to_node_id === Qn.id, String(d.links.find(l => l.id === Lb.id).to_node_id));
      ck('item 1b: sem escolha de porta (caixa sem splitter), não pergunta', (await page.locator('[data-form="ports"]').count()) === 0);
      await shot('m01b-depois'); await resetView();
    });
    if (want(1)) await step('item 1c: CTO clicada na ponta solta (ou perto) cria a caixa na ponta', async () => {
      await resetView(); const o = [+c1.lat - 0.0035, +c1.lng + 0.0035]; const P = await newCto('R4 c origem', o);
      const ends = [[o[0] + 0.0012, o[1] + 0.0012], [o[0] - 0.0012, o[1] + 0.0014], [o[0] + 0.0002, o[1] + 0.0020]];
      const Ls = []; for (let i = 0; i < 3; i++) Ls.push(await looseCable(P.id, ends[i], 'R4-C' + i)); await reload(); await centerOn([o[0], o[1] + 0.0012], 17.4); await shot('m01c-antes');
      // em cima do "?", a ~22 px e a ~28 px da ponta (sobre a linha do cabo)
      const offs = [0, 22, 28];
      for (let i = 0; i < 3; i++) {
        d = await api(); const n0 = cabos(d).length; const e = await llXY(ends[i]); const a = await llXY(o); const L = Math.hypot(e[0] - a[0], e[1] - a[1]); const k = offs[i] / L; const pt = [e[0] + (a[0] - e[0]) * k, e[1] + (a[1] - e[1]) * k];
        await pickTool('ponto', 'cto'); await click(pt[0], pt[1]); await page.waitForSelector('[data-form="box"]'); const sub = await page.locator('[data-form="box"] .fsub').innerText();
        ck('item 1c: clique a ' + offs[i] + ' px da ponta solta abre a caixa NA PONTA (sem sangria)', /ponta solta/.test(sub) && (await page.locator('#sang').count()) === 0, sub);
        await page.fill('#name', 'R4 ponta ' + i); await clickSel('[data-act="form-save"]'); await sleep(2000); await esc();
        d = await api(); const nb = d.nodes.find(n => n.name === 'R4 ponta ' + i); const l = d.links.find(x => x.id === Ls[i].id);
        ck('item 1c: caixa criada na ponta e o cabo encaixado (sem dividir cabo)', !!nb && l.to_node_id === nb.id && cabos(d).length === n0, (nb ? nb.id : '-') + ' / ' + l.to_node_id + ' / ' + n0 + '→' + cabos(d).length);
      }
      // ambíguo: ~45 px da ponta, sobre o cabo → o formulário oferece "Encaixar como ponta" (padrão: sangria)
      const e4 = [o[0] - 0.0004, o[1] - 0.0016]; const L4 = await looseCable(P.id, e4, 'R4-C3'); await reload(); await centerOn([o[0], o[1]], 17.4);
      { const e = await llXY(e4), a = await llXY(o); const k = 45 / Math.hypot(e[0] - a[0], e[1] - a[1]); await pickTool('ponto', 'cto'); await click(e[0] + (a[0] - e[0]) * k, e[1] + (a[1] - e[1]) * k); }
      await page.waitForSelector('[data-form="box"]'); const opts = await page.locator('#modo option').evaluateAll(os => os.map(o => o.value));
      ck('item 1c: clique ambíguo (45 px) oferece "Encaixar como ponta" ou "Sangria"', opts.includes('ponta') && opts.includes('sangria'), opts.join(','));
      await page.selectOption('#modo', 'ponta'); await sleep(200); await page.fill('#name', 'R4 ambigua'); await clickSel('[data-act="form-save"]'); await sleep(2000); await esc();
      d = await api(); { const nb = d.nodes.find(n => n.name === 'R4 ambigua'); ck('item 1c: escolhida "ponta", a caixa fica na ponta solta', !!nb && d.links.find(x => x.id === L4.id).to_node_id === nb.id); }
      // botão direito em cima do "?": o menu oferece caixa na ponta, não sangria
      const L5 = await looseCable(P.id, [o[0] + 0.0010, o[1] - 0.0010], 'R4-C4'); await reload(); await centerOn([o[0], o[1]], 17.4); await pickTool('sel');
      { const q = await boxC(page.locator('.loose[data-link="' + L5.id + '"]')); await page.mouse.move(q[0], q[1], { steps: 3 }); await page.mouse.down({ button: 'right' }); await sleep(60); await page.mouse.up({ button: 'right' }); await sleep(300); }
      const mi = await page.locator('#menu [data-mi]').allInnerTexts();
      ck('item 1c: botão direito no "?" oferece "CTO na ponta solta" e não sangria', mi.includes('CTO na ponta solta') && !mi.some(t => /Sangria/.test(t)), mi.join(' | '));
      await shot('m01c-depois'); await esc(); await resetView();
    });
    if (want(2)) await step('item 2: duplo clique real', async () => {
      await resetView(); await centerOn([+c1.lat, +c1.lng], 17); await pickTool('sel');
      await dbl(...await mkXY(c1.id)); const open = await page.evaluate(() => !document.getElementById('dg-wrap').hidden);
      ck('item 2a: duplo clique (2 cliques, 150 ms) na CTO abre o diagrama', open); await shot('m02a-diagrama');
      if (open) { await page.click('#dg-wrap [data-dg="close"]'); await sleep(300); if (await page.locator('#dg-wrap .ask').count()) await page.click('#dg-wrap [data-dg="ask-drop"]'); await sleep(500); }
      d = await api(); const cb = linkByCode('CB-002'); const mid = await page.evaluate(id => { const S = window.MapaApp.state; const l = S.data.links.find(x => x.id === id); const ln = S.pw.line(l); let bi = 1, bl = -1; for (let i = 1; i < ln.length; i++) { const q = S.pw.haversine(ln[i - 1], ln[i]); if (q > bl) { bl = q; bi = i; } } return [(ln[bi - 1][0] + ln[bi][0]) / 2, (ln[bi - 1][1] + ln[bi][1]) / 2]; }, cb.id);
      await resetView(); await centerOn(mid, 17.6); await dbl(...await llXY(mid));
      const ed = await page.evaluate(() => { const e = window.MapaApp.state.edit; return e ? { id: e.id, n: e.pts.length } : null; });
      ck('item 2b: duplo clique no cabo entra na edição de traçado', !!ed && ed.id === cb.id, JSON.stringify(ed));
      if (ed) { const p2 = await llXY(mid); const pt = [p2[0], p2[1]]; const h = await page.locator('#handles .hd').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }));
        // o ponto do duplo clique na linha, longe das alças
        const far = h.every(c => Math.hypot(c[0] - pt[0], c[1] - pt[1]) > 16) ? pt : [pt[0] + 0, pt[1]];
        await dbl(...far); const n2 = await page.evaluate(() => window.MapaApp.state.edit ? window.MapaApp.state.edit.pts.length : -1);
        ck('item 2c: em edição, duplo clique na linha cria um vértice', n2 === ed.n + 1, ed.n + ' → ' + n2); await shot('m02c-vertice'); }
      await esc(); await resetView();
      // fibra: origem, uma dobra e duplo clique no vazio termina com ponta solta; duplo clique no destino liga nele
      await centerOn([+c1.lat - 0.0008, +c1.lng + 0.0010], 17); await pickTool('lig', 'fibra'); await click(...await mkXY(c1.id));
      const b1 = await llXY([+c1.lat - 0.0006, +c1.lng + 0.0012]); await click(...b1); const b2 = await llXY([+c1.lat - 0.0012, +c1.lng + 0.0016]); await dbl(...b2);
      const fsub = (await page.locator('[data-form="cable"]').count()) ? await page.locator('[data-form="cable"] .fsub').innerText() : '';
      const np = await page.evaluate(() => window.MapaApp.state.form ? window.MapaApp.state.form.pts.length : -1);
      ck('item 2: fibra: duplo clique real no vazio termina com ponta solta (1 dobra, sem ponto duplicado)', /ponta solta \(pendente\)/.test(fsub) && np === 1, fsub + ' / ' + np);
      await esc(); await resetView(); await centerOn([+c1.lat - 0.0008, +c1.lng + 0.0010], 17);
      const Z = await newCto('R4 dbl destino', [+c1.lat - 0.0012, +c1.lng + 0.0016]); await reload();
      await pickTool('lig', 'fibra'); await click(...await mkXY(c1.id)); await dbl(...await mkXY(Z.id));
      const f2 = (await page.locator('[data-form="cable"]').count()) ? await page.locator('[data-form="cable"] .fsub').innerText() : '';
      ck('item 2: fibra: duplo clique no marcador de destino liga nele (não começa outro cabo)', new RegExp('→ ' + Z.code).test(f2), f2);
      await shot('m02-fibra-dbl'); await esc(); await resetView();
    });

    const cableMid = lid => page.evaluate(id => { const S = window.MapaApp.state; const l = S.data.links.find(x => x.id === id); const ln = S.pw.line(l); let bi = 1, bl = -1; for (let i = 1; i < ln.length; i++) { const q = S.pw.haversine(ln[i - 1], ln[i]); if (q > bl) { bl = q; bi = i; } } return [(ln[bi - 1][0] + ln[bi][0]) / 2, (ln[bi - 1][1] + ln[bi][1]) / 2]; }, lid);
    const arriveAt = (lid) => page.evaluate(id => { const lp = window.MapaApp.state.pw.linkPower(id); return lp && lp.arrive ? lp.arrive.p : null; }, lid);
    if (want(3)) await step('item 3: sangria sem perda inventada', async () => {
      await resetView(); d = await api(); const cb = linkByCode('CB-002'); const far = d.nodes.find(n => n.id === cb.to_node_id) || {}; const farBox = far.parent_node_id || far.id;
      const p0 = await arriveAt(cb.id); const n0 = await page.evaluate(id => window.MapaApp.state.pw.nodePower(id).p, farBox);
      const mid = await cableMid(cb.id); await centerOn(mid, 17.5); await shot('m03-antes');
      await pickTool('ponto', 'cto'); await click(...await llXY(mid)); await page.waitForSelector('[data-form="box"]');
      ck('item 3: clique da CTO sobre o cabo abre a sangria', (await page.locator('#sang').count()) === 1);
      await page.fill('#name', 'R4 sangria'); await page.selectOption('#fspl', ''); await clickSel('[data-act="form-save"]'); await sleep(2000); await esc();
      d = await api(); const X = d.nodes.find(n => n.name === 'R4 sangria'); const A = d.links.find(l => l.id === cb.id); const B = d.links.find(l => l.from_node_id === (X || {}).id && l.id !== cb.id);
      ck('item 3: sangria gravada com a marca de ponta (A.sangria_to = B.sangria_from = caixa)', !!X && !!B && +(A.attrs_json || {}).sangria_to === X.id && +(B.attrs_json || {}).sangria_from === X.id, JSON.stringify([A.attrs_json, B && B.attrs_json]));
      const p1 = await arriveAt(B.id); const n1 = await page.evaluate(id => window.MapaApp.state.pw.nodePower(id).p, farBox);
      ck('item 3: sinal na caixa seguinte igual ao de antes da sangria (passante 0 dB, sem 2 fusões a mais)', p0 != null && p1 != null && Math.abs(p1 - p0) < 0.005 && Math.abs(n1 - n0) < 0.005, [p0, p1, n0, n1].map(v => v == null ? '—' : v.toFixed(3)).join(' / '));
      const bud = await page.evaluate(([bid, a, b]) => { const P = window.MapaApp.state.pw; const bg = P.budget(bid); const st = bg.steps.filter(x => x.k === 'link'); const tr = P.trail(bid).filter(x => x.k === 'link');
        return { ok: Math.abs(bg.total - bg.p) < 1e-9, nA: (st.find(x => x.link.id === a) || {}).n, nB: (st.find(x => x.link.id === b) || {}).n, same: st.every(x => { const t = tr.find(y => y.link.id === x.link.id); return t && Math.abs(t.loss - (x.dist + x.splice)) < 1e-9; }) }; }, [farBox, A.id, B.id]);
      ck('item 3: balanço da caixa seguinte: 1 fusão em cada trecho (ponta real) e 0 na sangria; soma = previsto', bud.ok && bud.nA === 1 && bud.nB === 1, JSON.stringify(bud));
      ck('item 3: trilha e balanço com a mesma perda por trecho', bud.same);
      // painel (clique real na caixa seguinte): o texto do balanço mostra "1 fusões"
      await resetView(); const fn = d.nodes.find(n => n.id === farBox); await centerOn([+fn.lat, +fn.lng], 17); await click(...await mkXY(farBox)); await sleep(400);
      const txt = await page.locator('#panel .budget').first().innerText().catch(() => '');
      ck('item 3: painel da caixa mostra o balanço com 1 fusão por trecho da sangria', /CB-002-A[^]*1 fusões[^]*CB-002-B[^]*1 fusões|CB-002-B[^]*1 fusões[^]*CB-002-A[^]*1 fusões/.test(await page.locator('#panel .budget').first().evaluate(e => e.textContent).catch(() => '')), txt.slice(0, 160));
      await shot('m03-depois'); await resetView();
    });

    // geometria do diagrama aberto (só leitura do resultado): blocos, pinos e caminhos de cada ligação
    const dgGeom = () => page.evaluate(() => { const D = window.MapDiagram.state(); const parse = d => { const o = []; const re = /[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/g; let m; while ((m = re.exec(d))) o.push([+m[1], +m[2]]); return o; };
      const paths = D.conns.map((c, i) => { const el = document.querySelector('#dg-wrap path.hit[data-ln="' + i + '"]'); return { a: c.a, b: c.b, pts: el ? parse(el.getAttribute('d')) : [] }; });
      return { B: D.B.map(b => ({ key: b.key, kind: b.kind, x: b.x, y: b.y, w: b.w, h: b.h, right: b.right })), paths: paths, layout: JSON.parse(JSON.stringify(D.layout)) }; });
    const flat = P => P.length >= 2 && P.every(p => Math.abs(p[1] - P[0][1]) < 0.6);
    if (want(4)) await step('item 4: disposição padrão do diagrama', async () => {
      await resetView(); const o = [+c1.lat + 0.0042, +c1.lng + 0.0030];
      const A0 = await newCto('R4 d origem', o), Z0 = await newCto('R4 d fim', [o[0], o[1] + 0.0030]);
      const K = (await post('/links', { link_type: 'distribuicao', from_node_id: A0.id, to_node_id: Z0.id, fiber_count: '12' })).data.link; await reload();
      const mid = await cableMid(K.id); await centerOn(mid, 17.4);
      await pickTool('ponto', 'cto'); await click(...await llXY(mid)); await page.waitForSelector('[data-form="box"]'); await page.fill('#name', 'R4 diagrama'); await page.selectOption('#fspl', '2'); await clickSel('[data-act="form-save"]'); await sleep(2200); await esc();
      d = await api(); const X = d.nodes.find(n => n.name === 'R4 diagrama'); ck('item 4: caixa em sangria (F2 no splitter) criada pela barra', !!X);
      await pickTool('sel'); await resetView(); await centerOn([+X.lat, +X.lng], 17.4); await shot('m04-antes'); await dbl(...await mkXY(X.id)); await page.waitForSelector('#dg-wrap .blk'); await sleep(600);
      await page.click('#dg-wrap [data-dg="full"]'); await sleep(300); await page.click('#dg-wrap [data-dg="fit"]'); await sleep(300);
      const chk4 = async tag => { const g = await dgGeom(); const cab = g.B.filter(b => b.kind === 'cable'); const L = cab.find(b => !b.right), R = cab.find(b => b.right); const sp = g.B.find(b => b.kind === 'spl'), pt = g.B.find(b => b.kind === 'ports');
        ck('item 4 (' + tag + '): cabo que chega à esquerda e o que sai à direita na mesma altura', !!L && !!R && Math.abs(L.y - R.y) < 0.6, JSON.stringify([L && L.y, R && R.y]));
        const pas = g.paths.filter(p => p.a.t === 'f' && p.b.t === 'f' && p.a.f === p.b.f); ck('item 4 (' + tag + '): passantes (11) são linhas retas horizontais', pas.length === 11 && pas.every(p => flat(p.pts)), pas.filter(p => !flat(p.pts)).length + ' tortas de ' + pas.length);
        const bandBot = Math.max(...cab.map(b => b.y + b.h)); ck('item 4 (' + tag + '): splitter e portas abaixo da faixa dos cabos', !!sp && !!pt && sp.y - 24 > bandBot && pt.y > bandBot, JSON.stringify([bandBot, sp && sp.y, pt && pt.y]));
        const so = g.paths.filter(p => (p.a.t === 'sp' && p.a.r === 'out' && p.b.t === 'p') || (p.b.t === 'sp' && p.b.r === 'out' && p.a.t === 'p')); ck('item 4 (' + tag + '): saída n do splitter na altura da porta n (8 linhas retas)', so.length === 8 && so.every(p => flat(p.pts)), so.filter(p => !flat(p.pts)).length + ' tortas de ' + so.length);
        const dn = g.paths.find(p => (p.a.t === 'f' && p.b.t === 'sp') || (p.b.t === 'f' && p.a.t === 'sp')); const bandTop = Math.min(...cab.map(b => b.y));
        const hz = dn ? dn.pts.slice(1).map((q, i) => [dn.pts[i], q]).filter(([u, v]) => Math.abs(u[1] - v[1]) < 0.6 && u[1] > bandTop && u[1] < bandBot) : [];
        const xs = dn ? dn.pts.slice(1).map((q, i) => [dn.pts[i], q]).filter(([u, v]) => Math.abs(u[0] - v[0]) < 0.6 && Math.min(u[1], v[1]) < bandBot) : [];
        const cx = xs.length ? xs[0][0][0] : null; const shared = g.paths.filter(p => p !== dn && p.pts.slice(1).some((q, i) => Math.abs(q[0] - cx) < 0.6 && Math.abs(p.pts[i][0] - cx) < 0.6));
        ck('item 4 (' + tag + '): fibra para o splitter sai do pino e desce por corredor próprio (só o trecho do pino na faixa; uma descida junto do cabo, sem outra linha nela)', !!dn && hz.length === 1 && xs.length === 1 && cx <= L.x + L.w + 120 && shared.length === 0, dn ? JSON.stringify(dn.pts) : 'sem linha');
        return g; };
      const g1 = await chk4('abrir'); await shot('m04-diagrama-aberto');
      // arrastar o splitter para longe e "Reorganizar" volta à mesma disposição; layout salvo de outra caixa não muda
      const spEl = page.locator('#dg-wrap .spl').first(); const sb = await boxC(spEl); await drag(sb, [sb[0] + 160, sb[1] + 120]);
      await clickSel('#dg-wrap [data-dg="reorg"]'); await sleep(400); await page.click('#dg-wrap [data-dg="fit"]'); await sleep(200);
      const g2 = await chk4('reorganizar'); ck('item 4: Reorganizar = disposição padrão', JSON.stringify(g2.layout) === JSON.stringify(g1.layout), JSON.stringify(g2.layout)); await shot('m04-depois');
      await page.click('#dg-wrap [data-dg="close"]'); await sleep(300); if (await page.locator('#dg-wrap .ask').count()) await page.click('#dg-wrap [data-dg="ask-drop"]'); await sleep(500); await resetView();
    });
    if (want(5)) await step('item 5: splitter conectorizado plugado na porta', async () => {
      // preparação: CTO nova em sangria (pela barra) num cabo da demo com sinal, F2 no splitter 1x8 (saídas → portas)
      await resetView(); d = await api();
      const cb = await page.evaluate(() => { const S = window.MapaApp.state; return S.data.links.filter(l => l.medium === 'fibra' && l.link_type !== 'cordao' && !/^CB-002/.test(l.code || '') && l.from_node_id != null && l.to_node_id != null).map(l => { const lp = S.pw.linkPower(l.id); return { id: l.id, code: l.code, p: lp && lp.arrive ? lp.arrive.p : null, m: S.pw.lengthInfo(l).trace }; }).filter(x => x.p != null && x.m > 80).sort((a, b) => b.m - a.m)[0]; });
      ck('item 5: cabo da demo com sinal para a CTO de teste', !!cb, JSON.stringify(cb)); if (!cb) return;
      const lit = await page.evaluate(id => { const L = window.MapaApp.state.pw.litFibers(id); return L && L.set ? Array.from(L.set).sort((a, b) => a - b)[0] : 1; }, cb.id);
      const mid = await cableMid(cb.id); await centerOn(mid, 17.4);
      await pickTool('ponto', 'cto'); await click(...await llXY(mid)); await page.waitForSelector('[data-form="box"]'); await page.fill('#name', 'R4 plug'); await page.selectOption('#fspl', String(lit)); await clickSel('[data-act="form-save"]'); await sleep(2200); await esc();
      d = await api(); const X = d.nodes.find(n => n.name === 'R4 plug'); ck('item 5: CTO criada pela barra', !!X); if (!X) return;
      const fo = d.ports.filter(p => p.node_id === X.id && p.port_role === 'fo').sort((a, b) => a.port_num - b.port_num); const p8 = fo.find(p => p.port_num === 8);
      await pickTool('sel'); await resetView(); await centerOn([+X.lat, +X.lng], 17.4); await dbl(...await mkXY(X.id)); await page.waitForSelector('#dg-wrap .blk'); await sleep(600);
      await page.click('#dg-wrap [data-dg="full"]'); await sleep(300); await page.click('#dg-wrap [data-dg="fit"]'); await sleep(300); await shot('m05-antes');
      // botão direito na porta 8 (mouse real) → menu "lado externo" → razão 1x2 → Plugar
      const row = page.locator('#dg-wrap [data-prow="' + p8.id + '"]'); const rc = await boxC(row);
      await page.mouse.move(rc[0], rc[1], { steps: 4 }); await page.mouse.down({ button: 'right' }); await sleep(60); await page.mouse.up({ button: 'right' }); await sleep(350);
      ck('item 5: botão direito na porta abre o menu do lado externo', await page.locator('#dg-wrap [data-pmenu="' + p8.id + '"]').count() === 1);
      await page.selectOption('#dg-pr', '1x2'); await sleep(150); await clickSel('#dg-wrap [data-dg="plug"]'); await sleep(500);
      const st = await page.evaluate(id => { const D = window.MapDiagram.state(); const s = D.splitters.find(x => x.plug === id); const b = s && D.B.find(x => x.key === s.key); const pb = D.B.find(x => x.key === 'p:box'); return { s: s ? { key: s.key, razao: s.razao } : null, b: b ? { x: b.x, y: b.y, h: b.h } : null, pb: pb ? { x: pb.x, y: pb.y, w: pb.w, right: pb.right } : null, labels: Array.from(document.querySelectorAll('#dg-wrap .spl.plug .ol.up b')).map(e => e.textContent), ln: document.querySelectorAll('#dg-wrap path.plugln').length }; }, p8.id);
      ck('item 5: splitter 1x2 aparece ao lado da porta (lado externo), marcado como conectorizado, com encaixe desenhado', !!st.s && st.s.razao === '1x2' && !!st.b && st.b.x > st.pb.x + st.pb.w && st.ln === 1, JSON.stringify(st));
      ck('item 5: saídas nomeadas P8·S1 e P8·S2', JSON.stringify(st.labels) === JSON.stringify(['P8·S1', 'P8·S2']), JSON.stringify(st.labels));
      // potência pelo texto da tela (dBm na porta 8 e nas saídas)
      const txt = await page.evaluate(id => { const n = s => { const m = /([-−]?\d+[.,]\d+)/.exec(s || ''); return m ? +m[1].replace('−', '-').replace(',', '.') : null; }; const row = document.querySelector('#dg-wrap [data-prow="' + id + '"] .db'); const pl = document.querySelector('#dg-wrap .spl.plug'); return { port: n(row && row.textContent), outs: Array.from(pl.querySelectorAll('.ol.up i')).map(e => n(e.textContent)), cfg: window.MapDiagram.state().data.power }; }, p8.id);
      const con = +(txt.cfg.connector_db || 0.5), l12 = +((txt.cfg.balanced || {})['1x2']);
      ck('item 5: saída = porta − 1 conector (' + con + ') − perda do 1x2 (' + l12 + ')', txt.port != null && txt.outs.length === 2 && txt.outs.every(v => v != null && Math.abs(v - (txt.port - con - l12)) < 0.051), JSON.stringify([txt.port, txt.outs]));
      await shot('m05-plugado');
      await clickSel('#dg-wrap [data-dg="save"]'); await page.waitForFunction(() => /^Salvo/.test((document.querySelector('#dg-wrap header .st') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
      d = await api(); const SP = d.nodes.find(n => n.parent_node_id === X.id && n.node_type === 'splitter' && (n.attrs_json || {}).conectorizado);
      ck('item 5: salvo como splitter filho da CTO com attrs conectorizado + porta_id da porta 8', !!SP && +SP.attrs_json.porta_id === p8.id && SP.attrs_json.razao === '1x2', JSON.stringify(SP && SP.attrs_json));
      const outs0 = d.ports.filter(p => p.node_id === (SP || {}).id && p.port_role === 'spl_out').map(p => p.id).sort((a, b) => a - b);
      await reload();
      const bg = await page.evaluate(id => { const b = window.MapaApp.state.pw.budget(id); return b.p == null ? { why: b.why } : { ok: Math.abs(b.total - b.p) < 1e-9, adapt: b.steps.filter(s => s.k === 'adapt').map(s => s.loss), p: b.p }; }, X.id);
      ck('item 5: balanço da CTO passa pelo adaptador (1 conector) e fecha com o previsto', bg.ok && bg.adapt && bg.adapt.length === 1 && Math.abs(bg.adapt[0] - con) < 1e-9, JSON.stringify(bg));
      // trocar a razão 1x2 → 1x4 sem refazer: clique no bloco plugado, razão no painel, salvar
      await clickSel('#dg-wrap [data-dg="fit"]'); await sleep(300);
      const sb = await boxC(page.locator('#dg-wrap .spl.plug').first()); await click(sb[0] + 20, sb[1]); await page.waitForSelector('#dg-ra'); await page.selectOption('#dg-ra', '1x4'); await sleep(300);
      ck('item 5: 1x4 mostra P8·S1…S4', JSON.stringify(await page.evaluate(() => Array.from(document.querySelectorAll('#dg-wrap .spl.plug .ol.up b')).map(e => e.textContent))) === JSON.stringify(['P8·S1', 'P8·S2', 'P8·S3', 'P8·S4']));
      await clickSel('#dg-wrap [data-dg="save"]'); await sleep(2000);
      d = await api(); const outs1 = d.ports.filter(p => p.node_id === SP.id && p.port_role === 'spl_out').map(p => p.id).sort((a, b) => a - b);
      ck('item 5: 1x2 → 1x4 mantém S1/S2 (mesmos ids, vínculos junto) e acrescenta S3/S4', outs1.length === 4 && outs1[0] === outs0[0] && outs1[1] === outs0[1] && (d.nodes.find(n => n.id === SP.id).attrs_json || {}).razao === '1x4', JSON.stringify([outs0, outs1]));
      await shot('m05-depois');
      await page.click('#dg-wrap [data-dg="close"]'); await sleep(300); if (await page.locator('#dg-wrap .ask').count()) await page.click('#dg-wrap [data-dg="ask-drop"]'); await sleep(500); await resetView();
    });
    if (want(6)) await step('item 6: ímã ao soltar bloco', async () => {
      await resetView(); const o = [+c1.lat - 0.0040, +c1.lng + 0.0040];
      const X = (await post('/nos', { node_type: 'cto', name: 'R4 ima', lat: String(o[0]), lng: String(o[1]), attrs: JSON.stringify({ capacity: 8 }) })).data.node; await post('/nos', { node_type: 'splitter', name: 'Splitter 1x8', parent_node_id: X.id, attrs: JSON.stringify({ razao: '1x8' }), ligar_portas: '1' }); await reload();
      await pickTool('sel'); await centerOn(o, 17.4); await dbl(...await mkXY(X.id)); await page.waitForSelector('#dg-wrap .blk'); await sleep(600);
      await page.click('#dg-wrap [data-dg="full"]'); await sleep(300); await page.click('#dg-wrap [data-dg="fit"]'); await sleep(300); await shot('m06-antes');
      const geo = () => page.evaluate(() => { const D = window.MapDiagram.state(); return { z: D.view.z, B: D.B.map(b => ({ key: b.key, x: b.x, y: b.y })) }; });
      const flatOuts = async () => (await dgGeom()).paths.filter(p => (p.a.t === 'sp' && p.b.t === 'p') || (p.b.t === 'sp' && p.a.t === 'p')).map(p => flat(p.pts));
      const g0 = await geo(); ck('item 6: diagrama aberto com saídas do splitter retas até as portas', (await flatOuts()).every(Boolean));
      // arrasta o bloco de portas pelo cabeçalho: +60 px para a direita e ~7 px (mundo) para baixo → volta ao nível (linhas retas)
      const head = page.locator('#dg-wrap .blk[data-blk="p:box"] .bh'); const h0 = await boxC(head); const z = g0.z;
      await drag(h0, [h0[0] + 60, h0[1] + 7 * z]); await sleep(300);
      const g1 = await geo(); const pb1 = g1.B.find(b => b.key === 'p:box'), pb0 = g0.B.find(b => b.key === 'p:box');
      ck('item 6: diferença pequena (7 px) → portas encaixam no nível das saídas (linhas retas)', (await flatOuts()).every(Boolean) && Math.abs(pb1.y - pb0.y) < 0.6, JSON.stringify([pb0, pb1]));
      ck('item 6: x na grade de 10 px', Math.abs(pb1.x / 10 - Math.round(pb1.x / 10)) < 1e-6, String(pb1.x));
      ck('item 6: nenhum outro bloco se moveu', g1.B.filter(b => b.key !== 'p:box').every(b => { const a = g0.B.find(x => x.key === b.key); return a && a.x === b.x && a.y === b.y; }));
      await shot('m06-ima');
      // diferença grande (45 px): fica onde soltou, na grade, sem encaixe
      const h1 = await boxC(head); await drag(h1, [h1[0], h1[1] + 45 * z]); await sleep(300);
      const g2 = await geo(); const pb2 = g2.B.find(b => b.key === 'p:box');
      ck('item 6: diferença grande → não encaixa; y e x na grade de 10 px', Math.abs(pb2.y - pb1.y) > 30 && pb2.y % 10 === 0 && pb2.x % 10 === 0 && !(await flatOuts()).every(Boolean), JSON.stringify(pb2));
      ck('item 6: de novo, nenhum outro bloco se moveu', g2.B.filter(b => b.key !== 'p:box').every(b => { const a = g0.B.find(x => x.key === b.key); return a && a.x === b.x && a.y === b.y; }));
      // splitter arrastado perto do nível da fibra que o alimenta também encaixa
      await shot('m06-depois');
      await page.click('#dg-wrap [data-dg="close"]'); await sleep(300); if (await page.locator('#dg-wrap .ask').count()) await page.click('#dg-wrap [data-dg="ask-drop"]'); await sleep(500); await resetView();
    });
    if (want(7)) await step('item 7: distância no cabo estilo Google Maps', async () => {
      await resetView(); await pickTool('sel'); d = await api();
      const K = await page.evaluate(() => { const S = window.MapaApp.state; return S.data.links.filter(l => l.medium === 'fibra' && l.link_type !== 'cordao').map(l => ({ id: l.id, code: l.code, up: S.pw.upstream(l.id), li: S.pw.lengthInfo(l) })).filter(x => x.up && x.up.hops >= 1 && x.li.trace > 150).sort((a, b) => b.li.trace - a.li.trace)[0]; });
      ck('item 7: cabo com caminho até a PON e caixa anterior', !!K, K && K.code); if (!K) return;
      const ln = await page.evaluate(id => window.MapaApp.state.pw.line(window.MapaApp.state.data.links.find(x => x.id === id)), K.id);
      const at = f => { let L = 0; const seg = []; for (let i = 1; i < ln.length; i++) { const q = Math.hypot(ln[i][0] - ln[i - 1][0], ln[i][1] - ln[i - 1][1]); seg.push(q); L += q; } let t = f * L; for (let i = 0; i < seg.length; i++) { if (t <= seg[i]) { const u = t / seg[i]; return [ln[i][0] + (ln[i + 1][0] - ln[i][0]) * u, ln[i][1] + (ln[i + 1][1] - ln[i][1]) * u]; } t -= seg[i]; } return ln[ln.length - 1]; };
      await centerOn(at(0.5), 16.3); await shot('m07-antes');
      const hover = async f => { const q = await llXY(at(f)); await page.mouse.move(q[0] - 4, q[1] + 2, { steps: 2 }); await page.mouse.move(q[0], q[1], { steps: 3 }); await sleep(200); return q; };
      const dotC = async () => { const b = await page.locator('#ddot').boundingBox(); return b ? [b.x + b.width / 2, b.y + b.height / 2] : null; };
      const q1 = await hover(0.4); const t1 = (await page.locator('#dtip').innerText().catch(() => '')).trim(); const d1 = await dotC();
      ck('item 7: passar o mouse: ponto sobre a linha + balão com um valor "… da OLT"', /^[\d,]+ (km|m) da OLT$/.test(t1) && !!d1 && Math.hypot(d1[0] - q1[0], d1[1] - q1[1]) < 6, t1 + ' ' + JSON.stringify([d1, q1]));
      const q2 = await hover(0.6); const t2 = (await page.locator('#dtip').innerText().catch(() => '')).trim(); const d2 = await dotC();
      const kmv = t => { const m = /([\d,]+) (km|m)/.exec(t); return m ? +m[1].replace(',', '.') * (m[2] === 'km' ? 1000 : 1) : NaN; };
      ck('item 7: o ponto segue a linha e o valor muda com a posição', !!d2 && Math.hypot(d2[0] - q2[0], d2[1] - q2[1]) < 6 && Math.hypot(d2[0] - d1[0], d2[1] - d1[1]) > 20 && kmv(t2) !== kmv(t1), t1 + ' → ' + t2);
      await shot('m07-hover');
      // clique fixa o ponto e abre o cartão com o mini-diagrama
      await click(q2[0], q2[1]); await page.waitForSelector('#dpin:not([hidden]) svg.dmini');
      const card = await page.evaluate(() => { const el = document.querySelector('#dpin'); const T = c => Array.from(el.querySelectorAll('svg .' + c)).map(e => e.textContent); return { nm: T('dnm'), sg: T('dsg'), pt: T('dpt'), br: T('dbr'), tog: Array.from(el.querySelectorAll('[data-act="dist-mode"]')).map(b => b.textContent + (b.classList.contains('on') ? '*' : '')), warn: (el.querySelector('.dwarn') || {}).textContent || '' }; });
      const exp = await page.evaluate(id => { const S = window.MapaApp.state; const up = S.pw.upstream(id); return { src: up.pon.node.code + ' ' + up.pon.port.label }; }, K.id);
      const sum = card.sg.slice(0, 2).reduce((a, t) => a + kmv(t), 0);
      ck('item 7: cartão = origem —trecho— caixa anterior —trecho— (ponto) —trecho— próxima caixa, com nomes reais', card.nm.length === 3 && card.nm[0].startsWith(exp.src.slice(0, 10)) && card.sg.length === 3 && !card.warn, JSON.stringify(card));
      ck('item 7: total origem→ponto abaixo do ponto = soma dos dois trechos; chave em cima = até a próxima caixa', Math.abs(kmv(card.pt[0]) - sum) <= 10 && Math.abs(kmv(card.br[0]) - (sum + kmv(card.sg[2]))) <= 10 && /até /.test(card.br[0]), JSON.stringify([card.pt, card.br, sum]));
      ck('item 7: total = o valor do balão (cabo, padrão)', Math.abs(kmv(card.pt[0]) - kmv(t2)) <= 10 && card.tog.join() === 'cabo*,traçado', card.tog.join());
      await shot('m07-cartao');
      await clickSel('#dpin [data-act="dist-mode"][data-m="tr"]'); await sleep(200);
      const pt2 = await page.evaluate(() => document.querySelector('#dpin svg .dpt').textContent);
      ck('item 7: "traçado" troca os valores (traçado ≤ cabo)', kmv(pt2) <= kmv(card.pt[0]) && (await page.locator('#dpin [data-m="tr"].on').count()) === 1, pt2 + ' vs ' + card.pt[0]);
      await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
      await clickSel('#dpin [data-act="dist-copy"]'); const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
      ck('item 7: Copiar leva origem→ponto e o ponto', /Da origem \(.+\) até o ponto: /.test(clip) && /Ponto: -?\d+\.\d{6}/.test(clip), clip.split('\n')[1]);
      await clickSel('#dpin [data-act="dist-close"]'); await sleep(200);
      ck('item 7: fechar some com cartão e ponto fixo', !(await page.locator('#dpin').isVisible()) && !(await page.locator('#dpdot').isVisible()));
      await page.mouse.move(vp.x + 5, vp.y + 5); await sleep(150);
      ck('item 7: tirar o mouse da linha esconde ponto e balão', !(await page.locator('#ddot').isVisible()) && !(await page.locator('#dtip').isVisible()));
      // cabo sem sentido: origem = ponta A, aviso de uma linha
      const o = [+c1.lat + 0.0075, +c1.lng - 0.0045]; const U1 = (await post('/nos', { node_type: 'ceo', name: 'R4 dist U1', lat: String(o[0]), lng: String(o[1]) })).data.node; const U2 = (await post('/nos', { node_type: 'ceo', name: 'R4 dist U2', lat: String(o[0]), lng: String(o[1] + 0.003) })).data.node;
      await post('/links', { link_type: 'distribuicao', from_node_id: U1.id, to_node_id: U2.id, fiber_count: '12' }); await reload();
      const mu = [o[0], o[1] + 0.001]; await centerOn(mu, 16.6); const qu = await llXY(mu); await page.mouse.move(qu[0] - 4, qu[1], { steps: 2 }); await page.mouse.move(qu[0], qu[1], { steps: 3 }); await sleep(200);
      const tu = (await page.locator('#dtip').innerText().catch(() => '')).trim(); await click(qu[0], qu[1]); await page.waitForSelector('#dpin:not([hidden])');
      const wu = await page.locator('#dpin .dwarn').innerText().catch(() => ''); const nu = await page.evaluate(() => Array.from(document.querySelectorAll('#dpin svg .dnm')).map(e => e.textContent));
      ck('item 7: sem sentido: balão "de CEO (ponta A)", cartão com 2 caixas e aviso de uma linha', /\(ponta A\)$/.test(tu) && nu.length === 2 && /^Sentido do sinal não determinado: origem = ponta A/.test(wu), JSON.stringify([tu, nu, wu]));
      await shot('m07-depois'); await esc(); await resetView();
    });
    if (want(8)) await step('item 8: /mapa dentro do layout do ISP Auxiliar', async () => {
      const p2 = await ctx.newPage(); p2.on('pageerror', e => errors.push('shell pageerror: ' + e.message));
      await p2.goto(BASE + '/mapa?no=' + c1.id, { waitUntil: 'networkidle' });
      const fr = () => p2.frames().find(f => /embed=1/.test(f.url()));
      await p2.waitForFunction(() => { const f = document.querySelector('#map-frame'); return f && f.contentDocument && f.contentDocument.querySelector('.mk [data-node]'); }, null, { timeout: 20000 });
      const F = fr(); const shot2 = n => p2.screenshot({ path: path.join(SHOTS, n + '.png') });
      const lay = await p2.evaluate(() => { const a = document.querySelector('.app-nav__link.is-active'); const lb = a && a.querySelector('.app-nav__link-label'); const f = document.querySelector('#map-frame').getBoundingClientRect(); const nav = document.querySelector('.app-nav').getBoundingClientRect();
        return { href: a ? a.getAttribute('href') : null, lab: lb ? getComputedStyle(lb).display : null, f: [f.x, f.y, f.width, f.height], nav: nav.width, vw: innerWidth, vh: innerHeight, sh: document.scrollingElement.scrollHeight, sw: document.scrollingElement.scrollWidth, src: document.querySelector('#map-frame').getAttribute('src') }; });
      ck('item 8: barra do sistema com "Mapa" ativo, só ícones', /\/mapa$/.test(lay.href || '') && lay.lab === 'none' && lay.nav <= 80, JSON.stringify(lay));
      ck('item 8: mapa ocupa a área de conteúdo inteira, sem rolagem da página', Math.abs(lay.f[0] - lay.nav) < 2 && Math.abs(lay.f[0] + lay.f[2] - lay.vw) < 2 && Math.abs(lay.f[1] + lay.f[3] - lay.vh) < 2 && lay.sh <= lay.vh && lay.sw <= lay.vw, JSON.stringify(lay));
      const foc = await F.evaluate(() => JSON.stringify(window.MapaApp.state.focus));
      ck('item 8: link profundo ?no= chega ao mapa (foco na CTO)', new RegExp('\\b' + c1.id + '\\b').test(foc) && /no=/.test(lay.src), foc + ' ' + lay.src);
      await shot2('m08-shell');
      // expandir/recolher pelo botão (mouse real)
      const tb = await p2.locator('#map-nav-toggle').boundingBox(); await p2.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2, { steps: 3 }); await p2.mouse.down(); await sleep(60); await p2.mouse.up(); await sleep(400);
      const ex = await p2.evaluate(() => ({ lab: getComputedStyle(document.querySelector('.app-nav__link.is-active .app-nav__link-label')).display, fx: document.querySelector('#map-frame').getBoundingClientRect().x, mw: document.querySelector('#map-frame').contentWindow.MapaApp.state.W }));
      ck('item 8: expandir mostra os nomes e o mapa se reajusta', ex.lab !== 'none' && ex.fx > 150 && ex.mw < lay.f[2] - 60, JSON.stringify(ex));
      await shot2('m08-expandido');
      const tb2 = await p2.locator('#map-nav-toggle').boundingBox(); await p2.mouse.move(tb2.x + tb2.width / 2, tb2.y + tb2.height / 2, { steps: 3 }); await p2.mouse.down(); await sleep(60); await p2.mouse.up(); await sleep(400);
      ck('item 8: recolher volta só com ícones', await p2.evaluate(() => getComputedStyle(document.querySelector('.app-nav__link.is-active .app-nav__link-label')).display) === 'none');
      // atalhos dentro do mapa: clica numa área vazia do mapa e usa C (CTO) e Esc
      const fb = await p2.locator('#map-frame').boundingBox(); const vpb = await F.locator('#vp').boundingBox();
      await p2.mouse.move(vpb.x + 40, vpb.y + vpb.height - 120, { steps: 3 }); await p2.mouse.down(); await sleep(60); await p2.mouse.up(); await sleep(300);
      await p2.keyboard.press('c'); await sleep(250); const t1 = await F.evaluate(() => window.MapaApp.state.tool);
      await p2.keyboard.press('Escape'); await sleep(250); const t2 = await F.evaluate(() => window.MapaApp.state.tool);
      await p2.keyboard.press('Control+k'); await sleep(200); const sysSearch = await p2.evaluate(() => document.activeElement && document.activeElement.id === 'global-search-input');
      ck('item 8: atalhos do mapa funcionam (C → CTO, Esc → selecionar) sem acionar o Ctrl+K do sistema', t1 === 'cto' && t2 === 'sel' && !sysSearch, [t1, t2, sysSearch].join(' '));
      // diagrama em tela cheia por cima do mapa
      await F.evaluate(() => window.MapaApp.setFocus(null)); await sleep(300);
      const mb = await F.locator('.mk [data-node="' + c1.id + '"]').boundingBox(); const cx = mb.x + mb.width / 2, cy = mb.y + mb.height / 2; // boundingBox de dentro do iframe já vem em coordenadas da página
      await p2.mouse.move(cx, cy, { steps: 3 }); await p2.mouse.down(); await sleep(70); await p2.mouse.up(); await sleep(150); await p2.mouse.down(); await sleep(60); await p2.mouse.up(); await sleep(900);
      await F.waitForSelector('#dg-wrap .dgbox'); const fb2 = await F.locator('#dg-wrap [data-dg="full"]').boundingBox(); await p2.mouse.move(fb2.x + fb2.width / 2, fb2.y + fb2.height / 2, { steps: 3 }); await p2.mouse.down(); await sleep(60); await p2.mouse.up(); await sleep(400);
      const dgb = await F.locator('#dg-wrap .dgbox.full').boundingBox();
      ck('item 8: diagrama em tela cheia cobre a área do mapa', !!dgb && dgb.width >= vpb.width && dgb.height >= fb.height - 80, JSON.stringify([dgb, fb]));
      await shot2('m08-diagrama'); await F.click('#dg-wrap [data-dg="close"]'); await sleep(300); if (await F.locator('#dg-wrap .ask').count()) await F.click('#dg-wrap [data-dg="ask-drop"]'); await sleep(300);
      // ?lat=&lng= e técnico (só leitura) no shell
      await p2.goto(BASE + '/mapa?lat=' + c1.lat + '&lng=' + c1.lng, { waitUntil: 'networkidle' }); await p2.waitForFunction(() => { const f = document.querySelector('#map-frame'); return f && f.contentWindow && f.contentWindow.MapaApp && f.contentWindow.ISP_MAP; }, null, { timeout: 20000 });
      const pin = await fr().evaluate(() => window.ISP_MAP.pin);
      ck('item 8: ?lat=&lng= chega ao mapa', !!pin && Math.abs(pin.lat - +c1.lat) < 1e-6, JSON.stringify(pin));
      await p2.close();
      const ctxT = await browser.newContext({ viewport: { width: 1600, height: 1000 } }); await ctxT.addCookies([{ name: 'isp_auxiliar_session', value: ses.tecnico, url: BASE }]); if (process.env.TILES === '0') await ctxT.route(/arcgisonline|openstreetmap/, r => r.fulfill({ status: 204, body: '' }));
      const p3 = await ctxT.newPage(); await p3.goto(BASE + '/mapa', { waitUntil: 'networkidle' }); await p3.waitForFunction(() => { const f = document.querySelector('#map-frame'); return f && f.contentDocument && f.contentDocument.querySelector('#tools .tool'); }, null, { timeout: 20000 });
      const ft = p3.frames().find(f => /embed=1/.test(f.url()));
      ck('item 8: técnico no shell: Mapa ativo e mapa só leitura (2 ferramentas, selo de técnico)', (await p3.locator('.app-nav__link.is-active[href$="/mapa"]').count()) === 1 && (await ft.locator('#tools .tool').count()) === 2 && await ft.locator('#role-badge').isVisible());
      await p3.screenshot({ path: path.join(SHOTS, 'm08-tecnico.png') }); await ctxT.close();
    });
    if (want(9)) await step('item 9: destaque de foco mais leve', async () => {
      await resetView(); await pickTool('sel'); d = await api(); const cb = linkByCode('CB-001');
      const mid = await cableMid(cb.id); await centerOn(mid, 16.4); await shot('m09-antes'); await click(...await llXY(mid)); await sleep(400);
      const h = await page.evaluate(() => { const hp = document.querySelector('#lines path.halo'); if (!hp) return null; const main = hp.nextElementSibling; const dim = Array.from(document.querySelectorAll('#lines path[opacity="0.22"]')).length; return { halo: +hp.getAttribute('stroke-width'), line: +main.getAttribute('stroke-width'), col: hp.getAttribute('stroke'), dim: dim, focus: !!window.MapaApp.state.focus }; });
      ck('item 9: clique no cabo põe em foco com contorno branco de 1,5–2 px de cada lado', !!h && h.focus && h.col === '#ffffff' && (h.halo - h.line) / 2 >= 1.5 && (h.halo - h.line) / 2 <= 2, JSON.stringify(h));
      ck('item 9: o resto continua esmaecido como antes (opacidade 0,22)', !!h && h.dim > 0, h && String(h.dim));
      await shot('m09-depois'); await resetView();
    });
    if (want(10)) await step('item 10: camadas de fundo abaixo da rede', async () => {
      await resetView(); await clickSel('#btn-layers'); await page.waitForSelector('#layers input[data-bm="satStreets"]'); await clickSel('#layers input[data-bm="satStreets"]'); await sleep(300); await clickSel('#btn-layers'); await sleep(200);
      ck('item 10: fundo "Satélite + ruas" escolhido pela tela', await page.evaluate(() => window.MapaApp.state.basemap) === 'satStreets');
      const z = await page.evaluate(() => { const g = s => getComputedStyle(document.querySelector(s)); const t = document.querySelector('#tiles'); const after = ['#lines', '#marks'].every(s => t.compareDocumentPosition(document.querySelector(s)) & Node.DOCUMENT_POSITION_FOLLOWING);
        return { tiles: g('#tiles').zIndex, lines: g('#lines').zIndex, marks: g('#marks').zIndex, after: after, n: document.querySelectorAll('#tiles img').length }; });
      ck('item 10: as camadas de fundo ficam num contexto próprio (z-index 0) e cabos/marcadores vêm depois, sem z-index menor', z.tiles === '0' && ['auto', '0'].includes(z.lines) && ['auto', '0'].includes(z.marks) && z.after && z.n > 0, JSON.stringify(z));
      const op = async zl => { await centerOn([+c1.lat, +c1.lng], zl); return page.evaluate(() => { const im = Array.from(document.querySelectorAll('#tiles img')); const o = p => Array.from(new Set(im.filter(i => i.dataset.k.startsWith(p)).map(i => i.style.opacity || '1'))); return { ruas: o('1/'), nomes: o('2/') }; }); };
      const lo = await op(13), hi = await op(17);
      ck('item 10: de longe (z13) a camada de ruas fica mais fraca; os nomes ficam inteiros', lo.ruas.length === 1 && +lo.ruas[0] < 0.6 && lo.nomes.every(v => v === '1'), JSON.stringify(lo));
      ck('item 10: de perto (z17) ruas com opacidade normal', hi.ruas.length === 1 && hi.ruas[0] === '1', JSON.stringify(hi));
      await shot('m10-depois');
      await clickSel('#btn-layers'); await clickSel('#layers input[data-bm="sat"]'); await sleep(200); await clickSel('#btn-layers'); await resetView();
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
