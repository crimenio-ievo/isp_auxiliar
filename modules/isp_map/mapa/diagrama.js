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
  const BW = 230, HEAD = 52, ROW = 28, TH = 22, SW = 110, SPL_L = 60, SPL_R = 118, PLUG_GAP = 60, GRID = 10, MAG = 12;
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
  .dgbox .blk .th{height:${TH}px;display:flex;align-items:center;gap:6px;padding:0 12px;font-size:11px;color:#5f6672;background:#f6f3ee;border-top:1px solid #e2e5ea;box-sizing:border-box}.dgbox .blk .th i{font-style:normal;font-weight:800;font-size:10.5px;padding:1px 6px;border-radius:4px;border:1px solid rgba(28,36,48,.35)}.dgbox .blk .th span{flex:1}.dgbox .blk .th.tg{cursor:pointer}.dgbox .blk .th.tg:hover{background:#e9f4ef}
  .dgbox .blk .rw .cli{font-weight:700;color:#127a5b}.dgbox .blk .rw .db{width:42px;flex-shrink:0;font-variant-numeric:tabular-nums;font-weight:600;color:#0e7490}
  .dgbox .spl{position:absolute;width:${SW}px;cursor:move}.dgbox .spl svg{position:absolute;left:0;top:0;overflow:visible}
  .dgbox .spl .lb{position:absolute;left:0;top:-22px;white-space:nowrap;font-size:11px;font-weight:700}
  .dgbox .spl .ra{position:absolute;left:30px;font-size:13px;font-weight:700}
  .dgbox .spl .din{position:absolute;left:-58px;width:50px;text-align:right;font-size:11px;font-weight:700;color:#0e7490}
  .dgbox .spl.bal polygon{fill:#e3f1ef;stroke:#0f766e}.dgbox .spl.unb polygon{fill:#f1f2dc;stroke:#65741a}.dgbox .spl.plug polygon{fill:#eef2f7;stroke:#334155;stroke-dasharray:5 3}.dgbox .spl.plug .lb{color:#334155}.dgbox .spl.sel polygon{stroke:#1c2430}.dgbox .spl.bal .lb,.dgbox .spl.bal .ra{color:#0f766e}.dgbox .spl.unb .lb,.dgbox .spl.unb .ra{color:#65741a}
  .dgbox .spl .ol{position:absolute;left:${SW + 16}px;max-width:${SPL_R - 18}px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;line-height:12px;color:#5f6672}
  .dgbox .spl .ol b{color:#1c2430;font-weight:800}.dgbox .spl .ol i{font-style:normal;font-weight:700;color:#0e7490}.dgbox .spl .ol em{display:inline-block;width:8px;height:8px;border-radius:999px;border:1px solid #1c2430;margin-right:3px;vertical-align:-1px}
  .dgbox .dgpin{position:absolute;pointer-events:auto;width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:999px;border:2px solid #1c2430;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;cursor:crosshair;padding:0;z-index:3}
  .dgbox .dgpin.free{border-style:dashed;border-color:#9aa1ab}.dgbox .dgpin:hover{box-shadow:0 0 0 3px rgba(18,122,91,.35)}
  .dgbox svg.ln{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}.dgbox svg.ln path.hit{pointer-events:stroke;cursor:pointer}
  .dgbox .mkr{position:absolute;padding:0;background:#fff;cursor:pointer;z-index:4}
  .dgbox .hint{position:absolute;left:12px;top:10px;max-width:72%;padding:6px 10px;border-radius:6px;font-size:12px;background:#fff;color:#5f6672;border:1px solid #e2e5ea;z-index:6}
  .dgbox .ro{position:absolute;left:12px;top:10px;padding:7px 12px;border-radius:8px;font-size:12.5px;font-weight:600;background:#fff4cc;color:#5f4300;border:1px solid #f3c969;z-index:6}
  .dgbox .zm{position:absolute;right:12px;bottom:12px;display:flex;align-items:center;gap:4px;padding:4px;border-radius:8px;background:#fff;border:1px solid #e2e5ea;z-index:6}
  .dgbox .ur{position:absolute;left:12px;bottom:12px;display:flex;gap:4px;padding:4px;border-radius:8px;background:#fff;border:1px solid #e2e5ea;z-index:6}.dgbox .ur button{width:34px;height:30px;border:0;border-radius:6px;background:transparent;font-size:18px;cursor:pointer}.dgbox .ur button:hover:not(:disabled){background:#e2f3e8}.dgbox .ur button:disabled{opacity:.35;cursor:default}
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
      layout: {}, splitters: [], conns: [], cablePorts: [], dirty: false, saved: false, changed: false, sel: null, tool: 'sel', newRazao: '1x8', view: { x: 40, y: 50, z: 0.8 }, drag: null, menu: null, tab: 'editor', full: false, seq: 1, ask: null, undoS: [], redoS: [], snap: null, base: null };
    const w = document.getElementById('dg-wrap'); w.hidden = false;
    w.innerHTML = '<div class="dgbox"><header><b>Diagrama · carregando…</b></header></div>';
    fetchJson('GET', '/diagrama?caixa=' + o.box.id).then(r => {
      if (!r.ok) { close(true); return o.toast(r.message || 'Não foi possível abrir o diagrama.', true); }
      D.rev = r.data.revision; D.saved = r.data.revision > 0; D.layout = r.data.layout || {};
      buildFromData(); fixLayout(); resetHistory(true);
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
  /** Rodada 4, item 5: porta de atendimento onde o splitter conectorizado está plugado (attrs conectorizado + porta_id). */
  const plugOfNode = n => { const a = (n && n.attrs_json) || {}; return a.conectorizado && a.porta_id != null ? +a.porta_id : null; };
  const plugAt = pid => D.splitters.find(s => s.plug === pid) || null;
  /** Rótulo do ponto de cliente da saída n do splitter plugado: "P16·S1". */
  const plugOutLabel = (s, n) => { const p = P(s.plug); return 'P' + (p ? p.port_num : '?') + '·S' + n; };
  /** Ponta de diagrama para uma porta do banco. */
  function epOfPort(pid) { const p = P(pid); if (!p) return null; const n = N(p.node_id); if (n && n.node_type === 'splitter') return { t: 'sp', s: 's:' + n.id, r: p.port_role === 'spl_in' ? 'in' : 'out', n: p.port_num }; return { t: 'p', p: p.id }; }
  function buildFromData() {
    const box = D.box; const boxSet = [box.id].concat(splKids().map(s => s.id));
    D.splitters = splKids().map(s => ({ key: 's:' + s.id, id: s.id, razao: String((s.attrs_json || {}).razao || '1x8'), code: s.code || 'SP', plug: plugOfNode(s) }));
    D.cables = D.data.links.filter(l => l.medium === 'fibra' && l.link_type !== 'cordao' && (boxSet.indexOf(l.from_node_id) >= 0 || boxSet.indexOf(l.to_node_id) >= 0));
    D.conns = []; D.cablePorts = [];
    D.data.links.filter(l => l.link_type === 'cordao' && boxSet.indexOf(l.from_node_id) >= 0 && boxSet.indexOf(l.to_node_id) >= 0).forEach(l => { const a = epOfPort(l.from_port_id), b = epOfPort(l.to_port_id); if (a && b) D.conns.push({ a: a, b: b, splice: 'conector', cord: true }); });
    const fcs = (D.data.fiber_connections || []).filter(fc => fc.box_node_id === box.id);
    fcs.forEach(fc => { const a = fc.a_link_id ? { t: 'f', l: fc.a_link_id, f: fc.a_fiber } : epOfPort(fc.a_port_id); const b = fc.b_link_id ? { t: 'f', l: fc.b_link_id, f: fc.b_fiber } : epOfPort(fc.b_port_id); if (a && b) D.conns.push({ a: a, b: b, splice: fc.splice || 'fusao' }); });
    D.cables.forEach(l => ['from', 'to'].forEach(s => { const pid = l[s + '_port_id']; if (pid == null || boxSet.indexOf(l[s + '_node_id']) < 0) return; if (fcs.some(fc => fc.a_link_id === l.id || fc.b_link_id === l.id)) return; const ep = epOfPort(pid); if (ep) D.cablePorts.push({ l: l.id, end: ep }); }));
  }
  function payload() { return { v: 1, layout: D.layout, splitters: D.splitters.map(s => ({ key: s.key, id: s.id, razao: s.razao, plug: s.plug || null })), conns: D.conns.map(c => ({ a: c.a, b: c.b, splice: c.splice })), cable_ports: D.cablePorts }; }
  function loadPayload(p) {
    D.layout = p.layout || {}; D.splitters = (p.splitters || []).map(s => ({ key: s.key, id: s.id, razao: s.razao, code: s.id ? ((N(s.id) || {}).code || 'SP') : 'SP novo', plug: s.plug != null ? +s.plug : (s.id ? plugOfNode(N(s.id)) : null) }));
    D.conns = (p.conns || []).map(c => ({ a: c.a, b: c.b, splice: c.splice, cord: c.a.t !== 'f' && c.b.t !== 'f' })); D.cablePorts = p.cable_ports || [];
    D.splitters.forEach(s => { const m = /^s:new(\d+)$/.exec(s.key); if (m) D.seq = Math.max(D.seq, +m[1] + 1); });
  }
  /* Desfazer/refazer local (antes de salvar): fotografia do estado editável depois de cada ação. */
  const snapOf = () => JSON.stringify({ splitters: D.splitters.map(s => ({ key: s.key, id: s.id, razao: s.razao, code: s.code, plug: s.plug || null })), conns: D.conns, cablePorts: D.cablePorts, layout: D.layout, seq: D.seq });
  function resetHistory(clean) { D.undoS = []; D.redoS = []; D.snap = snapOf(); if (clean) D.base = D.snap; }
  function restore(js) { const o = JSON.parse(js); D.splitters = o.splitters; D.conns = o.conns; D.cablePorts = o.cablePorts; D.layout = o.layout; D.seq = o.seq; D.snap = js; D.sel = null; D.menu = null; }
  function change(label) {
    fixLayout(); const now = snapOf(); if (D.snap != null && now !== D.snap) { D.undoS.push({ s: D.snap, label: label || 'alteração' }); if (D.undoS.length > 200) D.undoS.shift(); D.redoS = []; }
    D.snap = now; afterEdit();
  }
  function afterEdit() { D.dirty = D.base == null || D.snap !== D.base; D.changed = true; clearTimeout(D.draftT); if (!D.ro && D.dirty) D.draftT = setTimeout(saveDraft, 1500); render(); }
  function undoLocal(redo) {
    if (D.ro) return; const from = redo ? D.redoS : D.undoS, to = redo ? D.undoS : D.redoS; const it = from.pop(); if (!it) return;
    to.push({ s: D.snap, label: it.label }); restore(it.s); D.o.toast((redo ? 'Refeito: ' : 'Desfeito: ') + it.label, false); afterEdit();
    if (!D.dirty && D.draftAt) { fetchJson('POST', '/diagrama/rascunho/descartar', { caixa: D.box.id }); D.draftAt = null; }
  }
  function saveDraft() { if (D.ro || !D.dirty) return; const DD = D; D.draftP = fetchJson('POST', '/diagrama/rascunho', { caixa: D.box.id, base_revision: D.rev, payload: JSON.stringify(payload()) }).then(r => { if (r.ok && D === DD) { D.draftAt = r.data.saved_at; renderHead(); } }); }

  /* ================= geometria ================= */
  // Colunas: cabos que chegam | splitters (um nível de cascata por coluna) | cabos que saem e portas de atendimento.
  // PAD: folga mínima entre blocos, para caber o trecho reto do pino e um corredor de linhas
  const GAPC = 120, GAPV = 44, PAD = 44;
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
    const pad = PAD; if (!clash(b, others, pad)) return [b.x, b.y];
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
    const cables = D.cables.slice().sort(byCode).map(l => { const fo = Math.max(1, Math.min(l.fiber_count || 1, 144)); const g = tubeGeom(l, fo); return { key: 'c:' + l.id, kind: 'cable', l: l, w: BW, h: HEAD + g.h + 8, rows: fo, dir: cableDir(l), tubes: g.tubes, fy: g.fy }; });
    const fo = portsOf(D.box.id).filter(p => p.port_role === 'fo');
    const ports = fo.length ? { key: 'p:box', kind: 'ports', w: BW, h: HEAD + fo.length * ROW + 8, rows: fo.length, ports: fo } : null;
    const spls = D.splitters.map(s => { const nOut = outsOf(s.razao); return { key: s.key, kind: 'spl', s: s, w: SW, h: 48 + (nOut - 1) * splGap(s.razao), nOut: nOut }; });
    const all = cables.concat(ports ? [ports] : [], spls);
    const placed = [];
    // 1) posições gravadas (arrastadas pelo usuário) primeiro
    all.forEach(b => { const p = lay[b.key]; if (!p) return; b.x = p[0]; b.y = p[1]; b.right = b.kind === 'spl' ? false : (p[2] === 'r' ? true : (p[2] === 'l' ? false : b.kind === 'ports')); b.manual = true; placed.push(b); });
    // 2) disposição automática (rodada 4, item 4), sem sobrepor nada:
    //    - FAIXA DOS CABOS no alto: os que chegam à esquerda; os que saem à direita NA MESMA ALTURA do cabo de onde vêm as
    //      passantes (a fibra n de um na linha da fibra n do outro: passante = linha reta horizontal);
    //    - ABAIXO da faixa: splitters (uma coluna por nível de cascata) e o bloco de portas de atendimento à direita, com a
    //      saída n do splitter na altura da porta ligada a ela (linhas retas). A fibra que desce para o splitter sai do pino
    //      e desce pelo corredor junto do bloco do cabo (o roteamento faz o resto).
    const lv = splLevels(); const casc = spls.filter(b => !b.s.plug); const nLv = casc.length ? Math.max.apply(null, casc.map(b => lv[b.key])) + 1 : 0;
    const colX = k => BW + GAPC + SPL_L + k * (SPL_L + SW + SPL_R + GAPC);
    const rightX = nLv ? colX(nLv) - SPL_L : BW + 2 * GAPC + 60;
    const srcY = (b, eps) => { let best = null; eps.forEach(ep => { const c = connOf(ep); if (!c) return; const o = otherEnd(c, ep); const xy = pinXY(o, placed); if (xy && (best == null || xy[1] < best[1])) best = [xy[1], pinOff(b, ep)]; }); return best; };
    const stack = (list, x, right, y0) => {
      let cursor = y0 || 0; list.forEach(b => {
        if (b.manual) return; const s = b.srcY; let y = s ? Math.max(cursor, Math.round(s[0] - s[1])) : cursor;
        b.x = x; b.y = y; b.right = right;
        for (let g = 0; g < 200; g++) { const o = clash(b, placed, PAD); if (!o) break; const ro = obst(o), r = obst(b); b.y = ro.y + ro.h + GAPV + (b.y - r.y); }
        placed.push(b); const r = obst(b); cursor = r.y + r.h + GAPV + (b.y - r.y);
      });
    };
    const isLeft = b => b.dir === 'in' || (b.dir == null && ids.indexOf(b.l.to_node_id) >= 0 && ids.indexOf(b.l.from_node_id) < 0);
    const fibEps = b => Array.from({ length: b.rows }, (_, i) => ({ t: 'f', l: b.l.id, f: i + 1 }));
    stack(cables.filter(isLeft), 0, false, 0);
    // cabos que saem: alinhados à fibra do cabo que chega (só ligações fibra↔fibra já posicionadas contam)
    const outs = cables.filter(b => !isLeft(b)); outs.forEach(b => { b.srcY = srcY(b, fibEps(b)); });
    outs.sort((a, b) => (a.srcY ? a.srcY[0] - a.srcY[1] : 1e9) - (b.srcY ? b.srcY[0] - b.srcY[1] : 1e9) || byCode(a.l, b.l)); stack(outs, rightX, true, 0);
    const band = placed.filter(b => b.kind === 'cable'); const bandBottom = band.length ? Math.max.apply(null, band.map(b => obst(b).y + obst(b).h)) : -GAPV;
    for (let k = 0; k < nLv; k++) {
      const col = casc.filter(b => lv[b.key] === k); col.forEach(b => { b.srcY = srcY(b, [{ t: 'sp', s: b.key, r: 'in', n: 1 }]); });
      col.sort((a, b) => (a.srcY ? a.srcY[0] : 1e9) - (b.srcY ? b.srcY[0] : 1e9) || byCode(a.s, b.s)); stack(col, colX(k), false, bandBottom + GAPV + 24 + 40);
    }
    if (ports) { ports.srcY = srcY(ports, ports.ports.map(p => ({ t: 'p', p: p.id }))); stack([ports], rightX, true, bandBottom + GAPV); }
    // splitter conectorizado (rodada 4, item 5): do lado externo do bloco de portas, entrada na altura da porta dele
    if (ports && ports.x != null) spls.filter(b => b.s.plug).forEach(b => { const i = ports.ports.findIndex(p => p.id === b.s.plug); if (i < 0) return; b.srcY = [ports.y + pinOff(ports, { t: 'p', p: b.s.plug }), b.h / 2]; stack([b], ports.right ? ports.x + BW + PLUG_GAP : ports.x - PLUG_GAP - SW, false, 0); });
    return cables.concat(ports ? [ports] : [], spls);
  }
  /** Rodada 3, item 5: todo bloco sem posição recebe a da disposição automática UMA vez e ela fica gravada no layout;
   *  depois disso nenhuma mudança move bloco que o usuário não arrastou (só "Reorganizar" refaz). */
  function fixLayout() {
    const B = blocks(); B.forEach(b => { if (D.layout[b.key]) return; D.layout[b.key] = b.kind === 'spl' ? [b.x, b.y] : [b.x, b.y, b.right ? 'r' : 'l']; });
  }
  /** Distância vertical do topo do bloco até o pino. */
  /** Rodada 3, item 6: cabo acima de 12FO aparece por tubo (6 ou 12 fibras, attrs_json.tubo_fibras; padrão 12).
   *  A fibra continua numerada em sequência (F1..F48) no modelo; "T2·F3" é só o rótulo. */
  function tubeSize(l) { if (!l || (+l.fiber_count || 0) <= 12) return 0; return +((l.attrs_json || {}).tubo_fibras) === 6 ? 6 : 12; }
  function fiberTag(l, f) { const ts = tubeSize(l); if (!ts) return { t: 0, k: f, txt: 'F' + f, col: ABNT[(f - 1) % 12] }; const t = Math.ceil(f / ts), k = f - (t - 1) * ts; return { t: t, k: k, txt: 'T' + t + '·F' + k, col: ABNT[(k - 1) % 12], tcol: ABNT[(t - 1) % 12] }; }
  /** Tubo com alguma ligação fica sempre aberto; tubo vazio começa recolhido e abre/fecha no clique do cabeçalho. */
  function tubeUsed(l, t, ts) { for (let f = (t - 1) * ts + 1; f <= Math.min(t * ts, l.fiber_count); f++) if (connOf({ t: 'f', l: l.id, f: f })) return true; return false; }
  function tubeGeom(l, fo) {
    const ts = tubeSize(l); if (!ts) { const fy = {}; for (let f = 1; f <= fo; f++) fy[f] = (f - 1) * ROW; return { h: fo * ROW, tubes: null, fy: fy }; }
    const tubes = [], fy = {}; let y = 0; D.tubeOpen = D.tubeOpen || {};
    for (let t = 1; (t - 1) * ts < fo; t++) { const used = tubeUsed(l, t, ts); if (used) D.tubeOpen[l.id + ':' + t] = true; const open = !!D.tubeOpen[l.id + ':' + t]; const a = (t - 1) * ts + 1, z = Math.min(t * ts, fo);
      tubes.push({ t: t, a: a, z: z, y: y, open: open, used: used }); y += TH;
      for (let f = a; f <= z; f++) { fy[f] = open ? y : null; if (open) y += ROW; } }
    return { h: y, tubes: tubes, fy: fy };
  }
  function pinOff(b, ep) {
    if (ep.t === 'f') { const y = b.fy ? b.fy[ep.f] : null; if (y != null) return HEAD + y + ROW / 2; const t = (b.tubes || []).find(x => ep.f >= x.a && ep.f <= x.z); return HEAD + (t ? t.y + TH / 2 : (ep.f - 1) * ROW + ROW / 2); }
    if (ep.t === 'sp') return ep.r === 'in' ? b.h / 2 : 24 + (ep.n - 1) * splGap(b.s.razao);
    const i = b.ports.findIndex(p => p.id === ep.p); return HEAD + Math.max(0, i) * ROW + ROW / 2;
  }
  /** Distância entre saídas: o desbalanceado ganha mais espaço para "1 · 20 %". */
  const splGap = r => /^1x/.test(r) ? ROW : 2 * ROW;
  /** % da saída n do desbalanceado (coerente com splLossLocal: saída 1 = primeiro número da razão). */
  const outPct = (r, n) => { const m = /^(\d+)\/(\d+)$/.exec(r || ''); return m ? +m[n === 1 ? 1 : 2] : null; };
  const pctRole = p => p < 50 ? 'derivação' : (p > 50 ? 'passagem' : 'divisão igual');
  const outsOf = r => /^1x(\d+)$/.test(r) ? +/^1x(\d+)$/.exec(r)[1] : 2;
  function pinXY(ep, B) {
    if (ep.t === 'f') { const b = B.find(x => x.key === 'c:' + ep.l); if (!b || b.x == null) return null; return [b.right ? b.x : b.x + BW, b.y + pinOff(b, ep)]; }
    if (ep.t === 'sp') { const b = B.find(x => x.key === ep.s); if (!b || b.x == null) return null; return [ep.r === 'in' ? b.x : b.x + SW, b.y + pinOff(b, ep)]; }
    const b = B.find(x => x.key === 'p:box'); if (!b || b.x == null) return null; const i = b.ports.findIndex(p => p.id === ep.p); return i < 0 ? null : [b.right ? b.x : b.x + BW, b.y + pinOff(b, ep)];
  }
  /**
   * Rodada 4, item 6: ao soltar, o bloco fica na grade de 10 px; se um pino ligado dele ficar a até 12 px do nível do
   * pino do outro lado (outro bloco), o bloco encaixa nesse nível (a linha fica reta). Só o bloco solto se move.
   * rawY = topo do bloco onde o mouse soltou (sem a grade), para medir a diferença real.
   */
  function magnet(key, rawY) {
    const B = blocks(); const b = B.find(x => x.key === key); if (!b) return; const lay = D.layout[key]; if (!lay) return;
    const eps = b.kind === 'cable' ? Array.from({ length: b.rows }, (_, i) => ({ t: 'f', l: b.l.id, f: i + 1 })).filter(ep => !b.fy || b.fy[ep.f] != null)
      : b.kind === 'spl' ? [{ t: 'sp', s: b.s.key, r: 'in', n: 1 }].concat(Array.from({ length: b.nOut }, (_, i) => ({ t: 'sp', s: b.s.key, r: 'out', n: i + 1 }))) : b.ports.map(p => ({ t: 'p', p: p.id }));
    const keyOf = ep => ep.t === 'f' ? 'c:' + ep.l : (ep.t === 'sp' ? ep.s : 'p:box');
    const targets = [];
    eps.forEach(ep => { const c = connOf(ep); if (!c) return; const o = otherEnd(c, ep); if (keyOf(o) === key) return; const xy = pinXY(o, B); if (xy) targets.push([pinOff(b, ep), xy[1]]); });
    // splitter conectorizado: a entrada encaixa na altura da porta dele (e a porta, na da entrada)
    if (b.kind === 'spl' && b.s.plug) { const pb = B.find(x => x.key === 'p:box'); if (pb && pb.x != null) targets.push([b.h / 2, pb.y + pinOff(pb, { t: 'p', p: b.s.plug })]); }
    if (b.kind === 'ports') D.splitters.filter(sp => sp.plug).forEach(sp => { const sb = B.find(x => x.key === sp.key); if (sb && sb.x != null) targets.push([pinOff(b, { t: 'p', p: sp.plug }), sb.y + sb.h / 2]); });
    let best = null; targets.forEach(([off, ty]) => { const dy = ty - (rawY + off); if (Math.abs(dy) <= MAG && (best == null || Math.abs(dy) < Math.abs(best[0]))) best = [dy, ty - off]; });
    if (best) lay[1] = Math.round(best[1] * 10) / 10;
  }
  /** Depois de soltar/criar um bloco: afasta de quem estiver embaixo e grava o lado dos pinos pela metade do diagrama. */
  function settle(key) {
    const B = blocks(); const b = B.find(x => x.key === key); if (!b) return; const others = B.filter(x => x !== b);
    let p = freeSpot(b, others);
    // rodada 4, item 6: empurrado para um lugar livre, continua na grade de 10 px (se a grade não colidir)
    if (p[0] !== b.x || p[1] !== b.y) { const g = [Math.round(p[0] / GRID) * GRID, Math.ceil(p[1] / GRID) * GRID]; if (!clash(Object.assign({}, b, { x: g[0], y: g[1] }), others, PAD)) p = g; }
    b.x = p[0]; b.y = p[1];
    if (b.kind === 'spl') { D.layout[key] = [p[0], p[1]]; return; }
    const x0 = Math.min.apply(null, B.map(o => o.x)), x1 = Math.max.apply(null, B.map(o => o.x + o.w));
    D.layout[key] = [p[0], p[1], b.x + b.w / 2 < (x0 + x1) / 2 ? 'l' : 'r'];
  }
  /* ================= roteamento ortogonal (próprio, sem biblioteca) =================
   * Cada linha sai do pino por um trecho reto curto para fora do bloco (passando pelos rótulos), anda por uma grade
   * ortogonal (passo de 10 px, mais as linhas exatas dos pinos) com A* que evita blocos e splitters (com folga),
   * penaliza curvas, trechos já usados por outra linha (faixas separadas) e cruzamentos, e termina no centro do pino. */
  const STEP = 10, MARG = 12, STUB = 20;
  function pinInfo(ep, B) {
    const xy = pinXY(ep, B); if (!xy) return null;
    if (ep.t === 'sp') return ep.r === 'in' ? { x: xy[0], y: xy[1], d: -1, stub: SPL_L + MARG + 6 } : { x: xy[0], y: xy[1], d: 1, stub: SPL_R + MARG + 6 };
    const b = B.find(x => x.key === (ep.t === 'f' ? 'c:' + ep.l : 'p:box')); return b ? { x: xy[0], y: xy[1], d: b.right ? -1 : 1, stub: STUB } : null;
  }
  function routeAll(B) {
    const items = [];
    D.conns.forEach((c, i) => { const a = pinInfo(c.a, B), b = pinInfo(c.b, B); if (a && b) items.push({ id: 'c' + i, key: 'c:' + epKey(c.a) + '|' + epKey(c.b), a: a, b: b }); });
    D.cablePorts.forEach((cp, j) => { const bl = B.find(x => x.key === 'c:' + cp.l); const b = pinInfo(cp.end, B); if (!bl || !b) return; items.push({ id: 'p' + j, key: 'p:' + cp.l + '|' + epKey(cp.end), a: { x: bl.right ? bl.x : bl.x + BW, y: bl.y + HEAD / 2, d: bl.right ? -1 : 1, stub: STUB }, b: b }); });
    const sig = JSON.stringify([B.map(b => [b.key, b.x, b.y, b.h, b.right]), items.map(t => [t.id, t.a.x, t.a.y, t.b.x, t.b.y])]);
    if (D.rcache && D.rcache.sig === sig) return D.rcache.paths;
    const paths = {};
    if (!items.length) { D.rcache = { sig: sig, paths: paths }; return paths; }
    items.forEach(t => [t.a, t.b].forEach(p => { p.sx = p.x + p.d * p.stub; }));
    const O = B.map(b => { const r = obst(b); return [r.x - MARG, r.y - MARG, r.x + r.w + MARG, r.y + r.h + MARG]; });
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    O.forEach(o => { x0 = Math.min(x0, o[0]); y0 = Math.min(y0, o[1]); x1 = Math.max(x1, o[2]); y1 = Math.max(y1, o[3]); });
    items.forEach(t => [t.a, t.b].forEach(p => { x0 = Math.min(x0, p.sx); x1 = Math.max(x1, p.sx); }));
    x0 -= 60; y0 -= 60; x1 += 60; y1 += 60;
    const axis = (lo, hi, extra) => { const ex = Array.from(new Set(extra)).sort((a, b) => a - b); const out = ex.slice(); let k = 0;
      for (let v = Math.floor(lo / STEP) * STEP; v <= hi; v += STEP) { while (k < ex.length && ex[k] < v - 4) k++; if ((k < ex.length && Math.abs(ex[k] - v) < 4) || (k > 0 && Math.abs(ex[k - 1] - v) < 4)) continue; out.push(v); }
      return out.sort((a, b) => a - b); };
    const X = axis(x0, x1, items.reduce((a, t) => a.concat([t.a.sx, t.b.sx]), [])), Y = axis(y0, y1, items.reduce((a, t) => a.concat([t.a.y, t.b.y]), []));
    const nx = X.length, ny = Y.length, NN = nx * ny; const idx = (i, j) => j * nx + i;
    const find = (A, v) => { let lo = 0, hi = A.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (A[m] < v) lo = m + 1; else hi = m; } return lo; };
    const blocked = new Uint8Array(NN); const stubOf = new Int32Array(NN).fill(-1);
    O.forEach(o => { for (let i = find(X, o[0]); i < nx && X[i] < o[2]; i++) { if (X[i] <= o[0]) continue; for (let j = find(Y, o[1]); j < ny && Y[j] < o[3]; j++) if (Y[j] > o[1]) blocked[idx(i, j)] = 1; } });
    items.forEach((t, k) => [t.a, t.b].forEach(p => { const j = find(Y, p.y); const lo = Math.min(p.x, p.sx), hi = Math.max(p.x, p.sx); for (let i = find(X, lo); i < nx && X[i] <= hi; i++) stubOf[idx(i, j)] = k; }));
    const useH = new Uint16Array(NN), useV = new Uint16Array(NN); // trecho (i,j)→(i+1,j) e (i,j)→(i,j+1) já usados
    const nodeH = new Uint16Array(NN), nodeV = new Uint16Array(NN);
    // Item 5: ligação cujas pontas não mudaram mantém o traçado (se nenhum bloco caiu em cima dele); só as afetadas são
    // roteadas de novo, e evitam os trechos das que ficaram.
    const prevKeep = D.rkeep || {}; const keep = {}; const isig = t => [t.a.x, t.a.y, t.a.d, t.a.stub, t.b.x, t.b.y, t.b.d, t.b.stub].join(',');
    const R0 = B.map(b => obst(b));
    const crossesBlock = P => { for (let q = 2; q < P.length - 1; q++) { const [x1, y1] = P[q - 1], [x2, y2] = P[q]; for (const r of R0) { const l = r.x + 1, rr = r.x + r.w - 1, tp = r.y + 1, bo = r.y + r.h - 1;
      if (Math.abs(y1 - y2) < 0.01 ? (y1 > tp && y1 < bo && Math.max(x1, x2) > l && Math.min(x1, x2) < rr) : (x1 > l && x1 < rr && Math.max(y1, y2) > tp && Math.min(y1, y2) < bo)) return true; } } return false; };
    const at = (A, v) => { const k = find(A, v); return k < A.length && Math.abs(A[k] - v) < 0.01 ? k : -1; };
    const mark = P => { for (let q = 2; q < P.length - 1; q++) { const [x1, y1] = P[q - 1], [x2, y2] = P[q];
      if (Math.abs(y1 - y2) < 0.01) { const j = at(Y, y1), i0 = at(X, Math.min(x1, x2)), i1 = at(X, Math.max(x1, x2)); if (j < 0 || i0 < 0 || i1 < 0) continue; for (let i = i0; i < i1; i++) { useH[idx(i, j)]++; nodeH[idx(i, j)]++; nodeH[idx(i + 1, j)]++; } }
      else { const i = at(X, x1), j0 = at(Y, Math.min(y1, y2)), j1 = at(Y, Math.max(y1, y2)); if (i < 0 || j0 < 0 || j1 < 0) continue; for (let j = j0; j < j1; j++) { useV[idx(i, j)]++; nodeV[idx(i, j)]++; nodeV[idx(i, j + 1)]++; } } } };
    const todo = [];
    items.forEach((t, k) => { const pv = prevKeep[t.key]; if (pv && pv.sig === isig(t) && !crossesBlock(pv.pts)) { paths[t.id] = pv.pts; keep[t.key] = pv; mark(pv.pts); } else todo.push(k); });
    const order = todo.sort((p, q) => { const a = items[p], b = items[q]; return (Math.abs(a.a.sx - a.b.sx) + Math.abs(a.a.y - a.b.y)) - (Math.abs(b.a.sx - b.b.sx) + Math.abs(b.a.y - b.b.y)); });
    const BEND = 30;
    order.forEach(k => {
      const t = items[k]; const si = idx(find(X, t.a.sx), find(Y, t.a.y)), gi = idx(find(X, t.b.sx), find(Y, t.b.y));
      const free = n => n === si || n === gi || (!blocked[n] && (stubOf[n] < 0 || stubOf[n] === k));
      const g = new Float64Array(NN * 2).fill(Infinity), prev = new Int32Array(NN * 2).fill(-1); const gx = X[gi % nx], gy = Y[(gi / nx) | 0];
      const heap = []; const push = (f, st) => { heap.push([f, st]); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; } };
      const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let c = 0; for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m; } } return top; };
      const h = n => Math.abs(X[n % nx] - gx) + Math.abs(Y[(n / nx) | 0] - gy);
      g[si * 2] = 0; push(h(si), si * 2); let found = -1, it = 0;
      while (heap.length && it++ < 400000) {
        const [f, st] = pop(); const n = st >> 1, dir = st & 1; const gc = g[st]; if (f - h(n) > gc + 1e-6) continue;
        if (n === gi) { found = st; break; }
        const i = n % nx, j = (n / nx) | 0;
        [[i + 1, j, 0], [i - 1, j, 0], [i, j + 1, 1], [i, j - 1, 1]].forEach(([a, b, d]) => {
          if (a < 0 || b < 0 || a >= nx || b >= ny) return; const m = idx(a, b); if (!free(m)) return;
          const len = d ? Math.abs(Y[b] - Y[j]) : Math.abs(X[a] - X[i]); const eu = d ? useV[idx(i, Math.min(j, b))] : useH[idx(Math.min(i, a), j)];
          const cost = gc + len + (d !== dir ? BEND : 0) + eu * (len * 6 + 40) + (d ? nodeH[m] : nodeV[m]) * 10;
          const s2 = m * 2 + d; if (cost < g[s2] - 1e-6) { g[s2] = cost; prev[s2] = st; push(cost + h(m) + (m === gi && d ? BEND : 0), s2); }
        });
      }
      let pts;
      if (found >= 0) {
        const nodes = []; for (let st = found; st >= 0; st = prev[st]) nodes.push(st >> 1); nodes.reverse();
        for (let q = 1; q < nodes.length; q++) { const a = nodes[q - 1], b = nodes[q]; const ia = a % nx, ja = (a / nx) | 0, ib = b % nx, jb = (b / nx) | 0;
          if (ja === jb) { useH[idx(Math.min(ia, ib), ja)]++; nodeH[a]++; nodeH[b]++; } else { useV[idx(ia, Math.min(ja, jb))]++; nodeV[a]++; nodeV[b]++; } }
        pts = [[t.a.x, t.a.y]].concat(nodes.map(n => [X[n % nx], Y[(n / nx) | 0]]), [[t.b.x, t.b.y]]);
      } else { const mx = (t.a.sx + t.b.sx) / 2; pts = [[t.a.x, t.a.y], [t.a.sx, t.a.y], [mx, t.a.y], [mx, t.b.y], [t.b.sx, t.b.y], [t.b.x, t.b.y]]; }
      paths[t.id] = simplify(pts); keep[t.key] = { sig: isig(t), pts: paths[t.id] };
    });
    D.rkeep = keep; D.rcache = { sig: sig, paths: paths }; return paths;
  }
  function simplify(P) { const o = []; P.forEach(p => { if (o.length && Math.abs(o[o.length - 1][0] - p[0]) < 1e-6 && Math.abs(o[o.length - 1][1] - p[1]) < 1e-6) return; if (o.length >= 2) { const a = o[o.length - 2], b = o[o.length - 1]; if ((Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(b[0] - p[0]) < 1e-6) || (Math.abs(a[1] - b[1]) < 1e-6 && Math.abs(b[1] - p[1]) < 1e-6)) o.pop(); } o.push(p); }); return o; }
  const pathD = P => P.map((p, k) => (k ? 'L' : 'M') + (+p[0].toFixed(2)) + ' ' + (+p[1].toFixed(2))).join(' ');
  /** Divide a polilinha no meio do comprimento: [do início ao meio, do meio ao fim]. */
  function splitAtHalf(P) {
    let tot = 0; for (let k = 1; k < P.length; k++) tot += Math.abs(P[k][0] - P[k - 1][0]) + Math.abs(P[k][1] - P[k - 1][1]);
    let acc = 0; for (let k = 1; k < P.length; k++) { const sl = Math.abs(P[k][0] - P[k - 1][0]) + Math.abs(P[k][1] - P[k - 1][1]);
      if (acc + sl >= tot / 2) { const t = sl ? (tot / 2 - acc) / sl : 0; const m = [P[k - 1][0] + (P[k][0] - P[k - 1][0]) * t, P[k - 1][1] + (P[k][1] - P[k - 1][1]) * t]; return [P.slice(0, k).concat([m]), [m].concat(P.slice(k))]; }
      acc += sl; }
    return [P, [P[P.length - 1]]];
  }
  /** Marcador de emenda: fibra ↔ fibra no meio do comprimento do caminho; os demais no trecho interno mais longo, sem encostar em outro marcador. */
  function markerSpots(paths) {
    const out = {}, used = [];
    D.conns.forEach((c, i) => { const P = paths['c' + i]; if (!P || c.cord || c.a.t !== 'f' || c.b.t !== 'f') return; const m = splitAtHalf(P)[1][0]; used.push(m); out[i] = m; });
    D.conns.forEach((c, i) => {
      const P = paths['c' + i]; if (!P || c.cord || (c.a.t === 'f' && c.b.t === 'f')) return; const cands = [];
      const segs = []; for (let k = 1; k < P.length; k++) segs.push([P[k - 1], P[k], Math.abs(P[k][0] - P[k - 1][0]) + Math.abs(P[k][1] - P[k - 1][1]), k]);
      const inner = segs.length > 2 ? segs.slice(1, -1) : segs; inner.sort((a, b) => b[2] - a[2]);
      inner.forEach(([a, b, len]) => { const n = Math.max(1, Math.floor(len / 12)); for (let q = 0; q <= n; q++) { const t = 0.5 + (q % 2 ? 1 : -1) * Math.ceil(q / 2) / n * 0.5; if (t < 0 || t > 1) continue; cands.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); } });
      const p = cands.find(q => used.every(u => Math.abs(u[0] - q[0]) > 20 || Math.abs(u[1] - q[1]) > 20)) || cands[0]; if (!p) return; used.push(p); out[i] = p;
    });
    return out;
  }
  const epKey = e => e.t === 'f' ? 'f:' + e.l + ':' + e.f : (e.t === 'sp' ? 'sp:' + e.s + ':' + e.r + ':' + (e.r === 'in' ? 1 : e.n) : 'p:' + e.p);
  const connOf = ep => { const k = epKey(ep); return D.conns.find(c => epKey(c.a) === k || epKey(c.b) === k) || null; };
  const otherEnd = (c, ep) => epKey(c.a) === epKey(ep) ? c.b : c.a;
  function epLabel(ep) {
    if (ep.t === 'f') { const l = D.cables.find(x => x.id === ep.l); const g = fiberTag(l, ep.f); return (l ? l.code : 'cabo') + ' · ' + g.txt + ' ' + g.col[0] + (g.t ? ' (F' + ep.f + ')' : ''); }
    if (ep.t === 'sp') { const s = D.splitters.find(x => x.key === ep.s); const r = s ? s.razao : ''; const pc = outPct(r, ep.n); if (s && s.plug && ep.r === 'out') return plugOutLabel(s, ep.n) + ' · ' + s.code + ' conectorizado' + (pc == null ? '' : ' · ' + pc + ' %'); return (s ? s.code : 'SP') + ' · ' + (ep.r === 'in' ? (s && s.plug ? 'entrada (plugada na ' + ((P(s.plug) || {}).label || 'porta') + ')' : 'entrada') : 'saída ' + ep.n + (pc == null ? '' : ' · ' + pc + ' % (' + pctRole(pc) + ')')); }
    const p = P(ep.p); return D.box.code + ' · ' + (p ? p.label : 'porta');
  }

  /** Rótulo curto do outro lado de uma ligação (ao lado da saída do splitter), com a cor da fibra quando houver. */
  function shortLabel(ep) {
    if (ep.t === 'f') { const l = D.cables.find(x => x.id === ep.l); const g = fiberTag(l, ep.f); return [(l ? l.code : 'cabo') + ' ' + g.txt, g.col[1]]; }
    if (ep.t === 'sp') { const s = D.splitters.find(x => x.key === ep.s); return [(s ? s.code : 'SP') + (ep.r === 'in' ? ' E' : ' S' + ep.n), null]; }
    const p = P(ep.p); return [(D.box.code || '') + ' P' + (p ? p.port_num : '?'), null];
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
      // rodada 3, item 4: no cabo que chega, só as fibras que de fato levam sinal (ver litFibers em power.js)
      if (arriveSide(l)) { const lp = D.o.power ? D.o.power.linkPower(l.id) : null; const lit = D.o.power && D.o.power.litFibers ? D.o.power.litFibers(l.id) : null; return lp && lp.arrive && (!lit || lit.set.has(ep.f)) ? lp.arrive.p : null; }
      const c = connOf(ep); if (!c || c.cord) return null; const o = otherEnd(c, ep); if (o.t === 'f') { const ol = D.cables.find(x => x.id === o.l); if (!ol || !arriveSide(ol)) return null; }
      const p = o.t === 'sp' && o.r === 'in' ? null : pinPower(o, depth + 1); return p == null ? null : p - extraLoss(c);
    }
    if (ep.t === 'sp') {
      const s = D.splitters.find(x => x.key === ep.s); if (!s) return null;
      if (ep.r === 'in' && s.plug) { const pp = pinPower({ t: 'p', p: s.plug }, depth + 1); return pp == null ? null : pp - spliceLoss('conector'); }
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
    // rodada 4: só o selo de status mudou (ex.: "rascunho guardado", que chega sozinho do servidor) → atualiza no lugar,
    // sem recriar os botões: recriar entre o mousedown e o mouseup perdia o clique em "Salvar"
    const sig = [D.box.id, D.tab, D.ro, D.dirty, D.full].join('|'); const chip = h.querySelector('.st');
    if (chip && h.dataset.sig === sig) { chip.textContent = st[0]; chip.style.background = st[1]; chip.style.color = st[2]; return; }
    h.dataset.sig = sig;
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
      if (!D.ro) { const u = D.undoS[D.undoS.length - 1], rd = D.redoS[D.redoS.length - 1]; html += `<div class="ur"><button data-dg="undo"${u ? '' : ' disabled'} title="${esc(u ? 'Desfazer: ' + u.label + ' (Ctrl+Z)' : 'Nada para desfazer')}" aria-label="Desfazer">↶</button><button data-dg="redo"${rd ? '' : ' disabled'} title="${esc(rd ? 'Refazer: ' + rd.label + ' (Ctrl+Y)' : 'Nada para refazer')}" aria-label="Refazer">↷</button></div>`; }
      html += `<div class="zm"><button data-dg="z-">−</button><span>${Math.round(D.view.z * 100)}%</span><button data-dg="z+">+</button><button data-dg="fit" style="font-size:12px;font-weight:600;padding:0 8px">Enquadrar</button></div>`;
      if (D.menu) html += drawMenu();
      html += '</div>' + aside(B);
    } else html += planHtml();
    html += '</div>' + (D.ask ? askHtml() : '') + '</div>';
    w.innerHTML = html; renderHead(); bind(); keepMenuIn(w);
  }
  /** Menu de contexto sempre inteiro dentro da área do diagrama (perto da borda ele sobe/recua). */
  function keepMenuIn(w) { const mn = w.querySelector('.cv .menu'), cv = w.querySelector('.cv'); if (!mn || !cv) return; const cr = cv.getBoundingClientRect(), mr = mn.getBoundingClientRect();
    if (mr.bottom > cr.bottom - 8) mn.style.top = Math.max(8, parseFloat(mn.style.top) - (mr.bottom - cr.bottom + 8)) + 'px'; if (mr.right > cr.right - 8) mn.style.left = Math.max(8, parseFloat(mn.style.left) - (mr.right - cr.right + 8)) + 'px'; }
  /** Linha que toca fibra = cor da fibra; cordão entre portas (cascata) = cinza ardósia, contínuo e mais fino. */
  function lineColor(c) { const f = c.a.t === 'f' ? c.a : (c.b.t === 'f' ? c.b : null); return f ? fiberTag(D.cables.find(x => x.id === f.l), f.f).col : ['cordão', '#64748b']; }
  function drawLines(B) {
    let s = '<svg class="ln" width="4000" height="4000">';
    const sel = D.sel && D.sel.k === 'c' ? D.sel.i : -1;
    // durante o arraste de um bloco: prévia simples; o roteamento completo roda ao soltar
    const quick = D.drag && D.drag.kind === 'blk' && D.drag.moved;
    const paths = quick ? {} : routeAll(B);
    const simple = (a, b) => { const mx = a[0] + (b[0] - a[0]) / 2; return [a, [mx, a[1]], [mx, b[1]], b]; };
    const order = D.conns.map((c, i) => i).filter(i => i !== sel).concat(sel >= 0 && D.conns[sel] ? [sel] : []);
    order.forEach(i => {
      const c = D.conns[i]; let P = paths['c' + i]; if (!P) { const a = pinXY(c.a, B), b = pinXY(c.b, B); if (!a || !b) return; P = simple(a, b); }
      const d = pathD(P); const col = lineColor(c); const w = c.cord ? 1.6 : (c.splice === 'passante' ? 1.6 : 2.8);
      // fibra ↔ fibra: do pino A até o meio na cor da fibra A, do meio até B na cor da fibra B (item 3 da rodada 3)
      const halves = c.a.t === 'f' && c.b.t === 'f' ? splitAtHalf(P).map((h, k) => { const e = k ? c.b : c.a; return [h, fiberTag(D.cables.find(x => x.id === e.l), e.f).col, k ? 'b' : 'a']; }) : [[P, col, '']];
      halves.forEach(([H, cc]) => { const light = LIGHT.indexOf(cc[0]) >= 0; s += `<path d="${pathD(H)}" fill="none" stroke="${i === sel ? '#1c2430' : (light ? '#5f6672' : '#fff')}" stroke-width="${i === sel ? 7 : 5}" stroke-linejoin="round"${quick ? ' opacity=".35"' : ''}/>`; });
      halves.forEach(([H, cc, k]) => { s += `<path d="${pathD(H)}"${k ? ` data-half="${k}" data-hl="${i}"` : ''} fill="none" stroke="${cc[1]}" stroke-width="${w}" stroke-linejoin="round"${quick ? ' opacity=".5"' : ''}/>`; });
      s += `<path class="hit" data-ln="${i}" d="${d}" fill="none" stroke="transparent" stroke-width="12"/>`;
    });
    // splitter conectorizado: encaixe direto na porta (lado externo), 1 conector
    D.splitters.forEach(sp => { if (!sp.plug) return; const pb = B.find(x => x.key === 'p:box'), sb = B.find(x => x.key === sp.key); if (!pb || !sb || pb.x == null || sb.x == null) return; const i = pb.ports.findIndex(q => q.id === sp.plug); if (i < 0) return;
      const a = [pb.right ? pb.x + BW : pb.x, pb.y + pinOff(pb, { t: 'p', p: sp.plug })], z = [sb.x, sb.y + sb.h / 2]; const P2 = simple(a, z);
      s += `<path class="plugln" data-plug="${esc(sp.key)}" d="${pathD(P2)}" fill="none" stroke="#334155" stroke-width="3" stroke-linejoin="round"><title>${esc(sp.code + ' plugado na ' + ((P(sp.plug) || {}).label || 'porta') + ' · 1 conector (' + spliceLoss('conector').toFixed(2).replace('.', ',') + ' dB)')}</title></path>`;
      const mx = a[0] + (z[0] - a[0]) / 2; s += `<path d="M${mx - 5} ${a[1] - 7} V${a[1] + 7} M${mx + 5} ${a[1] - 7} V${a[1] + 7}" stroke="#334155" stroke-width="3"/>`; });
    D.cablePorts.forEach((cp, j) => { let P = paths['p' + j]; if (!P) { const bl = B.find(x => x.key === 'c:' + cp.l); const b = pinXY(cp.end, B); if (!bl || !b) return; P = simple([bl.right ? bl.x : bl.x + BW, bl.y + HEAD / 2], b); } s += `<path d="${pathD(P)}" fill="none" stroke="#b45309" stroke-width="2" stroke-dasharray="5 4"><title>Cabo ligado nesta porta pelo mapa; fibra a definir (arraste a fibra até a porta)</title></path>`; });
    s += '</svg>';
    if (D.drag && D.drag.kind === 'wire' && D.drag.to) { const a = D.drag.from; s += `<svg class="ln" width="4000" height="4000"><path d="M${a[0]} ${a[1]} L${D.drag.to[0]} ${D.drag.to[1]}" stroke="#127a5b" stroke-width="2.5" stroke-dasharray="6 5" fill="none"/></svg>`; }
    if (quick) return s;
    // marcadores de emenda (na linha, sem sobrepor outro marcador)
    const spots = markerSpots(paths);
    order.forEach(i => {
      const c = D.conns[i]; const q = spots[i]; if (c.cord || !q) return; const mx = q[0], my = q[1]; const ring = i === sel ? '#127a5b' : '#1c2430';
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
      const s = b.s, h = b.h; const pin = pinPower({ t: 'sp', s: s.key, r: 'in', n: 1 }); const bal = /^1x/.test(s.razao);
      let outs = ''; for (let n = 1; n <= b.nOut; n++) {
        const ep = { t: 'sp', s: s.key, r: 'out', n: n }; const p = pinPower(ep); const y = pinOff(b, ep); const pc = outPct(s.razao, n); const c = connOf(ep);
        if (s.plug) { const op = s.id ? D.data.ports.find(q => q.node_id === s.id && q.port_role === 'spl_out' && q.port_num === n) : null; const cl = op ? clientsOf(op.id) : []; const bound = op && (cl.length || (D.data.bound_ports || []).indexOf(op.id) >= 0);
          outs += `<span class="ol up" style="top:${y - 14}px" title="${esc(epLabel(ep))}"><b>${esc(plugOutLabel(s, n))}</b>${pc == null ? '' : ' ' + pc + ' %'} <i>${fmt(p)}</i></span><span class="ol dn" style="top:${y + 2}px">${cl.length ? esc(cl[0].login) : (bound ? 'cliente vinculado' : 'livre')}</span>`; continue; }
        outs += `<span class="ol up" style="top:${y - 14}px" title="${esc(epLabel(ep))}">${pc == null ? '' : `<b>${n} · ${pc} %</b> `}<i>${fmt(p)}</i></span>`;
        if (c) { const o = shortLabel(otherEnd(c, ep)); outs += `<span class="ol dn" style="top:${y + 2}px">${o[1] ? `<em style="background:${o[1]}"></em>` : ''}${esc(o[0])}</span>`; }
      }
      return `<div class="spl ${bal ? 'bal' : 'unb'}${s.plug ? ' plug' : ''}${sel ? ' sel' : ''}" data-blk="${b.key}" style="left:${b.x}px;top:${b.y}px;height:${h}px"><svg width="${SW}" height="${h}"><polygon points="0,${h / 2 - 12} ${SW},0 ${SW},${h} 0,${h / 2 + 12}" stroke-width="${sel ? 3 : 2}" stroke-linejoin="round"/></svg>
        <span class="lb">${esc(s.code)} · ${esc(s.razao)} ${s.plug ? 'conectorizado · ' + esc((P(s.plug) || {}).label || '') : (bal ? 'balanceado' : 'desbalanceado')}</span><span class="ra" style="top:${h / 2 - 9}px">${esc(s.razao)}</span><span class="din" style="top:${h / 2 - 22}px">${fmt(pin)}</span>${outs}</div>`;
    }
    if (b.kind === 'ports') {
      return `<div class="blk${b.right ? ' right' : ''}${sel ? ' sel' : ''}" data-blk="${b.key}" style="left:${b.x}px;top:${b.y}px;height:${b.h}px"><div class="bh"><span>CLIENTES</span><b>${esc(D.box.code)}</b><div>Portas de atendimento (${b.ports.length})</div></div>`
        + b.ports.map(p => { const ep = { t: 'p', p: p.id }; const c = connOf(ep); const cl = clientsOf(p.id); const bound = cl.length || (D.data.bound_ports || []).indexOf(p.id) >= 0; const who = cl.map(x => x.nome ? x.nome + ' (' + x.login + ')' : x.login).join(', ');
          const pl = plugAt(p.id); if (pl) return `<div class="rw" data-prow="${p.id}" title="${esc(p.label + ' · splitter conectorizado ' + pl.code + ' ' + pl.razao + ' plugado (clientes nas saídas ' + plugOutLabel(pl, 1) + '…)' + (c ? ' · alimentada por ' + epLabel(otherEnd(c, ep)) : ''))}"><span class="nm"><b style="font-weight:600">${esc(p.label)}</b> <span class="cli">${esc(pl.code)} ${esc(pl.razao)} plugado</span> <span style="color:#5f6672">${c ? '← ' + esc(shortLabel(otherEnd(c, ep))[0]) : ''}</span></span><span class="db">${fmt(pinPower(ep))}</span></div>`;
          return `<div class="rw" data-prow="${p.id}" title="${esc(p.label + (who ? ' · cliente: ' + who : (bound ? ' · cliente vinculado' : ' · sem cliente')) + (c ? ' · ligada em ' + epLabel(otherEnd(c, ep)) : ''))}"><span class="nm"><b style="font-weight:600">${esc(p.label)}</b> ${cl.length ? `<span class="cli">${esc(cl[0].login)}${cl.length > 1 ? ' +' + (cl.length - 1) : ''}</span> ` : ''}<span style="color:#5f6672">${c ? '← ' + esc(shortLabel(otherEnd(c, ep))[0]) : (bound ? (cl.length ? '' : 'cliente vinculado') : 'livre')}</span></span><span class="db">${fmt(pinPower(ep))}</span></div>`; }).join('') + '</div>';
    }
    const l = b.l; const R = (D.data.routes || []).find(r => r.id === l.route_id); const far = farName(l);
    const row = f => { const ep = { t: 'f', l: l.id, f: f }; const c = connOf(ep); const g = fiberTag(l, f); const p = pinPower(ep); return `<div class="rw" style="${!b.tubes && f > 1 && (f - 1) % 12 === 0 ? 'border-top:1px dashed #c9ced6' : ''}"><span class="nm"><b style="font-weight:600">${g.txt} ${g.col[0]}</b> <span style="color:#5f6672">${c ? (b.right ? '← ' : '→ ') + esc(epLabel(otherEnd(c, ep))) : ''}</span></span><span class="db"${p == null ? ' style="color:#9aa1ab;font-weight:400"' : ''}>${fmt(p)}</span></div>`; };
    let rows = ''; if (!b.tubes) for (let f = 1; f <= b.rows; f++) rows += row(f);
    else b.tubes.forEach(t => { const tc = ABNT[(t.t - 1) % 12]; const light = LIGHT.indexOf(tc[0]) >= 0; const n = t.z - t.a + 1;
      rows += `<div class="th${t.used ? '' : ' tg'}"${t.used ? '' : ` data-tube="${l.id}:${t.t}"`} title="${esc('Tubo ' + t.t + ' (' + tc[0] + ') · F' + t.a + '–F' + t.z + (t.used ? ' · com ligação' : (t.open ? ' · clique para recolher' : ' · sem ligação · clique para abrir')))}"><i style="background:${tc[1]};color:${light ? '#1c2430' : '#fff'}">T${t.t}</i><span>${esc(tc[0])} · ${n} fibras${t.used ? '' : ' · livre'}</span><b>${t.used ? '' : (t.open ? '▾' : '▸')}</b></div>`;
      if (t.open) for (let f = t.a; f <= t.z; f++) rows += row(f); });
    return `<div class="blk${b.right ? ' right' : ''}${sel ? ' sel' : ''}" data-blk="${b.key}" style="left:${b.x}px;top:${b.y}px;height:${b.h}px;border-color:${sel ? '#127a5b' : (R ? R.color : '#c9ced6')}"><div class="bh">${b.dir === 'in' ? '<span title="Sinal calculado chega por este cabo">CHEGA</span>' : (b.dir === 'out' ? '<span title="Sinal calculado sai por este cabo">SAI</span>' : '<span class="und" title="Sentido do sinal não determinado (sem caminho até uma PON com Tx)">?</span>')}<b>${esc(l.code || 'cabo')}</b><div>${esc((l.fiber_count || 1) + 'FO · ' + (b.dir === 'in' ? 'de ' : (b.dir === 'out' ? 'para ' : '↔ ')) + far)}</div></div>${rows}</div>`;
  }
  function blkName(key) { if (key.startsWith('c:')) { const l = D.cables.find(x => 'c:' + x.id === key); return l ? l.code || 'cabo' : 'cabo'; } if (key.startsWith('s:')) { const sp = D.splitters.find(x => x.key === key); return sp ? sp.code : 'splitter'; } return 'portas'; }
  const clientsOf = pid => (D.data.port_clients || []).filter(x => x.port_id === pid);
  function farName(l) { const boxSet = [D.box.id].concat(splKids().map(s => s.id)); const side = boxSet.indexOf(l.from_node_id) >= 0 ? 'to' : 'from'; const nid = l[side + '_node_id']; if (nid == null) return 'ponta solta'; let n = N(nid), g = 0; while (n && n.node_type === 'splitter' && n.parent_node_id != null && g++ < 3) n = N(n.parent_node_id); return n ? (n.code || n.name) : '?'; }
  function drawPins(B) {
    let s = '';
    const pin = (ep, xy, txt, col) => { const c = connOf(ep); const light = col && LIGHT.indexOf(col[0]) >= 0; s += `<button class="dgpin${c || D.cablePorts.some(cp => epKey(cp.end) === epKey(ep)) ? '' : ' free'}" data-pin='${esc(JSON.stringify(ep))}' title="${esc(epLabel(ep) + (c ? ' · ligado em ' + epLabel(otherEnd(c, ep)) : ' · livre'))}" style="left:${xy[0]}px;top:${xy[1]}px;background:${col ? col[1] : '#fff'};color:${col && !light ? '#fff' : '#1c2430'}">${txt}</button>`; };
    B.forEach(b => {
      if (b.kind === 'cable') for (let f = 1; f <= b.rows; f++) { if (b.fy && b.fy[f] == null) continue; const ep = { t: 'f', l: b.l.id, f: f }; const g = fiberTag(b.l, f); pin(ep, pinXY(ep, B), g.k, g.col); }
      else if (b.kind === 'spl') { if (!b.s.plug) pin({ t: 'sp', s: b.s.key, r: 'in', n: 1 }, pinXY({ t: 'sp', s: b.s.key, r: 'in', n: 1 }, B), 'E', null); for (let n = 1; n <= b.nOut; n++) { const ep = { t: 'sp', s: b.s.key, r: 'out', n: n }; pin(ep, pinXY(ep, B), n, null); } }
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
          ${D.ro || s.plug || !portsOf(D.box.id).some(p => p.port_role === 'fo') ? '' : `<button class="btn" style="width:100%;margin-top:12px" data-dg="outs-ports"${outPortPairs(s.key).length ? '' : ' disabled'}>Ligar saídas livres às portas livres</button>`}<div class="mut" style="margin-top:10px">${s.plug ? 'Conectorizado, plugado na ' + esc((P(s.plug) || {}).label || 'porta') + ' (1 conector). Trocar a razão mantém as saídas e os clientes; só as saídas que deixam de existir precisam estar livres.' : 'Trocar a razão desfaz as ligações dele (o rascunho guarda; salve para publicar).'}</div>${D.ro ? '' : '<button class="btnd" data-dg="del-spl">Remover splitter</button>'}</aside>`; }
    }
    if (D.tool === 'spl' && !D.ro) return `<aside><div class="k">NOVO SPLITTER</div><label class="k" style="display:block;margin-top:12px" for="dg-nr">RAZÃO</label><select id="dg-nr" data-dgc="newrazao">${BAL.concat(UNB).map(r => `<option value="${r}"${r === D.newRazao ? ' selected' : ''}>${r}${/^1x/.test(r) ? ' balanceado' : ' desbalanceado'}</option>`).join('')}</select><div class="mut" style="margin-top:10px">Clique no diagrama para posicionar. Ligue a entrada arrastando de uma fibra (ou da saída de outro splitter, em cascata).</div></aside>`;
    const nF = D.conns.filter(c => !c.cord && c.splice === 'fusao').length, nC = D.conns.filter(c => !c.cord && c.splice === 'conector').length, nP = D.conns.filter(c => !c.cord && c.splice === 'passante').length;
    const free = D.splitters.reduce((a, s) => { let k = 0; for (let n = 1; n <= outsOf(s.razao); n++) if (!connOf({ t: 'sp', s: s.key, r: 'out', n: n })) k++; return a + k; }, 0);
    const inc = D.cables.filter(arriveSide); const entr = inc.map(l => { const lp = D.o.power ? D.o.power.linkPower(l.id) : null; return lp && lp.arrive ? lp.arrive.p : null; }).filter(x => x != null);
    return `<aside><div class="k">CAIXA</div><div class="big">${esc(D.box.code)}</div><div class="mut">${esc(D.box.name || '')}${D.updatedBy ? '' : ''}</div>
      <div class="bx"><div class="k">POTÊNCIA DE ENTRADA (EST.)</div><div style="font-size:22px;font-weight:700;color:#0e7490">${entr.length ? fmt(Math.max.apply(null, entr)) : '—'} <span style="font-size:13px">dBm</span></div><div class="mut" style="font-size:12px">${esc(inc.map(l => l.code).join(', ') || 'nenhum cabo com sinal chegando')}</div>${entr.length ? '' : (() => { const why = Array.from(new Set(D.cables.map(l => { const lp = D.o.power ? D.o.power.linkPower(l.id) : null; return lp && lp.arrive && lp.arrive.why; }).filter(Boolean))); return why.length ? `<div class="mut" style="font-size:12px;margin-top:6px;color:#5f4300">Por quê: ${esc(why.join(' · '))}</div>` : ''; })()}</div>
      <div class="g2"><div><b>${nF}</b><span class="mut">fusões</span></div><div><b>${nC}</b><span class="mut">conectores</span></div><div><b>${nP}</b><span class="mut">passantes</span></div><div><b>${free}</b><span class="mut">saídas livres</span></div></div>
      <p class="mut" style="line-height:19px">Clique numa ligação, marcador ou splitter para ver detalhes. Botão direito no marcador troca o tipo de emenda.</p>
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid #e2e5ea"><div class="k" style="margin-bottom:6px">LEGENDA</div>
      <div class="lg"><span style="width:12px;height:12px;border:2px solid #1c2430;border-radius:2px"></span>fusão · ${(+pw.fusion_db || 0.1).toFixed(2).replace('.', ',')} dB</div><div class="lg"><span style="width:12px;height:12px;border-left:3px solid #1c2430;border-right:3px solid #1c2430"></span>conectorizado · ${(+pw.connector_db || 0.5).toFixed(2).replace('.', ',')} dB</div>
      <div class="lg"><span style="width:12px;display:flex;justify-content:center"><span style="width:7px;height:7px;border-radius:999px;background:#1c2430"></span></span>passante · 0 dB</div><div class="lg"><span style="width:12px;height:12px;border:2px dashed #9aa1ab;border-radius:999px"></span>pino livre</div>
      <div class="lg"><span style="width:14px;border-top:1.6px solid #64748b"></span>cordão entre portas (cascata)</div><div class="lg"><span style="width:14px;border-top:2px dashed #b45309"></span>cabo na porta, fibra a definir</div><div class="lg"><svg width="14" height="14" viewBox="0 0 14 14"><polygon points="1,5 13,1 13,13 1,9" fill="#e3f1ef" stroke="#0f766e" stroke-width="1.6"/></svg>splitter balanceado</div><div class="lg"><svg width="14" height="14" viewBox="0 0 14 14"><polygon points="1,5 13,1 13,13 1,9" fill="#f1f2dc" stroke="#65741a" stroke-width="1.6"/></svg>splitter desbalanceado</div><div class="lg"><span style="width:14px;border-top:2.8px solid #16a34a"></span>ligação com fibra: cor da fibra (ABNT)</div><div class="mut" style="font-size:11.5px;margin-top:6px">dBm estimado pelos parâmetros do provedor; não é leitura da ONU. A fusão de cada ponta real do cabo já está na perda do cabo (${String((+pw.fusions_per_cable || 2) / 2).replace('.', ',')} × ${(+pw.fusion_db || 0.1).toFixed(2).replace('.', ',')} dB por ponta; ponta de sangria em que a fibra passa direto: 0): no diagrama só entra o que passar disso.</div></div></aside>`;
  }
  function drawMenu() {
    const m = D.menu;
    if (m.port) { const p = P(m.port); if (!p) return ''; const pl = plugAt(p.id); const cl = clientsOf(p.id); const bound = cl.length || (D.data.bound_ports || []).indexOf(p.id) >= 0;
      const head = `<div class="menu" data-pmenu="${p.id}" style="left:${m.x}px;top:${m.y}px;width:auto;min-width:240px"><h4>${esc(p.label)} · lado externo</h4>`;
      if (pl) return head + `<div class="mut" style="padding:2px 8px 6px;font-size:12px">${esc(pl.code + ' ' + pl.razao)} conectorizado plugado · clientes em ${esc(plugOutLabel(pl, 1))}…</div><button data-dg="plug-sel">Ver / trocar a razão</button><div style="height:1px;margin:6px 4px;background:#e2e5ea"></div><button class="dg2" data-dg="plug-del">Desplugar (remover splitter)</button></div>`;
      if (bound) return head + `<div class="mut" style="padding:2px 8px 6px;font-size:12px">Porta com cliente vinculado: mova o cliente antes de plugar um splitter.</div><button disabled>Plugar splitter conectorizado</button></div>`;
      return head + `<label class="k" style="display:block;padding:2px 8px" for="dg-pr">RAZÃO</label><select id="dg-pr" data-dgc="plugrazao" style="margin:0 8px 6px;width:calc(100% - 16px)">${BAL.concat(UNB).map(r => `<option value="${r}"${r === (D.plugRazao || '1x2') ? ' selected' : ''}>${r}${/^1x/.test(r) ? ' balanceado' : ' desbalanceado'}</option>`).join('')}</select><button data-dg="plug">Plugar splitter conectorizado</button></div>`; }
    if (m.blk) { const b = (D.B || []).find(x => x.key === m.blk); if (!b) return '';
      if (b.kind === 'spl') { const n = outPortPairs(b.s.key).length; return `<div class="menu" style="left:${m.x}px;top:${m.y}px;width:auto;min-width:220px"><h4>${esc(b.s.code)} · ${esc(b.s.razao)}</h4><button data-dg="outs-ports"${n ? '' : ' disabled'} title="${n ? n + ' saída(s) livre(s) para porta(s) livre(s)' : 'Sem saída livre ou sem porta livre'}">Ligar saídas livres às portas livres</button><div style="height:1px;margin:6px 4px;background:#e2e5ea"></div><button class="dg2" data-dg="del-spl-menu">Remover splitter</button></div>`; }
      const pass = b.kind === 'cable' && !D.ro ? D.cables.filter(o => o.id !== b.l.id).map(o => { const n = passPairs(b.l, o).length; return `<button data-dg="pass-${o.id}"${n ? '' : ' disabled'} title="${n ? n + ' fibra(s) livres nos dois cabos, número com número' : 'Nenhuma fibra livre com o mesmo número nos dois cabos'}">Passar fibras livres para ${esc(o.code || 'cabo')} (passante)</button>`; }).join('') : '';
      return `<div class="menu" style="left:${m.x}px;top:${m.y}px;width:auto;min-width:220px"><h4>${esc(b.kind === 'cable' ? (b.l.code || 'CABO') : 'PORTAS DE ATENDIMENTO')}</h4><button data-dg="flip">Inverter lado (pinos à ${b.right ? 'direita' : 'esquerda'})</button>${pass ? '<div style="height:1px;margin:6px 4px;background:#e2e5ea"></div>' + pass : ''}</div>`; }
    const c = D.conns[m.i]; if (!c) return '';
    return `<div class="menu" style="left:${m.x}px;top:${m.y}px"><h4>EMENDA — ${esc(c.splice === 'fusao' ? 'Fusão' : c.splice === 'conector' ? 'Conectorizado' : 'Passante')}</h4>${[['fusao', 'Fusão'], ['conector', 'Conectorizado'], ['passante', 'Passante']].map(x => `<button class="${c.splice === x[0] ? 'on' : ''}" data-dg="sp-${x[0]}">${x[1]} · ${spliceLoss(x[0]).toFixed(2).replace('.', ',')} dB</button>`).join('')}<div style="height:1px;margin:6px 4px;background:#e2e5ea"></div><button class="dg2" data-dg="del-conn">Excluir conexão</button></div>`;
  }
  function planHtml() {
    const groups = {}; D.conns.forEach(c => { const ka = c.a.t === 'f' ? 'c' + c.a.l : (c.a.t === 'sp' ? c.a.s : 'p'); const kb = c.b.t === 'f' ? 'c' + c.b.l : (c.b.t === 'sp' ? c.b.s : 'p'); const k = [ka, kb].sort().join('|'); (groups[k] = groups[k] || []).push(c); });
    const dot = ep => ep.t === 'f' ? `<span class="dot" style="background:${fiberTag(D.cables.find(x => x.id === ep.l), ep.f).col[1]}"></span>` : '';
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
      if (k === 'plugrazao') { D.plugRazao = t.value; return; }
      if (k === 'splice') { D.conns[D.sel.i].splice = t.value; return change('trocar emenda'); }
      if (k === 'razao') { const s = D.splitters.find(x => x.key === D.sel.key); s.razao = t.value; const max = outsOf(t.value); D.conns = D.conns.filter(c => ![c.a, c.b].some(e2 => e2.t === 'sp' && e2.s === s.key && e2.r === 'out' && e2.n > max)); if (!/^1x/.test(t.value)) D.conns = D.conns.filter(c => ![c.a, c.b].some(e2 => e2.t === 'sp' && e2.s === s.key && e2.r === 'out' && e2.n > 2)); return change('razão de ' + s.code + ' → ' + t.value); } };
    if (!cv) return;
    cv.onmousedown = e => {
      if (e.button !== 0 || e.target.closest('.zm, .ur, .menu, .hint, .ro')) return; D.menu = null; const p = toWorld(e, cv);
      const pin = e.target.closest('[data-pin]');
      if (pin && !D.ro) { e.preventDefault(); const ep = JSON.parse(pin.dataset.pin); D.drag = { kind: 'wire', ep: ep, from: pinXY(ep, D.B), to: null }; return; }
      const mk = e.target.closest('[data-mk]'); if (mk) { const i = +mk.dataset.mk; if (D.tool === 'rm' && !D.ro) { D.conns.splice(i, 1); D.sel = null; return change('excluir ligação'); } D.sel = { k: 'c', i: i }; return render(); }
      const ln = e.target.closest('[data-ln]'); if (ln) { const i = +ln.dataset.ln; if (D.tool === 'rm' && !D.ro) { D.conns.splice(i, 1); D.sel = null; return change('excluir ligação'); } D.sel = { k: 'c', i: i }; return render(); }
      const tb = e.target.closest('[data-tube]'); if (tb) { D.tubeOpen = D.tubeOpen || {}; D.tubeOpen[tb.dataset.tube] = !D.tubeOpen[tb.dataset.tube]; return render(); }
      const bl = e.target.closest('[data-blk]');
      if (bl) { const key = bl.dataset.blk; if (D.tool === 'rm' && !D.ro && key.startsWith('s:')) return removeSplitter(key); D.sel = { k: 'b', key: key }; const b = D.B.find(x => x.key === key); D.drag = { kind: 'blk', key: key, sx: p[0], sy: p[1], ox: b.x, oy: b.y, right: b.right, moved: false }; return render(); }
      if (D.tool === 'spl' && !D.ro) { const key = 's:new' + (D.seq++); D.splitters.push({ key: key, id: null, razao: D.newRazao, code: 'SP novo' }); D.layout[key] = [Math.round(p[0]), Math.round(p[1])]; settle(key); D.sel = { k: 'b', key: key }; D.tool = 'sel'; return change('inserir splitter ' + D.newRazao); }
      D.sel = null; D.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: D.view.x, oy: D.view.y }; render();
    };
    cv.onmousemove = e => {
      const d = D.drag; if (!d) return; const p = toWorld(e, cv);
      if (d.kind === 'pan') { D.view.x = d.ox + e.clientX - d.sx; D.view.y = d.oy + e.clientY - d.sy; cv.querySelector('.world').style.transform = `translate(${D.view.x}px,${D.view.y}px) scale(${D.view.z})`; return; }
      if (d.kind === 'blk' && !D.ro) { const nx = Math.round((d.ox + p[0] - d.sx) / GRID) * GRID, ny = Math.round((d.oy + p[1] - d.sy) / GRID) * GRID; if (Math.abs(nx - d.ox) + Math.abs(ny - d.oy) < 3 && !d.moved) return; d.moved = true; D.layout[d.key] = d.key.startsWith('c:') ? [nx, ny, d.right ? 'r' : 'l'] : [nx, ny]; render(); return; }
      if (d.kind === 'wire') { d.to = p; render(); }
    };
    cv.onmouseup = e => {
      const d = D.drag; D.drag = null; if (!d) return;
      if (d.kind === 'blk' && d.moved) { magnet(d.key, d.oy + toWorld(e, cv)[1] - d.sy); settle(d.key); return change('mover ' + blkName(d.key)); }
      if (d.kind === 'wire') { const t = document.elementFromPoint(e.clientX, e.clientY); const pin = t && t.closest ? t.closest('[data-pin]') : null; if (pin) connect(d.ep, JSON.parse(pin.dataset.pin)); else render(); }
    };
    cv.oncontextmenu = e => { e.preventDefault();
      const pr = e.target.closest('[data-prow]'), pn = e.target.closest('[data-pin]'); const pep = pn ? JSON.parse(pn.dataset.pin) : null; const pid = pr ? +pr.dataset.prow : (pep && pep.t === 'p' ? pep.p : null);
      if (pid != null && !D.ro) { const r = cv.getBoundingClientRect(); D.sel = null; D.menu = { port: pid, x: e.clientX - r.left + 8, y: e.clientY - r.top }; return render(); }
      const mk = e.target.closest('[data-mk]') || e.target.closest('[data-ln]');
      const bk = !mk && e.target.closest('[data-blk]'); if (bk && !D.ro) { const r = cv.getBoundingClientRect(); D.sel = { k: 'b', key: bk.dataset.blk }; D.menu = { blk: bk.dataset.blk, x: e.clientX - r.left + 8, y: e.clientY - r.top }; return render(); }
      if (!mk || D.ro) return; const r = cv.getBoundingClientRect(); const i = +(mk.dataset.mk || mk.dataset.ln); if (D.conns[i].cord) return; D.sel = { k: 'c', i: i }; D.menu = { i: i, x: e.clientX - r.left + 8, y: e.clientY - r.top }; render(); };
    cv.onwheel = e => { e.preventDefault(); const r = cv.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top; const z = Math.max(0.25, Math.min(2.5, D.view.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12))); D.view.x = mx - (mx - D.view.x) * z / D.view.z; D.view.y = my - (my - D.view.y) * z / D.view.z; D.view.z = z; render(); };
  }
  function toWorld(e, cv) { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left - D.view.x) / D.view.z, (e.clientY - r.top - D.view.y) / D.view.z]; }
  function connect(a, b) {
    if (epKey(a) === epKey(b)) return render();
    if (a.t === 'f' && b.t === 'f' && a.l === b.l) { D.o.toast('Pinos do mesmo cabo: escolha uma fibra de outro cabo, um splitter ou uma porta.', true); return render(); }
    if ([a, b].some(e => e.t === 'sp' && e.r === 'in' && (D.splitters.find(x => x.key === e.s) || {}).plug)) { D.o.toast('A entrada do splitter conectorizado é a própria porta onde ele está plugado.', true); return render(); }
    if (a.t === 'sp' && b.t === 'sp' && a.s === b.s) { D.o.toast('Entrada e saída do mesmo splitter não se ligam.', true); return render(); }
    // saída de splitter que está numa porta de atendimento, solta numa fibra/porta livre: MOVE a ligação (com aviso)
    for (const [x, y] of [[a, b], [b, a]]) {
      const cx = connOf(x); if (!cx || connOf(y) || x.t !== 'sp' || x.r !== 'out' || otherEnd(cx, x).t !== 'p' || y.t === 'sp') continue;
      const old = otherEnd(cx, x); D.conns.splice(D.conns.indexOf(cx), 1);
      const cord = y.t !== 'f'; D.conns.push({ a: x, b: y, splice: cord ? 'conector' : 'fusao', cord: cord }); D.sel = { k: 'c', i: D.conns.length - 1 };
      D.o.toast(shortLabel(x)[0] + ' saiu da ' + shortLabel(old)[0] + ' e foi para ' + shortLabel(y)[0] + '.', false);
      return change('mover ' + shortLabel(x)[0] + ' da ' + shortLabel(old)[0] + ' para ' + shortLabel(y)[0]);
    }
    const busy = connOf(a) ? a : (connOf(b) ? b : null); if (busy) { const c = connOf(busy); D.o.toast('Pino ocupado: ' + epLabel(busy) + ' já está ligado em ' + epLabel(otherEnd(c, busy)) + '. Exclua essa ligação antes.', true); return render(); }
    const cord = a.t !== 'f' && b.t !== 'f';
    // fibra ligada à porta substitui o "fibra a definir" do mapa para aquele cabo
    [[a, b], [b, a]].forEach(([f, p]) => { if (f.t === 'f') D.cablePorts = D.cablePorts.filter(cp => cp.l !== f.l); });
    // aviso (não bloqueio): duas fontes chegando no mesmo splitter/porta pelo sentido calculado
    D.conns.push({ a: a, b: b, splice: cord ? 'conector' : 'fusao', cord: cord }); D.sel = { k: 'c', i: D.conns.length - 1 }; change('ligar ' + shortLabel(a)[0] + ' ↔ ' + shortLabel(b)[0]);
  }
  /** Fibras com o mesmo número livres nos dois cabos (para "Passar fibras livres … (passante)"). */
  function passPairs(a, b) { const n = Math.min(Math.max(1, a.fiber_count || 1), Math.max(1, b.fiber_count || 1)); const out = []; for (let f = 1; f <= n; f++) { const ea = { t: 'f', l: a.id, f: f }, eb = { t: 'f', l: b.id, f: f }; if (!connOf(ea) && !connOf(eb)) out.push(f); } return out; }
  function passThrough(aId, bId) {
    const a = D.cables.find(x => x.id === aId), b = D.cables.find(x => x.id === bId); if (!a || !b) return render();
    const fs = passPairs(a, b); if (!fs.length) { D.o.toast('Nenhuma fibra livre com o mesmo número nos dois cabos.', true); return render(); }
    fs.forEach(f => D.conns.push({ a: { t: 'f', l: a.id, f: f }, b: { t: 'f', l: b.id, f: f }, splice: 'passante', cord: false }));
    D.o.toast(fs.length + ' fibra(s) de ' + (a.code || 'cabo') + ' passam para ' + (b.code || 'cabo') + ' (passante). Ctrl+Z desfaz.', false); change('passar ' + fs.length + ' fibra(s) de ' + (a.code || 'cabo') + ' para ' + (b.code || 'cabo'));
  }
  /** Saídas livres do splitter × portas de atendimento livres: saída n na porta n quando dá, senão na próxima livre. */
  function outPortPairs(key) {
    const s = D.splitters.find(x => x.key === key); const ports = portsOf(D.box.id).filter(p => p.port_role === 'fo' && !plugAt(p.id)); if (!s || s.plug || !ports.length) return [];
    const outs = []; for (let n = 1; n <= outsOf(s.razao); n++) if (!connOf({ t: 'sp', s: key, r: 'out', n: n })) outs.push(n);
    const freeP = ports.filter(p => !connOf({ t: 'p', p: p.id })); const pairs = [];
    outs.slice().forEach(n => { const p = freeP.find(q => q.port_num === n); if (p) { pairs.push([n, p]); freeP.splice(freeP.indexOf(p), 1); outs.splice(outs.indexOf(n), 1); } });
    outs.forEach(n => { const p = freeP.shift(); if (p) pairs.push([n, p]); });
    return pairs.sort((a, b) => a[0] - b[0]);
  }
  function wireOutsToPorts(key) {
    const s = D.splitters.find(x => x.key === key); const pr = outPortPairs(key); if (!pr.length) { D.o.toast('Sem saída livre ou sem porta de atendimento livre.', true); return render(); }
    pr.forEach(([n, p]) => D.conns.push({ a: { t: 'sp', s: key, r: 'out', n: n }, b: { t: 'p', p: p.id }, splice: 'conector', cord: true }));
    D.o.toast(pr.length + ' saída(s) de ' + s.code + ' ligada(s) às portas. Ctrl+Z desfaz.', false); change('ligar ' + pr.length + ' saída(s) de ' + s.code + ' às portas');
  }
  /** Rodada 4, item 5: splitter conectorizado no lado externo da porta (entrada = a própria porta, 1 conector). */
  function plugSplitter(pid, razao) {
    const p = P(pid); if (!p || plugAt(pid)) return render();
    const key = 's:new' + (D.seq++); D.splitters.push({ key: key, id: null, razao: razao, code: 'SP novo', plug: pid }); delete D.layout[key]; fixLayout(); settle(key);
    D.sel = { k: 'b', key: key }; D.o.toast('Splitter ' + razao + ' conectorizado plugado na ' + p.label + ': clientes em ' + plugOutLabel(D.splitters[D.splitters.length - 1], 1) + '…', false);
    change('plugar splitter ' + razao + ' na ' + p.label); return setTimeout(fitView, 30);
  }
  function removeSplitter(key) { const sp0 = D.splitters.find(s => s.key === key); const lbl = 'remover ' + (sp0 ? sp0.code : 'splitter'); D.splitters = D.splitters.filter(s => s.key !== key); D.conns = D.conns.filter(c => ![c.a, c.b].some(e => e.t === 'sp' && e.s === key)); D.cablePorts = D.cablePorts.filter(cp => !(cp.end.t === 'sp' && cp.end.s === key)); delete D.layout[key]; D.sel = null; change(lbl); }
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
    if (a === 'reorg') { D.layout = {}; D.rkeep = {}; fixLayout(); change('reorganizar'); return setTimeout(fitView, 30); }
    if (a === 'z+' || a === 'z-') { D.view.z = Math.max(0.25, Math.min(2.5, D.view.z * (a === 'z+' ? 1.2 : 1 / 1.2))); return render(); }
    if (a === 'fit') return fitView();
    if (a === 'flip') { const b = (D.B || []).find(x => x.key === (D.menu || {}).blk); D.menu = null; if (!b) return render(); D.layout[b.key] = [b.x, b.y, b.right ? 'l' : 'r']; return change('inverter lado de ' + blkName(b.key)); }
    if (a === 'outs-ports') { const k = (D.menu || {}).blk || (D.sel || {}).key; D.menu = null; return k ? wireOutsToPorts(k) : render(); }
    if (a === 'del-spl-menu') { const k = (D.menu || {}).blk; D.menu = null; return k ? removeSplitter(k) : render(); }
    if (a.indexOf('pass-') === 0) { const b = (D.B || []).find(x => x.key === (D.menu || {}).blk); D.menu = null; if (!b || b.kind !== 'cable') return render(); return passThrough(b.l.id, +a.slice(5)); }
    if (a.indexOf('sp-') === 0) { D.conns[D.menu.i].splice = a.slice(3); D.menu = null; return change('trocar emenda'); }
    if (a === 'del-conn') { const i = D.menu ? D.menu.i : D.sel.i; const c = D.conns[i]; D.conns.splice(i, 1); D.menu = null; D.sel = null; return change(c ? 'excluir ' + shortLabel(c.a)[0] + ' ↔ ' + shortLabel(c.b)[0] : 'excluir ligação'); }
    if (a === 'undo' || a === 'redo') return undoLocal(a === 'redo');
    if (a === 'del-spl') return removeSplitter(D.sel.key);
    if (a === 'plug') { const pid = (D.menu || {}).port; D.menu = null; return pid ? plugSplitter(pid, D.plugRazao || '1x2') : render(); }
    if (a === 'plug-sel' || a === 'plug-del') { const pl = plugAt((D.menu || {}).port); D.menu = null; if (!pl) return render(); if (a === 'plug-del') return removeSplitter(pl.key); D.sel = { k: 'b', key: pl.key }; return render(); }
    if (a === 'draft-keep') { loadPayload(D.ask.payload); fixLayout(); D.undoS = []; D.redoS = []; D.snap = snapOf(); if (D.ask.base !== D.rev) D.o.toast('O diagrama publicado mudou depois deste rascunho: confira antes de salvar.', true); D.ask = null; D.dirty = true; render(); return setTimeout(fitView, 30); }
    if (a === 'draft-drop') { D.ask = null; fetchJson('POST', '/diagrama/rascunho/descartar', { caixa: D.box.id }); return render(); }
    if (a === 'ask-save') { const then = D.ask.then; D.ask = null; return save(then); }
    if (a === 'ask-drop') { const then = D.ask.then; D.ask = null; D.dirty = false; fetchJson('POST', '/diagrama/rascunho/descartar', { caixa: D.box.id }); buildFromData(); resetHistory(true); return then(); }
    if (a === 'ask-cont') { D.ask = null; return render(); }
  }
  function askClose(then) { if (D.dirty && !D.ro) { D.ask = { kind: 'close', then: then }; return render(); } then(); }
  function save(then) {
    if (D.ro || !D.dirty) return then ? then() : undefined;
    // um rascunho automático ainda em voo chegaria ao servidor depois do salvar e recriaria o rascunho: espera ele antes
    clearTimeout(D.draftT); const pend = D.draftP || Promise.resolve(); const DD = D;
    pend.then(() => D === DD ? fetchJson('POST', '/diagrama/salvar', { caixa: D.box.id, token: D.token || '', base_revision: D.rev, payload: JSON.stringify(payload()) }) : null).then(r => { if (!r) return;
      if (!r.ok) { D.o.toast(r.message || 'Não foi possível salvar.', true); if (r.lost) { D.ro = true; D.roMsg = r.message; render(); } return; }
      D.rev = r.data.revision; D.dirty = false; D.changed = true; clearTimeout(D.draftT);
      // novas chaves (splitters criados) passam a ser ids do banco
      return fetch(D.api, { credentials: 'same-origin' }).then(x => x.json()).then(j => { D.data = j.data; if (window.MapPower) D.o.power = window.MapPower.build(j.data); const keys = r.data.keys || {}; Object.keys(keys).forEach(k => { if (D.layout[k] && !D.layout['s:' + keys[k]]) D.layout['s:' + keys[k]] = D.layout[k]; }); D.box = D.data.nodes.find(n => n.id === D.box.id) || D.box; buildFromData(); fixLayout(); resetHistory(true); D.o.toast('Diagrama salvo: ' + r.data.resumo + '.', false, true); render(); if (then) then(); });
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
    if (!inField && !D.ask && (e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z' || e.key === 'y' || e.key === 'Y')) { e.preventDefault(); e.stopPropagation(); undoLocal(e.key === 'y' || e.key === 'Y' || e.shiftKey); }
  }
  function onUnload(e) { if (D && D.dirty && !D.ro) { saveDraft(); e.preventDefault(); e.returnValue = ''; } }

  window.MapDiagram = { open: open, close: () => D && askClose(() => close()), state: () => D };
})();
