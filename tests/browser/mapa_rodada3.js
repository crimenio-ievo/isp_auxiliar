// Rodada 3 do /mapa (cadastro da rede real + acabamento visual), como um usuário (Chromium headless), num banco
// descartável (isp_auxiliar_mapa_sim, criado e removido aqui). Cada item da rodada tem a sua verificação; as capturas
// dos itens visuais (14–17) e do diagrama ficam em CAPTURAS_DIR. Nada toca o banco do app.
// Uso: PLAYWRIGHT_PATH=<.../node_modules/playwright> CAPTURAS_DIR=/tmp/capturas/x [TILES=0] [SO=1,2,...] node tests/browser/mapa_rodada3.js
//  TILES=0 bloqueia os tiles de satélite (padrão: carrega, para as capturas sobre satélite).
//  SO=lista restringe às seções (ex.: SO=cap,1,2). "cap" = capturas visuais.
//  ANTES_REF=<commit> serve app.js/app.css/power.js/diagrama.js daquele commit (git show), para as capturas "antes".
const { spawnSync, spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '../..');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const SHOTS = process.env.CAPTURAS_DIR || fs.mkdtempSync('/tmp/mapa-rodada3-');
fs.mkdirSync(SHOTS, { recursive: true });
const PORT = 8097, BASE = 'http://127.0.0.1:' + PORT;
const DBENV = { DB_HOST: 'localhost', DB_DATABASE: 'isp_auxiliar_mapa_sim', DB_USERNAME: 'root', DB_PASSWORD: '' };
const ONLY = process.env.SO ? process.env.SO.split(',') : null; const want = k => !ONLY || ONLY.indexOf(String(k)) >= 0;
let fail = 0; const ck = (l, c, x = '') => { if (!c) fail++; console.log(c ? '[OK]  ' : '[FALHA]', l, x === '' ? '' : '— ' + x); return c; };
const run = (args, env) => { const r = spawnSync('php', args, { cwd: root, encoding: 'utf8', env: Object.assign({}, process.env, env || {}) }); if (r.status !== 0) { console.error(r.stdout, r.stderr); throw new Error('falhou: ' + args.join(' ')); } return r.stdout; };
run(['tests/map/scratch_db.php', 'down']); run(['tests/map/scratch_db.php', 'up']);
run(['scripts/seed_mapa_demo.php', '--apagar-mapa-atual'], DBENV);
const ses = JSON.parse(run(['tests/browser/mapa_fase_a_sessions.php']).trim().split('\n').pop());
const server = spawn('php', ['-S', '127.0.0.1:' + PORT, 'tests/browser/router.php'], { cwd: root, env: Object.assign({}, process.env, DBENV, { SESSION_PATH: ses.sessionDir, SESSION_COOKIE_NAME: 'isp_auxiliar_session', SESSION_COOKIE_SECURE: 'false' }), stdio: 'ignore' });
const epKey = e => e.t === 'f' ? 'f:' + e.l + ':' + e.f : (e.t === 'sp' ? 'sp:' + e.s + ':' + e.r + ':' + (e.r === 'in' ? 1 : e.n) : 'p:' + e.p);

(async () => {
  let browser;
  const step = async (name, fn) => { try { return await fn(); } catch (e) { fail++; if (global.__page) await global.__page.screenshot({ path: path.join(SHOTS, 'erro-' + name.replace(/\W+/g, '_') + '.png') }).catch(() => {}); console.log('[FALHA] passo "' + name + '" lançou: ' + e.message.split('\n').slice(0, 12).join(' / ')); return null; } };
  try {
    await new Promise(r => setTimeout(r, 1200));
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
    await page.goto(BASE + '/mapa?embed=1', { waitUntil: 'networkidle' }); await page.waitForSelector('.mk button, .mk [data-node]');
    const shot = n => page.screenshot({ path: path.join(SHOTS, n + '.png') });
    const api = () => page.evaluate(async () => (await (await fetch(window.ISP_MAP.api, { credentials: 'same-origin' })).json()).data);
    const post = (p, b) => page.evaluate(async ([p, b]) => { const fd = new FormData(); Object.keys(b).forEach(k => fd.append(k, b[k])); const x = await fetch(window.ISP_MAP.api + p, { method: 'POST', body: fd, credentials: 'same-origin', headers: { 'X-CSRF-Token': window.ISP_MAP.csrf, Accept: 'application/json' } }); return x.json(); }, [p, b]);
    const reload = async () => { await page.evaluate(() => window.MapaApp.load(true)); await page.waitForTimeout(700); };
    const st = () => page.evaluate(() => { const D = window.MapDiagram.state(); return D ? JSON.parse(JSON.stringify({ splitters: D.splitters, conns: D.conns, layout: D.layout, ro: D.ro, dirty: D.dirty, cablePorts: D.cablePorts })) : null; });
    const fit = async () => { await page.click('#dg-wrap [data-dg="fit"]'); await page.waitForTimeout(150); };
    const pinBox = ep => page.evaluate(k => { const key = e => e.t === 'f' ? 'f:' + e.l + ':' + e.f : (e.t === 'sp' ? 'sp:' + e.s + ':' + e.r + ':' + (e.r === 'in' ? 1 : e.n) : 'p:' + e.p);
      const el = [...document.querySelectorAll('#dg-wrap .dgpin')].find(e => key(JSON.parse(e.dataset.pin)) === k); if (!el) return null; const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, epKey(ep));
    const wire = async (a, b) => { const pa = await pinBox(a), pb = await pinBox(b); if (!pa || !pb) throw new Error('pino não encontrado ' + (pa ? epKey(b) : epKey(a)));
      await page.mouse.move(pa[0], pa[1]); await page.mouse.down(); await page.mouse.move((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, { steps: 6 }); await page.mouse.move(pb[0], pb[1], { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(250); };
    const hasConn = (s, a, b) => s.conns.some(c => (epKey(c.a) === epKey(a) && epKey(c.b) === epKey(b)) || (epKey(c.a) === epKey(b) && epKey(c.b) === epKey(a)));
    const connOf = (s, a) => s.conns.find(c => epKey(c.a) === epKey(a) || epKey(c.b) === epKey(a)) || null;
    const openDiagram = async id => { await page.evaluate(i => window.MapaApp.setFocus({ k: 'n', id: i }, true), id); await page.waitForTimeout(300); await page.click('#panel [data-act="diag"]'); await page.waitForSelector('#dg-wrap .blk'); await page.waitForTimeout(400); };
    const closeDiagram = async (answer) => { await page.click('#dg-wrap [data-dg="close"]'); await page.waitForTimeout(300); if (await page.locator('#dg-wrap .ask').count()) await page.click('#dg-wrap [data-dg="' + answer + '"]'); await page.waitForTimeout(600); };
    const saveDiagram = async () => { await page.click('#dg-wrap [data-dg="save"]'); await page.waitForTimeout(1800); };
    const blocksPos = () => page.evaluate(() => window.MapDiagram.state().B.map(b => [b.key, b.x, b.y]));
    const vp = await page.locator('#vp').boundingBox();
    const toScr = ll => page.evaluate(p => window.MapaApp.scr(p), ll);
    const centerOn = async (ll, z) => { await page.evaluate(([ll, z]) => { const S = window.MapaApp.state; const w = (lat, lng) => { const s = Math.sin(lat * Math.PI / 180); return [(lng + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]; }; const q = w(ll[0], ll[1]); S.V.cx = q[0]; S.V.cy = q[1]; S.V.scale = 256 * Math.pow(2, z); window.MapaApp.setFocus(S.focus, true); }, [ll, z]); await page.waitForTimeout(900); };
    const setBasemap = async bm => { await page.evaluate(b => { const S = window.MapaApp.state; S.basemap = b; window.MapaApp.setFocus(S.focus, true); }, bm); await page.waitForTimeout(1500); };
    let d = await api();
    const byCode = c => d.nodes.find(n => n.code === c); const linkByCode = c => d.links.find(l => l.code === c);
    // meio do cabo pelas coordenadas herdadas (a ponta pode estar num splitter, sem lat/lng próprios)
    const ctrMid = l => page.evaluate(id => { const S = window.MapaApp.state; const ln = S.pw.line(S.data.links.find(x => x.id === id)); const a = ln[0], b = ln[ln.length - 1]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }, l.id);

    /* ---------- capturas visuais (itens 14–17) e do diagrama ---------- */
    if (want('cap')) await step('capturas', async () => {
      const c1 = byCode('CTO-001');
      await setBasemap('sat'); await page.evaluate(() => window.MapaApp.setFocus(null)); await centerOn([+c1.lat, +c1.lng], 16.5); await shot('v14-marcadores-satelite');
      await centerOn([+c1.lat, +c1.lng], 17.6); await shot('v15-rotulos-cabo-satelite');
      const cb = linkByCode('CB-002'); await page.evaluate(id => window.MapaApp.setFocus({ k: 'l', id: id }, true), cb.id); await centerOn(await ctrMid(cb), 17.3); await shot('v16-foco-cabo-satelite');
      await setBasemap('none'); await shot('v16-foco-cabo-sem-fundo'); await setBasemap('sat');
      // área com polígono ao redor da CTO-001
      const g = [[+c1.lat + 0.0025, +c1.lng - 0.003], [+c1.lat + 0.0025, +c1.lng + 0.003], [+c1.lat - 0.0025, +c1.lng + 0.003], [+c1.lat - 0.0025, +c1.lng - 0.003]];
      let ar = (d.areas || []).find(a => a.name === 'Área da captura');
      if (!ar) { const r = await post('/areas', { name: 'Área da captura', geometry: JSON.stringify(g) }); ar = r.data.area; await reload(); }
      await page.evaluate(id => window.MapaApp.setFocus({ k: 'area', id: id }, true), ar.id); await centerOn([+c1.lat, +c1.lng], 16.3); await shot('v17-area-satelite');
      await page.evaluate(() => window.MapaApp.setFocus(null)); await page.waitForTimeout(300);
      // diagrama da CTO-001 (antes/depois)
      await openDiagram(c1.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200); await fit(); await shot('d00-diagrama-CTO-001'); await closeDiagram('ask-drop');
    });

    /* ---------- seções dos itens: acrescentadas a cada item ---------- */
    // ponto no meio do maior trecho de um cabo, em coordenadas de tela da página
    const cableMid = lid => page.evaluate(id => { const S = window.MapaApp.state; const l = S.data.links.find(x => x.id === id); const ln = S.pw.line(l); let bi = 1, bl = -1; for (let i = 1; i < ln.length; i++) { const d = S.pw.haversine(ln[i - 1], ln[i]); if (d > bl) { bl = d; bi = i; } } return [(ln[bi - 1][0] + ln[bi][0]) / 2, (ln[bi - 1][1] + ln[bi][1]) / 2]; }, lid);
    const clickLL = async (ll, opt) => { const p = await toScr(ll); await page.mouse.click(vp.x + p[0], vp.y + p[1], opt); };
    const arriveAt = nid => page.evaluate(id => { const S = window.MapaApp.state; const l = S.data.links.find(x => x.to_node_id === id && x.medium === 'fibra' && x.link_type !== 'cordao'); const lp = l && S.pw.linkPower(l.id); return lp && lp.arrive ? lp.arrive.p : null; }, nid);
    const pw = (fn, arg) => page.evaluate(([fn, arg]) => { const P = window.MapaApp.state.pw; const r = P[fn](arg); return r && r.p !== undefined ? r.p : (r && r.arrive ? r.arrive.p : null); }, [fn, arg]);
    const sangria = async (lid, name, fspl) => {
      await page.keyboard.press('Escape'); await page.evaluate(() => window.MapaApp.setFocus(null)); const mid = await cableMid(lid); await centerOn(mid, 17.5);
      await page.keyboard.press('c'); await page.waitForTimeout(100); await clickLL(mid); await page.waitForSelector('[data-form="box"]');
      await page.fill('#name', name); if (await page.locator('#fspl').count()) await page.selectOption('#fspl', fspl || ''); await page.click('[data-act="form-save"]'); await page.waitForTimeout(1500);
      await page.keyboard.press('Escape'); d = await api(); return d.nodes.find(n => n.name === name);
    };
    if (want(1) || want(3) || want(7)) await step('item 1: sangria passante', async () => {
      const cb = linkByCode('CB-002'); const nf = cb.fiber_count || 1; const far = cb.to_node_id; const farBefore = await arriveAt(far);
      ck('item 1: antes, o sinal chega na caixa depois do CB-002', farBefore != null, String(farBefore));
      const fieldOk = await (async () => { const mid = await cableMid(cb.id); await centerOn(mid, 17.5); await page.keyboard.press('c'); await page.waitForTimeout(100); await clickLL(mid); await page.waitForSelector('[data-form="box"]'); const n = await page.locator('#fspl option').count(); await page.click('[data-act="form-cancel"]'); await page.keyboard.press('Escape'); return n; })();
      ck('item 1: formulário da sangria pergunta a fibra do splitter (nenhuma + uma opção por fibra)', fieldOk === nf + 1, fieldOk + ' opções, ' + nf + 'FO');
      const X = await sangria(cb.id, 'R3 sangria F2', '2');
      ck('item 1: sangria com fibra criou a caixa', !!X);
      const A = d.links.find(l => l.id === cb.id), B = d.links.find(l => l.from_node_id === X.id && l.id !== cb.id);
      const fcs = (d.fiber_connections || []).filter(fc => fc.box_node_id === X.id);
      const pass = fcs.filter(fc => fc.splice === 'passante' && fc.a_fiber === fc.b_fiber);
      const spl = d.nodes.find(n => n.parent_node_id === X.id && n.node_type === 'splitter'); const sin = d.ports.find(p => p.node_id === spl.id && p.port_role === 'spl_in');
      ck('item 1: passantes número com número nas demais fibras e F2 fundida na entrada do splitter', pass.length === nf - 1 && fcs.some(fc => fc.splice === 'fusao' && fc.a_link_id === A.id && fc.a_fiber === 2 && fc.b_port_id === sin.id), fcs.length + ' ligações');
      await reload();
      const pB = await pw('linkPower', B.id), pX = await pw('nodePower', X.id), pFar = await arriveAt(far);
      ck('item 1: a potência atravessa a caixa (trecho B, caixa nova e chegada na caixa seguinte)', pB != null && pFar != null && pX != null, [pB, pX, pFar].join(' / '));
      await openDiagram(X.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200); await fit();
      const row = await page.evaluate(code => { const el = [...document.querySelectorAll('#dg-wrap .blk')].find(b => b.querySelector('.bh b') && b.querySelector('.bh b').textContent === code); return el ? [...el.querySelectorAll('.rw')].map(r => r.innerText.replace(/\s+/g, ' ')) : []; }, B.code);
      ck('item 1: no diagrama, a F1 do trecho B mostra dBm (vem da F1 de A, passante)', /[−+]\d+,\d/.test(row[0] || ''), row[0]);
      const f2 = await page.evaluate(l => { const el = [...document.querySelectorAll('#dg-wrap .dgpin')].find(e => { const p = JSON.parse(e.dataset.pin); return p.t === 'f' && p.l === l && p.f === 2; }); return el ? el.className : null; }, B.id);
      ck('item 1: F2 do trecho B livre', /free/.test(f2 || ''), String(f2));
      await shot('d01-sangria-diagrama'); await closeDiagram('ask-drop');
      // segunda sangria, no trecho B, sem fibra para o splitter: todas passam, a potência segue até a caixa seguinte
      const Y = await sangria(B.id, 'R3 sangria sem fibra', '');
      const fy = (d.fiber_connections || []).filter(fc => fc.box_node_id === Y.id);
      ck('item 1: sangria sem fibra: todas as fibras passantes', fy.length === nf && fy.every(fc => fc.splice === 'passante' && fc.a_fiber === fc.b_fiber), String(fy.length));
      await reload(); const pFar2 = await arriveAt(far);
      ck('item 1: depois de duas sangrias, o sinal continua chegando na caixa seguinte', pFar2 != null && Math.abs(pFar2 - pFar) < 0.5, [pFar, pFar2].join(' → '));
      // desfazer a última sangria remove a fibra a fibra dela
      await page.evaluate(() => window.MapaApp.undo()); await page.waitForTimeout(1500); d = await api();
      ck('item 1: desfazer a sangria remove a caixa e as passantes', !d.nodes.some(n => n.id === Y.id) && !(d.fiber_connections || []).some(fc => fc.box_node_id === Y.id));
      // caixa existente: botão direito no cabo → "Passar fibras livres para … (passante)"
      const c1 = byCode('CTO-001'); const mk = async (name, dl) => (await post('/nos', { node_type: 'cto', name: name, lat: String(+c1.lat - 0.004), lng: String(+c1.lng + dl) })).data.node;
      const P1 = await mk('R3 P', 0), Q = await mk('R3 Q', 0.002), R = await mk('R3 R', 0.004);
      const K1 = (await post('/links', { link_type: 'distribuicao', from_node_id: P1.id, to_node_id: Q.id, fiber_count: '12' })).data.link;
      const K2 = (await post('/links', { link_type: 'distribuicao', from_node_id: Q.id, to_node_id: R.id, fiber_count: '12' })).data.link;
      await reload(); await openDiagram(Q.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200); await fit();
      await wire({ t: 'f', l: K1.id, f: 3 }, { t: 'f', l: K2.id, f: 5 }); await fit();
      if (want(3)) { // item 3: fusão em duas cores, marcador no meio do comprimento
        const f3 = await page.evaluate(() => { const D = window.MapDiagram.state(); const i = D.conns.length - 1;
          const parse = d => { const out = []; const re = /[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/g; let m; while ((m = re.exec(d))) out.push([+m[1], +m[2]]); return out; };
          const hs = [...document.querySelectorAll('#dg-wrap path[data-hl="' + i + '"]')].map(p => ({ k: p.dataset.half, col: p.getAttribute('stroke'), pts: parse(p.getAttribute('d')) }));
          const full = parse(document.querySelector('#dg-wrap path.hit[data-ln="' + i + '"]').getAttribute('d')); let tot = 0; for (let k = 1; k < full.length; k++) tot += Math.abs(full[k][0] - full[k - 1][0]) + Math.abs(full[k][1] - full[k - 1][1]);
          const len = P => { let t = 0; for (let k = 1; k < P.length; k++) t += Math.abs(P[k][0] - P[k - 1][0]) + Math.abs(P[k][1] - P[k - 1][1]); return t; };
          const mk = document.querySelector('#dg-wrap .mkr[data-mk="' + i + '"]'); const mc = mk ? [parseFloat(mk.style.left) + 8, parseFloat(mk.style.top) + 8] : null;
          const a = hs.find(h => h.k === 'a'), b = hs.find(h => h.k === 'b');
          return { cols: hs.map(h => h.k + ':' + h.col), la: a ? len(a.pts) : 0, lb: b ? len(b.pts) : 0, tot: tot, mid: a ? a.pts[a.pts.length - 1] : null, mc: mc }; });
        ck('item 3: fusão F3 (branco) ↔ F5 (vermelho) desenhada em duas cores', f3.cols.indexOf('a:#ffffff') >= 0 && f3.cols.indexOf('b:#dc2626') >= 0, f3.cols.join(' '));
        ck('item 3: cada cor cobre metade do comprimento e o marcador fica no meio', Math.abs(f3.la - f3.tot / 2) < 1 && Math.abs(f3.lb - f3.tot / 2) < 1 && !!f3.mc && Math.hypot(f3.mc[0] - f3.mid[0], f3.mc[1] - f3.mid[1]) < 1.5, JSON.stringify([f3.la, f3.lb, f3.tot, f3.mid, f3.mc]));
        await shot('d04-fusao-duas-cores');
      }
      const hb = await page.evaluate(k => { const r = document.querySelector('#dg-wrap [data-blk="' + k + '"] .bh').getBoundingClientRect(); return [r.x + 40, r.y + 14]; }, 'c:' + K1.id);
      await page.mouse.click(hb[0], hb[1], { button: 'right' }); await page.waitForSelector('#dg-wrap .menu [data-dg="pass-' + K2.id + '"]');
      await page.click('#dg-wrap .menu [data-dg="pass-' + K2.id + '"]'); await page.waitForTimeout(250);
      const s = await st(); const np = s.conns.filter(c => c.splice === 'passante').length;
      ck('item 1: "Passar fibras livres" liga 10 pares número com número (F3 e F5 ocupadas ficam de fora)', np === 10 && hasConn(s, { t: 'f', l: K1.id, f: 1 }, { t: 'f', l: K2.id, f: 1 }) && !hasConn(s, { t: 'f', l: K1.id, f: 3 }, { t: 'f', l: K2.id, f: 3 }) && !hasConn(s, { t: 'f', l: K1.id, f: 5 }, { t: 'f', l: K2.id, f: 5 }), String(np));
      await shot('d02-passar-fibras');
      // item 7: desfazer/refazer local, por ação, com rótulo no tooltip
      const tip = await page.getAttribute('#dg-wrap [data-dg="undo"]', 'title');
      ck('item 7: botão Desfazer diz o que será desfeito', /^Desfazer: passar 10 fibra/.test(tip || ''), String(tip));
      await page.keyboard.press('Control+z'); await page.waitForTimeout(200); let s7 = await st();
      ck('item 7: Ctrl+Z desfaz "Passar fibras livres" (só a fusão F3↔F5 fica)', s7.conns.length === 1 && hasConn(s7, { t: 'f', l: K1.id, f: 3 }, { t: 'f', l: K2.id, f: 5 }), String(s7.conns.length));
      await page.keyboard.press('Control+z'); await page.waitForTimeout(200); s7 = await st();
      ck('item 7: segundo Ctrl+Z desfaz a fusão e o diagrama volta a "sem alterações"', s7.conns.length === 0 && !s7.dirty, s7.conns.length + ' ' + s7.dirty);
      await page.keyboard.press('Control+y'); await page.waitForTimeout(200); await page.keyboard.press('Control+Shift+z'); await page.waitForTimeout(200); s7 = await st();
      ck('item 7: Ctrl+Y e Ctrl+Shift+Z refazem as duas ações', s7.conns.length === 11 && s7.dirty, String(s7.conns.length));
      await page.click('#dg-wrap [data-dg="undo"]'); await page.waitForTimeout(200); s7 = await st(); const rt = await page.getAttribute('#dg-wrap [data-dg="redo"]', 'title');
      ck('item 7: botões ↶/↷ no canto do diagrama (Refazer diz o quê)', s7.conns.length === 1 && /^Refazer: passar/.test(rt || ''), s7.conns.length + ' · ' + rt);
      await page.click('#dg-wrap [data-dg="redo"]'); await page.waitForTimeout(200);
      await saveDiagram(); await closeDiagram('ask-save'); d = await api();
      ck('item 1: passantes salvas', (d.fiber_connections || []).filter(fc => fc.box_node_id === Q.id && fc.splice === 'passante').length === 10);
    });

    const sql = q => { const r = spawnSync('mysql', ['-N', 'isp_auxiliar_mapa_sim', '-e', q], { encoding: 'utf8' }); if (r.status !== 0) throw new Error('mysql: ' + r.stderr); return r.stdout.trim(); };
    const emptyLL = async () => { const c1 = byCode('CTO-001'); return [+c1.lat - 0.006, +c1.lng - 0.006]; };
    if (want(2)) await step('item 2: saídas → portas', async () => {
      await page.keyboard.press('Escape'); await page.evaluate(() => window.MapaApp.setFocus(null)); const ll = await emptyLL(); await centerOn(ll, 17.5);
      await page.keyboard.press('c'); await page.waitForTimeout(100); await clickLL(ll); await page.waitForSelector('[data-form="box"]');
      await page.fill('#name', 'R3 CTO portas'); await page.click('[data-act="form-save"]'); await page.waitForTimeout(1800); await page.keyboard.press('Escape');
      d = await api(); const T = d.nodes.find(n => n.name === 'R3 CTO portas'); const sp = d.nodes.find(n => n.parent_node_id === T.id && n.node_type === 'splitter');
      const cords = d.links.filter(l => l.link_type === 'cordao' && l.from_node_id === sp.id && l.to_node_id === T.id);
      const pn = id => (d.ports.find(p => p.id === id) || {}).port_num;
      ck('item 2: CTO nova já nasce com a saída n do splitter na porta n (8 cordões)', cords.length === 8 && cords.every(l => pn(l.from_port_id) === pn(l.to_port_id)), String(cords.length));
      await page.evaluate(id => window.MapaApp.setFocus({ k: 'n', id: id }, true), T.id); await page.waitForTimeout(300);
      ck('item 2: com os cordões, o painel continua com 8 portas livres (sem cliente)', /8 porta\(s\) livre/.test(await page.locator('#panel').innerText()));
      const far = (await post('/nos', { node_type: 'cto', name: 'R3 CTO destino', lat: String(ll[0] - 0.002), lng: String(ll[1]) })).data.node;
      const K = (await post('/links', { link_type: 'distribuicao', from_node_id: T.id, to_node_id: far.id, fiber_count: '12' })).data.link;
      const p5 = d.ports.find(p => p.node_id === T.id && p.port_role === 'fo' && p.port_num === 5);
      sql(`INSERT INTO client_network_bindings (provider_id, mkauth_login, cliente_nome, cto_node_id, cto_port_id, origem, ativo, created_at, updated_at) SELECT provider_id, 'zz_r3_cliente', 'Cliente R3', id, ${p5.id}, 'manual', 1, NOW(), NOW() FROM map_nodes WHERE id = ${T.id}`);
      await reload(); await openDiagram(T.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200); await fit();
      let s = await st(); ck('item 2: no diagrama, 8 cordões saída → porta', s.conns.filter(c => c.cord).length === 8);
      const rows = await page.evaluate(() => { const el = [...document.querySelectorAll('#dg-wrap .blk')].find(b => /CLIENTES/.test(b.innerText)); return el ? [...el.querySelectorAll('.rw')].map(r => r.innerText.replace(/\s+/g, ' ')) : []; });
      ck('item 2: a porta 5 mostra o login do cliente vinculado', /zz_r3_cliente/.test(rows[4] || ''), rows[4]);
      await wire({ t: 'sp', s: 's:' + sp.id, r: 'out', n: 3 }, { t: 'f', l: K.id, f: 2 }); await page.waitForTimeout(150);
      s = await st(); const toast = await page.locator('#toast').innerText().catch(() => '');
      ck('item 2: arrastar a saída 3 (na porta 3) para a F2 MOVE a ligação, com aviso', hasConn(s, { t: 'sp', s: 's:' + sp.id, r: 'out', n: 3 }, { t: 'f', l: K.id, f: 2 }) && !connOf(s, { t: 'p', p: d.ports.find(p => p.node_id === T.id && p.port_role === 'fo' && p.port_num === 3).id }) && /saiu da/.test(toast), toast);
      await shot('d03-saidas-portas'); await closeDiagram('ask-drop');
      // caixa existente: splitter sem ligação às portas → ação "Ligar saídas livres às portas livres"
      const E = (await post('/nos', { node_type: 'cto', name: 'R3 CTO existente', lat: String(ll[0] - 0.004), lng: String(ll[1]), attrs: '{"capacity":4}' })).data.node;
      const se = (await post('/nos', { node_type: 'splitter', name: 'Splitter 1x8', parent_node_id: E.id, attrs: '{"razao":"1x8"}' })).data.node;
      await reload(); await openDiagram(E.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200); await fit();
      ck('item 2: caixa antiga abre sem ligação saída → porta', (await st()).conns.length === 0);
      const sb = await page.evaluate(k => { const r = document.querySelector('#dg-wrap [data-blk="' + k + '"] svg').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, 's:' + se.id);
      await page.mouse.click(sb[0], sb[1], { button: 'right' }); await page.waitForSelector('#dg-wrap .menu [data-dg="outs-ports"]'); await page.click('#dg-wrap .menu [data-dg="outs-ports"]'); await page.waitForTimeout(250);
      s = await st(); ck('item 2: "Ligar saídas livres às portas livres" liga S1–S4 nas portas 1–4', s.conns.length === 4 && s.conns.every(c => c.cord), String(s.conns.length));
      await saveDiagram(); const tsv = await page.locator('#toast').innerText().catch(() => ''); await closeDiagram('ask-save'); d = await api();
      ck('item 2: cordões salvos', d.links.filter(l => l.link_type === 'cordao' && [l.from_node_id, l.to_node_id].indexOf(se.id) >= 0).length === 4, tsv);
    });

    const rowsOf = code => page.evaluate(c => { const el = [...document.querySelectorAll('#dg-wrap .blk')].find(b => b.querySelector('.bh b') && b.querySelector('.bh b').textContent === c); return el ? [...el.querySelectorAll('.rw .db')].map(r => r.innerText.trim()) : []; }, code);
    const hasDb = t => /[−+]\d+,\d/.test(t || '');
    if (want(4)) await step('item 4: potência só nas fibras acesas', async () => {
      d = await api(); const c1 = byCode('CTO-001');
      const trailBefore = await page.evaluate(id => window.MapaApp.state.pw.trail(id).map(s => s.k + ':' + (s.p == null ? '' : s.p.toFixed(2))).join(' '), c1.id);
      await openDiagram(c1.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200); await fit();
      const r1 = await rowsOf('CB-001');
      ck('item 4: CB-001 (DIO-01 porta 6, F6 acesa) — dBm só na F6; F1 mostra "—"', hasDb(r1[5]) && r1[0] === '—' && r1.filter(hasDb).length === 1, r1.join(' | '));
      await shot('d05-fibras-acesas-cto001'); await closeDiagram('ask-drop');
      // cabo novo saindo da porta 3 do DIO-01 (sem fibra a fibra no POP): padrão F3, editável no painel
      const dio = byCode('DIO-01'); const used = new Set(d.links.map(l => l.from_port_id).concat(d.links.map(l => l.to_port_id)));
      const p3 = d.ports.filter(p => p.node_id === dio.id && p.port_role === 'dio').find(p => p.port_num === 3 && !used.has(p.id));
      const Z = (await post('/nos', { node_type: 'cto', name: 'R3 CTO DIO', lat: String(+c1.lat + 0.003), lng: String(+c1.lng - 0.003) })).data.node;
      const pon = d.ports.find(p => p.node_id === byCode('OLT-01').id && p.port_role === 'pon' && !used.has(p.id));
      if (pon) await post('/links', { link_type: 'cordao', from_node_id: byCode('OLT-01').id, from_port_id: pon.id, to_node_id: dio.id, to_port_id: p3.id });
      const KD = (await post('/links', { link_type: 'backbone', from_node_id: dio.id, from_port_id: p3.id, to_node_id: Z.id, fiber_count: '12' })).data.link;
      await reload(); await openDiagram(Z.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200); await fit();
      let rz = await rowsOf(KD.code);
      ck('item 4: cabo novo na porta 3 do DIO: padrão "porta n = fibra n" acende só a F3', hasDb(rz[2]) && rz.filter(hasDb).length === 1, rz.join(' | '));
      await closeDiagram('ask-drop');
      await page.evaluate(id => window.MapaApp.setFocus({ k: 'l', id: id }, true), KD.id); await page.waitForTimeout(400);
      ck('item 4: painel do cabo diz qual fibra leva sinal e por quê', /F3 branco[\s\S]*padrão: porta n do DIO/.test(await page.locator('#panel').innerText()));
      await page.selectOption('#e-fibra_a', '5'); await page.waitForTimeout(1500); d = await api();
      ck('item 4: fibra acesa editável (gravada em attrs_json do cabo)', (d.links.find(l => l.id === KD.id).attrs_json || {}).fibra_a === 5);
      await openDiagram(Z.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200); await fit(); rz = await rowsOf(KD.code);
      ck('item 4: depois de escolher F5, só a F5 mostra dBm', hasDb(rz[4]) && rz.filter(hasDb).length === 1, rz.join(' | ')); await closeDiagram('ask-drop');
      const trailAfter = await page.evaluate(id => window.MapaApp.state.pw.trail(id).map(s => s.k + ':' + (s.p == null ? '' : s.p.toFixed(2))).join(' '), c1.id);
      ck('item 4: trilha "Daqui até a OLT" da CTO-001 igual', trailAfter === trailBefore && /pon:/.test(trailAfter), trailAfter);
    });

    if (want(5)) await step('item 5: layout estável', async () => {
      d = await api(); const c1 = byCode('CTO-001');
      // caixa com três cabos e splitter, sem posição gravada nenhuma
      const mk = async (name, dl) => (await post('/nos', { node_type: 'cto', name: name, lat: String(+c1.lat + 0.005), lng: String(+c1.lng + dl), attrs: '{"capacity":4}' })).data.node;
      const H = await mk('R3 L hub', 0), A1 = await mk('R3 L a', -0.002), B1 = await mk('R3 L b', 0.002), C1 = await mk('R3 L c', 0.004);
      await post('/nos', { node_type: 'splitter', name: 'Splitter 1x4', parent_node_id: H.id, attrs: '{"razao":"1x4"}', ligar_portas: '1' });
      const LA = (await post('/links', { link_type: 'distribuicao', from_node_id: A1.id, to_node_id: H.id, fiber_count: '12' })).data.link;
      const LB = (await post('/links', { link_type: 'distribuicao', from_node_id: H.id, to_node_id: B1.id, fiber_count: '12' })).data.link;
      const LC = (await post('/links', { link_type: 'distribuicao', from_node_id: H.id, to_node_id: C1.id, fiber_count: '6' })).data.link;
      await reload(); await openDiagram(H.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200); await fit();
      let s = await st(); const keys0 = Object.keys(s.layout).sort();
      ck('item 5: ao abrir, todo bloco recebe posição (gravada no layout) e o diagrama continua "sem alterações"', keys0.length >= 5 && !s.dirty, keys0.join(','));
      const pos = async () => JSON.stringify((await blocksPos()).filter(b => b[0] !== moving).sort()); let moving = null;
      const p0 = await pos();
      const sp = s.splitters[0]; const lineD = async (a, b) => page.evaluate(([ka, kb]) => { const D = window.MapDiagram.state(); const key = e => e.t === 'f' ? 'f:' + e.l + ':' + e.f : (e.t === 'sp' ? 'sp:' + e.s + ':' + e.r + ':' + (e.r === 'in' ? 1 : e.n) : 'p:' + e.p);
        const i = D.conns.findIndex(c => (key(c.a) === ka && key(c.b) === kb) || (key(c.a) === kb && key(c.b) === ka)); const el = document.querySelector('#dg-wrap path.hit[data-ln="' + i + '"]'); return el ? el.getAttribute('d') : null; }, [epKey(a), epKey(b)]);
      await wire({ t: 'f', l: LA.id, f: 1 }, { t: 'sp', s: sp.key, r: 'in', n: 1 }); await fit();
      ck('item 5: ligar a entrada do splitter não move nenhum bloco', (await pos()) === p0);
      const d1 = await lineD({ t: 'f', l: LA.id, f: 1 }, { t: 'sp', s: sp.key, r: 'in', n: 1 });
      await wire({ t: 'f', l: LA.id, f: 2 }, { t: 'f', l: LB.id, f: 2 }); await fit();
      ck('item 5: nova ligação não move blocos nem muda o traçado da que já existia', (await pos()) === p0 && (await lineD({ t: 'f', l: LA.id, f: 1 }, { t: 'sp', s: sp.key, r: 'in', n: 1 })) === d1);
      const d2 = await lineD({ t: 'f', l: LA.id, f: 2 }, { t: 'f', l: LB.id, f: 2 });
      await page.click('#dg-wrap [data-dg="tool-spl"]'); const e0 = await page.evaluate(() => { const r = document.querySelector('#dg-wrap .cv').getBoundingClientRect(); return [r.x + 160, r.bottom - 120]; });
      await page.mouse.click(e0[0], e0[1]); await page.waitForTimeout(250);
      s = await st(); const nw = s.splitters.find(x => !x.id);
      const pAfter = JSON.stringify((await blocksPos()).filter(b => b[0] !== nw.key).sort());
      ck('item 5: inserir splitter não move os outros blocos (o novo vai para um espaço livre)', pAfter === p0 && !!s.layout[nw.key]);
      ck('item 5: traçados existentes mantidos depois de inserir o splitter', (await lineD({ t: 'f', l: LA.id, f: 1 }, { t: 'sp', s: sp.key, r: 'in', n: 1 })) === d1 && (await lineD({ t: 'f', l: LA.id, f: 2 }, { t: 'f', l: LB.id, f: 2 })) === d2);
      // arrastar o bloco do LC: só ele se move; ligação que não toca nele mantém o traçado
      const before = await blocksPos(); const hb = await page.evaluate(k => { const r = document.querySelector('#dg-wrap [data-blk="' + k + '"] .bh').getBoundingClientRect(); return [r.x + 30, r.y + 12]; }, 'c:' + LC.id);
      await page.mouse.move(hb[0], hb[1]); await page.mouse.down(); await page.mouse.move(hb[0], hb[1] + 60, { steps: 5 }); await page.mouse.move(hb[0], hb[1] + 140, { steps: 5 }); await page.mouse.up(); await page.waitForTimeout(250);
      const after = await blocksPos(); const movedK = after.filter(b => { const o = before.find(x => x[0] === b[0]); return !o || o[1] !== b[1] || o[2] !== b[2]; }).map(b => b[0]);
      ck('item 5: arrastar um bloco move só ele', movedK.length === 1 && movedK[0] === 'c:' + LC.id, movedK.join(','));
      ck('item 5: ligação que não toca no bloco arrastado mantém o traçado', (await lineD({ t: 'f', l: LA.id, f: 2 }, { t: 'f', l: LB.id, f: 2 })) === d2);
      await page.click('#dg-wrap [data-dg="del-conn"]').catch(() => {}); await page.waitForTimeout(100);
      await shot('d06-layout-estavel'); await saveDiagram(); await closeDiagram('ask-save');
      await openDiagram(H.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200);
      const re = await blocksPos(); ck('item 5: reaberto, os blocos estão onde ficaram', JSON.stringify(re.filter(b => after.some(x => x[0] === b[0])).sort()) === JSON.stringify(after.filter(b => re.some(x => x[0] === b[0])).sort()) && re.length === after.length && JSON.stringify(re.find(b => !after.some(x => x[0] === b[0])).slice(1)) === JSON.stringify(after.find(b => b[0] === 's:new1').slice(1)) && !(await st()).dirty, JSON.stringify(re) + ' × ' + JSON.stringify(after) + ' dirty=' + (await st()).dirty);
      await page.click('#dg-wrap [data-dg="reorg"]'); await page.waitForTimeout(300); await fit(); s = await st();
      ck('item 5: "Reorganizar" refaz a disposição (e marca alteração)', s.dirty);
      await closeDiagram('ask-drop');
    });

    if (want(6)) await step('item 6: tubos', async () => {
      const c1 = byCode('CTO-001'); const mk = async (name, dl) => (await post('/nos', { node_type: 'ceo', name: name, lat: String(+c1.lat - 0.006), lng: String(+c1.lng + dl) })).data.node;
      const A6 = await mk('R3 T A', 0), Q6 = await mk('R3 T Q', 0.002), R6 = await mk('R3 T R', 0.004);
      const KA = (await post('/links', { link_type: 'backbone', from_node_id: A6.id, to_node_id: Q6.id, fiber_count: '48' })).data.link;
      const KB = (await post('/links', { link_type: 'backbone', from_node_id: Q6.id, to_node_id: R6.id, fiber_count: '24', attrs: JSON.stringify({ tubo_fibras: 6 }) })).data.link;
      ck('item 6: tamanho do tubo gravado em attrs_json na criação (24FO, 6 por tubo)', ((await api()).links.find(l => l.id === KB.id).attrs_json || {}).tubo_fibras === 6);
      await reload(); await openDiagram(Q6.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200); await fit();
      const heads = k => page.evaluate(k => [...document.querySelectorAll('#dg-wrap [data-blk="' + k + '"] .th')].map(h => { const i = h.querySelector('i'); return { t: i.textContent, bg: i.style.background, click: h.hasAttribute('data-tube') }; }), k);
      const pinsOf = l => page.evaluate(l => [...document.querySelectorAll('#dg-wrap .dgpin')].map(e => JSON.parse(e.dataset.pin)).filter(p => p.t === 'f' && p.l === l).map(p => p.f), l);
      let hA = await heads('c:' + KA.id), hB = await heads('c:' + KB.id);
      ck('item 6: 48FO em 4 tubos (T1..T4) e 24FO/6 em 4 tubos', hA.map(h => h.t).join() === 'T1,T2,T3,T4' && hB.length === 4, hA.map(h => h.t).join() + ' / ' + hB.map(h => h.t).join());
      ck('item 6: cabeçalho na cor ABNT do tubo (T1 verde, T2 amarelo)', /22, 163, 74|#16a34a/.test(hA[0].bg) && /250, 204, 21|#facc15/.test(hA[1].bg), hA[0].bg + ' / ' + hA[1].bg);
      ck('item 6: tubos sem ligação começam recolhidos (nenhum pino de fibra)', (await pinsOf(KA.id)).length === 0 && (await pinsOf(KB.id)).length === 0);
      const hBefore = await page.evaluate(k => window.MapDiagram.state().B.find(b => b.key === k).h, 'c:' + KA.id);
      await page.click('#dg-wrap [data-tube="' + KA.id + ':2"]'); await page.waitForTimeout(200);
      await page.click('#dg-wrap [data-tube="' + KB.id + ':2"]'); await page.waitForTimeout(200);
      const pA = await pinsOf(KA.id), pB = await pinsOf(KB.id);
      ck('item 6: clique no cabeçalho abre o tubo (T2 do 48FO = F13..F24; T2 do 24FO/6 = F7..F12)', pA.join() === '13,14,15,16,17,18,19,20,21,22,23,24' && pB.join() === '7,8,9,10,11,12', pA.join() + ' / ' + pB.join());
      ck('item 6: abrir não marca o diagrama como alterado', !(await st()).dirty);
      const rowsA = await page.evaluate(k => [...document.querySelectorAll('#dg-wrap [data-blk="' + k + '"] .rw .nm b')].map(b => b.textContent), 'c:' + KA.id);
      ck('item 6: fibras rotuladas "T2·F3" com a cor da fibra dentro do tubo', rowsA[0] === 'T2·F1 verde' && rowsA[2] === 'T2·F3 branco', rowsA.slice(0, 3).join(' | '));
      await wire({ t: 'f', l: KA.id, f: 15 }, { t: 'f', l: KB.id, f: 9 }); await fit();
      const s6 = await st();
      ck('item 6: numeração interna sequencial (ligação gravada F15 ↔ F9)', hasConn(s6, { t: 'f', l: KA.id, f: 15 }, { t: 'f', l: KB.id, f: 9 }));
      const tipA = await page.evaluate(l => { const e = [...document.querySelectorAll('#dg-wrap .dgpin')].find(e => { const p = JSON.parse(e.dataset.pin); return p.t === 'f' && p.l === l && p.f === 15; }); return e ? e.title + ' | ' + e.textContent : ''; }, KA.id);
      ck('item 6: tooltip do pino usa a notação do tubo', /T2·F3 branco \(F15\).*ligado em .*T2·F3 branco \(F9\)/.test(tipA) && /\| 3$/.test(tipA), tipA);
      hA = await heads('c:' + KA.id);
      ck('item 6: tubo com ligação fica aberto e não recolhe no clique', !hA[1].click && hA[0].click);
      await page.click('#dg-wrap [data-tube="' + KA.id + ':2"]').catch(() => {}); await page.click('#dg-wrap [data-tube="' + KA.id + ':1"]'); await page.waitForTimeout(150);
      const pA2 = await pinsOf(KA.id); ck('item 6: abrir T1 mostra F1..F12 e T2 continua aberto', pA2.length === 24, String(pA2.length));
      await page.click('#dg-wrap [data-tube="' + KA.id + ':1"]'); await page.waitForTimeout(150);
      const hAfter = await page.evaluate(k => window.MapDiagram.state().B.find(b => b.key === k).h, 'c:' + KA.id);
      ck('item 6: recolher T1 de novo devolve a altura (só T2 aberto)', hAfter === hBefore + 12 * 28, hBefore + ' → ' + hAfter);
      await shot('d06-tubos');
      await page.click('#dg-wrap [data-dg="tab-plan"]'); await page.waitForTimeout(200);
      const plan = await page.locator('#dg-wrap .plan').innerText();
      ck('item 6: planilha de fusão usa a mesma notação', /T2·F3 branco \(F15\)/.test(plan) && /T2·F3 branco \(F9\)/.test(plan), plan.split('\n').filter(x => /T2/.test(x)).join(' / '));
      await page.click('#dg-wrap [data-dg="tab-editor"]'); await page.waitForTimeout(150);
      await saveDiagram(); await closeDiagram('ask-drop');
      // painel do cabo: campo "Fibras por tubo" e grade de fibras por tubo
      await page.evaluate(id => window.MapaApp.setFocus({ k: 'l', id: id }, true), KA.id); await page.waitForTimeout(400);
      ck('item 6: painel do 48FO tem "Fibras por tubo" = 12 (padrão)', await page.inputValue('#e-tb') === '12');
      const tubesPanel = await page.locator('#panel .tube i').allInnerTexts();
      ck('item 6: painel mostra os 4 tubos', tubesPanel.join() === 'T1,T2,T3,T4', tubesPanel.join());
      await page.selectOption('#e-tb', '6'); await page.waitForTimeout(1500); d = await api();
      ck('item 6: trocar para 6 grava tubo_fibras=6 no attrs_json', (d.links.find(l => l.id === KA.id).attrs_json || {}).tubo_fibras === 6);
      ck('item 6: o painel passa a ter 8 tubos', (await page.locator('#panel .tube i').count()) === 8);
      await page.selectOption('#e-tb', '12'); await page.waitForTimeout(1500); d = await api();
      ck('item 6: voltar para 12 remove a chave (padrão)', (d.links.find(l => l.id === KA.id).attrs_json || {}).tubo_fibras === undefined);
      const c12 = linkByCode('CB-001'); await page.evaluate(id => window.MapaApp.setFocus({ k: 'l', id: id }, true), c12.id); await page.waitForTimeout(400);
      ck('item 6: cabo de 12FO sem campo "Fibras por tubo"', (await page.locator('#e-tb').count()) === 0);
    });
    if (want(8)) await step('item 8: traçado por duplo clique', async () => {
      d = await api(); const pop = byCode('POP-001'); const dio = byCode('DIO-01');
      const usedP = new Set(d.links.flatMap(l => [l.from_port_id, l.to_port_id]).filter(x => x));
      const dp = d.ports.filter(p => p.node_id === dio.id && p.port_role === 'dio' && !usedP.has(p.id)).sort((a, b) => a.port_num - b.port_num)[0];
      const X8 = (await post('/nos', { node_type: 'cto', name: 'R3 traço X', lat: String(+pop.lat + 0.0006), lng: String(+pop.lng + 0.0022) })).data.node;
      const Y8 = (await post('/nos', { node_type: 'cto', name: 'R3 traço Y', lat: String(+pop.lat - 0.0009), lng: String(+pop.lng + 0.0024) })).data.node;
      const K8 = (await post('/links', { link_type: 'distribuicao', from_node_id: dio.id, from_port_id: dp.id, to_node_id: X8.id, fiber_count: '12' })).data.link;
      await reload(); d = await api(); await page.keyboard.press('Escape'); await page.evaluate(() => window.MapaApp.setFocus(null));
      await centerOn([(+pop.lat + +X8.lat + +Y8.lat) / 3, (+pop.lng + +X8.lng) / 2], 17.6);
      const edit = () => page.evaluate(() => { const e = window.MapaApp.state.edit; return e ? JSON.parse(JSON.stringify(e)) : null; });
      const toastTxt = () => page.locator('#toast').innerText();
      const mid = await cableMid(K8.id); let p = await toScr(mid);
      await page.mouse.dblclick(vp.x + p[0], vp.y + p[1]); await page.waitForTimeout(300);
      let e8 = await edit(); ck('item 8: duplo clique no cabo entra em edição do traçado', !!e8 && e8.kind === 'trace' && e8.id === K8.id);
      // duplo clique na linha cria ponto já arrastável (fora do "+" do meio)
      const ll = await page.evaluate(id => { const S = window.MapaApp.state; const l = S.data.links.find(x => x.id === id); const ln = S.pw.line(l); const a = ln[0], b = ln[ln.length - 1]; return [a[0] + (b[0] - a[0]) * 0.25, a[1] + (b[1] - a[1]) * 0.25]; }, K8.id);
      p = await toScr(ll); await page.mouse.dblclick(vp.x + p[0], vp.y + p[1]); await page.waitForTimeout(250);
      e8 = await edit(); const hv = await page.locator('#handles [data-h="vtx"]').count();
      ck('item 8: duplo clique na linha em edição cria um ponto com alça', e8 && e8.pts.length === 1 && hv === 1, (e8 ? e8.pts.length : '-') + ' pontos, ' + hv + ' alça(s)');
      const hb = await page.locator('#handles [data-h="vtx"]').boundingBox();
      await page.mouse.move(hb.x + 6, hb.y + 6); await page.mouse.down(); await page.mouse.move(hb.x + 6, hb.y + 66, { steps: 5 }); await page.mouse.up(); await page.waitForTimeout(200);
      const e8b = await edit(); ck('item 8: o ponto novo arrasta', e8b && Math.abs(e8b.pts[0][0] - e8.pts[0][0]) > 1e-5, JSON.stringify([e8.pts[0], e8b.pts[0]]));
      // segundo ponto e remoção com botão direito
      p = await toScr(ll); const ll2 = await page.evaluate(id => { const S = window.MapaApp.state; const e = S.edit; const l = S.data.links.find(x => x.id === id); const ln = [S.pw.line(l)[0]].concat(e.pts, [S.pw.line(l).slice(-1)[0]]); const a = ln[ln.length - 2], b = ln[ln.length - 1]; return [(a[0] + b[0]) / 2 + (b[0] - a[0]) * 0.2, (a[1] + b[1]) / 2 + (b[1] - a[1]) * 0.2]; }, K8.id);
      p = await toScr(ll2); await page.mouse.dblclick(vp.x + p[0], vp.y + p[1]); await page.waitForTimeout(250);
      ck('item 8: segundo duplo clique cria outro ponto', (await edit()).pts.length === 2);
      const h2 = await page.locator('#handles [data-h="vtx"]').nth(1).boundingBox();
      await page.mouse.click(h2.x + 6, h2.y + 6, { button: 'right' }); await page.waitForTimeout(200);
      ck('item 8: botão direito no ponto remove', (await edit()).pts.length === 1);
      ck('item 8: o "+" do meio continua', (await page.locator('#handles [data-h="mid"]').count()) === 2);
      // ponta A (no DIO do POP): solta no vazio volta; solta sobre o mesmo POP mantém a porta
      const dragEnd = async (side, to) => { const h = await page.locator('#handles [data-h="end"][data-side="' + side + '"]').boundingBox(); await page.mouse.move(h.x + 9, h.y + 9); await page.mouse.down(); await page.mouse.move((h.x + 9 + to[0]) / 2, (h.y + 9 + to[1]) / 2, { steps: 4 }); await page.mouse.move(to[0], to[1], { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(250); };
      const ep = await toScr([+pop.lat - 0.0010, +pop.lng - 0.0012]); await dragEnd('from', [vp.x + ep[0], vp.y + ep[1]]);
      e8 = await edit(); ck('item 8: ponta solta no vazio volta ao lugar (nada muda)', !(e8.endTarget || {}).from && !(e8.ends || {}).from && /só troca de caixa\/site/.test(await toastTxt()), await toastTxt());
      const pp = await toScr([+pop.lat, +pop.lng]); await dragEnd('from', [vp.x + pp[0] + 3, vp.y + pp[1] + 2]);
      e8 = await edit(); ck('item 8: ponta solta sobre o mesmo site mantém a porta', !(e8.endTarget || {}).from && /porta mantida/.test(await toastTxt()), await toastTxt());
      // ponta B: de X para Y (caixa diferente) pede a porta ao concluir
      const py = await toScr([+Y8.lat, +Y8.lng]); await dragEnd('to', [vp.x + py[0] + 2, vp.y + py[1] + 2]);
      e8 = await edit(); ck('item 8: ponta B sobre outra caixa marca a troca', (e8.endTarget || {}).to && e8.endTarget.to.node === Y8.id, await toastTxt());
      await page.keyboard.press('Enter'); await page.waitForTimeout(1800); d = await api(); const k8 = d.links.find(l => l.id === K8.id);
      ck('item 8: Enter grava: ponta A no mesmo DIO e porta, ponta B em Y, 1 ponto no traçado', k8.from_node_id === dio.id && k8.from_port_id === dp.id && k8.to_node_id === Y8.id && ((k8.path_json || {}).pontos || []).length === 1, JSON.stringify([k8.from_node_id, k8.from_port_id, k8.to_node_id, (k8.path_json || {}).pontos]));
      const fm = await page.locator('[data-form="ports"]').count(); const fsub = fm ? await page.locator('[data-form="ports"] .fsub').innerText() : '';
      ck('item 8: caixa diferente sem splitter (sem porta a escolher): não pergunta a porta (rodada 4)', fm === 0, fsub);
      await page.click('[data-act="form-cancel"]').catch(() => {});
      // Esc cancela sem gravar
      p = await toScr(await cableMid(K8.id)); await page.mouse.dblclick(vp.x + p[0], vp.y + p[1]); await page.waitForTimeout(300);
      const hb2 = await page.locator('#handles [data-h="vtx"]').first().boundingBox(); await page.mouse.click(hb2.x + 6, hb2.y + 6, { button: 'right' }); await page.waitForTimeout(150);
      await page.keyboard.press('Escape'); await page.waitForTimeout(900); d = await api();
      ck('item 8: Esc sai da edição sem gravar', !(await edit()) && ((d.links.find(l => l.id === K8.id).path_json || {}).pontos || []).length === 1);
      await shot('m08-tracado');
    });
    if (want(9)) await step('item 9: ponta solta vira caixa', async () => {
      d = await api(); const c1 = byCode('CTO-001'); const base = [+c1.lat + 0.004, +c1.lng - 0.004];
      const P9 = (await post('/nos', { node_type: 'cto', name: 'R3 solta P', lat: String(base[0]), lng: String(base[1]) })).data.node;
      const Q9 = (await post('/nos', { node_type: 'cto', name: 'R3 solta Q', lat: String(base[0] - 0.0012), lng: String(base[1] + 0.0016) })).data.node;
      const La = (await post('/links', { link_type: 'distribuicao', from_node_id: P9.id, fiber_count: '12', to_lat: String(base[0] + 0.0010), to_lng: String(base[1] + 0.0018) })).data.link;
      const Lb = (await post('/links', { link_type: 'distribuicao', from_node_id: P9.id, fiber_count: '12', to_lat: String(base[0] - 0.0004), to_lng: String(base[1] + 0.0022) })).data.link;
      ck('item 9: cabos de teste com ponta B solta', !!La && !!Lb && La.to_node_id == null && Lb.to_node_id == null);
      await reload(); await page.keyboard.press('Escape'); await page.evaluate(() => window.MapaApp.setFocus(null)); await centerOn([base[0] - 0.0001, base[1] + 0.0012], 17.6);
      const cabos = x => x.links.filter(l => l.link_type !== 'cordao').length; const nLinks = cabos(await api());
      // ferramenta CTO, clique a ~6 px da ponta solta
      let q = await toScr([base[0] + 0.0010, base[1] + 0.0018]); await page.keyboard.press('c'); await page.waitForTimeout(100);
      await page.mouse.click(vp.x + q[0] + 5, vp.y + q[1] + 3); await page.waitForSelector('[data-form="box"]');
      const sub = await page.locator('[data-form="box"] .fsub').innerText();
      ck('item 9: CTO perto da ponta solta abre o formulário da caixa na ponta (sem sangria)', /Na ponta solta do/.test(sub) && (await page.locator('#sang').count()) === 0, sub);
      await page.fill('#name', 'R3 caixa na ponta'); await page.click('[data-act="form-save"]'); await page.waitForTimeout(2200); await page.keyboard.press('Escape');
      d = await api(); const nb = d.nodes.find(n => n.name === 'R3 caixa na ponta'); const la = d.links.find(l => l.id === La.id);
      ck('item 9: caixa criada no lugar da ponta e a ponta encaixada nela', !!nb && la.to_node_id === nb.id && Math.abs(+nb.lat - (base[0] + 0.0010)) < 1e-6 && Math.abs(+nb.lng - (base[1] + 0.0018)) < 1e-6, nb ? [nb.lat, nb.lng, la.to_node_id].join(' ') : 'sem caixa');
      ck('item 9: não dividiu nenhum cabo (mesmo número de cabos, fora cordões)', cabos(d) === nLinks, nLinks + ' → ' + cabos(d));
      // arrastar o "?" até uma caixa existente encaixa e pede a porta
      await page.keyboard.press('Escape'); await page.evaluate(() => window.MapaApp.setFocus(null)); await page.waitForTimeout(300);
      q = await toScr([base[0] - 0.0004, base[1] + 0.0022]); const tq = await toScr([+Q9.lat, +Q9.lng]);
      await page.mouse.move(vp.x + q[0], vp.y + q[1]); await page.mouse.down(); await page.mouse.move(vp.x + (q[0] + tq[0]) / 2, vp.y + (q[1] + tq[1]) / 2, { steps: 5 }); await page.mouse.move(vp.x + tq[0] + 2, vp.y + tq[1] + 2, { steps: 5 }); await page.mouse.up(); await page.waitForTimeout(1800);
      d = await api(); const lb = d.links.find(l => l.id === Lb.id);
      ck('item 9: arrastar o "?" até a caixa existente encaixa a ponta', lb.to_node_id === Q9.id, String(lb.to_node_id));
      const fs = (await page.locator('[data-form="ports"]').count()) ? await page.locator('[data-form="ports"] .fsub').innerText() : '';
      ck('item 9: caixa sem splitter (sem porta a escolher): não pergunta a porta (rodada 4)', fs === '', fs);
      await page.click('[data-act="form-cancel"]').catch(() => {});
      // um terceiro cabo solto: arrastar o "?" para o vazio só move a ponta
      const Lc = (await post('/links', { link_type: 'distribuicao', from_node_id: P9.id, fiber_count: '12', to_lat: String(base[0] + 0.0004), to_lng: String(base[1] - 0.0016) })).data.link; await reload();
      q = await toScr([base[0] + 0.0004, base[1] - 0.0016]);
      await page.mouse.move(vp.x + q[0], vp.y + q[1]); await page.mouse.down(); await page.mouse.move(vp.x + q[0] - 20, vp.y + q[1] + 10, { steps: 4 }); await page.mouse.move(vp.x + q[0] - 40, vp.y + q[1] + 30, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(1500);
      d = await api(); const lc = d.links.find(l => l.id === Lc.id);
      ck('item 9: "?" solto no vazio continua solto, em outro lugar', lc.to_node_id == null && Math.abs(+lc.to_lat - (base[0] + 0.0004)) > 1e-5, [lc.to_lat, lc.to_lng].join(' '));
      await shot('m09-ponta-solta');
    });
    if (want(10)) await step('item 10: desfazer e refazer no mapa', async () => {
      await page.keyboard.press('Escape'); await page.evaluate(() => window.MapaApp.setFocus(null));
      const c1 = byCode('CTO-001'); const o = [+c1.lat + 0.0035, +c1.lng + 0.0035];
      const X = (await post('/nos', { node_type: 'cto', name: 'R3 desfazer', lat: String(o[0]), lng: String(o[1]) })).data.node;
      await post('/nos/editar', { id: X.id, revision: X.revision, lat: String(o[0] + 0.0005), lng: String(o[1]) }); await reload();
      const lat = async () => +(await api()).nodes.find(n => n.id === X.id).lat;
      const box = () => page.evaluate(() => { const u = document.getElementById('fl-undo'), r = document.getElementById('fl-redo'), b = document.getElementById('urbox'); return { vis: !b.hidden, ud: u.disabled, ut: u.title, rd: r.disabled, rt: r.title }; });
      let b = await box();
      ck('item 10: botões flutuantes no mapa, Desfazer com o que será desfeito', b.vis && !b.ud && b.ut === 'Desfazer: mover ' + X.code + ' (Ctrl+Z)' && b.rd, JSON.stringify(b));
      const bb = await page.locator('#urbox').boundingBox();
      ck('item 10: canto inferior esquerdo do mapa', bb && bb.x - vp.x < 40 && vp.y + vp.height - (bb.y + bb.height) < 80, JSON.stringify(bb));
      await page.focus('#vp'); await page.keyboard.press('Control+z'); await page.waitForTimeout(1500);
      ck('item 10: Ctrl+Z desfaz a mudança de posição', Math.abs(await lat() - o[0]) < 1e-6);
      b = await box(); ck('item 10: Refazer habilitado com o rótulo do que volta', !b.rd && b.rt === 'Refazer: mover ' + X.code + ' (Ctrl+Y)', b.rt);
      await page.click('#fl-redo'); await page.waitForTimeout(1500);
      ck('item 10: botão Refazer reaplica', Math.abs(await lat() - (o[0] + 0.0005)) < 1e-6);
      await page.focus('#vp'); await page.keyboard.press('Control+Shift+Z'); await page.waitForTimeout(1200);
      ck('item 10: Ctrl+Shift+Z sem nada para refazer avisa e não muda nada', /Nada para refazer/.test(await page.locator('#toast').innerText()) && Math.abs(await lat() - (o[0] + 0.0005)) < 1e-6, await page.locator('#toast').innerText());
      await page.keyboard.press('Control+z'); await page.waitForTimeout(1500); await page.keyboard.press('Control+y'); await page.waitForTimeout(1500);
      ck('item 10: Ctrl+Z e depois Ctrl+Y voltam ao estado refeito', Math.abs(await lat() - (o[0] + 0.0005)) < 1e-6);
      await page.click('#fl-undo'); await page.waitForTimeout(1500); await post('/nos/editar', { id: X.id, revision: (await api()).nodes.find(n => n.id === X.id).revision, name: 'R3 desfazer novo' }); await reload();
      b = await box(); ck('item 10: alteração nova limpa o Refazer', b.rd, b.rt);
      await shot('m10-desfazer-refazer');
    });
    if (want(11)) await step('item 11: distância no cabo', async () => {
      await page.keyboard.press('Escape'); await page.evaluate(() => window.MapaApp.setFocus(null)); d = await api();
      const cb = linkByCode('CB-001'); const num = t => { const m = /([\d.,]+) (km|m)\b/.exec(t); if (!m) return NaN; const v = +m[1].replace(',', '.'); return m[2] === 'km' ? v * 1000 : v; };
      const grab = (txt, re) => { const ln = txt.split('\n').find(x => re.test(x)) || ''; const p = ln.split('·'); return { line: ln, tr: num(p.find(x => /traçado/.test(x)) || ''), cb: num(p.find(x => /cabo /.test(x)) || '') }; };
      // reserva de 40 m a 20 % do traçado (a partir da ponta A)
      await post('/reservas', { link_id: String(cb.id), meters: '40', t: '0.2', label: 'R3 dist' }); await reload();
      const info = await page.evaluate(id => { const S = window.MapaApp.state; const l = S.data.links.find(x => x.id === id); const lp = S.pw.linkPower(id); const up = S.pw.upstream(id); return { li: S.pw.lengthInfo(l), dir: lp.dir, up: up ? { tr: up.trace, cb: up.cable, src: up.pon.node.code + ' ' + up.pon.port.label } : null, A: S.pw.line(l)[0], B: S.pw.line(l).slice(-1)[0] }; }, cb.id);
      ck('item 11: CB-001 tem sentido e caminho até a PON', !!info.dir && !!info.up, JSON.stringify(info.up));
      const at = f => [info.A[0] + (info.B[0] - info.A[0]) * f, info.A[1] + (info.B[1] - info.A[1]) * f];
      await centerOn(at(0.5), 16.2); let p = await toScr(at(0.5));
      await page.mouse.move(vp.x + p[0] - 3, vp.y + p[1] + 1); await page.mouse.move(vp.x + p[0], vp.y + p[1], { steps: 3 }); await page.waitForTimeout(150);
      // rodada 4, item 7: o balão do cursor mostra um valor só (cabo desde a OLT); o detalhe vai no cartão/Copiar
      const tip1 = await page.locator('#dtip').isVisible() ? await page.locator('#dtip').innerText() : '';
      await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
      await page.mouse.click(vp.x + p[0], vp.y + p[1]); await page.waitForTimeout(400);
      await page.click('#dpin [data-act="dist-copy"]'); await page.waitForTimeout(300);
      const tip = await page.evaluate(() => navigator.clipboard.readText()).catch(e => 'erro ' + e.message);
      ck('item 11: o detalhe (Copiar) traz as três distâncias e o aviso do OTDR', /Da .* até aqui/.test(tip) && /Daqui até/.test(tip) && /comparável ao OTDR/.test(tip), tip.replace(/\n/g, ' | '));
      const olt = grab(tip, /^Da .* até aqui/), prev = grab(tip, /^De /), next = grab(tip, /^Daqui/);
      ck('item 11 (rodada 4): balão do cursor = um valor "… da OLT" igual ao cabo desde a OLT', /^[\d,]+ (km|m) da OLT$/.test(tip1.trim()) && Math.abs(num(tip1) - olt.cb) <= 6, tip1 + ' / ' + Math.round(olt.cb));
      await page.keyboard.press('Escape'); await page.waitForTimeout(200);
      const srcA = info.dir === 'to'; // sinal vai de A para B
      const slack = 1 + info.li.slack / 100;
      const tol = (x, y, t) => Math.abs(x - y) <= (t || 2);
      ck('item 11: traçado antes + depois = traçado do cabo; cabo antes + depois = comprimento do cabo', tol(prev.tr + next.tr, info.li.trace, 2) && tol(prev.cb + next.cb, info.li.total, 3), [prev.tr, next.tr, info.li.trace, prev.cb, next.cb, info.li.total].map(Math.round).join(' '));
      const rs = await page.evaluate(id => (window.MapaApp.state.ix.resOf.get(id) || []).map(r => [r.t == null ? null : +r.t, +r.meters]), cb.id);
      const tp = srcA ? prev.tr / info.li.trace : 1 - prev.tr / info.li.trace; const resB = rs.reduce((a, r) => r[0] != null && (srcA ? r[0] <= tp : r[0] >= tp) ? a + r[1] : a, 0);
      ck('item 11: comprimento de cabo antes do ponto = traçado × (1 + folga) + reservas antes do ponto', tol(prev.cb, prev.tr * slack + resB, 3) && resB >= 40, prev.line + ' · reservas antes ' + resB + ' m de ' + JSON.stringify(rs));
      ck('item 11: da OLT/PON = caminho anterior + trecho até o ponto (traçado e cabo)', new RegExp(info.up.src).test(olt.line) && tol(olt.tr, info.up.tr + prev.tr, 3) && tol(olt.cb, info.up.cb + prev.cb, 4), olt.line + ' / up ' + Math.round(info.up.tr) + ' ' + Math.round(info.up.cb));
      // clique fixa o ponto, com Copiar
      await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
      await page.mouse.click(vp.x + p[0], vp.y + p[1]); await page.waitForTimeout(400);
      const pin = await page.locator('#dpin').isVisible(); const pinTxt = pin ? await page.locator('#dpin').innerText() : '';
      ck('item 11: clique fixa o ponto com botão Copiar', pin && /Copiar/.test(pinTxt) && /da origem/.test(pinTxt));
      await centerOn(at(0.45), 16.4); const pin2 = await page.locator('#dpin').boundingBox(); const pp = await toScr(await page.evaluate(() => window.MapaApp.state.dpin.ll));
      ck('item 11: o ponto fixo acompanha o mapa', pin2 && Math.abs(pin2.x + pin2.width / 2 - (vp.x + pp[0])) < 4, JSON.stringify([pin2 && pin2.x + pin2.width / 2, vp.x + pp[0]]));
      await page.click('#dpin [data-act="dist-copy"]'); await page.waitForTimeout(300);
      const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(e => 'erro ' + e.message);
      ck('item 11: Copiar põe as distâncias e o ponto na área de transferência', /Daqui até/.test(clip) && /Ponto: -?\d+\.\d{6}, -?\d+\.\d{6}/.test(clip), clip.split('\n').slice(-1)[0]);
      await shot('m11-distancia-fixa');
      await page.keyboard.press('Escape'); await page.waitForTimeout(200);
      ck('item 11: Esc solta o ponto fixo', !(await page.locator('#dpin').isVisible()));
      // cabo sem sentido determinado: origem na ponta A, com aviso
      const c1 = byCode('CTO-001'); const U1 = (await post('/nos', { node_type: 'ceo', name: 'R3 dist U1', lat: String(+c1.lat + 0.006), lng: String(+c1.lng - 0.002) })).data.node;
      const U2 = (await post('/nos', { node_type: 'ceo', name: 'R3 dist U2', lat: String(+c1.lat + 0.006), lng: String(+c1.lng + 0.001) })).data.node;
      const KU = (await post('/links', { link_type: 'distribuicao', from_node_id: U1.id, to_node_id: U2.id, fiber_count: '12' })).data.link; await reload();
      const mu = [+U1.lat, (+U1.lng * 3 + +U2.lng) / 4]; await centerOn(mu, 16.5); p = await toScr(mu);
      await page.mouse.move(vp.x + p[0] - 3, vp.y + p[1]); await page.mouse.move(vp.x + p[0], vp.y + p[1], { steps: 3 }); await page.waitForTimeout(150);
      const tu = await page.locator('#dtip').innerText().catch(() => '');
      const liU = await page.evaluate(id => window.MapaApp.state.pw.lengthInfo(window.MapaApp.state.data.links.find(x => x.id === id)), KU.id);
      ck('item 11: sem sentido: balão mede da ponta A (¼ do cabo)', /de CEO-\S+ \(ponta A\)$/.test(tu.trim()) && tol(num(tu), liU.trace / 4 * (1 + liU.slack / 100), 6), tu);
      await page.mouse.click(vp.x + p[0], vp.y + p[1]); await page.waitForTimeout(400);
      const cu = await page.locator('#dpin').innerText().catch(() => '');
      ck('item 11: sem sentido: cartão com aviso de uma linha e origem na ponta A', /Sentido do sinal não determinado: origem = ponta A \(CEO/.test(cu), cu.replace(/\n/g, ' | '));
      await page.keyboard.press('Escape'); await page.waitForTimeout(200);
      await page.mouse.move(vp.x + 5, vp.y + 5);
    });
    if (want(12)) await step('item 12: balanço de perdas', async () => {
      await page.keyboard.press('Escape'); await reload(); d = await api();
      const parseN = t => +String(t).replace('−', '-').replace(',', '.');
      for (const cc of ['CTO-001', 'CTO-002']) {
        const n = byCode(cc); await page.evaluate(id => window.MapaApp.setFocus({ k: 'n', id: id }, true), n.id); await page.waitForTimeout(400);
        const bl = await page.locator('#panel .budget .bl').first().innerText().catch(() => '');
        const prev = await page.evaluate(id => window.MapaApp.state.pw.nodePower(id).p, n.id);
        const m = /Sai ([+−-][\d,]+) \((.+?)\) → distância ([−+][\d,]+) \(([\d,]+) km × ([\d,]+)\) → emendas\/conectores ([−+][\d,]+) → splitters ([−+][\d,]+) → previsto ([−+][\d,]+) dBm/.exec(bl);
        ck('item 12: ' + cc + ': linha simples do balanço no painel da caixa', !!m, bl);
        if (!m) continue;
        const sum = parseN(m[1]) + parseN(m[3]) + parseN(m[6]) + parseN(m[7]);
        ck('item 12: ' + cc + ': as parcelas somam o previsto e o previsto bate com o power.js', Math.abs(sum - parseN(m[8])) < 0.03 && Math.abs(parseN(m[8]) - prev) < 0.006, `soma ${sum.toFixed(2)} · linha ${m[8]} · power.js ${prev.toFixed(3)}`);
        ck('item 12: ' + cc + ': distância = km × atenuação', Math.abs(parseN(m[4]) * parseN(m[5]) + parseN(m[3])) < 0.02, m[3] + ' = ' + m[4] + ' × ' + m[5]);
        await page.click('#panel .budget summary'); await page.waitForTimeout(150);
        const li = await page.locator('#panel .budget ol li').allInnerTexts();
        const trailN = await page.evaluate(id => window.MapaApp.state.pw.trail(id).filter(s => s.k === 'link').length, n.id);
        ck('item 12: ' + cc + ': expandir mostra trecho a trecho (Tx, cada cabo, DIO, splitters)', li.length >= 3 && /Tx/.test(li[0]) && li.filter(x => /fusões/.test(x)).length === trailN, li.join(' | '));
        const lastOut = parseN((/(?:sai|chega) ([−+][\d,]+)/.exec(li[li.length - 1]) || [])[1]);
        ck('item 12: ' + cc + ': o último passo termina no previsto', Math.abs(lastOut - prev) < 0.006, li[li.length - 1]);
        if (cc === 'CTO-002') await shot('m12-balanco-caixa');
      }
      const cb = linkByCode('CB-001'); await page.evaluate(id => window.MapaApp.setFocus({ k: 'l', id: id }, true), cb.id); await page.waitForTimeout(400);
      const bt = await page.locator('#panel .budget .bl').first().innerText().catch(() => '');
      const lp = await page.evaluate(id => { const x = window.MapaApp.state.pw.linkPower(id); return { loss: x.loss, arr: x.arrive.p, leave: x.leave ? x.leave.p : null }; }, cb.id);
      const mm = /Entra ([+−][\d,]+) → distância ([−][\d,]+) \(.+\) → emendas ([−][\d,]+) \(.+\) → chega ([+−][\d,]+) dBm/.exec(bt);
      ck('item 12: painel do cabo mostra só o trecho e bate com a perda do cabo', !!mm && Math.abs(parseN(mm[2]) + parseN(mm[3]) + lp.loss) < 0.02 && Math.abs(parseN(mm[4]) - lp.arr) < 0.006 && Math.abs(parseN(mm[1]) + parseN(mm[2]) + parseN(mm[3]) - parseN(mm[4])) < 0.03, bt);
    });
    if (want(13)) await step('item 13: + Nova área no painel', async () => {
      await page.keyboard.press('Escape'); d = await api(); const n = byCode('CTO-003');
      await page.evaluate(id => window.MapaApp.setFocus({ k: 'n', id: id }, true), n.id); await page.waitForTimeout(400);
      const opts = await page.locator('#e-ar option').allInnerTexts();
      ck('item 13: campo Área tem "+ Nova área" (como "+ Nova rota")', opts[opts.length - 1] === '+ Nova área', opts.slice(-2).join(' | '));
      await page.selectOption('#e-ar', '__new'); await page.waitForSelector('[data-form="newarea"]');
      await page.fill('#name', 'R3 Área do painel'); await page.click('[data-act="form-save"]'); await page.waitForTimeout(2200); d = await api();
      const ar = (d.areas || []).find(a => a.name === 'R3 Área do painel'); const nn = d.nodes.find(x => x.id === n.id);
      ck('item 13: cria a área e já atribui à caixa', !!ar && nn.area_id === ar.id, JSON.stringify([ar && ar.id, nn.area_id]));
      await page.evaluate(id => window.MapaApp.setFocus({ k: 'n', id: id }, true), n.id); await page.waitForTimeout(400);
      ck('item 13: o painel mostra a área nova selecionada', await page.inputValue('#e-ar') === String(ar && ar.id));
      // cancelar não muda a área
      await page.selectOption('#e-ar', '__new'); await page.waitForSelector('[data-form="newarea"]'); await page.click('[data-act="form-cancel"]'); await page.waitForTimeout(800); d = await api();
      ck('item 13: cancelar não cria nem troca a área', d.nodes.find(x => x.id === n.id).area_id === ar.id && (d.areas || []).filter(a => a.name === 'R3 Área do painel').length === 1);
    });
    if (want(14)) await step('item 14: marcadores', async () => {
      await page.keyboard.press('Escape'); await page.evaluate(() => window.MapaApp.setFocus(null)); d = await api();
      const c1 = byCode('CTO-001'), pop = byCode('POP-001');
      const look = id => page.evaluate(id => { const b = document.querySelector('.mk [data-node="' + id + '"]'); if (!b) return null; const cs = getComputedStyle(b); const lb = b.parentElement.querySelector('.code'); const lc = lb ? getComputedStyle(lb) : null;
        return { w: b.offsetWidth, h: b.offsetHeight, rad: cs.borderTopLeftRadius, bc: cs.borderTopColor, bg: cs.backgroundColor, bw: parseFloat(cs.borderTopWidth), svg: !!b.querySelector('svg'), pill: lc ? lc.backgroundColor + ' ' + lc.borderRadius : null }; }, id);
      await centerOn([+c1.lat, +c1.lng], 15); const a15 = await look(c1.id); await centerOn([+c1.lat, +c1.lng], 18.5); const a18 = await look(c1.id);
      ck('item 14: CTO = círculo claro com contorno escuro e ícone', a18 && a18.rad === '999px' && a18.bg === 'rgb(255, 255, 255)' && /rgb\(23, 50, 77\)/.test(a18.bc) && a18.bw >= 2 && a18.svg, JSON.stringify(a18));
      ck('item 14: tamanho estável no zoom (15 → 18,5)', a15 && a18 && a15.w === a18.w && a15.h === a18.h, JSON.stringify([a15 && a15.w, a18 && a18.w]));
      ck('item 14: rótulo do código em pílula clara', a18 && /rgba?\(255, 255, 255/.test(a18.pill) && /px/.test(a18.pill), a18 && a18.pill);
      await centerOn([+pop.lat, +pop.lng], 17); const sp = await look(pop.id);
      ck('item 14: site (POP) com forma própria (quadrado arredondado, maior) e ícone', sp && sp.rad === '9px' && sp.w > a18.w && sp.svg, JSON.stringify(sp));
      const ceo = d.nodes.find(n => n.node_type === 'ceo' && n.parent_node_id == null && n.lat != null);
      if (ceo) { await centerOn([+ceo.lat, +ceo.lng], 17); const ce = await look(ceo.id); ck('item 14: CEO no mesmo estilo (círculo) com ícone próprio', ce && ce.rad === '999px' && ce.svg && (await page.evaluate(id => document.querySelector('.mk [data-node="' + id + '"] svg').innerHTML, ceo.id)) !== (await page.evaluate(id => document.querySelector('.mk [data-node="' + id + '"] svg') ? document.querySelector('.mk [data-node="' + id + '"] svg').innerHTML : '', c1.id)), JSON.stringify(ce)); }
      const lz = d.links.find(l => l.medium === 'fibra' && (l.from_node_id == null || l.to_node_id == null));
      if (lz) { const ll = lz.to_node_id == null ? [+lz.to_lat, +lz.to_lng] : [+lz.from_lat, +lz.from_lng]; await centerOn(ll, 17); const lo = await page.evaluate(() => { const b = document.querySelector('.loose'); if (!b) return null; const cs = getComputedStyle(b); return { rad: cs.borderTopLeftRadius, bg: cs.backgroundColor, st: cs.borderTopStyle, t: b.textContent }; });
        ck('item 14: ponta solta = círculo claro tracejado com "?"', lo && lo.bg === 'rgb(255, 255, 255)' && lo.st === 'dashed' && lo.t === '?', JSON.stringify(lo)); }
      const rs = await page.evaluate(() => { const S = window.MapaApp.state; const r = (S.data.reserves || []).find(x => x.t != null); return r ? r.link_id : null; });
      if (rs) { await page.evaluate(id => window.MapaApp.setFocus({ k: 'l', id: id }, true), rs); await page.waitForTimeout(500); const rv = await page.evaluate(() => { const b = document.querySelector('.res'); if (!b) return null; const cs = getComputedStyle(b); return { rad: cs.borderTopLeftRadius, bg: cs.backgroundColor }; });
        ck('item 14: reserva = círculo âmbar com contorno escuro', rv && rv.rad === '999px' && rv.bg === 'rgb(245, 185, 66)', JSON.stringify(rv)); await page.evaluate(() => window.MapaApp.setFocus(null)); }
    });
    if (want(15)) await step('item 15: rótulo do cabo', async () => {
      await page.keyboard.press('Escape'); await page.evaluate(() => window.MapaApp.setFocus(null)); d = await api();
      // cabo curto de fibra com as duas pontas e rota (o CB-002 pode já ter sido dividido pela sangria do item 1)
      const cb = await page.evaluate(() => { const S = window.MapaApp.state; return S.data.links.filter(l => l.medium === 'fibra' && l.link_type !== 'cordao' && l.from_node_id != null && l.to_node_id != null && l.route_id != null && !l.code.startsWith('R3')).map(l => [l, S.pw.lengthInfo(l).total]).filter(x => x[1] > 150 && x[1] < 700).sort((a, b) => a[1] - b[1]).map(x => x[0])[0]; });
      const R = (d.routes || []).find(r => r.id === cb.route_id);
      const pills = () => page.evaluate(() => [...document.querySelectorAll('#marks .cl')].map(e => { const r = e.getBoundingClientRect(); return { id: +e.dataset.cl, t: e.textContent, bc: getComputedStyle(e).borderTopColor, on: e.classList.contains('on'), ed: e.classList.contains('ed'), r: [r.left, r.top, r.right, r.bottom] }; }));
      const hex2rgb = h => { const n = parseInt(h.slice(1), 16); return 'rgb(' + (n >> 16) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ')'; };
      const mid = await page.evaluate(id => { const S = window.MapaApp.state; const l = S.data.links.find(x => x.id === id); const ln = S.pw.line(l); return ln[0].map((v, i) => (v + ln[ln.length - 1][i]) / 2); }, cb.id);
      await centerOn(mid, 17.4); let ps = await pills(); const p2 = ps.find(p => p.id === cb.id);
      ck('item 15: pílula "nF · m" no meio do trecho, na cor da rota', p2 && new RegExp('^' + cb.fiber_count + 'F · \\d+ m$').test(p2.t) && (!R || p2.bc === hex2rgb(R.color)), JSON.stringify(p2) + ' rota ' + (R && R.color));
      const over = ps.some((a, i) => ps.some((b, j) => j > i && a.r[0] < b.r[2] && a.r[2] > b.r[0] && a.r[1] < b.r[3] && a.r[3] > b.r[1]));
      ck('item 15: pílulas não se sobrepõem', !over, ps.length + ' pílula(s)');
      await centerOn(mid, 15.2); ps = await pills();
      ck('item 15: some em zoom afastado', ps.length === 0, ps.map(p => p.t).join(' | '));
      await page.evaluate(id => window.MapaApp.setFocus({ k: 'l', id: id }, true), cb.id); await centerOn(mid, 15.2); ps = await pills();
      ck('item 15: cabo em foco mantém a pílula (com o código) mesmo afastado', ps.length === 1 && ps[0].on && ps[0].t.startsWith(cb.code + ' · '), ps.map(p => p.t).join(' | '));
      // em edição: comprimento ao vivo
      await centerOn(mid, 17.4); await page.evaluate(id => window.MapaApp.setFocus({ k: 'l', id: id }, true), cb.id); await page.waitForTimeout(200);
      await page.locator('#panel [data-act="trace"]').click(); await page.waitForTimeout(300);
      const before = (await pills()).find(p => p.id === cb.id);
      const h = await page.locator('#handles [data-h="mid"]').first().boundingBox();
      await page.mouse.move(h.x + 7, h.y + 7); await page.mouse.down(); await page.mouse.move(h.x + 60, h.y + 7, { steps: 4 }); await page.mouse.move(h.x + 140, h.y + 7, { steps: 4 }); await page.waitForTimeout(150);
      const during = (await pills()).find(p => p.id === cb.id);
      await page.mouse.up(); await page.waitForTimeout(150);
      const num = t => +(/([\d,]+) (k?m)$/.exec(t) || [0, '0', 'm'])[1].replace(',', '.') * (/km$/.test(t) ? 1000 : 1);
      ck('item 15: em edição a pílula mostra o comprimento ao vivo', before && during && during.ed && num(during.t) > num(before.t), (before && before.t) + ' → ' + (during && during.t));
      await shot('v15-edicao-comprimento'); await page.keyboard.press('Escape'); await page.waitForTimeout(900); await page.evaluate(() => window.MapaApp.setFocus(null));
    });
    if (want(16)) await step('item 16: destaque do foco', async () => {
      await page.keyboard.press('Escape'); d = await api();
      const cb = await page.evaluate(() => { const S = window.MapaApp.state; const l = S.data.links.find(l => l.medium === 'fibra' && l.link_type !== 'cordao' && l.route_id != null && l.from_node_id != null && l.to_node_id != null); return l; });
      const probe = () => page.evaluate(id => { const hit = document.querySelector('#lines path.hit[data-link="' + id + '"]'); const dd = hit.getAttribute('d'); const same = [...document.querySelectorAll('#lines path')].filter(p => p.getAttribute('d') === dd && !p.classList.contains('hit'));
        const halo = same.find(p => p.classList.contains('halo')); const main = same[same.length - 1]; const others = [...document.querySelectorAll('#lines path:not(.hit):not(.halo)')].filter(p => p.getAttribute('d') !== dd && +p.getAttribute('opacity') > 0.5);
        return { halo: halo ? [halo.getAttribute('stroke'), +halo.getAttribute('stroke-width')] : null, main: [main.getAttribute('stroke'), +main.getAttribute('stroke-width'), main.getAttribute('opacity')], colorGlow: same.some(p => p !== main && p.getAttribute('stroke') === main.getAttribute('stroke')), brightOthers: others.length, mainOrder: same.indexOf(halo) < same.indexOf(main) }; }, cb.id);
      await setBasemap('sat'); await page.evaluate(id => window.MapaApp.setFocus({ k: 'l', id: id }, true), cb.id); await page.waitForTimeout(500);
      let pr = await probe();
      ck('item 16: foco sobre satélite = contorno BRANCO por baixo da linha (linha dupla)', pr.halo && pr.halo[0] === '#ffffff' && pr.halo[1] > pr.main[1] && pr.mainOrder, JSON.stringify(pr));
      ck('item 16: sem o brilho/expansão na cor da rota', !pr.colorGlow && pr.main[2] === '1', JSON.stringify(pr.main));
      const dimmed = await page.evaluate(() => { const S = window.MapaApp.state; const fs = window.MapaApp.focusSet(S.focus); const out = S.data.links.find(l => l.link_type !== 'cordao' && !fs.L.has(l.id) && l.from_node_id != null && l.to_node_id != null); if (!out) return null; const dd = document.querySelector('#lines path.hit[data-link="' + out.id + '"]'); if (!dd) return null; const ps = [...document.querySelectorAll('#lines path:not(.hit)')].filter(p => p.getAttribute('d') === dd.getAttribute('d')); return ps[ps.length - 1].getAttribute('opacity'); });
      ck('item 16: o resto fica esmaecido', dimmed != null && +dimmed <= 0.3, String(dimmed));
      await setBasemap('none'); pr = await probe();
      ck('item 16: sem satélite o contorno fica escuro', pr.halo && pr.halo[0] === '#17324d', JSON.stringify(pr.halo));
      await setBasemap('sat'); await page.evaluate(() => window.MapaApp.setFocus(null));
    });
    if (want(17)) await step('item 17: área', async () => {
      await page.keyboard.press('Escape'); d = await api(); const c1 = byCode('CTO-001');
      const g = [[+c1.lat + 0.002, +c1.lng - 0.0025], [+c1.lat + 0.002, +c1.lng + 0.0025], [+c1.lat - 0.002, +c1.lng + 0.0025], [+c1.lat - 0.002, +c1.lng - 0.0025]];
      const ar = (await post('/areas', { name: 'R3 Área cor', geometry: JSON.stringify(g) })).data.area; await reload();
      const look = () => page.evaluate(() => { const h = document.querySelector('#areas path.area-halo'), l = document.querySelector('#areas path.area-line'); return h && l ? { halo: [h.getAttribute('stroke'), +h.getAttribute('stroke-width')], line: [l.getAttribute('stroke'), +l.getAttribute('stroke-width'), l.getAttribute('stroke-dasharray'), l.getAttribute('fill'), +l.getAttribute('fill-opacity')] } : null; });
      await page.evaluate(id => window.MapaApp.setFocus({ k: 'area', id: id }, true), ar.id); await centerOn([+c1.lat, +c1.lng], 16.3);
      let lk = await look();
      ck('item 17: área com halo claro por baixo, contorno forte (sólido) e preenchimento translúcido', lk && lk.halo[0] === '#ffffff' && lk.halo[1] > lk.line[1] && lk.line[1] >= 3 && !lk.line[2] && lk.line[3] === lk.line[0] && lk.line[4] > 0.05 && lk.line[4] < 0.3, JSON.stringify(lk));
      const opts = await page.locator('#e-acor option').count();
      ck('item 17: painel da área tem cor com paleta curta', opts >= 5 && opts <= 8, String(opts));
      await page.selectOption('#e-acor', '#7c3aed'); await page.waitForTimeout(1500); d = await api();
      ck('item 17: cor escolhida fica salva na área', ((d.areas || []).find(a => a.id === ar.id) || {}).color === '#7c3aed');
      await page.evaluate(id => window.MapaApp.setFocus({ k: 'area', id: id }, true), ar.id); await centerOn([+c1.lat, +c1.lng], 16.3); lk = await look();
      ck('item 17: o desenho usa a cor da área', lk && lk.line[0] === '#7c3aed' && lk.line[3] === '#7c3aed', JSON.stringify(lk));
      await shot('v17-area-cor');
      await page.selectOption('#e-acor', ''); await page.waitForTimeout(1500); d = await api();
      ck('item 17: voltar ao padrão limpa a cor', ((d.areas || []).find(a => a.id === ar.id) || {}).color === null);
      await page.evaluate(() => window.MapaApp.setFocus(null));
    });
    // ITENS

    ck('sem erro de console', errors.length === 0, errors.slice(0, 3).join(' | '));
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
