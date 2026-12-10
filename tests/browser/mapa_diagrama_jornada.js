// Jornada do diagrama da caixa como um usuário (Chromium headless), num banco descartável (isp_auxiliar_mapa_sim):
// cria duas CTOs e um cabo 12FO entre elas (mais uma terceira CTO e um segundo cabo, para haver "outro cabo" na
// caixa), abre o diagrama, insere splitters 1x8 e 20/80, cascata 20/80 → 1x8, funde a F9 de um cabo na F3 do
// outro, liga a saída 80 % a uma fibra de saída, move um cabo para o outro lado, salva, fecha e reabre.
// Verificação automática da geometria: nenhum bloco sobreposto, nenhum segmento de linha atravessando bloco ou
// splitter, cada linha termina no pino certo, lado dos pinos correto, rótulos de %, persistência ao reabrir.
// Também: selo CHEGA/SAI/? e potência na CTO-001 (com e sem porta no POP), estimativa com rascunho, zoom do mapa.
// Nada toca o banco do app. Capturas em CAPTURAS_DIR.
// Uso: PLAYWRIGHT_PATH=<.../node_modules/playwright> CAPTURAS_DIR=/tmp/capturas/x node tests/browser/mapa_diagrama_jornada.js
const { spawnSync, spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '../..');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const SHOTS = process.env.CAPTURAS_DIR || fs.mkdtempSync('/tmp/mapa-diagrama-');
fs.mkdirSync(SHOTS, { recursive: true });
const PORT = 8098, BASE = 'http://127.0.0.1:' + PORT;
const DBENV = { DB_HOST: 'localhost', DB_DATABASE: 'isp_auxiliar_mapa_sim', DB_USERNAME: 'root', DB_PASSWORD: '' };
let fail = 0; const ck = (l, c, x = '') => { if (!c) fail++; console.log(c ? '[OK]  ' : '[FALHA]', l, x === '' ? '' : '— ' + x); return c; };
const run = (args, env) => { const r = spawnSync('php', args, { cwd: root, encoding: 'utf8', env: Object.assign({}, process.env, env || {}) }); if (r.status !== 0) { console.error(r.stdout, r.stderr); throw new Error('falhou: ' + args.join(' ')); } return r.stdout; };
run(['tests/map/scratch_db.php', 'down']); run(['tests/map/scratch_db.php', 'up']);
run(['scripts/seed_mapa_demo.php', '--apagar-mapa-atual'], DBENV);
const ses = JSON.parse(run(['tests/browser/mapa_fase_a_sessions.php']).trim().split('\n').pop());
const server = spawn('php', ['-S', '127.0.0.1:' + PORT, 'tests/browser/router.php'], { cwd: root, env: Object.assign({}, process.env, DBENV, { SESSION_PATH: ses.sessionDir, SESSION_COOKIE_NAME: 'isp_auxiliar_session', SESSION_COOKIE_SECURE: 'false' }), stdio: 'ignore' });

/* ---------- geometria (no Node) ---------- */
const epKey = e => e.t === 'f' ? 'f:' + e.l + ':' + e.f : (e.t === 'sp' ? 'sp:' + e.s + ':' + e.r + ':' + (e.r === 'in' ? 1 : e.n) : 'p:' + e.p);
function parsePath(d) {
  const pts = []; const re = /([MLHV])\s*(-?[\d.]+)(?:[ ,]+(-?[\d.]+))?/g; let m, x = 0, y = 0;
  while ((m = re.exec(d))) { const c = m[1]; if (c === 'M' || c === 'L') { x = +m[2]; y = +m[3]; } else if (c === 'H') x = +m[2]; else y = +m[2]; pts.push([x, y]); }
  return pts;
}
function analyse(g) {
  const out = { overlaps: [], crossings: [], badEnds: [], badSides: [], diagonals: [] };
  const B = g.blocks;
  for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) { const a = B[i], b = B[j]; if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.overlaps.push(a.key + ' × ' + b.key); }
  const pinAt = {}; g.pins.forEach(p => { pinAt[epKey(p.ep)] = p; });
  g.paths.forEach(p => {
    const c = g.conns[p.i]; if (!c) return; const P = parsePath(p.d); if (P.length < 2) return;
    const pa = pinAt[epKey(c.a)], pb = pinAt[epKey(c.b)]; const s = P[0], e = P[P.length - 1];
    const near = (q, r) => r && Math.abs(q[0] - r.x) < 0.6 && Math.abs(q[1] - r.y) < 0.6;
    if (!((near(s, pa) && near(e, pb)) || (near(s, pb) && near(e, pa)))) out.badEnds.push(epKey(c.a) + '↔' + epKey(c.b) + ' ' + JSON.stringify([s, e]) + ' pinos ' + JSON.stringify([pa && [pa.x, pa.y], pb && [pb.x, pb.y]]));
    for (let k = 1; k < P.length; k++) {
      const [x1, y1] = P[k - 1], [x2, y2] = P[k];
      if (Math.abs(x1 - x2) > 0.01 && Math.abs(y1 - y2) > 0.01) { out.diagonals.push(epKey(c.a) + ' seg ' + k); continue; }
      B.forEach(b => {
        const l = b.x + 1, r = b.x + b.w - 1, t = b.y + 1, bo = b.y + b.h - 1;
        const hit = Math.abs(y1 - y2) < 0.01 ? (y1 > t && y1 < bo && Math.max(x1, x2) > l && Math.min(x1, x2) < r) : (x1 > l && x1 < r && Math.max(y1, y2) > t && Math.min(y1, y2) < bo);
        if (hit) out.crossings.push(epKey(c.a) + '↔' + epKey(c.b) + ' atravessa ' + b.key);
      });
    }
  });
  // lado dos pinos: bloco de cabo na metade esquerda → pinos na borda direita; na metade direita → borda esquerda
  const x0 = Math.min.apply(null, B.map(b => b.x)), x1 = Math.max.apply(null, B.map(b => b.x + b.w)); const mid = (x0 + x1) / 2;
  B.filter(b => b.kind === 'cable').forEach(b => {
    const leftHalf = b.x + b.w / 2 < mid; const want = leftHalf ? b.x + b.w : b.x;
    const ps = g.pins.filter(p => p.ep.t === 'f' && 'c:' + p.ep.l === b.key);
    if (ps.some(p => Math.abs(p.x - want) > 0.6)) out.badSides.push(b.key + (leftHalf ? ' (esquerda: pinos à direita)' : ' (direita: pinos à esquerda)'));
  });
  return out;
}

(async () => {
  let browser;
  const step = async (name, fn) => { try { return await fn(); } catch (e) { fail++; if (global.__page) await global.__page.screenshot({ path: path.join(SHOTS, 'erro-' + name.replace(/\W+/g, '_') + '.png') }).catch(() => {}); console.log('[FALHA] passo "' + name + '" lançou: ' + e.message.split('\n').slice(0, 12).join(' / ')); return null; } };
  try {
    await new Promise(r => setTimeout(r, 1200));
    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    await ctx.addCookies([{ name: 'isp_auxiliar_session', value: ses.gestor, url: BASE }]);
    await ctx.route(/arcgisonline|openstreetmap/, r => r.fulfill({ status: 204, body: '' }));
    const page = await ctx.newPage(); const errors = []; global.__page = page;
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
    await page.goto(BASE + '/mapa?embed=1', { waitUntil: 'networkidle' }); await page.waitForSelector('.mk button');
    const shot = n => page.screenshot({ path: path.join(SHOTS, n + '.png') });
    const api = () => page.evaluate(async () => (await (await fetch(window.ISP_MAP.api, { credentials: 'same-origin' })).json()).data);
    const st = () => page.evaluate(() => { const D = window.MapDiagram.state(); return D ? JSON.parse(JSON.stringify({ splitters: D.splitters, conns: D.conns, layout: D.layout, ro: D.ro, dirty: D.dirty })) : null; });
    const geom = () => page.evaluate(() => {
      const D = window.MapDiagram.state();
      return { blocks: D.B.map(b => ({ key: b.key, kind: b.kind, x: b.x, y: b.y, w: b.w || (b.kind === 'spl' ? 110 : 230), h: b.h, right: !!b.right })),
        pins: [...document.querySelectorAll('#dg-wrap .dgpin')].map(e => ({ ep: JSON.parse(e.dataset.pin), x: parseFloat(e.style.left), y: parseFloat(e.style.top), txt: e.textContent.trim(), title: e.title })),
        paths: [...document.querySelectorAll('#dg-wrap path.hit[data-ln]')].map(p => ({ i: +p.dataset.ln, d: p.getAttribute('d') })),
        conns: D.conns.map(c => ({ a: c.a, b: c.b })) };
    });
    const pinBox = ep => page.evaluate(k => { const key = e => e.t === 'f' ? 'f:' + e.l + ':' + e.f : (e.t === 'sp' ? 'sp:' + e.s + ':' + e.r + ':' + (e.r === 'in' ? 1 : e.n) : 'p:' + e.p);
      const el = [...document.querySelectorAll('#dg-wrap .dgpin')].find(e => key(JSON.parse(e.dataset.pin)) === k); if (!el) return null; el.scrollIntoView && 0; const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, epKey(ep));
    const wire = async (a, b) => { const pa = await pinBox(a), pb = await pinBox(b); if (!pa || !pb) throw new Error('pino não encontrado ' + (pa ? epKey(b) : epKey(a)));
      await page.mouse.move(pa[0], pa[1]); await page.mouse.down(); await page.mouse.move((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, { steps: 6 }); await page.mouse.move(pb[0], pb[1], { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(250); };
    const hasConn = (s, a, b) => s.conns.some(c => (epKey(c.a) === epKey(a) && epKey(c.b) === epKey(b)) || (epKey(c.a) === epKey(b) && epKey(c.b) === epKey(a)));
    const fit = async () => { await page.click('#dg-wrap [data-dg="fit"]'); await page.waitForTimeout(150); };
    // ponto vazio visível no canvas (como o usuário faria: clicar num espaço livre do diagrama)
    const emptySpot = () => page.evaluate(() => { const cv = document.querySelector('#dg-wrap .cv').getBoundingClientRect();
      const free = (x, y) => { const e = document.elementFromPoint(x, y); return e && (e.classList.contains('cv') || e.classList.contains('world') || e.tagName === 'svg'); };
      for (let y = cv.bottom - 90; y > cv.y + 90; y -= 30) for (let x = cv.x + 120; x < cv.right - 120; x += 30) {
        let ok = true; for (let dx = -110; dx <= 110 && ok; dx += 55) for (let dy = -80; dy <= 80 && ok; dy += 40) if (!free(x + dx, y + dy)) ok = false;
        if (ok) return [x, y]; }
      return [cv.x + cv.width / 2, cv.bottom - 60]; });
    const openDiagram = async id => { await page.evaluate(i => window.MapaApp.setFocus({ k: 'n', id: i }, true), id); await page.waitForTimeout(300); await page.click('#panel [data-act="diag"]'); await page.waitForSelector('#dg-wrap .blk'); await page.waitForTimeout(400); };
    const closeDiagram = async (answer) => { await page.click('#dg-wrap [data-dg="close"]'); await page.waitForTimeout(300); if (await page.locator('#dg-wrap .ask').count()) await page.click('#dg-wrap [data-dg="' + answer + '"]'); await page.waitForTimeout(600); };
    const report = (label, g) => { const a = analyse(g);
      ck(label + ': nenhum bloco sobreposto', !a.overlaps.length, a.overlaps.join('; '));
      ck(label + ': nenhum segmento atravessa bloco ou splitter', !a.crossings.length, a.crossings.slice(0, 6).join('; ') + (a.crossings.length > 6 ? ' … (' + a.crossings.length + ')' : ''));
      ck(label + ': só segmentos ortogonais', !a.diagonals.length, a.diagonals.slice(0, 4).join('; '));
      ck(label + ': cada linha termina no centro do pino certo', !a.badEnds.length, a.badEnds.slice(0, 3).join('; '));
      ck(label + ': lado dos pinos acompanha a posição do cabo', !a.badSides.length, a.badSides.join('; '));
      if (process.env.DEBUG_GEOM && (a.overlaps.length || a.crossings.length || a.badEnds.length || a.badSides.length)) console.log('   blocos:', JSON.stringify(g.blocks.map(b => [b.key, b.x, b.y, b.w, b.h, b.right ? 'r' : 'l'])));
      return a; };

    // ---------- item 8: zoom do mapa ----------
    await step('zoom', async () => { const t = await page.locator('#zoombox').innerText(); ck('mapa: sem "z15,5" ao lado de Enquadrar (barra de escala fica)', !/z\d/.test(t) && await page.locator('#scale-bar').isVisible(), JSON.stringify(t)); });

    // ---------- CTO-001 da demonstração: selos, potência e rascunho ----------
    let d = await api(); const c1 = d.nodes.find(n => n.code === 'CTO-001');
    await step('CTO-001', async () => {
      await openDiagram(c1.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200); await fit();
      const head = code => page.evaluate(c => { const el = [...document.querySelectorAll('#dg-wrap .blk')].find(b => b.querySelector('.bh b') && b.querySelector('.bh b').textContent === c); return el ? el.querySelector('.bh span').textContent.trim() : null; }, code);
      const h1 = await head('CB-001'), h2 = await head('CB-002'), h11 = await head('CB-011');
      ck('CTO-001: CB-001 (vem do POP) marcado CHEGA', h1 === 'CHEGA', String(h1));
      ck('CTO-001: CB-002 e CB-011 marcados SAI', h2 === 'SAI' && h11 === 'SAI', h2 + ' / ' + h11);
      ck('CTO-001: potência de entrada no painel', /POTÊNCIA DE ENTRADA[\s\S]*?[−+]\d/.test(await page.locator('#dg-wrap aside').innerText()));
      report('CTO-001 ao abrir', await geom()); await shot('01-cto001-abre');
      // estimativa considera o rascunho: splitter novo alimentado por uma saída livre do SP-3
      const s0 = await st(); const sp3 = s0.splitters.find(s => s.code === 'SP-3');
      let freeN = 0; for (let n = 1; n <= 4 && !freeN; n++) if (!s0.conns.some(c => [c.a, c.b].some(e => e.t === 'sp' && e.s === sp3.key && e.r === 'out' && e.n === n))) freeN = n;
      await page.click('#dg-wrap [data-dg="tool-spl"]'); const sp = await emptySpot(); await page.mouse.click(sp[0], sp[1]); await page.waitForTimeout(200); await fit();
      const s1 = await st(); const nw = s1.splitters.find(s => !s.id);
      await wire({ t: 'sp', s: sp3.key, r: 'out', n: freeN }, { t: 'sp', s: nw.key, r: 'in', n: 1 });
      const est = await page.evaluate(k => { const el = [...document.querySelectorAll('#dg-wrap .spl')].find(e => e.dataset.blk === k); return el ? el.innerText : ''; }, nw.key);
      ck('CTO-001: splitter do rascunho (ainda não salvo) mostra dBm estimado nas saídas', /[−+]\d+,\d/.test(est), est.replace(/\s+/g, ' ').slice(0, 80));
      await shot('02-cto001-rascunho'); await closeDiagram('ask-drop');
    });
    // como no .89: ponta A do CB-001 no POP-001 sem porta (edição de traçado de 09/12)
    await step('CTO-001 sem porta no POP', async () => {
      const cb = d.links.find(l => l.code === 'CB-001'); const pop = d.nodes.find(n => n.code === 'POP-001');
      const r = await page.evaluate(async b => { const fd = new FormData(); Object.keys(b).forEach(k => fd.append(k, b[k])); const x = await fetch(window.ISP_MAP.api + '/links/editar', { method: 'POST', body: fd, credentials: 'same-origin', headers: { 'X-CSRF-Token': window.ISP_MAP.csrf, Accept: 'application/json' } }); return x.status; }, { id: cb.id, revision: cb.revision, from_node_id: pop.id, from_port_id: '' });
      const cbx = (await api()).links.find(l => l.id === cb.id);
      ck('CB-001 com a ponta A no POP-001 sem porta (como no .89)', r === 200 && cbx.from_node_id === pop.id && cbx.from_port_id == null, r + ' ' + JSON.stringify([cbx.from_node_id, cbx.from_port_id]));
      await page.evaluate(() => window.MapaApp.load(true)); await page.waitForTimeout(800);
      await openDiagram(c1.id);
      const head = await page.evaluate(() => { const el = [...document.querySelectorAll('#dg-wrap .blk')].find(b => b.querySelector('.bh b') && b.querySelector('.bh b').textContent === 'CB-001'); return el ? el.querySelector('.bh span').textContent.trim() : null; });
      ck('CB-001 sem sentido determinado: selo "?" (não SAI)', head === '?', String(head));
      const aside = await page.locator('#dg-wrap aside').innerText();
      ck('painel explica por que não há potência (ponta no POP-001 sem porta)', /POP-001/.test(aside) && /sem porta/.test(aside), aside.replace(/\s+/g, ' ').slice(0, 200));
      await shot('03-cto001-sem-porta'); await closeDiagram('ask-drop');
    });

    // ---------- jornada: duas CTOs + cabo 12FO (e uma terceira com um segundo cabo) ----------
    const vp = await page.locator('#vp').boundingBox();
    const mkCto = async (name, dx, dy) => { await page.keyboard.press('Escape'); await page.evaluate(() => window.MapaApp.setFocus(null)); await page.keyboard.press('c'); await page.waitForTimeout(100);
      await page.mouse.click(vp.x + dx, vp.y + dy); await page.waitForSelector('[data-form="box"]'); await page.fill('#name', name); await page.click('[data-act="form-save"]'); await page.waitForTimeout(1200);
      const dd = await api(); return dd.nodes.find(n => n.name === name); };
    const A = await step('CTO A', () => mkCto('Jornada A', 160, vp.height - 160));
    const Bn = await step('CTO B', () => mkCto('Jornada B', 360, vp.height - 160));
    const C = await step('CTO C', () => mkCto('Jornada C', 560, vp.height - 160));
    ck('jornada: três CTOs criadas', !!(A && Bn && C));
    const mkCable = async (a, b) => {
      await page.keyboard.press('Escape'); await page.evaluate(() => window.MapaApp.setFocus(null)); await page.keyboard.press('f'); await page.waitForTimeout(100);
      const pa = await page.evaluate(id => { const n = window.MapaApp.state.data.nodes.find(x => x.id === id); return window.MapaApp.scr([+n.lat, +n.lng]); }, a.id);
      const pb = await page.evaluate(id => { const n = window.MapaApp.state.data.nodes.find(x => x.id === id); return window.MapaApp.scr([+n.lat, +n.lng]); }, b.id);
      await page.mouse.click(vp.x + pa[0], vp.y + pa[1]); await page.waitForTimeout(150); await page.mouse.click(vp.x + pb[0], vp.y + pb[1]); await page.waitForSelector('#fo');
      await page.selectOption('#fo', '12'); await page.selectOption('#ap', a.id + '|'); await page.selectOption('#bp', b.id + '|'); await page.click('[data-act="form-save"]'); await page.waitForTimeout(1200);
      const dd = await api(); return dd.links.filter(l => l.from_node_id === a.id && l.to_node_id === b.id).pop(); };
    const AB = await step('cabo A-B', () => mkCable(A, Bn)); const BC = await step('cabo B-C', () => mkCable(Bn, C));
    ck('jornada: cabo 12FO A → B e cabo 12FO B → C', !!(AB && BC && AB.fiber_count === 12 && BC.fiber_count === 12), AB ? AB.code : '');
    await shot('04-jornada-mapa');

    let moved = null, connsBefore = null;
    await step('diagrama de B', async () => {
      await openDiagram(Bn.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200); await fit();
      report('B ao abrir', await geom()); await shot('05-b-abre');
      // splitters 1x8 e 20/80
      await page.click('#dg-wrap [data-dg="tool-spl"]'); let sp = await emptySpot(); await page.mouse.click(sp[0], sp[1]); await page.waitForTimeout(200); await fit();
      await page.click('#dg-wrap [data-dg="tool-spl"]'); await page.selectOption('#dg-nr', '20/80'); sp = await emptySpot(); await page.mouse.click(sp[0], sp[1]); await page.waitForTimeout(200); await fit();
      let s = await st(); const n18 = s.splitters.filter(x => !x.id && x.razao === '1x8').pop(), n28 = s.splitters.find(x => !x.id && x.razao === '20/80');
      ck('splitters 1x8 e 20/80 inseridos', !!(n18 && n28));
      report('B com splitters novos', await geom());
      const txt = await page.locator('#dg-wrap .cv').innerText();
      ck('20/80: saídas com "1 · 20 %" e "2 · 80 %"', /1 · 20 %/.test(txt) && /2 · 80 %/.test(txt));
      { const e0 = await emptySpot(); await page.mouse.click(e0[0], e0[1]); await page.waitForTimeout(150); } // tira a seleção
      const cols = await page.evaluate(() => { const c = sel => { const e = document.querySelector('#dg-wrap .spl.' + sel + ':not(.sel) polygon'); return e ? getComputedStyle(e).stroke : null; }; return [c('bal'), c('unb')]; });
      const abnt = ['#16a34a', '#facc15', '#ffffff', '#2563eb', '#dc2626', '#7c3aed', '#8b5a2b', '#ec4899', '#111111', '#9ca3af', '#f97316', '#22d3ee'].map(h => 'rgb(' + [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16)).join(', ') + ')');
      ck('cores: balanceado ≠ desbalanceado e nenhuma igual a uma cor ABNT', !!cols[0] && !!cols[1] && cols[0] !== cols[1] && !cols.some(c => abnt.indexOf(c) >= 0), cols.join(' / '));
      const t1 = (await geom()).pins.find(p => p.ep.t === 'sp' && p.ep.s === n28.key && p.ep.r === 'out' && p.ep.n === 1);
      ck('20/80: tooltip da saída 1 diz derivação', !!t1 && /derivação/.test(t1.title), t1 ? t1.title : '');
      const tin = (await geom()).pins.find(p => p.ep.t === 'sp' && p.ep.s === n28.key && p.ep.r === 'in');
      ck('entrada do splitter marcada "E"', !!tin && tin.txt === 'E', tin ? JSON.stringify(tin.txt) : '');
      // entrada do 20/80 pela F1 do cabo A-B; cascata 20 % → 1x8; F9 (A-B) → F3 (B-C); 80 % → F1 (B-C)
      await wire({ t: 'f', l: AB.id, f: 1 }, { t: 'sp', s: n28.key, r: 'in', n: 1 }); await fit();
      await wire({ t: 'sp', s: n28.key, r: 'out', n: 1 }, { t: 'sp', s: n18.key, r: 'in', n: 1 }); await fit();
      s = await st(); ck('cascata 20/80 (20 %) → 1x8', hasConn(s, { t: 'sp', s: n28.key, r: 'out', n: 1 }, { t: 'sp', s: n18.key, r: 'in', n: 1 }));
      await wire({ t: 'f', l: AB.id, f: 9 }, { t: 'f', l: BC.id, f: 3 }); await fit();
      s = await st(); ck('fusão F9 de um cabo na F3 do outro', hasConn(s, { t: 'f', l: AB.id, f: 9 }, { t: 'f', l: BC.id, f: 3 }), s.conns.length + ' ligações');
      await shot('06-b-fusao');
      await wire({ t: 'sp', s: n28.key, r: 'out', n: 2 }, { t: 'f', l: BC.id, f: 1 }); await fit();
      s = await st(); ck('saída 80 % ligada à F1 do cabo de saída', hasConn(s, { t: 'sp', s: n28.key, r: 'out', n: 2 }, { t: 'f', l: BC.id, f: 1 }));
      const lab = await page.locator('#dg-wrap .cv').innerText();
      ck('rótulo do destino ao lado da saída ligada (ex.: "CB-… F1")', new RegExp(BC.code + ' F1').test(lab));
      report('B ligado', await geom()); await shot('07-b-ligado');
      // mover o cabo A-B para o outro lado
      const g0 = await geom(); const b0 = g0.blocks.find(b => b.key === 'c:' + AB.id); const x0 = Math.min.apply(null, g0.blocks.map(b => b.x)), x1 = Math.max.apply(null, g0.blocks.map(b => b.x + b.w));
      const wasLeft = b0.x + b0.w / 2 < (x0 + x1) / 2;
      const hb = await page.evaluate(k => { const el = document.querySelector('#dg-wrap [data-blk="' + k + '"] .bh'); const r = el.getBoundingClientRect(); return [r.x + 30, r.y + 12]; }, 'c:' + AB.id);
      const z = await page.evaluate(() => window.MapDiagram.state().view.z);
      const dx = ((wasLeft ? x1 + 60 - b0.x : x0 - 60 - b0.w - b0.x)) * z;
      await page.mouse.move(hb[0], hb[1]); await page.mouse.down(); await page.mouse.move(hb[0] + dx / 2, hb[1], { steps: 6 }); await page.mouse.move(hb[0] + dx, hb[1], { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(300); await fit();
      const g1 = await geom(); const b1 = g1.blocks.find(b => b.key === 'c:' + AB.id); const xx0 = Math.min.apply(null, g1.blocks.map(b => b.x)), xx1 = Math.max.apply(null, g1.blocks.map(b => b.x + b.w));
      const nowLeft = b1.x + b1.w / 2 < (xx0 + xx1) / 2;
      ck('cabo A-B movido para o outro lado', nowLeft !== wasLeft, (wasLeft ? 'esquerda' : 'direita') + ' → ' + (nowLeft ? 'esquerda' : 'direita'));
      report('B depois de mover o cabo', g1); await shot('08-b-movido');
      moved = { key: 'c:' + AB.id, left: nowLeft, x: b1.x, y: b1.y };
      // botão direito no bloco: "Inverter lado" (e volta)
      const pinX = async () => (await geom()).pins.find(p => p.ep.t === 'f' && p.ep.l === BC.id && p.ep.f === 2).x;
      const flip = async () => { const hc = await page.evaluate(k => { const r = document.querySelector('#dg-wrap [data-blk="' + k + '"] .bh').getBoundingClientRect(); return [r.x + 40, r.y + 14]; }, 'c:' + BC.id);
        await page.mouse.click(hc[0], hc[1], { button: 'right' }); await page.waitForSelector('#dg-wrap .menu [data-dg="flip"]'); await page.click('#dg-wrap .menu [data-dg="flip"]'); await page.waitForTimeout(200); };
      const px0 = await pinX(); await flip(); const px1 = await pinX(); await flip(); const px2 = await pinX();
      ck('botão direito no cabo: "Inverter lado" troca a borda dos pinos (e volta)', px0 !== px1 && px2 === px0, [px0, px1, px2].join(' → '));
      s = await st(); connsBefore = s.conns.length;
      await page.click('#dg-wrap [data-dg="save"]'); await page.waitForTimeout(1800);
      ck('salvar publica', !(await st()).dirty);
      await closeDiagram('ask-save');
      ck('fechar', await page.locator('#dg-wrap').isHidden());
    });
    await step('reabrir B', async () => {
      await openDiagram(Bn.id); await page.click('#dg-wrap [data-dg="full"]'); await page.waitForTimeout(200); await fit();
      const s = await st(); const g = await geom();
      ck('reaberto: 3 splitters (o automático + 1x8 + 20/80) e as mesmas ligações', s.splitters.length === 3 && s.conns.length === connsBefore, s.splitters.length + ' splitters · ' + s.conns.length + '/' + connsBefore + ' ligações');
      ck('reaberto: fusão F9 → F3 persistida', hasConn(s, { t: 'f', l: AB.id, f: 9 }, { t: 'f', l: BC.id, f: 3 }));
      const b = g.blocks.find(x => x.key === moved.key); const xx0 = Math.min.apply(null, g.blocks.map(x => x.x)), xx1 = Math.max.apply(null, g.blocks.map(x => x.x + x.w));
      ck('reaberto: cabo movido continua no mesmo lado e posição', !!b && (b.x + b.w / 2 < (xx0 + xx1) / 2) === moved.left && b.x === moved.x && b.y === moved.y, b ? JSON.stringify([b.x, b.y]) + ' × ' + JSON.stringify([moved.x, moved.y]) : '');
      const txt = await page.locator('#dg-wrap .cv').innerText();
      ck('reaberto: rótulos de % presentes', /1 · 20 %/.test(txt) && /2 · 80 %/.test(txt));
      report('B reaberto', g); await shot('09-b-reaberto');
      // Reorganizar aplica a disposição automática sem sobreposição
      await page.click('#dg-wrap [data-dg="reorg"]'); await page.waitForTimeout(300); await fit();
      report('B reorganizado', await geom()); await shot('10-b-reorganizado');
      await closeDiagram('ask-drop');
    });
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
