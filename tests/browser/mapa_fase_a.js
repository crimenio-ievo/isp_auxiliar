// Teste em navegador real (Chromium headless) do /mapa novo (fase A) sobre a rede de demonstração, num banco
// descartável (isp_auxiliar_mapa_sim). Nada toca o banco do app. Capturas vão para CAPTURAS_DIR (fora do repositório).
// Uso: PLAYWRIGHT_PATH=<.../node_modules/playwright> node tests/browser/mapa_fase_a.js
const { spawnSync, spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '../..');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const SHOTS = process.env.CAPTURAS_DIR || fs.mkdtempSync('/tmp/mapa-fase-a-');
const PORT = 8097, BASE = 'http://127.0.0.1:' + PORT;
const DBENV = { DB_HOST: 'localhost', DB_DATABASE: 'isp_auxiliar_mapa_sim', DB_USERNAME: 'root', DB_PASSWORD: '' };
let fail = 0; const ck = (l, c, x = '') => { if (!c) fail++; console.log(c ? '[OK]  ' : '[FALHA]', l, x); };
const run = (args, env) => { const r = spawnSync('php', args, { cwd: root, encoding: 'utf8', env: Object.assign({}, process.env, env || {}) }); if (r.status !== 0) { console.error(r.stdout, r.stderr); throw new Error('falhou: ' + args.join(' ')); } return r.stdout; };
run(['tests/map/scratch_db.php', 'down']); run(['tests/map/scratch_db.php', 'up']);
run(['scripts/seed_mapa_demo.php', '--apagar-mapa-atual'], DBENV);
const ses = JSON.parse(run(['tests/browser/mapa_fase_a_sessions.php']).trim().split('\n').pop());
const server = spawn('php', ['-S', '127.0.0.1:' + PORT, 'tests/browser/router.php'], { cwd: root, env: Object.assign({}, process.env, DBENV, { SESSION_PATH: ses.sessionDir, SESSION_COOKIE_NAME: 'isp_auxiliar_session', SESSION_COOKIE_SECURE: 'false' }), stdio: 'ignore' });

(async () => {
  let browser;
  try {
    await new Promise(r => setTimeout(r, 1200));
    browser = await chromium.launch({ headless: true });
    const open = async (who) => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addCookies([{ name: 'isp_auxiliar_session', value: ses[who], url: BASE }]);
      // sem internet no teste: tiles respondem vazio
      await ctx.route(/arcgisonline|openstreetmap/, r => r.fulfill({ status: 204, body: '' }));
      const page = await ctx.newPage(); const errors = [];
      page.on('pageerror', e => errors.push('pageerror: ' + e.message));
      page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
      await page.goto(BASE + '/mapa?embed=1', { waitUntil: 'networkidle' });
      await page.waitForSelector('.mk button');
      return { page, errors };
    };
    const api = page => page.evaluate(async () => (await (await fetch(window.ISP_MAP.api, { credentials: 'same-origin' })).json()).data);
    const shot = (page, n) => page.screenshot({ path: path.join(SHOTS, n + '.png') });
    const mk = (page, code) => page.locator('.mk', { has: page.locator('.code', { hasText: new RegExp('^' + code + '$') }) }).locator('button').first();

    // ---------------- gestor ----------------
    const { page, errors } = await open('gestor');
    ck('/mapa novo carrega com 21 marcadores (POP, torre e 19 CTOs)', (await page.locator('.mk button').count()) === 21, String(await page.locator('.mk button').count()));
    ck('barra esquerda com 5 grupos', (await page.locator('#tools .tool').count()) === 5);
    ck('Desfazer no topo', await page.locator('#btn-undo').isVisible());
    await shot(page, '01-inicio');
    await mk(page, 'CTO-014').click(); await page.waitForTimeout(400);
    const panel = await page.locator('#panel').innerText();
    ck('painel da CTO-014: trilha "Daqui até a OLT" até a PON 2', /DAQUI ATÉ A OLT/.test(panel) && /CB-001/.test(panel) && /OLT-01 PON 2/.test(panel), '');
    ck('previsto −18,5 na caixa (protótipo, folga padrão 5 %)', /−18,5/.test(panel));
    ck('botões Diagrama e Como chegar no cabeçalho', await page.locator('#panel [data-act="diag"]').first().isVisible() && await page.locator('#panel [data-act="goto"]').isVisible());
    ck('foco esmaece o resto (chip de foco)', await page.locator('#chip').isVisible() && /Foco: CTO-014/.test(await page.locator('#chip').innerText()));
    await shot(page, '02-foco-cto014');
    // edição inline com autosave
    await page.fill('#e-ds', 'Adão sofá — teste de autosave'); await page.locator('#e-nm').focus(); await page.waitForTimeout(900);
    let d = await api(page); ck('autosave da descrição', d.nodes.find(n => n.code === 'CTO-014').notes === 'Adão sofá — teste de autosave');
    ck('Desfazer (n) conta a alteração', /\(1\)/.test(await page.locator('#btn-undo').innerText()));
    await page.keyboard.press('Control+z'); await page.waitForTimeout(900);
    d = await api(page); ck('Ctrl+Z desfaz a descrição', d.nodes.find(n => n.code === 'CTO-014').notes === null);
    // busca única
    await page.fill('#busca', 'patricia'); await page.waitForTimeout(200);
    ck('busca acha CTO, rota e área por nome', (await page.locator('.sr-item').count()) >= 3, String(await page.locator('.sr-item').count()));
    await page.keyboard.press('Enter'); await page.waitForTimeout(400);
    // busca por coordenada
    await page.fill('#busca', '-20.8601, -42.8571'); await page.waitForTimeout(200);
    ck('busca por coordenada', /COORD/.test(await page.locator('#busca-res').innerText()));
    await page.keyboard.press('Escape');
    // cabo: grade de fibras
    await page.evaluate(() => { const S = window.MapaApp.state; const l = S.data.links.find(x => x.code === 'CB-001'); window.MapaApp.setFocus({ k: 'l', id: l.id }); }); await page.waitForTimeout(400);
    const lp = await page.locator('#panel').innerText();
    ck('painel do CB-001: fibras com F6 ativa, reserva 30 m', /FIBRAS DO CABO/.test(lp) && /F6 violeta/.test(lp) && /Reserva 30 m/.test(lp), '');
    ck('reserva técnica (rolo) desenhada no cabo', (await page.locator('.res').count()) === 1);
    await shot(page, '03-cabo-cb001');
    // consulta por rota
    await page.click('#btn-cons'); await page.waitForTimeout(200);
    const r2 = await page.evaluate(() => [...window.MapaApp.state.ix.R.values()].find(r => r.code === 'R-02').id);
    await page.selectOption('#cf-rt', String(r2)); await page.waitForTimeout(300);
    const ncons = await page.locator('#panel .res-list .det').count();
    ck('consulta por rota R-02 lista as CTO-010..019', ncons === 10, String(ncons));
    await shot(page, '04-consulta-rota');
    await page.click('[data-act="close-cons"]');
    // criar CTO no vazio
    await page.keyboard.press('c'); await page.waitForTimeout(100);
    const vp = await page.locator('#vp').boundingBox();
    await page.mouse.click(vp.x + 120, vp.y + vp.height - 120); await page.waitForSelector('[data-form="box"]');
    await page.fill('#name', 'Caixa nova teste'); await page.click('[data-act="form-save"]'); await page.waitForTimeout(1200);
    d = await api(page); const nova = d.nodes.find(n => n.name === 'Caixa nova teste');
    ck('CTO criada no mapa ganha código automático CTO-020 e splitter 1x8', !!nova && nova.code === 'CTO-020' && d.nodes.some(n => n.parent_node_id === (nova || {}).id && n.node_type === 'splitter'), nova ? nova.code : '');
    await page.keyboard.press('Escape');
    // sangria pelo menu do botão direito no CB-011
    await page.evaluate(() => { const S = window.MapaApp.state; const l = S.data.links.find(x => x.code === 'CB-011'); window.MapaApp.setFocus({ k: 'l', id: l.id }); }); await page.waitForTimeout(500);
    const pos2 = await page.evaluate(() => { const S = window.MapaApp.state; const l = S.data.links.find(x => x.code === 'CB-011'); const a = S.ix.N.get(S.ix.N.get(l.from_node_id).parent_node_id), b = S.ix.N.get(S.ix.N.get(l.to_node_id).parent_node_id); return window.MapaApp.scr([(+a.lat + +b.lat) / 2, (+a.lng + +b.lng) / 2]); });
    await page.mouse.click(vp.x + pos2[0], vp.y + pos2[1], { button: 'right' }); await page.waitForSelector('#menu:not([hidden])');
    await page.locator('#menu button', { hasText: 'Sangria: inserir CTO aqui' }).click(); await page.waitForSelector('[data-form="box"]');
    ck('formulário da sangria oferece dividir o cabo', /Sangria no CB-011/.test(await page.locator('#panel').innerText()));
    await page.fill('#name', 'Sangria teste'); await page.click('[data-act="form-save"]'); await page.waitForTimeout(1500);
    d = await api(page);
    ck('sangria pelo botão direito: CB-011-A e CB-011-B', d.links.some(l => l.code === 'CB-011-A') && d.links.some(l => l.code === 'CB-011-B') && !d.links.some(l => l.code === 'CB-011'));
    await shot(page, '05-sangria');
    await page.click('#btn-undo'); await page.waitForTimeout(1200);
    d = await api(page); ck('Desfazer recompõe o CB-011', d.links.some(l => l.code === 'CB-011') && !d.links.some(l => l.code === 'CB-011-B') && !d.nodes.some(n => n.name === 'Sangria teste'));
    // editar traçado: arrasta o "+" do meio do CB-011 (cria dobra) e conclui
    await page.evaluate(() => { const S = window.MapaApp.state; const l = S.data.links.find(x => x.code === 'CB-011'); window.MapaApp.setFocus({ k: 'l', id: l.id }); }); await page.waitForTimeout(300);
    await page.click('[data-act="trace"]'); await page.waitForSelector('.hd[data-h="mid"]');
    const hb = await page.locator('.hd[data-h="mid"]').first().boundingBox();
    await page.mouse.move(hb.x + 7, hb.y + 7); await page.mouse.down(); await page.mouse.move(hb.x + 7, hb.y + 60, { steps: 5 }); await page.mouse.up();
    await page.click('[data-act="trace-save"]'); await page.waitForTimeout(1200);
    d = await api(page); const cb11 = d.links.find(l => l.code === 'CB-011');
    ck('editar traçado: dobra nova gravada', ((cb11.path_json || {}).pontos || []).length === 1 && (cb11.path_json || {}).folga_pct == null, JSON.stringify(cb11.path_json)); // sem folga própria: segue o padrão do provedor (5 %)
    // mover a CTO-016 arrastando
    const n16 = d.nodes.find(n => n.code === 'CTO-016');
    await page.evaluate(id => window.MapaApp.setFocus({ k: 'n', id: id }, true), n16.id); await page.waitForTimeout(300);
    await page.click('#panel [data-act="move"]'); const b16 = await mk(page, 'CTO-016').boundingBox();
    await page.mouse.move(b16.x + 11, b16.y + 13); await page.mouse.down(); await page.mouse.move(b16.x + 61, b16.y + 13, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(1200);
    d = await api(page); ck('mover CTO-016 arrastando grava a posição', Math.abs(d.nodes.find(n => n.code === 'CTO-016').lng - n16.lng) > 0.0001);
    // remover CTO com cabos: "Remover e soltar cabos"
    await page.click('#panel [data-act="rm"]'); await page.waitForSelector('[data-act="rm-yes"]');
    ck('remover caixa com cabos oferece "Remover e soltar cabos"', /soltar cabos/.test(await page.locator('[data-act="rm-yes"]').innerText()));
    await page.click('[data-act="rm-yes"]'); await page.waitForTimeout(1200);
    d = await api(page); const cb17 = d.links.find(l => l.code === 'CB-017');
    ck('CTO-016 removida; CB-017 com ponta solta', !d.nodes.some(n => n.code === 'CTO-016') && cb17 && (cb17.to_node_id === null || cb17.from_node_id === null));
    ck('ponta solta aparece no mapa', (await page.locator('.loose').count()) >= 1);
    await page.click('#btn-undo'); await page.waitForTimeout(1200);
    d = await api(page); ck('Desfazer devolve a CTO-016 e religa o CB-017', d.nodes.some(n => n.code === 'CTO-016') && d.links.find(l => l.code === 'CB-017').to_node_id !== null);
    // ---------------- diagrama da caixa (A6) ----------------
    await page.keyboard.press('Escape'); await page.evaluate(() => window.MapaApp.setFocus(null));
    await mk(page, 'CTO-014').dblclick(); await page.waitForSelector('#dg-wrap .blk');
    ck('duplo clique abre o diagrama (2 cabos, 2 splitters)', (await page.locator('#dg-wrap .blk').count()) === 2 && (await page.locator('#dg-wrap .spl').count()) === 2);
    ck('dBm estimado na entrada e nas saídas dos splitters', /−\d/.test(await page.locator('#dg-wrap .spl .din').first().innerText()) && (await page.locator('#dg-wrap .spl .ol.up i').count()) >= 6);
    ck('saída do SP-2 no diagrama (−18,5) bate com o previsto da trilha', (await page.locator('#dg-wrap .spl .ol.up i', { hasText: '−18,5' }).count()) === 4);
    ck('ligação existente com marcador de emenda na linha', (await page.locator('#dg-wrap .mkr').count()) >= 2);
    await shot(page, '07-diagrama');
    await page.click('#dg-wrap [data-dg="tool-spl"]'); const cvb = await page.locator('#dg-wrap .cv').boundingBox();
    await page.mouse.click(cvb.x + cvb.width - 160, cvb.y + cvb.height - 140); await page.waitForTimeout(200);
    ck('splitter novo posicionado no diagrama', (await page.locator('#dg-wrap .spl').count()) === 3);
    const pins = page.locator('#dg-wrap .dgpin.free');
    const outFree = page.locator('#dg-wrap .dgpin.free').filter({ hasText: /^2$/ }).first(); const ob = await outFree.boundingBox();
    const newIn = await page.evaluate(() => { const els = [...document.querySelectorAll('#dg-wrap .dgpin')]; const e = els.find(x => /s:new/.test(x.dataset.pin) && /"in"/.test(x.dataset.pin)); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    const nConn0 = await page.evaluate(() => window.MapDiagram.state().conns.length);
    await page.mouse.move(ob.x + ob.width / 2, ob.y + ob.height / 2); await page.mouse.down(); await page.mouse.move(newIn[0], newIn[1], { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(300);
    ck('ligar arrastando de pino a pino (cascata para o splitter novo)', (await page.evaluate(() => window.MapDiagram.state().conns.length)) === nConn0 + 1 && /Alterações não salvas/.test(await page.locator('#dg-wrap header').innerText()));
    await page.waitForTimeout(2200);
    ck('rascunho automático guardado no servidor', /rascunho guardado/.test(await page.locator('#dg-wrap header').innerText()));
    await page.click('#dg-wrap [data-dg="close"]'); await page.waitForSelector('#dg-wrap .ask');
    ck('fechar com alterações pergunta "Salvar alterações?"', /Salvar alterações\?/.test(await page.locator('#dg-wrap .ask').innerText()));
    await page.click('#dg-wrap [data-dg="ask-cont"]');
    // segundo gestor abre a mesma caixa enquanto o primeiro edita
    const g2 = await open('gestor2'); await mk(g2.page, 'CTO-014').dblclick(); await g2.page.waitForSelector('#dg-wrap .ro');
    ck('outra pessoa abrindo: "Gestor teste está editando desde hh:mm" (só leitura)', /Gestor teste está editando desde \d\d:\d\d/.test(await g2.page.locator('#dg-wrap .ro').innerText()) && !(await g2.page.locator('#dg-wrap [data-dg="save"]').count()));
    await shot(g2.page, '08-diagrama-outro-editando');
    await page.click('#dg-wrap [data-dg="save"]'); await page.waitForTimeout(1800);
    d = await api(page); const c14 = d.nodes.find(n => n.code === 'CTO-014');
    ck('Salvar publica o splitter novo e a cascata (cordão)', d.nodes.filter(n => n.parent_node_id === c14.id && n.node_type === 'splitter').length === 3, String(d.nodes.filter(n => n.parent_node_id === c14.id).length));
    await page.click('#dg-wrap [data-dg="close"]'); await page.waitForTimeout(500);
    ck('fechar sem alterações fecha direto e libera a trava', await page.locator('#dg-wrap').isHidden());
    ck('sem erro de console (gestor 2)', g2.errors.length === 0, g2.errors.join(' | '));
    ck('sem erro de console (gestor)', errors.length === 0, errors.join(' | '));

    // ---------------- técnico ----------------
    const t = await open('tecnico');
    ck('técnico: só Selecionar e Área na barra', (await t.page.locator('#tools .tool').count()) === 2);
    ck('técnico: selo "Técnico · consulta" e sem Desfazer', await t.page.locator('#role-badge').isVisible() && !(await t.page.locator('#btn-undo').isVisible()));
    await mk(t.page, 'CTO-011').click(); await t.page.waitForTimeout(400);
    const tp = await t.page.locator('#panel').innerText();
    ck('técnico: painel sem edição, com medição e pendência', (await t.page.locator('#panel [data-edit]').count()) === 0 && /Lançar medição/.test(tp) && /Registrar pendência/.test(tp));
    ck('técnico: medição da planilha −21 em 22/06/2026 na trilha', /−21,0/.test(tp) && /22\/06\/2026/.test(tp));
    await t.page.click('[data-act="pend"]'); await t.page.fill('#description', 'Tampa solta'); await t.page.click('[data-act="form-save"]'); await t.page.waitForTimeout(900);
    const td = await api(t.page); ck('técnico registra pendência de campo', (td.issues || []).some(i => i.description === 'Tampa solta'));
    const st = await t.page.evaluate(async () => { const fd = new FormData(); fd.append('id', '1'); fd.append('name', 'x'); const r = await fetch(window.ISP_MAP.api + '/nos/editar', { method: 'POST', body: fd, credentials: 'same-origin', headers: { 'X-CSRF-Token': window.ISP_MAP.csrf } }); return r.status; });
    ck('técnico: editar topologia pela API → 403', st === 403, String(st));
    await shot(t.page, '06-tecnico');
    await t.page.click('#panel [data-act="diag"]'); await t.page.waitForSelector('#dg-wrap .ro');
    ck('técnico: diagrama só para consulta, sem Salvar', /Perfil técnico/.test(await t.page.locator('#dg-wrap .ro').innerText()) && !(await t.page.locator('#dg-wrap [data-dg="save"]').count()));
    await t.page.click('#dg-wrap [data-dg="close"]');
    ck('sem erro de console (técnico)', t.errors.length === 0, t.errors.join(' | '));
  } catch (e) { fail++; console.error('[FALHA] exceção', e.message); }
  finally {
    if (browser) await browser.close();
    server.kill();
    spawnSync('php', ['tests/map/scratch_db.php', 'down'], { cwd: root });
    if (ses.sessionDir && /mapa_harness_/.test(ses.sessionDir)) fs.rmSync(ses.sessionDir, { recursive: true, force: true });
    console.log('capturas: ' + SHOTS);
    console.log(fail ? 'HOUVE FALHAS' : 'TUDO OK'); process.exit(fail ? 1 : 0);
  }
})();
