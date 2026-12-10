/*
 * Diagrama da caixa (fase A, A6). Referência de visual/comportamento: docs/mapa_fase_a/prototipo/Main.dc.html
 * (blocos de cabo com pinos por fibra, splitter em triângulo, ligar arrastando de pino a pino, marcador de emenda na
 * linha com menu, painel de propriedades, planilha de fusão), em janela flutuante + tela cheia (ESPEC rev. 4 §7).
 * Persistência: GET/POST /api/mapa/diagrama* (MapController): trava por caixa (5 min, renova a cada 30 s),
 * rascunho automático por usuário+caixa, "Salvar alterações?" ao fechar/sair da tela cheia, só leitura quando
 * outra pessoa está editando. Sem restrição src/dst (decisão 10): a ligação só é recusada por pino ocupado ou
 * pino nele mesmo; o sentido do sinal é calculado.
 */
(function () {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = p => p == null || !isFinite(p) ? '—' : ((p > 0 ? '+' : '') + p.toFixed(1)).replace('.', ',').replace('-', '−');
  const ABNT = [['verde', '#16a34a'], ['amarelo', '#facc15'], ['branco', '#ffffff'], ['azul', '#2563eb'], ['vermelho', '#dc2626'], ['violeta', '#7c3aed'], ['marrom', '#8b5a2b'], ['rosa', '#ec4899'], ['preto', '#111111'], ['cinza', '#9ca3af'], ['laranja', '#f97316'], ['aqua', '#22d3ee']];
  const LIGHT = ['amarelo', 'branco', 'aqua'];
  const BAL = ['1x2', '1x4', '1x8', '1x16', '1x32', '1x64'], UNB = ['1/99', '2/98', '5/95', '10/90', '15/85', '20/80', '25/75', '30/70', '35/65', '40/60', '45/55', '50/50'];
  const BW = 230, HEAD = 52, ROW = 28, SW = 110;
  let D = null;

  const css = `
  #dg-wrap .dgbox{position:absolute;left:50%;top:50%;width:min(1100px,96vw);height:min(720px,92vh);transform:translate(-50%,-50%);border-radius:12px;background:#fff;box-shadow:0 24px 60px rgba(0,0,0,.3);display:flex;flex-direction:column;overflow:hidden}
  #dg-wrap .dgbox.full{left:0;top:0;width:100vw;height:100vh;transform:none;border-radius:0}
  .dgbox header{height:52px;flex-shrink:0;display:flex;align-items:center;gap:10px;padding:0 12px;border-bottom:1px solid #e2e5ea}
  .dgbox header b{font-size:14px}.dgbox header .st{height:26px;display:inline-flex;align-items:center;padding:0 10px;border-radius:999px;font-size:12px;font-weight:600}
  .dgbox .tabs{display:flex;gap:2px;padding:3px;border-radius:8px;border:1px solid #e2e5ea;background:#f6f3ee;margin-left:8px}
  .dgbox .tabs button{height:28px;padding:0 12px;border:0;border-radius:6px;font-weight:600;cursor:pointer;background:transparent}.dgbox .tabs button.on{background:#fff;color:#127a5b;box-shadow:0 1px 2px rgba(0,0,0,.1)}
  .dgbox .bodyx{flex:1;min-height:0;display:flex}
  .dgbox nav{width:72px;flex-shrink:0;display:flex;flex-direction:column;align-items:center;gap:4px;padding:10px 0;border-right:1px solid #e2e5ea}
  .dgbox nav button{width:60px;height:52px;padding:0;border-radius:8px;border:1px solid transparent;background:transparent;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:10.5px;font-weight:600;cursor:pointer}
  .dgbox nav button.on{background:#e2f3e8;color:#127a5b;border-color:#127a5b}.dgbox nav hr{width:40px;border:0;border-top:1px solid #e2e5ea;margin:4px 0}
  .dgbox .cv{flex:1;min-width:0;position:relative;overflow:hidden;overflow:clip;background-color:#fbfaf7;background-image:radial-gradient(#dcd8cf 1px,transparent 1.2px);background-size:20px 20px;outline:none;user-select:none}
  .dgbox .world{position:absolute;left:0;top:0;transform-origin:0 0}
  .dgbox .blk{position:absolute;width:${BW}px;border-radius:10px;border:1.5px solid #c9ced6;background:#fff;box-shadow:0 1px 3px rgba(28,36,48,.14);cursor:move}
  .dgbox .blk.sel{border-color:#127a5b;box-shadow:0 0 0 3px rgba(18,122,91,.2)}
  .dgbox .blk .bh{height:${HEAD}px;padding:8px 12px 0;border-bottom:1px solid #e2e5ea;box-sizing:border-box}
  .dgbox .blk .bh span{font-size:10px;font-weight:700;letter-spacing:.06em;padding:1px 6px;border-radius:999px;background:#f6f3ee;color:#5f6672}
  .dgbox .blk .bh span.und{background:#fff4cc;color:#5f4300}.dgbox .blk .bh b{font-size:14px;margin-left:4px}.dgbox .blk .bh div{font-size:11px;margin-top:3px;color:#5f6672;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .dgbox .blk .rw{height:${ROW}px;display:flex;align-items:center;gap:6px;padding:0 18px 0 12px;font-size:11.5px;box-sizing:border-box}
  .dgbox .blk.right .rw{flex-direction:row-reverse;padding:0 12px 0 18px}
  .dgbox .blk .rw .nm{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.dgbox .blk.right .rw .nm{text-align:right}
  .dgbox .blk .rw .db{width:42px;flex-shrink:0;font-variant-numeric:tabular-nums;font-weight:600;color:#0e7490}
  .dgbox .spl{position:absolute;width:${SW}px;cursor:move}.dgbox .spl svg{position:absolute;left:0;top:0;overflow:visible}
  .dgbox .spl .lb{position:absolute;left:0;top:-22px;white-space:nowrap;font-size:11px;font-weight:700;color:#6d28d9}
  .dgbox .spl .ra{position:absolute;left:30px;font-size:13px;font-weight:700;color:#6d28d9}
  .dgbox .spl .din{position:absolute;left:-58px;width:50px;text-align:right;font-size:11px;font-weight:700;color:#0e7490}
  .dgbox .spl .dout{position:absolute;left:${SW + 14}px;font-size:10.5px;font-weight:700;padding:0 3px;border-radius:3px;background:rgba(255,255,255,.9);color:#0e7490;white-space:nowrap}
  .dgbox .dgpin{position:absolute;pointer-events:auto;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:999px;border:2px solid #1c2430;font-size:9px;font-weight:800;display:flex;align-items:center;justify-content:center;cursor:crosshair;padding:0;z-index:3}
  .dgbox .dgpin.free{border-style:dashed;border-color:#9aa1ab}.dgbox .dgpin:hover{box-shadow:0 0 0 3px rgba(18,122,91,.35)}
  .dgbox svg.ln{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}.dgbox svg.ln path.hit{pointer-events:stroke;cursor:pointer}
  .dgbox .mkr{position:absolute;padding:0;background:#fff;cursor:pointer;z-index:4}
  .dgbox .hint{position:absolute;left:12px;top:10px;max-width:72%;padding:6px 10px;border-radius:6px;font-size:12px;background:#fff;color:#5f6672;border:1px solid #e2e5ea;z-index:6}
  .dgbox .ro{position:absolute;left:12px;top:10px;padding:7px 12px;border-radius:8px;font-size:12.5px;font-weight:600;background:#fff4cc;color:#5f4300;border:1px solid #f3c969;z-index:6}
  .dgbox .zm{position:absolute;right:12px;bottom:12px;display:flex;align-items:center;gap:4px;padding:4px;border-radius:8px;background:#fff;border:1px solid #e2e5ea;z-index:6}
  .dgbox .zm button{min-width:30px;height:30px;border:0;border-radius:6px;background:transparent;font-size:16px;cursor:pointer}.dgbox .zm span{min-width:40px;text-align:center;font-size:12px;color:#5f6672}
  .dgbox aside{width:290px;flex-shrink:0;overflow:auto;padding:16px;border-left:1px solid #e2e5ea}
  .dgbox aside .k{font-size:11px;font-weight:700;letter-spacing:.06em;color:#5f6672}
  .dgbox aside .big{font-size:18px;font-weight:700;margin-top:2px}.dgbox aside .mut{font-size:12.5px;color:#5f6672}
  .dgbox aside .bx{margin-top:12px;padding:10px 12px;border-radius:10px;background:#f6f3ee}
  .dgbox aside .g2{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}.dgbox aside .g2>div{padding:9px;border-radius:8px;border:1px solid #e2e5ea}.dgbox aside .g2 b{font-size:18px;display:block}
  .dgbox aside select{width:100%;height:34px;margin-top:6px;padding:0 8px;border-radius:6px;border:1px solid #e2e5ea;background:#fff}
  .dgbox aside .btnd{width:100%;height:34px;margin-top:14px;border-radius:6px;font-weight:600;cursor:pointer;background:transparent;border:1px solid #b42318;color:#b42318}
  .dgbox aside .lg{display:flex;align-items:center;gap:10px;font-size:12.5px;height:24px}
  .dgbox .menu{position:absolute;width:220px;padding:6px;border-radius:8px;background:#fff;border:1px solid #e2e5ea;box-shadow:0 8px 24px rgba(28,36,48,.14);z-index:20}
  .dgbox .menu h4{margin:0;padding:4px 8px 6px;font-size:10.5px;letter-spacing:.06em;color:#5f6672}.dgbox .menu button{width:100%;height:32px;display:flex;align-items:center;gap:8px;padding:0 8px;border:0;border-radius:6px;text-align:left;cursor:pointer;background:transparent}
  .dgbox .menu button:hover,.dgbox .menu button.on{background:#e2f3e8}.dgbox .menu button.dg2{color:#b42318}
  .dgbox .ask{position:absolute;inset:0;background:rgba(28,36,48,.3);display:flex;align-items:center;justify-content:center;z-index:50}
  .dgbox .ask>div{width:min(440px,92%);padding:18px;border-radius:12px;background:#fff;box-shadow:0 20px 50px rgba(0,0,0,.3)}
  .dgbox .ask h3{margin:0 0 6px;font-size:16px}.dgbox .ask p{margin:0;color:#5f6672;font-size:13px;line-height:19px}
  .dgbox .plan{flex:1;overflow:auto;padding:20px 24px}.dgbox .plan table{width:100%;border-collapse:collapse;font-size:12.5px}.dgbox .plan th,.dgbox .plan td{border-top:1px solid #e2e5ea;padding:6px 8px;text-align:left}
  .dgbox .plan h3{margin:16px 0 4px;font-size:13px}.dgbox .dot{display:inline-block;width:10px;height:10px;border-radius:999px;border:1px solid #1c2430;vertical-align:-1px;margin-right:4px}
  @media print{body>*:not(#app){display:none}#app>*:not(#dg-wrap){display:none!important}#dg-wrap{position:static;background:none}.dgbox{position:static!important;transform:none!important;width:auto!important;height:auto!important;box-shadow:none}.dgbox header,.dgbox nav,.dgbox aside{display:none!important}.dgbox .plan{overflow:visible}}
  `;

  /* ================= abrir / estado ================= */
  function open(o) {
    if (!document.getElementById('dg-css')) { const st = document.createElement('style'); st.id = 'dg-css'; st.textContent = css; document.head.appendChild(st); }
    D = { o: o, box: o.box, data: o.data, api: o.api, csrf: o.csrf, canEdit: !!o.canEdit, ro: !o.canEdit, roMsg: o.canEdit ? '' : 'Perfil técnico: diagrama só para consulta.', token: null, rev: 0,
      layout: {}, splitters: [], conns: [], cablePorts: [], dirty: false, saved: false, changed: false, sel: null, tool: 'sel', newRazao: '1x8', view: { x: 40, y: 50, z: 0.8 }, drag: null, menu: null, tab: 'editor', full: false, seq: 1, ask: null };
    const w = document.getElementById('dg-wrap'); w.hidden = false;
    w.innerHTML = '<div class="dgbox"><header><b>Diagrama · carregando…</b></header></div>';
    fetchJson('GET', '/diagrama?caixa=' + o.box.id).then(r => {
      if (!r.ok) { close(true); return o.toast(r.message || 'Não foi possível abrir o diagrama.', true); }
      D.rev = r.data.revision; D.saved = r.data.revision > 0; D.layout = r.data.layout || {};
      buildFromData();
      const afterLock = () => {
        if (!D.ro && r.data.draft) { D.ask = { kind: 'draft', when: r.data.draft.saved_at, payload: r.data.draft.payload, base: r.data.draft.base_revision }; }
        render(); fitView();
      };
      if (D.canEdit) lock('adquirir').then(afterLock); else afterLock();
    });
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('beforeunload', onUnload);
  }
  function fetchJson(method, path, body) {
    const opt = { method: method, credentials: 'same-origin', headers: { Accept: 'application/json', 'X-CSRF-Token': D.csrf || '' } };
    if (body) { const fd = new FormData(); Object.keys(body).forEach(k => fd.append(k, body[k])); opt.body = fd; }
    return fetch(D.api + path, opt).then(r => r.json().catch(() => ({ ok: false, message: 'Resposta inválida (' + r.status + ').' })).then(j => Object.assign(j, { status: r.status }))).catch(() => ({ ok: false, message: 'Falha de rede.' }));
  }
  function lock(acao) {
    return fetchJson('POST', '/diagrama/trava', { caixa: D.box.id, acao: acao, token: D.token || '' }).then(r => {
      if (acao === 'liberar') return;
      if (r.ok) { D.token = r.data.token; D.ro = false; D.roMsg = ''; clearInterval(D.renew); D.renew = setInterval(() => lock('renovar'), 30000); return; }
      D.ro = true; clearInterval(D.renew); D.roMsg = r.message || 'Diagrama só para leitura.'; if (acao === 'renovar') { D.o.toast(D.roMsg, true); render(); }
    });
  }
  const N = id => D.data.nodes.find(n => n.id === id) || null;
  const P = id => D.data.ports.find(p => p.id === id) || null;
  const portsOf = id => D.data.ports.filter(p => p.node_id === id).sort((a, b) => a.port_role === b.port_role ? a.port_num - b.port_num : (a.port_role < b.port_role ? -1 : 1));
  const splKids = () => D.data.nodes.filter(n => n.parent_node_id === D.box.id && n.node_type === 'splitter');
  /** Ponta de diagrama para uma porta do banco. */
  function epOfPort(pid) { const p = P(pid); if (!p) return null; const n = N(p.node_id); if (n && n.node_type === 'splitter') return { t: 'sp', s: 's:' + n.id, r: p.port_role === 'spl_in' ? 'in' : 'out', n: p.port_num }; return { t: 'p', p: p.id }; }
  function buildFromData() {
    const box = D.box; const boxSet = [box.id].concat(splKids().map(s => s.id));
    D.splitters = splKids().map(s => ({ key: 's:' + s.id, id: s.id, razao: String((s.attrs_json || {}).razao || '1x8'), code: s.code || 'SP' }));
    D.cables = D.data.links.filter(l => l.medium === 'fibra' && l.link_type !== 'cordao' && (boxSet.indexOf(l.from_node_id) >= 0 || boxSet.indexOf(l.to_node_id) >= 0));
    D.conns = []; D.cablePorts = [];
    D.data.links.filter(l => l.link_type === 'cordao' && boxSet.indexOf(l.from_node_id) >= 0 && boxSet.indexOf(l.to_node_id) >= 0).forEach(l => { const a = epOfPort(l.from_port_id), b = epOfPort(l.to_port_id); if (a && b) D.conns.push({ a: a, b: b, splice: 'conector', cord: true }); });
    const fcs = (D.data.fiber_connections || []).filter(fc => fc.box_node_id === box.id);
    fcs.forEach(fc => { const a = fc.a_link_id ? { t: 'f', l: fc.a_link_id, f: fc.a_fiber } : epOfPort(fc.a_port_id); const b = fc.b_link_id ? { t: 'f', l: fc.b_link_id, f: fc.b_fiber } : epOfPort(fc.b_port_id); if (a && b) D.conns.push({ a: a, b: b, splice: fc.splice || 'fusao' }); });
    D.cables.forEach(l => ['from', 'to'].forEach(s => { const pid = l[s + '_port_id']; if (pid == null || boxSet.indexOf(l[s + '_node_id']) < 0) return; if (fcs.some(fc => fc.a_link_id === l.id || fc.b_link_id === l.id)) return; const ep = epOfPort(pid); if (ep) D.cablePorts.push({ l: l.id, end: ep }); }));
  }
  function payload() { return { v: 1, layout: D.layout, splitters: D.splitters.map(s => ({ key: s.key, id: s.id, razao: s.razao })), conns: D.conns.map(c => ({ a: c.a, b: c.b, splice: c.splice })), cable_ports: D.cablePorts }; }
  function loadPayload(p) {
    D.layout = p.layout || {}; D.splitters = (p.splitters || []).map(s => ({ key: s.key, id: s.id, razao: s.razao, code: s.id ? ((N(s.id) || {}).code || 'SP') : 'SP novo' }));
    D.conns = (p.conns || []).map(c => ({ a: c.a, b: c.b, splice: c.splice, cord: c.a.t !== 'f' && c.b.t !== 'f' })); D.cablePorts = p.cable_ports || [];
    D.splitters.forEach(s => { const m = /^s:new(\d+)$/.exec(s.key); if (m) D.seq = Math.max(D.seq, +m[1] + 1); });
  }
  function change() { D.dirty = true; D.changed = true; clearTimeout(D.draftT); if (!D.ro) D.draftT = setTimeout(saveDraft, 1500); render(); }
  function saveDraft() { if (D.ro || !D.dirty) return; fetchJson('POST', '/diagrama/rascunho', { caixa: D.box.id, base_revision: D.rev, payload: JSON.stringify(payload()) }).then(r => { if (r.ok) { D.draftAt = r.data.saved_at; renderHead(); } }); }

  /* ================= geometria ================= */
  // Colunas: cabos que chegam | splitters (um nível de cascata por coluna) | cabos que saem e portas de atendimento.
  const GAPC = 120, GAPV = 36, SPL_L = 60, SPL_R = 118;
  const boxSetIds = () => [D.box.id].concat(splKids().map(s => s.id));
  /** Sentido do cabo nesta caixa pelo sinal calculado: 'in' (chega), 'out' (sai) ou null (não determinado). */
  function cableDir(l) { const lp = D.o.power ? D.o.power.linkPower(l.id) : null; if (!lp || !lp.dir) return null; const mine = boxSetIds().indexOf(l.from_node_id) >= 0 ? 'from' : 'to'; return lp.dir === mine ? 'in' : 'out'; }
  function arriveSide(l) { return cableDir(l) === 'in'; }
  /** Retângulo ocupado pelo bloco (com os rótulos): base para sobreposição e para o roteamento. */
  function obst(b) { return b.kind === 'spl' ? { x: b.x - SPL_L, y: b.y - 24, w: SPL_L + SW + SPL_R, h: b.h + 28 } : { x: b.x, y: b.y, w: b.w, h: b.h }; }
  const hit = (a, b, pad) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
  const clash = (b, others, pad) => { const r = obst(b); return others.find(o => hit(r, obst(o), pad)) || null; };
  /** Posição livre mais próxima (soltar/criar bloco em cima de outro): tenta acima/abaixo/ao lado dos que colidem. */
  function freeSpot(b, others) {
    const pad = 24; if (!clash(b, others, pad)) return [b.x, b.y];
    const seen = {}; let best = null, bd = 1e18; const q = [[b.x, b.y]];
    for (let it = 0; it < 400 && q.length; it++) {
      const [x, y] = q.shift(); const k = Math.round(x) + ',' + Math.round(y); if (seen[k]) continue; seen[k] = 1;
      const c = Object.assign({}, b, { x: x, y: y }); const o = clash(c, others, pad); const dd = (x - b.x) * (x - b.x) + (y - b.y) * (y - b.y);
      if (!o) { if (dd < bd) { bd = dd; best = [x, y]; } continue; }
      if (dd >= bd) continue;
      const r = obst(c), ro = obst(o), dx = c.x - r.x, dy = c.y - r.y;
      q.push([x, ro.y + ro.h + pad + dy + 1], [x, ro.y - pad - r.h + dy - 1], [ro.x + ro.w + pad + dx + 1, y], [ro.x - pad - r.w + dx - 1, y]);
    }
    return best ? [Math.round(best[0]), Math.round(best[1])] : [b.x, b.y];
  }
  /** Nível de cascata de cada splitter (0 = alimentado por fibra/porta; n+1 = alimentado por uma saída do nível n). */
  function splLevels() {
    const lv = {}; const keys = D.splitters.map(s => s.key);
    const feed = key => { const e = { t: 'sp', s: key, r: 'in', n: 1 }; const c = connOf(e); if (!c) return null; const o = otherEnd(c, e); return o.t === 'sp' && o.r === 'out' && keys.indexOf(o.s) >= 0 ? o.s : null; };
    const get = (key, g) => { if (lv[key] != null) return lv[key]; lv[key] = 0; const p = feed(key); if (p && g < 30) lv[key] = get(p, g + 1) + 1; return lv[key]; };
    keys.forEach(k => get(k, 0)); return lv;
  }
  function blocks() {
    const lay = D.layout; const ids = boxSetIds(); const byCode = (a, b) => (a.code || '').localeCompare(b.code || '', 'pt', { numeric: true });
    const cables = D.cables.slice().sort(byCode).map(l => { const fo = Math.max(1, Math.min(l.fiber_count || 1, 144)); return { key: 'c:' + l.id, kind: 'cable', l: l, w: BW, h: HEAD + fo * ROW + 8, rows: fo, dir: cableDir(l) }; });
    const fo = portsOf(D.box.id).filter(p => p.port_role === 'fo');
    const ports = fo.length ? { key: 'p:box', kind: 'ports', w: BW, h: HEAD + fo.length * ROW + 8, rows: fo.length, ports: fo } : null;
    const spls = D.splitters.map(s => { const nOut = outsOf(s.razao); return { key: s.key, kind: 'spl', s: s, w: SW, h: Math.max(2, nOut) * ROW + 20, nOut: nOut }; });
    const all = cables.concat(ports ? [ports] : [], spls);
    const placed = [];
    // 1) posições gravadas (arrastadas pelo usuário) primeiro
    all.forEach(b => { const p = lay[b.key]; if (!p) return; b.x = p[0]; b.y = p[1]; b.right = b.kind === 'spl' ? false : (p[2] === 'r' ? true : (p[2] === 'l' ? false : b.kind === 'ports')); b.manual = true; placed.push(b); });
    // 2) disposição automática em colunas, sem sobrepor nada
    const lv = splLevels(); const nLv = spls.length ? Math.max.apply(null, spls.map(b => lv[b.key])) + 1 : 0;
    const colX = k => BW + GAPC + SPL_L + k * (SPL_L + SW + SPL_R + GAPC);
    const rightX = nLv ? colX(nLv) - SPL_L : BW + 2 * GAPC + 60;
    const srcY = (b, eps) => { let best = null; eps.forEach(ep => { const c = connOf(ep); if (!c) return; const o = otherEnd(c, ep); const xy = pinXY(o, placed); if (xy && (best == null || xy[1] < best[1])) best = [xy[1], pinOff(b, ep)]; }); return best; };
    const stack = (list, x, right) => {
      let cursor = 0; list.forEach(b => {
        if (b.manual) return; const s = b.srcY; let y = s ? Math.max(cursor, Math.round(s[0] - s[1])) : cursor;
        b.x = x; b.y = y; b.right = right;
        for (let g = 0; g < 200; g++) { const o = clash(b, placed, GAPV - 12); if (!o) break; const ro = obst(o), r = obst(b); b.y = ro.y + ro.h + GAPV + (b.y - r.y); }
        placed.push(b); const r = obst(b); cursor = r.y + r.h + GAPV + (b.y - r.y);
      });
    };
    const isLeft = b => b.dir === 'in' || (b.dir == null && ids.indexOf(b.l.to_node_id) >= 0 && ids.indexOf(b.l.from_node_id) < 0);
    stack(cables.filter(isLeft), 0, false);
    for (let k = 0; k < nLv; k++) {
      const col = spls.filter(b => lv[b.key] === k); col.forEach(b => { b.srcY = srcY(b, [{ t: 'sp', s: b.key, r: 'in', n: 1 }]); });
      col.sort((a, b) => (a.srcY ? a.srcY[0] : 1e9) - (b.srcY ? b.srcY[0] : 1e9) || byCode(a.s, b.s)); stack(col, colX(k), false);
    }
    const rcol = cables.filter(b => !isLeft(b)).concat(ports ? [ports] : []);
    rcol.forEach(b => { const eps = b.kind === 'cable' ? Array.from({ length: b.rows }, (_, i) => ({ t: 'f', l: b.l.id, f: i + 1 })) : b.ports.map(p => ({ t: 'p', p: p.id })); b.srcY = srcY(b, eps); });
    rcol.sort((a, b) => (a.kind === 'ports') - (b.kind === 'ports') || (a.srcY ? a.srcY[0] : 1e9) - (b.srcY ? b.srcY[0] : 1e9)); stack(rcol, rightX, true);
    return cables.concat(ports ? [ports] : [], spls);
  }
  /** Distância vertical do topo do bloco até o pino. */
  function pinOff(b, ep) {
    if (ep.t === 'f') return HEAD + (ep.f - 1) * ROW + ROW / 2;
    if (ep.t === 'sp') return ep.r === 'in' ? b.h / 2 : 10 + (ep.n - 1) * ROW + ROW / 2;
    const i = b.ports.findIndex(p => p.id === ep.p); return HEAD + Math.max(0, i) * ROW + ROW / 2;
  }
  const outsOf = r => /^1x(\d+)$/.test(r) ? +/^1x(\d+)$/.exec(r)[1] : 2;
  function pinXY(ep, B) {
    if (ep.t === 'f') { const b = B.find(x => x.key === 'c:' + ep.l); if (!b || b.x == null) return null; return [b.right ? b.x : b.x + BW, b.y + pinOff(b, ep)]; }
    if (ep.t === 'sp') { const b = B.find(x => x.key === ep.s); if (!b || b.x == null) return null; return [ep.r === 'in' ? b.x : b.x + SW, b.y + pinOff(b, ep)]; }
    const b = B.find(x => x.key === 'p:box'); if (!b || b.x == null) return null; const i = b.ports.findIndex(p => p.id === ep.p); return i < 0 ? null : [b.right ? b.x : b.x + BW, b.y + pinOff(b, ep)];
  }
  /** Depois de soltar/criar um bloco: afasta de quem estiver embaixo e grava o lado dos pinos pela metade do diagrama. */
  function settle(key) {
    const B = blocks(); const b = B.find(x => x.key === key); if (!b) return; const others = B.filter(x => x !== b);
    const p = freeSpot(b, others); b.x = p[0]; b.y = p[1];
    if (b.kind === 'spl') { D.layout[key] = [p[0], p[1]]; return; }
    const x0 = Math.min.apply(null, B.map(o => o.x)), x1 = Math.max.apply(null, B.map(o => o.x + o.w));
    D.layout[key] = [p[0], p[1], b.x + b.w / 2 < (x0 + x1) / 2 ? 'l' : 'r'];
  }
  const epKey = e => e.t === 'f' ? 'f:' + e.l + ':' + e.f : (e.t === 'sp' ? 'sp:' + e.s + ':' + e.r + ':' + (e.r === 'in' ? 1 : e.n) : 'p:' + e.p);
  const connOf = ep => { const k = epKey(ep); return D.conns.find(c => epKey(c.a) === k || epKey(c.b) === k) || null; };
  const otherEnd = (c, ep) => epKey(c.a) === epKey(ep) ? c.b : c.a;
  function epLabel(ep) {
    if (ep.t === 'f') { const l = D.cables.find(x => x.id === ep.l); const c = ABNT[(ep.f - 1) % 12]; return (l ? l.code : 'cabo') + ' · F' + ep.f + ' ' + c[0] + ((l && l.fiber_count > 12) ? ' (tubo ' + Math.ceil(ep.f / 12) + ')' : ''); }
    if (ep.t === 'sp') { const s = D.splitters.find(x => x.key === ep.s); const r = s ? s.razao : ''; return (s ? s.code : 'SP') + ' · ' + (ep.r === 'in' ? 'entrada' : (/^1x/.test(r) ? 'saída ' + ep.n : 'saída ' + (ep.n === 1 ? r.split('/')[0] : r.split('/')[1]) + '%')); }
    const p = P(ep.p); return D.box.code + ' · ' + (p ? p.label : 'porta');
  }

  /* ================= potência local (estimada, inclui o que não foi salvo) ================= */
  function spliceLoss(sp) { const pw = D.data.power || {}; return sp === 'passante' ? 0 : (sp === 'conector' ? +(pw.connector_db || 0.5) : +(pw.fusion_db || 0.1)); }
  /** D12: a perda do cabo já conta uma fusão em cada ponta (2 × fusão): numa ligação com fibra de cabo, o diagrama só
   *  soma o que passar disso (conector), para o número bater com a trilha do mapa. Entre portas, soma a emenda inteira. */
  function extraLoss(c) { const pw = D.data.power || {}; const l = spliceLoss(c.splice); return (c.a.t === 'f' || c.b.t === 'f') ? Math.max(0, l - +(pw.fusion_db || 0.1)) : l; }
  function splLossLocal(razao, n) { const pw = D.data.power || {}; if (/^1x/.test(razao)) return (pw.balanced || {})[razao]; const m = /^(\d+)\/(\d+)$/.exec(razao); if (!m) return null; const lo = Math.min(+m[1], +m[2]), hi = Math.max(+m[1], +m[2]); const row = (pw.unbalanced || {})[lo + '/' + hi]; if (!row) return null; const pct = n === 1 ? +m[1] : +m[2]; return pct <= 50 ? row[0] : row[1]; }
  function pinPower(ep, depth) {
    depth = depth || 0; if (depth > 40) return null;
    if (ep.t === 'f') {
      const l = D.cables.find(x => x.id === ep.l); if (!l) return null;
      if (arriveSide(l)) { const lp = D.o.power ? D.o.power.linkPower(l.id) : null; return lp && lp.arrive ? lp.arrive.p : null; }
      const c = connOf(ep); if (!c || c.cord) return null; const o = otherEnd(c, ep); if (o.t === 'f') { const ol = D.cables.find(x => x.id === o.l); if (!ol || !arriveSide(ol)) return null; }
      const p = o.t === 'sp' && o.r === 'in' ? null : pinPower(o, depth + 1); return p == null ? null : p - extraLoss(c);
    }
    if (ep.t === 'sp') {
      const s = D.splitters.find(x => x.key === ep.s); if (!s) return null;
      if (ep.r === 'in') { const c = connOf(ep); if (!c) { const cp = D.cablePorts.find(x => x.end.t === 'sp' && x.end.s === ep.s && x.end.r === 'in'); if (cp) { const lp = D.o.power ? D.o.power.linkPower(cp.l) : null; return lp && lp.arrive ? lp.arrive.p : null; } return null; } const o = otherEnd(c, ep); const p = pinPower(o, depth + 1); return p == null ? null : p - (c.cord ? 0 : extraLoss(c)); }
      const pin = pinPower({ t: 'sp', s: ep.s, r: 'in', n: 1 }, depth + 1); const loss = splLossLocal(s.razao, ep.n); return pin == null || loss == null ? null : pin - loss;
    }
    const c = connOf(ep); if (!c) return null; const o = otherEnd(c, ep); if (o.t === 'p') return null; const p = pinPower(o, depth + 1); return p == null ? null : p - (c.cord ? 0 : extraLoss(c));
  }

  /* ================= render ================= */
  function statusChip() {
    if (D.ro) return ['Só leitura', '#f6f3ee', '#5f6672'];
    if (D.dirty) return ['Alterações não salvas' + (D.draftAt ? ' · rascunho guardado' : ''), '#fff4cc', '#5f4300'];
    return [D.rev ? 'Salvo' : 'Sem alterações', '#e2f3e8', '#1f6b3a'];
  }
  function renderHead() {
    const h = document.querySelector('#dg-wrap header'); if (!h) return; const st = statusChip();
    h.innerHTML = `<b>Diagrama · ${esc(D.box.code || '')} <span style="font-weight:400;color:#5f6672">${esc(D.box.name || '')}</span></b>
      <div class="tabs" role="tablist"><button data-dg="tab-editor" class="${D.tab === 'editor' ? 'on' : ''}">Editor</button><button data-dg="tab-plan" class="${D.tab === 'plan' ? 'on' : ''}">Planilha de fusão</button></div>
      <span style="flex:1"></span><span class="st" style="background:${st[1]};color:${st[2]}">${esc(st[0])}</span>
      ${D.ro ? '' : `<button class="btn pri" data-dg="save"${D.dirty ? '' : ' disabled'}>Salvar</button>`}
      <button class="btn" data-dg="full">${D.full ? 'Sair da tela cheia' : 'Tela cheia'}</button><button class="btn x" data-dg="close" aria-label="Fechar diagrama">×</button>`;
  }
  function render() {
    const w = document.getElementById('dg-wrap'); if (!D || w.hidden) return;
    const B = blocks(); D.B = B;
    let html = `<div class="dgbox${D.full ? ' full' : ''}"><header></header><div class="bodyx">`;
    if (D.tab === 'editor') {
      if (!D.ro) html += `<nav aria-label="Ferramentas do diagrama">${[['sel', 'Selecionar', 'M5 3l13 8-6 1.5L9 19z'], ['spl', 'Splitter', 'M3 12L17 5v14z M17 8h4M17 16h4'], ['rm', 'Remover', 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13']].map(t => `<button class="${D.tool === t[0] ? 'on' : ''}" data-dg="tool-${t[0]}"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="${t[2]}"/></svg>${t[1]}</button>`).join('')}<hr><button data-dg="reorg" title="Volta à disposição automática"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="7" height="16" rx="1"/><rect x="14" y="4" width="7" height="7" rx="1"/><rect x="14" y="13" width="7" height="7" rx="1"/></svg>Reorganizar</button></nav>`;
      html += `<div class="cv" tabindex="0"><div class="world" style="transform:translate(${D.view.x}px,${D.view.y}px) scale(${D.view.z})">${drawLines(B)}${B.map(b => drawBlock(b)).join('')}${drawPins(B)}</div>`;
      html += D.ro ? `<div class="ro">${esc(D.roMsg || 'Só leitura.')}</div>` : `<div class="hint">${esc(D.tool === 'spl' ? 'Clique no diagrama para posicionar um splitter ' + D.newRazao + ' (escolha a razão no painel).' : D.tool === 'rm' ? 'Clique numa ligação ou num splitter para remover.' : 'Arraste de um pino a outro para ligar. Botão direito no marcador troca o tipo de emenda.')}</div>`;
      html += `<div class="zm"><button data-dg="z-">−</button><span>${Math.round(D.view.z * 100)}%</span><button data-dg="z+">+</button><button data-dg="fit" style="font-size:12px;font-weight:600;padding:0 8px">Enquadrar</button></div>`;
      if (D.menu) html += drawMenu();
      html += '</div>' + aside(B);
    } else html += planHtml();
    html += '</div>' + (D.ask ? askHtml() : '') + '</div>';
    w.innerHTML = html; renderHead(); bind();
  }
  function lineColor(c) { const f = c.a.t === 'f' ? c.a : (c.b.t === 'f' ? c.b : null); return f ? ABNT[(f.f - 1) % 12] : ['cordão', '#475569']; }
  function drawLines(B) {
    let s = '<svg class="ln" width="4000" height="4000">';
    const sel = D.sel && D.sel.k === 'c' ? D.sel.i : -1;
    D.conns.forEach((c, i) => {
      const a = pinXY(c.a, B), b = pinXY(c.b, B); if (!a || !b) return; const mx = a[0] + (b[0] - a[0]) / 2;
      const d = `M${a[0]} ${a[1]} H${mx} V${b[1]} H${b[0]}`; const col = lineColor(c); const light = LIGHT.indexOf(col[0]) >= 0;
      s += `<path d="${d}" fill="none" stroke="${i === sel ? '#1c2430' : (light ? '#5f6672' : 'transparent')}" stroke-width="${i === sel ? 7 : 4.5}" stroke-linejoin="round"/>`;
      s += `<path d="${d}" fill="none" stroke="${col[1]}" stroke-width="${c.splice === 'passante' ? 1.6 : 2.8}" stroke-linejoin="round" stroke-dasharray="${c.cord ? '6 4' : 'none'}"/>`;
      s += `<path class="hit" data-ln="${i}" d="${d}" fill="none" stroke="transparent" stroke-width="12"/>`;
    });
    D.cablePorts.forEach(cp => { const bl = B.find(x => x.key === 'c:' + cp.l); const b = pinXY(cp.end, B); if (!bl || !b) return; const a = [bl.right ? bl.x : bl.x + BW, bl.y + HEAD / 2]; s += `<path d="M${a[0]} ${a[1]} H${(a[0] + b[0]) / 2} V${b[1]} H${b[0]}" fill="none" stroke="#b45309" stroke-width="2" stroke-dasharray="5 4"><title>Cabo ligado nesta porta pelo mapa; fibra a definir (arraste a fibra até a porta)</title></path>`; });
    s += '</svg>';
    if (D.drag && D.drag.kind === 'wire' && D.drag.to) { const a = D.drag.from; s += `<svg class="ln" width="4000" height="4000"><path d="M${a[0]} ${a[1]} L${D.drag.to[0]} ${D.drag.to[1]}" stroke="#127a5b" stroke-width="2.5" stroke-dasharray="6 5" fill="none"/></svg>`; }
    // marcadores de emenda (na linha)
    D.conns.forEach((c, i) => {
      if (c.cord) return; const a = pinXY(c.a, B), b = pinXY(c.b, B); if (!a || !b) return; const mx = a[0] + (b[0] - a[0]) / 2, my = a[1] + (b[1] - a[1]) / 2; const ring = i === sel ? '#127a5b' : '#1c2430';
      const tip = esc((c.splice === 'fusao' ? 'Fusão' : c.splice === 'conector' ? 'Conectorizado' : 'Passante') + ' · ' + (spliceLoss(c.splice).toFixed(2).replace('.', ',')) + ' dB · ' + epLabel(c.a) + ' ↔ ' + epLabel(c.b));
      if (c.splice === 'fusao') s += `<button class="mkr" data-mk="${i}" title="${tip}" style="left:${mx - 8}px;top:${my - 8}px;width:16px;height:16px;border-radius:3px;border:2px solid ${ring}"></button>`;
      else if (c.splice === 'conector') s += `<button class="mkr" data-mk="${i}" title="${tip}" style="left:${mx - 9}px;top:${my - 8}px;width:18px;height:16px;border:0;border-left:3px solid ${ring};border-right:3px solid ${ring}"></button>`;
      else s += `<button class="mkr" data-mk="${i}" title="${tip}" style="left:${mx - 5}px;top:${my - 5}px;width:10px;height:10px;border-radius:999px;border:0;background:${ring}"></button>`;
    });
    return s;
  }
  function drawBlock(b) {
    const sel = D.sel && D.sel.k === 'b' && D.sel.key === b.key;
    if (b.kind === 'spl') {
      const s = b.s, h = b.h; const pin = pinPower({ t: 'sp', s: s.key, r: 'in', n: 1 });
      let outs = ''; for (let n = 1; n <= b.nOut; n++) { const p = pinPower({ t: 'sp', s: s.key, r: 'out', n: n }); outs += `<span class="dout" style="top:${10 + (n - 1) * ROW + 6}px">${fmt(p)}</span>`; }
      return `<div class="spl" data-blk="${b.key}" style="left:${b.x}px;top:${b.y}px;height:${h}px"><svg width="${SW}" height="${h}"><polygon points="0,${h / 2 - 12} ${SW},0 ${SW},${h} 0,${h / 2 + 12}" fill="#f3e8ff" stroke="${sel ? '#127a5b' : '#6d28d9'}" stroke-width="${sel ? 3 : 2}" stroke-linejoin="round"/></svg>
        <span class="lb">${esc(s.code)} · ${/^1x/.test(s.razao) ? 'balanceado' : 'desbalanceado'}</span><span class="ra" style="top:${h / 2 - 9}px">${esc(s.razao)}</span><span class="din" style="top:${h / 2 - 22}px">${fmt(pin)}</span>${outs}</div>`;
    }
    if (b.kind === 'ports') {
      return `<div class="blk${b.right ? ' right' : ''}${sel ? ' sel' : ''}" data-blk="${b.key}" style="left:${b.x}px;top:${b.y}px;height:${b.h}px"><div class="bh"><span>CLIENTES</span><b>${esc(D.box.code)}</b><div>Portas de atendimento (${b.ports.length})</div></div>`
        + b.ports.map(p => { const ep = { t: 'p', p: p.id }; const c = connOf(ep); const bound = (D.data.bound_ports || []).indexOf(p.id) >= 0; return `<div class="rw"><span class="nm"><b style="font-weight:600">${esc(p.label)}</b> <span style="color:#5f6672">${c ? '← ' + esc(epLabel(otherEnd(c, ep))) : (bound ? 'cliente vinculado' : 'livre')}</span></span><span class="db">${fmt(pinPower(ep))}</span></div>`; }).join('') + '</div>';
    }
    const l = b.l; const R = (D.data.routes || []).find(r => r.id === l.route_id); const far = farName(l);
    let rows = ''; for (let f = 1; f <= b.rows; f++) { const ep = { t: 'f', l: l.id, f: f }; const c = connOf(ep); const col = ABNT[(f - 1) % 12]; const p = pinPower(ep); rows += `<div class="rw" style="${f > 1 && (f - 1) % 12 === 0 ? 'border-top:1px dashed #c9ced6' : ''}"><span class="nm"><b style="font-weight:600">F${f} ${col[0]}</b> <span style="color:#5f6672">${c ? (b.right ? '← ' : '→ ') + esc(epLabel(otherEnd(c, ep))) : ''}</span></span><span class="db">${c || p != null ? fmt(p) : ''}</span></div>`; }
    return `<div class="blk${b.right ? ' right' : ''}${sel ? ' sel' : ''}" data-blk="${b.key}" style="left:${b.x}px;top:${b.y}px;height:${b.h}px;border-color:${sel ? '#127a5b' : (R ? R.color : '#c9ced6')}"><div class="bh">${b.dir === 'in' ? '<span title="Sinal calculado chega por este cabo">CHEGA</span>' : (b.dir === 'out' ? '<span title="Sinal calculado sai por este cabo">SAI</span>' : '<span class="und" title="Sentido do sinal não determinado (sem caminho até uma PON com Tx)">?</span>')}<b>${esc(l.code || 'cabo')}</b><div>${esc((l.fiber_count || 1) + 'FO · ' + (b.dir === 'in' ? 'de ' : (b.dir === 'out' ? 'para ' : '↔ ')) + far)}</div></div>${rows}</div>`;
  }
  function farName(l) { const boxSet = [D.box.id].concat(splKids().map(s => s.id)); const side = boxSet.indexOf(l.from_node_id) >= 0 ? 'to' : 'from'; const nid = l[side + '_node_id']; if (nid == null) return 'ponta solta'; let n = N(nid), g = 0; while (n && n.node_type === 'splitter' && n.parent_node_id != null && g++ < 3) n = N(n.parent_node_id); return n ? (n.code || n.name) : '?'; }
  function drawPins(B) {
    let s = '';
    const pin = (ep, xy, txt, col) => { const c = connOf(ep); const light = col && LIGHT.indexOf(col[0]) >= 0; s += `<button class="dgpin${c || D.cablePorts.some(cp => epKey(cp.end) === epKey(ep)) ? '' : ' free'}" data-pin='${esc(JSON.stringify(ep))}' title="${esc(epLabel(ep) + (c ? ' · ligado em ' + epLabel(otherEnd(c, ep)) : ' · livre'))}" style="left:${xy[0]}px;top:${xy[1]}px;background:${col ? col[1] : '#fff'};color:${col && !light ? '#fff' : '#1c2430'}">${txt}</button>`; };
    B.forEach(b => {
      if (b.kind === 'cable') for (let f = 1; f <= b.rows; f++) { const ep = { t: 'f', l: b.l.id, f: f }; pin(ep, pinXY(ep, B), f, ABNT[(f - 1) % 12]); }
      else if (b.kind === 'spl') { pin({ t: 'sp', s: b.s.key, r: 'in', n: 1 }, pinXY({ t: 'sp', s: b.s.key, r: 'in', n: 1 }, B), '', null); for (let n = 1; n <= b.nOut; n++) { const ep = { t: 'sp', s: b.s.key, r: 'out', n: n }; pin(ep, pinXY(ep, B), n, null); } }
      else b.ports.forEach(p => { const ep = { t: 'p', p: p.id }; pin(ep, pinXY(ep, B), p.port_num, null); });
    });
    return s;
  }
  function aside(B) {
    const sel = D.sel; const pw = D.data.power || {};
    if (sel && sel.k === 'c' && D.conns[sel.i]) {
      const c = D.conns[sel.i]; const pa = pinPower(c.a), pb = pinPower(c.b);
      return `<aside><div class="k">LIGAÇÃO</div><div class="g2" style="margin-top:8px"><div><span class="mut">Função</span><b style="font-size:14px">${c.cord ? 'Cordão' : (c.a.t === 'f' && c.b.t === 'f' ? 'Emenda' : 'Ligação')}</b></div><div><span class="mut">Perda aplicada</span><b style="font-size:14px">${c.cord ? '0,0' : spliceLoss(c.splice).toFixed(2).replace('.', ',')} dB</b></div></div>
        <div class="mut" style="margin-top:12px">Ponto A</div><b>${esc(epLabel(c.a))}</b><div style="color:#0e7490;font-size:12px">${fmt(pa)} dBm</div><div class="mut" style="margin-top:10px">Ponto B</div><b>${esc(epLabel(c.b))}</b><div style="color:#0e7490;font-size:12px">${fmt(pb)} dBm</div>
        ${c.cord ? '<div class="bx" style="font-size:12.5px">Cordão entre portas da caixa (cascata de splitter). Perda de emenda não se aplica.</div>' : `<label class="k" style="display:block;margin-top:16px" for="dg-sp">COMO ESTÁ EMENDADO</label><select id="dg-sp" data-dgc="splice"${D.ro ? ' disabled' : ''}><option value="fusao"${c.splice === 'fusao' ? ' selected' : ''}>Fusão (${(+pw.fusion_db || 0.1).toFixed(2).replace('.', ',')} dB)</option><option value="conector"${c.splice === 'conector' ? ' selected' : ''}>Conectorizado (${(+pw.connector_db || 0.5).toFixed(2).replace('.', ',')} dB)</option><option value="passante"${c.splice === 'passante' ? ' selected' : ''}>Passante / sem emenda (0 dB)</option></select>`}
        ${D.ro ? '' : '<button class="btnd" data-dg="del-conn">Excluir conexão</button>'}</aside>`;
    }
    if (sel && sel.k === 'b' && sel.key.startsWith('s:')) {
      const s = D.splitters.find(x => x.key === sel.key); if (s) { const used = D.conns.filter(c => [c.a, c.b].some(e => e.t === 'sp' && e.s === s.key)).length;
        return `<aside><div class="k">SPLITTER</div><div class="big">${esc(s.code)}</div><div class="mut">${/^1x/.test(s.razao) ? 'Balanceado' : 'Desbalanceado'} · ${used} ligação(ões)</div>
          <label class="k" style="display:block;margin-top:16px" for="dg-ra">RAZÃO</label><select id="dg-ra" data-dgc="razao"${D.ro ? ' disabled' : ''}>${BAL.concat(UNB).map(r => `<option value="${r}"${r === s.razao ? ' selected' : ''}>${r} (${String(splLossLocal(r, 1)).replace('.', ',')}${/^1x/.test(r) ? '' : ' / ' + String(splLossLocal(r, 2)).replace('.', ',')} dB)</option>`).join('')}</select>
          <div class="g2"><div><span class="mut">Entrada (est.)</span><b style="font-size:14px;color:#0e7490">${fmt(pinPower({ t: 'sp', s: s.key, r: 'in', n: 1 }))}</b></div><div><span class="mut">Saída 1 (est.)</span><b style="font-size:14px;color:#0e7490">${fmt(pinPower({ t: 'sp', s: s.key, r: 'out', n: 1 }))}</b></div></div>
          <div class="mut" style="margin-top:10px">Trocar a razão desfaz as ligações dele (o rascunho guarda; salve para publicar).</div>${D.ro ? '' : '<button class="btnd" data-dg="del-spl">Remover splitter</button>'}</aside>`; }
    }
    if (D.tool === 'spl' && !D.ro) return `<aside><div class="k">NOVO SPLITTER</div><label class="k" style="display:block;margin-top:12px" for="dg-nr">RAZÃO</label><select id="dg-nr" data-dgc="newrazao">${BAL.concat(UNB).map(r => `<option value="${r}"${r === D.newRazao ? ' selected' : ''}>${r}${/^1x/.test(r) ? ' balanceado' : ' desbalanceado'}</option>`).join('')}</select><div class="mut" style="margin-top:10px">Clique no diagrama para posicionar. Ligue a entrada arrastando de uma fibra (ou da saída de outro splitter, em cascata).</div></aside>`;
    const nF = D.conns.filter(c => !c.cord && c.splice === 'fusao').length, nC = D.conns.filter(c => !c.cord && c.splice === 'conector').length, nP = D.conns.filter(c => !c.cord && c.splice === 'passante').length;
    const free = D.splitters.reduce((a, s) => { let k = 0; for (let n = 1; n <= outsOf(s.razao); n++) if (!connOf({ t: 'sp', s: s.key, r: 'out', n: n })) k++; return a + k; }, 0);
    const inc = D.cables.filter(arriveSide); const entr = inc.map(l => { const lp = D.o.power ? D.o.power.linkPower(l.id) : null; return lp && lp.arrive ? lp.arrive.p : null; }).filter(x => x != null);
    return `<aside><div class="k">CAIXA</div><div class="big">${esc(D.box.code)}</div><div class="mut">${esc(D.box.name || '')}${D.updatedBy ? '' : ''}</div>
      <div class="bx"><div class="k">POTÊNCIA DE ENTRADA (EST.)</div><div style="font-size:22px;font-weight:700;color:#0e7490">${entr.length ? fmt(Math.max.apply(null, entr)) : '—'} <span style="font-size:13px">dBm</span></div><div class="mut" style="font-size:12px">${esc(inc.map(l => l.code).join(', ') || 'nenhum cabo com sinal chegando')}</div></div>
      <div class="g2"><div><b>${nF}</b><span class="mut">fusões</span></div><div><b>${nC}</b><span class="mut">conectores</span></div><div><b>${nP}</b><span class="mut">passantes</span></div><div><b>${free}</b><span class="mut">saídas livres</span></div></div>
      <p class="mut" style="line-height:19px">Clique numa ligação, marcador ou splitter para ver detalhes. Botão direito no marcador troca o tipo de emenda.</p>
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid #e2e5ea"><div class="k" style="margin-bottom:6px">LEGENDA</div>
      <div class="lg"><span style="width:12px;height:12px;border:2px solid #1c2430;border-radius:2px"></span>fusão · ${(+pw.fusion_db || 0.1).toFixed(2).replace('.', ',')} dB</div><div class="lg"><span style="width:12px;height:12px;border-left:3px solid #1c2430;border-right:3px solid #1c2430"></span>conectorizado · ${(+pw.connector_db || 0.5).toFixed(2).replace('.', ',')} dB</div>
      <div class="lg"><span style="width:12px;display:flex;justify-content:center"><span style="width:7px;height:7px;border-radius:999px;background:#1c2430"></span></span>passante · 0 dB</div><div class="lg"><span style="width:12px;height:12px;border:2px dashed #9aa1ab;border-radius:999px"></span>pino livre</div>
      <div class="lg"><span style="width:14px;border-top:2px dashed #475569"></span>cordão (cascata)</div><div class="mut" style="font-size:11.5px;margin-top:6px">dBm estimado pelos parâmetros do provedor; não é leitura da ONU. A fusão de cada ponta do cabo já está na perda do cabo (${(+pw.fusions_per_cable || 2)} × ${(+pw.fusion_db || 0.1).toFixed(2).replace('.', ',')} dB): no diagrama só entra o que passar disso.</div></div></aside>`;
  }
  function drawMenu() {
    const m = D.menu;
    if (m.blk) { const b = (D.B || []).find(x => x.key === m.blk); if (!b) return ''; return `<div class="menu" style="left:${m.x}px;top:${m.y}px"><h4>${esc(b.kind === 'cable' ? (b.l.code || 'CABO') : 'PORTAS DE ATENDIMENTO')}</h4><button data-dg="flip">Inverter lado (pinos à ${b.right ? 'direita' : 'esquerda'})</button></div>`; }
    const c = D.conns[m.i]; if (!c) return '';
    return `<div class="menu" style="left:${m.x}px;top:${m.y}px"><h4>EMENDA — ${esc(c.splice === 'fusao' ? 'Fusão' : c.splice === 'conector' ? 'Conectorizado' : 'Passante')}</h4>${[['fusao', 'Fusão'], ['conector', 'Conectorizado'], ['passante', 'Passante']].map(x => `<button class="${c.splice === x[0] ? 'on' : ''}" data-dg="sp-${x[0]}">${x[1]} · ${spliceLoss(x[0]).toFixed(2).replace('.', ',')} dB</button>`).join('')}<div style="height:1px;margin:6px 4px;background:#e2e5ea"></div><button class="dg2" data-dg="del-conn">Excluir conexão</button></div>`;
  }
  function planHtml() {
    const groups = {}; D.conns.forEach(c => { const ka = c.a.t === 'f' ? 'c' + c.a.l : (c.a.t === 'sp' ? c.a.s : 'p'); const kb = c.b.t === 'f' ? 'c' + c.b.l : (c.b.t === 'sp' ? c.b.s : 'p'); const k = [ka, kb].sort().join('|'); (groups[k] = groups[k] || []).push(c); });
    const dot = ep => ep.t === 'f' ? `<span class="dot" style="background:${ABNT[(ep.f - 1) % 12][1]}"></span>` : '';
    let h = `<div class="plan"><div style="display:flex;align-items:baseline;gap:12px"><h2 style="margin:0;font-size:18px">Planilha de fusão — ${esc(D.box.code)} ${esc(D.box.name || '')}</h2><span class="mut">${D.conns.length} ligação(ões)</span><span style="flex:1"></span><button class="btn" data-dg="print">Imprimir</button></div>`;
    if (!D.conns.length) h += '<p class="mut">Nenhuma ligação nesta caixa ainda.</p>';
    Object.keys(groups).sort().forEach(k => { const cs = groups[k]; const ttl = epLabel(cs[0].a).split(' · ')[0] + ' ↔ ' + epLabel(cs[0].b).split(' · ')[0];
      h += `<h3>${esc(ttl)}</h3><table><tr><th>#</th><th>De</th><th>Para</th><th>Emenda</th><th>Perda</th><th>dBm est. (B)</th></tr>` + cs.map((c, i) => `<tr><td>${i + 1}</td><td>${dot(c.a)}${esc(epLabel(c.a))}</td><td>${dot(c.b)}${esc(epLabel(c.b))}</td><td>${c.cord ? 'cordão' : esc(c.splice)}</td><td>${c.cord ? '0,00' : spliceLoss(c.splice).toFixed(2).replace('.', ',')} dB</td><td>${fmt(pinPower(c.b))}</td></tr>`).join('') + '</table>'; });
    return h + '</div>';
  }
  function askHtml() {
    const a = D.ask;
    if (a.kind === 'draft') return `<div class="ask"><div><h3>Alterações não salvas</h3><p>Existem alterações não salvas de ${esc(brTime(a.when))} neste diagrama: continuar ou descartar?</p><div class="acts"><button class="btn pri" data-dg="draft-keep">Continuar</button><button class="btn dg" data-dg="draft-drop">Descartar</button></div></div></div>`;
    return `<div class="ask"><div><h3>Salvar alterações?</h3><p>O diagrama de ${esc(D.box.code)} tem alterações não salvas.</p><div class="acts"><button class="btn pri" data-dg="ask-save">Salvar</button><button class="btn dg" data-dg="ask-drop">Descartar</button><button class="btn" data-dg="ask-cont">Continuar editando</button></div></div></div>`;
  }
  const brTime = s => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(s || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] + ' ' + m[4] + ':' + m[5] : String(s || ''); };

  /* ================= interação ================= */
  function bind() {
    const w = document.getElementById('dg-wrap'); const cv = w.querySelector('.cv');
    w.onclick = e => { const b = e.target.closest('[data-dg]'); if (b && !b.disabled) act(b.dataset.dg); };
    w.onchange = e => { const t = e.target; const k = t.dataset.dgc; if (!k) return;
      if (k === 'newrazao') { D.newRazao = t.value; return; }
      if (k === 'splice') { D.conns[D.sel.i].splice = t.value; return change(); }
      if (k === 'razao') { const s = D.splitters.find(x => x.key === D.sel.key); s.razao = t.value; const max = outsOf(t.value); D.conns = D.conns.filter(c => ![c.a, c.b].some(e2 => e2.t === 'sp' && e2.s === s.key && e2.r === 'out' && e2.n > max)); if (!/^1x/.test(t.value)) D.conns = D.conns.filter(c => ![c.a, c.b].some(e2 => e2.t === 'sp' && e2.s === s.key && e2.r === 'out' && e2.n > 2)); return change(); } };
    if (!cv) return;
    cv.onmousedown = e => {
      if (e.button !== 0 || e.target.closest('.zm, .menu, .hint, .ro')) return; D.menu = null; const p = toWorld(e, cv);
      const pin = e.target.closest('[data-pin]');
      if (pin && !D.ro) { e.preventDefault(); const ep = JSON.parse(pin.dataset.pin); D.drag = { kind: 'wire', ep: ep, from: pinXY(ep, D.B), to: null }; return; }
      const mk = e.target.closest('[data-mk]'); if (mk) { const i = +mk.dataset.mk; if (D.tool === 'rm' && !D.ro) { D.conns.splice(i, 1); D.sel = null; return change(); } D.sel = { k: 'c', i: i }; return render(); }
      const ln = e.target.closest('[data-ln]'); if (ln) { const i = +ln.dataset.ln; if (D.tool === 'rm' && !D.ro) { D.conns.splice(i, 1); D.sel = null; return change(); } D.sel = { k: 'c', i: i }; return render(); }
      const bl = e.target.closest('[data-blk]');
      if (bl) { const key = bl.dataset.blk; if (D.tool === 'rm' && !D.ro && key.startsWith('s:')) return removeSplitter(key); D.sel = { k: 'b', key: key }; const b = D.B.find(x => x.key === key); D.drag = { kind: 'blk', key: key, sx: p[0], sy: p[1], ox: b.x, oy: b.y, right: b.right, moved: false }; return render(); }
      if (D.tool === 'spl' && !D.ro) { const key = 's:new' + (D.seq++); D.splitters.push({ key: key, id: null, razao: D.newRazao, code: 'SP novo' }); D.layout[key] = [Math.round(p[0]), Math.round(p[1])]; settle(key); D.sel = { k: 'b', key: key }; D.tool = 'sel'; return change(); }
      D.sel = null; D.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: D.view.x, oy: D.view.y }; render();
    };
    cv.onmousemove = e => {
      const d = D.drag; if (!d) return; const p = toWorld(e, cv);
      if (d.kind === 'pan') { D.view.x = d.ox + e.clientX - d.sx; D.view.y = d.oy + e.clientY - d.sy; cv.querySelector('.world').style.transform = `translate(${D.view.x}px,${D.view.y}px) scale(${D.view.z})`; return; }
      if (d.kind === 'blk' && !D.ro) { const nx = Math.round(d.ox + p[0] - d.sx), ny = Math.round(d.oy + p[1] - d.sy); if (Math.abs(nx - d.ox) + Math.abs(ny - d.oy) < 3 && !d.moved) return; d.moved = true; D.layout[d.key] = d.key.startsWith('c:') ? [nx, ny, d.right ? 'r' : 'l'] : [nx, ny]; render(); return; }
      if (d.kind === 'wire') { d.to = p; render(); }
    };
    cv.onmouseup = e => {
      const d = D.drag; D.drag = null; if (!d) return;
      if (d.kind === 'blk' && d.moved) { settle(d.key); return change(); }
      if (d.kind === 'wire') { const t = document.elementFromPoint(e.clientX, e.clientY); const pin = t && t.closest ? t.closest('[data-pin]') : null; if (pin) connect(d.ep, JSON.parse(pin.dataset.pin)); else render(); }
    };
    cv.oncontextmenu = e => { e.preventDefault(); const mk = e.target.closest('[data-mk]') || e.target.closest('[data-ln]');
      const bk = !mk && e.target.closest('[data-blk]'); if (bk && !D.ro && !bk.dataset.blk.startsWith('s:')) { const r = cv.getBoundingClientRect(); D.sel = { k: 'b', key: bk.dataset.blk }; D.menu = { blk: bk.dataset.blk, x: e.clientX - r.left + 8, y: e.clientY - r.top }; return render(); }
      if (!mk || D.ro) return; const r = cv.getBoundingClientRect(); const i = +(mk.dataset.mk || mk.dataset.ln); if (D.conns[i].cord) return; D.sel = { k: 'c', i: i }; D.menu = { i: i, x: e.clientX - r.left + 8, y: e.clientY - r.top }; render(); };
    cv.onwheel = e => { e.preventDefault(); const r = cv.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top; const z = Math.max(0.25, Math.min(2.5, D.view.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12))); D.view.x = mx - (mx - D.view.x) * z / D.view.z; D.view.y = my - (my - D.view.y) * z / D.view.z; D.view.z = z; render(); };
  }
  function toWorld(e, cv) { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left - D.view.x) / D.view.z, (e.clientY - r.top - D.view.y) / D.view.z]; }
  function connect(a, b) {
    if (epKey(a) === epKey(b)) return render();
    if (a.t === 'f' && b.t === 'f' && a.l === b.l) { D.o.toast('Pinos do mesmo cabo: escolha uma fibra de outro cabo, um splitter ou uma porta.', true); return render(); }
    if (a.t === 'sp' && b.t === 'sp' && a.s === b.s) { D.o.toast('Entrada e saída do mesmo splitter não se ligam.', true); return render(); }
    const busy = connOf(a) ? a : (connOf(b) ? b : null); if (busy) { const c = connOf(busy); D.o.toast('Pino ocupado: ' + epLabel(busy) + ' já está ligado em ' + epLabel(otherEnd(c, busy)) + '. Exclua essa ligação antes.', true); return render(); }
    const cord = a.t !== 'f' && b.t !== 'f';
    // fibra ligada à porta substitui o "fibra a definir" do mapa para aquele cabo
    [[a, b], [b, a]].forEach(([f, p]) => { if (f.t === 'f') D.cablePorts = D.cablePorts.filter(cp => cp.l !== f.l); });
    // aviso (não bloqueio): duas fontes chegando no mesmo splitter/porta pelo sentido calculado
    D.conns.push({ a: a, b: b, splice: cord ? 'conector' : 'fusao', cord: cord }); D.sel = { k: 'c', i: D.conns.length - 1 }; change();
  }
  function removeSplitter(key) { D.splitters = D.splitters.filter(s => s.key !== key); D.conns = D.conns.filter(c => ![c.a, c.b].some(e => e.t === 'sp' && e.s === key)); D.cablePorts = D.cablePorts.filter(cp => !(cp.end.t === 'sp' && cp.end.s === key)); delete D.layout[key]; D.sel = null; change(); }
  function fitView() {
    const cv = document.querySelector('#dg-wrap .cv'); if (!cv || !D.B || !D.B.length) return; const r = cv.getBoundingClientRect();
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; D.B.forEach(b => { const r = obst(b); x0 = Math.min(x0, r.x - 30); y0 = Math.min(y0, r.y - 20); x1 = Math.max(x1, r.x + r.w + 30); y1 = Math.max(y1, r.y + r.h + 20); });
    const z = Math.max(0.25, Math.min(1.2, Math.min((r.width - 40) / (x1 - x0), (r.height - 60) / (y1 - y0)))); D.view = { z: z, x: 20 - x0 * z + Math.max(0, (r.width - 40 - (x1 - x0) * z) / 2), y: 46 - y0 * z }; render();
  }
  function act(a) {
    if (a === 'close') return askClose(() => close());
    if (a === 'full') { if (D.full && D.dirty) return askClose(() => { D.full = false; render(); }, true); D.full = !D.full; render(); return setTimeout(fitView, 30); }
    if (a === 'save') return save();
    if (a === 'tab-editor') { D.tab = 'editor'; return render(); } if (a === 'tab-plan') { D.tab = 'plan'; return render(); }
    if (a === 'print') return window.print();
    if (a.indexOf('tool-') === 0) { D.tool = a.slice(5); D.sel = null; return render(); }
    if (a === 'reorg') { D.layout = {}; change(); return setTimeout(fitView, 30); }
    if (a === 'z+' || a === 'z-') { D.view.z = Math.max(0.25, Math.min(2.5, D.view.z * (a === 'z+' ? 1.2 : 1 / 1.2))); return render(); }
    if (a === 'fit') return fitView();
    if (a === 'flip') { const b = (D.B || []).find(x => x.key === (D.menu || {}).blk); D.menu = null; if (!b) return render(); D.layout[b.key] = [b.x, b.y, b.right ? 'l' : 'r']; return change(); }
    if (a.indexOf('sp-') === 0) { D.conns[D.menu.i].splice = a.slice(3); D.menu = null; return change(); }
    if (a === 'del-conn') { const i = D.menu ? D.menu.i : D.sel.i; D.conns.splice(i, 1); D.menu = null; D.sel = null; return change(); }
    if (a === 'del-spl') return removeSplitter(D.sel.key);
    if (a === 'draft-keep') { loadPayload(D.ask.payload); if (D.ask.base !== D.rev) D.o.toast('O diagrama publicado mudou depois deste rascunho: confira antes de salvar.', true); D.ask = null; D.dirty = true; render(); return setTimeout(fitView, 30); }
    if (a === 'draft-drop') { D.ask = null; fetchJson('POST', '/diagrama/rascunho/descartar', { caixa: D.box.id }); return render(); }
    if (a === 'ask-save') { const then = D.ask.then; D.ask = null; return save(then); }
    if (a === 'ask-drop') { const then = D.ask.then; D.ask = null; D.dirty = false; fetchJson('POST', '/diagrama/rascunho/descartar', { caixa: D.box.id }); buildFromData(); return then(); }
    if (a === 'ask-cont') { D.ask = null; return render(); }
  }
  function askClose(then) { if (D.dirty && !D.ro) { D.ask = { kind: 'close', then: then }; return render(); } then(); }
  function save(then) {
    if (D.ro || !D.dirty) return then ? then() : undefined;
    fetchJson('POST', '/diagrama/salvar', { caixa: D.box.id, token: D.token || '', base_revision: D.rev, payload: JSON.stringify(payload()) }).then(r => {
      if (!r.ok) { D.o.toast(r.message || 'Não foi possível salvar.', true); if (r.lost) { D.ro = true; D.roMsg = r.message; render(); } return; }
      D.rev = r.data.revision; D.dirty = false; D.changed = true; clearTimeout(D.draftT);
      // novas chaves (splitters criados) passam a ser ids do banco
      return fetch(D.api, { credentials: 'same-origin' }).then(x => x.json()).then(j => { D.data = j.data; if (window.MapPower) D.o.power = window.MapPower.build(j.data); const keys = r.data.keys || {}; Object.keys(keys).forEach(k => { if (D.layout[k] && !D.layout['s:' + keys[k]]) D.layout['s:' + keys[k]] = D.layout[k]; }); D.box = D.data.nodes.find(n => n.id === D.box.id) || D.box; buildFromData(); D.o.toast('Diagrama salvo: ' + r.data.resumo + '.', false, true); render(); if (then) then(); });
    });
  }
  function close(silent) {
    clearInterval(D && D.renew); clearTimeout(D && D.draftT);
    if (D && D.token && !D.ro) lock('liberar');
    document.removeEventListener('keydown', onKey, true); window.removeEventListener('beforeunload', onUnload);
    const w = document.getElementById('dg-wrap'); w.hidden = true; w.innerHTML = '';
    const changed = D && D.changed; const o = D && D.o; D = null; if (o && !silent) o.onClose(changed);
  }
  function onKey(e) {
    if (!D) return; const inField = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '');
    if (e.key === 'Escape') { e.stopPropagation(); if (D.ask) { D.ask = null; return render(); } if (D.menu || D.tool !== 'sel') { D.menu = null; D.tool = 'sel'; return render(); } if (D.full) return act('full'); return act('close'); }
    if (!inField && (e.key === 'Delete' || e.key === 'Backspace') && D.sel && !D.ro) { e.preventDefault(); if (D.sel.k === 'c') return act('del-conn'); if (D.sel.k === 'b' && D.sel.key.startsWith('s:')) return removeSplitter(D.sel.key); }
    if ((e.key === 's' || e.key === 'S') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
  }
  function onUnload(e) { if (D && D.dirty && !D.ro) { saveDraft(); e.preventDefault(); e.returnValue = ''; } }

  window.MapDiagram = { open: open, close: () => D && askClose(() => close()), state: () => D };
})();
