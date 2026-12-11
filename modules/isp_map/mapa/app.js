/*
 * Novo /mapa (fase A). Referência de visual e comportamento: docs/mapa_fase_a/prototipo/MapaV3.dc.html e ESPEC rev. 4
 * (não copia o runtime do protótipo). Dados: GET /api/mapa; escrita: endpoints /api/mapa/* (MapController,
 * MapOpsController). Toda escrita é seguida de recarga da topologia (rede pequena; mantém revisões em dia).
 * Sem dependências: renderizador próprio Web Mercator com os mesmos tiles do /mapa antigo (D2).
 */
(function () {
  'use strict';
  const CFG = window.ISP_MAP || {};
  const API = CFG.api || '/api/mapa';
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = p => p == null || !isFinite(p) ? '—' : ((p > 0 ? '+' : '') + p.toFixed(1)).replace('.', ',').replace('-', '−');
  const dec = v => Math.abs(v).toFixed(1).replace('.', ',');
  const km = m => m >= 1000 ? (m / 1000).toFixed(2).replace('.', ',') + ' km' : Math.round(m) + ' m';
  const TAG = { pop: 'POP', tower: 'TORRE', olt: 'OLT', switch: 'SWITCH', router: 'ROTEADOR', radio: 'RÁDIO', server: 'SERVIDOR', other: 'OUTRO', dio: 'DIO', cto: 'CTO', ceo: 'CEO', splitter: 'SPLITTER' };
  const LK = { backbone: 'Backbone', distribuicao: 'Distribuição', drop: 'Drop', ethernet: 'Ethernet', wireless: 'Enlace de rádio', cordao: 'Cordão óptico' };
  const LKTAG = { backbone: 'BACKBONE', distribuicao: 'CABO', drop: 'DROP', ethernet: 'ETHERNET', wireless: 'RÁDIO', cordao: 'CORDÃO' };
  const LIFE = { projeto: 'Projeto', ativo: 'Ativo', desativado: 'Desativado' };
  const ABNT = [['verde', '#16a34a'], ['amarelo', '#facc15'], ['branco', '#ffffff'], ['azul', '#2563eb'], ['vermelho', '#dc2626'], ['violeta', '#7c3aed'], ['marrom', '#8b5a2b'], ['rosa', '#ec4899'], ['preto', '#111111'], ['cinza', '#9ca3af'], ['laranja', '#f97316'], ['aqua', '#22d3ee']];
  const PAL = [['#2563eb', 'Azul'], ['#c2410c', 'Laranja'], ['#0e7490', 'Petróleo'], ['#7c3aed', 'Roxo'], ['#db2777', 'Rosa'], ['#15803d', 'Verde'], ['#92400e', 'Marrom'], ['#475569', 'Cinza']];
  const BAL_OPTS = ['1x2', '1x4', '1x8', '1x16', '1x32', '1x64'];
  const UNB_OPTS = ['1/99', '2/98', '5/95', '10/90', '15/85', '20/80', '25/75', '30/70', '35/65', '40/60', '45/55', '50/50'];
  const IC = {
    sel: 'M5 3l13 8-6 1.5L9 19z', cto: 'M6 4h12v16H6zM6 8h12M9 12v4M12 12v4M15 12v4', ceo: 'M4 12a8 5 0 1 0 16 0a8 5 0 1 0 -16 0M8 12h8',
    res: 'M2 17h6M16 17h6M7 12a5 5 0 1 0 10 0a5 5 0 1 0 -10 0', fibra: 'M5 18l5-7 4 3 5-8M3 18h4M17 6h4', ethernet: 'M6 4h12v9H6zM9 13v5M15 13v5M12 13v7',
    radio: 'M12 9l-5 12M12 9l5 12M8.5 17h7M7 5.5a7 7 0 0 0 0 7M17 5.5a7 7 0 0 1 0 7', pop: 'M4 20V9l8-5 8 5v11zM9 20v-6h6v6',
    tower: 'M12 4v16M8 20l4-16 4 16M9.5 14h5M6 6a7 7 0 0 0 0 7M18 6a7 7 0 0 1 0 7', area: 'M4 7l7-3 9 5-2 10-11 2z'
  };
  const SVGI = (d, s, w) => `<svg width="${s || 18}" height="${s || 18}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w || 1.8}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const BASEMAPS = {
    sat: { label: 'Satélite (Esri)', url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`, max: 17, attrib: '© Esri, Maxar, Earthstar Geographics' },
    satStreets: { label: 'Satélite + ruas', url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`, max: 17, attrib: '© Esri, Maxar; referências © Esri, HERE, Garmin, OpenStreetMap',
      overlays: [{ url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/${z}/${y}/${x}`, max: 19, fade: true }, { url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`, max: 17 }] },
    osm: { label: 'Mapa de ruas (OSM)', url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, max: 19, attrib: '© OpenStreetMap contributors' },
    none: { label: 'Sem fundo (grade)', url: null, attrib: '' }
  };

  /* ================= estado ================= */
  const S = {
    data: null, pw: null, user: { can_edit: false, undo: 0 }, ix: null, obs: { boxes: {}, links: {} },
    V: { cx: 0.5, cy: 0.5, scale: 256 * Math.pow(2, 14) }, W: 800, H: 600,
    tool: 'sel', last: { ponto: 'cto', lig: 'fibra', site: 'pop' }, fly: null,
    focus: null, only: false, cons: null, form: null, confirm: null, draw: null, edit: null, moveId: null, drag: null,
    layers: { sites: true, caixas: true, fibra: true, radio: true, pot: true, res: true }, basemap: 'sat',
    pin: null, menu: null, poly: null, search: { q: '', open: false, idx: 0, items: [] }, log: null, busy: false
  };
  try { const saved = JSON.parse(localStorage.getItem('mapa.prefs') || '{}'); if (saved.basemap && BASEMAPS[saved.basemap]) S.basemap = saved.basemap; if (saved.layers) Object.assign(S.layers, saved.layers); } catch (e) { /* sem armazenamento local */ }
  function savePrefs() { try { localStorage.setItem('mapa.prefs', JSON.stringify({ basemap: S.basemap, layers: S.layers })); } catch (e) { /* ignora */ } }
  const canEdit = () => !!S.user.can_edit;

  /* ================= dados ================= */
  function load(keepView) {
    return fetch(API, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(r => r.json().then(j => ({ s: r.status, j: j })))
      .then(({ s, j }) => {
        if (!j || !j.ok) throw new Error((j && j.message) || ('Erro ' + s + ' ao ler o mapa.'));
        S.data = j.data; S.user = j.data.user || S.user; index();
        if (!keepView) fitAll();
        renderAll();
      })
      .catch(e => toast(e.message || 'Não foi possível ler o mapa.', true));
  }
  function index() {
    const d = S.data, ix = { N: new Map(), P: new Map(), L: new Map(), portsOf: new Map(), kids: new Map(), resOf: new Map(), R: new Map(), A: new Map(), meas: new Map(), issues: [], fcOf: new Map() };
    const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
    d.nodes.forEach(n => { n.description = n.notes; ix.N.set(n.id, n); if (n.parent_node_id != null) push(ix.kids, n.parent_node_id, n); });
    d.ports.forEach(p => { ix.P.set(p.id, p); push(ix.portsOf, p.node_id, p); });
    d.links.forEach(l => ix.L.set(l.id, l));
    (d.reserves || []).forEach(r => push(ix.resOf, r.link_id, r));
    (d.routes || []).forEach(r => ix.R.set(r.id, r));
    (d.areas || []).forEach(a => ix.A.set(a.id, a));
    (d.measurements || []).forEach(m => push(ix.meas, m.node_id, m)); // já vêm da mais recente para a mais antiga
    ix.issues = (d.issues || []).filter(i => i.status === 'aberta');
    (d.fiber_connections || []).forEach(fc => { if (fc.a_link_id) push(ix.fcOf, fc.a_link_id, { fc: fc, fiber: fc.a_fiber }); if (fc.b_link_id) push(ix.fcOf, fc.b_link_id, { fc: fc, fiber: fc.b_fiber }); });
    S.ix = ix;
    S.pw = window.MapPower ? window.MapPower.build(d) : null;
    S.obs = S.pw ? S.pw.observations(id => lastMeasure(id), id => clientAvg(id)) : { boxes: {}, links: {} };
    if (S.focus && !focusExists(S.focus)) S.focus = null;
  }
  const N = id => S.ix && S.ix.N.get(+id) || null;
  const Lk = id => S.ix && S.ix.L.get(+id) || null;
  const portsOf = id => (S.ix.portsOf.get(+id) || []).slice().sort((a, b) => a.port_role === b.port_role ? a.port_num - b.port_num : (a.port_role < b.port_role ? -1 : 1));
  const kids = id => S.ix.kids.get(+id) || [];
  const isSite = n => !!n && (n.node_type === 'pop' || n.node_type === 'tower');
  const isBox = n => !!n && (n.node_type === 'cto' || n.node_type === 'ceo');
  const isEq = n => !!n && !isSite(n) && !isBox(n) && n.node_type !== 'splitter';
  const code = n => n ? (n.code || n.name || ('#' + n.id)) : '?';
  const lcode = l => l ? (l.code || l.label || ('#' + l.id)) : '?';
  const routeOf = l => l && l.route_id != null ? S.ix.R.get(l.route_id) : null;
  const lastMeasure = id => (S.ix.meas.get(+id) || [])[0] || null;
  const clientAvg = id => { const m = (S.data.client_rx || {})[id]; return m && m.n ? m.avg : null; };
  function focusExists(f) { if (f.k === 'n' || f.k === 'pon') return !!N(f.id); if (f.k === 'l') return !!Lk(f.id); if (f.k === 'route') return S.ix.R.has(f.id); if (f.k === 'area') return S.ix.A.has(f.id); return true; }
  /** Caixa/site que aparece no mapa por um nó (splitter → caixa; equipamento → site; CTO dentro de POP → POP). */
  function holder(id) { let n = N(id), g = 0; while (n && (n.lat == null || n.lng == null) && n.parent_node_id != null && g++ < 6) n = N(n.parent_node_id); return n; }
  function markerOf(id) { let n = holder(id), g = 0; while (n && n.node_type === 'tower' && n.parent_node_id != null && g++ < 4) n = N(n.parent_node_id); return n; }
  function boxOf(id) { let n = N(id), g = 0; while (n && !isBox(n) && !isSite(n) && n.parent_node_id != null && g++ < 6) n = N(n.parent_node_id); return n; }
  function xyOf(id) { const n = holder(id); return n && n.lat != null ? [+n.lat, +n.lng] : null; }
  function endXY(l, side) { const nid = l[side + '_node_id']; if (nid != null) return xyOf(nid); return l[side + '_lat'] != null ? [+l[side + '_lat'], +l[side + '_lng']] : null; }
  function lineOf(l, override) { const a = endXY(l, 'from'), b = endXY(l, 'to'); if (!a || !b) return null; const pts = override || ((l.path_json || {}).pontos || []).map(p => [+p[0], +p[1]]); return [a].concat(l.link_type === 'wireless' ? [] : pts, [b]); }
  const lenInfo = l => S.pw ? S.pw.lengthInfo(l) : { total: 0, trace: 0, reserves: 0, slack: 0, calc: 0, manual: false };
  const fiberLink = l => l.medium === 'fibra' && l.link_type !== 'cordao';
  function portTxt(nid, pid) {
    if (nid == null) return 'ponta solta';
    const n = N(nid); if (!n) return '?'; const b = boxOf(nid) || n; const p = pid != null ? S.ix.P.get(pid) : null;
    if (n.node_type === 'splitter') return code(b) + ' · ' + code(n) + ' ' + (p ? p.label : '');
    if (isBox(n)) return code(n) + (p ? ' · ' + p.label : ' · passante / porta a definir');
    return (n.id !== b.id ? code(b) + ' · ' : '') + code(n) + (p ? ' · ' + p.label : (isSite(n) ? ' · porta a definir' : ''));
  }

  /* ================= projeção (Web Mercator) ================= */
  function W(lat, lng) { const s = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180); return [(lng + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]; }
  function LL(wx, wy) { const n = Math.PI - 2 * Math.PI * wy; return [180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))), wx * 360 - 180]; }
  function scr(p) { const w = W(p[0], p[1]); return [(w[0] - S.V.cx) * S.V.scale + S.W / 2, (w[1] - S.V.cy) * S.V.scale + S.H / 2]; }
  function unscr(x, y) { return LL((x - S.W / 2) / S.V.scale + S.V.cx, (y - S.H / 2) / S.V.scale + S.V.cy); }
  const zoomLevel = () => Math.log2(S.V.scale / 256);
  function setZoomAt(z, sx, sy) {
    z = Math.max(3, Math.min(21, z)); const before = unscr(sx, sy); S.V.scale = 256 * Math.pow(2, z);
    const w = W(before[0], before[1]); S.V.cx = w[0] - (sx - S.W / 2) / S.V.scale; S.V.cy = w[1] - (sy - S.H / 2) / S.V.scale; renderMap();
  }
  function fitPoints(pts, maxZ) {
    if (!pts.length) return; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    pts.forEach(p => { const w = W(p[0], p[1]); x0 = Math.min(x0, w[0]); x1 = Math.max(x1, w[0]); y0 = Math.min(y0, w[1]); y1 = Math.max(y1, w[1]); });
    const dw = Math.max(1e-9, x1 - x0), dh = Math.max(1e-9, y1 - y0);
    const sc = Math.min((S.W - 140) / dw, (S.H - 160) / dh); let z = Math.log2(Math.max(1, sc) / 256); z = Math.max(3, Math.min(maxZ || 18, z));
    S.V.scale = 256 * Math.pow(2, z); S.V.cx = (x0 + x1) / 2; S.V.cy = (y0 + y1) / 2;
  }
  function allPoints() { const pts = []; if (!S.data) return pts; S.data.nodes.forEach(n => { if (n.lat != null) pts.push([+n.lat, +n.lng]); }); S.data.links.forEach(l => (lineOf(l) || []).forEach(p => pts.push(p))); return pts; }
  function fitAll() { measure(); const pts = allPoints(); if (pts.length) fitPoints(pts, 17); else { const w = W(-20.85, -42.80); S.V.cx = w[0]; S.V.cy = w[1]; S.V.scale = 256 * Math.pow(2, 13); } }
  function measure() { const r = $('#vp').getBoundingClientRect(); S.W = r.width || 800; S.H = r.height || 600; }
  function metersPerPx() { const lat = unscr(S.W / 2, S.H / 2)[0]; return 40075016.686 * Math.cos(lat * Math.PI / 180) / S.V.scale; }

  const HALO = 3.5; // contorno do foco: 1,75 px de cada lado da linha
  /* ================= tiles ================= */
  const tileCache = new Map();
  /** Rodada 4, item 10: ruas (Esri Transportation) mais fracas de longe, para não competir com a rede; os nomes (outra camada) ficam inteiros. */
  const streetsOpacity = z => z >= 16 ? 1 : (z >= 15 ? 0.8 : (z >= 14 ? 0.6 : 0.45));
  function renderTiles() {
    const bm = BASEMAPS[S.basemap] || BASEMAPS.none; const box = $('#tiles'); const want = new Set();
    $('#vp').classList.toggle('grid', !bm.url); $('#attrib').textContent = bm.attrib || '';
    if (bm.url) [bm].concat(bm.overlays || []).forEach((layer, li) => {
      let z = Math.round(zoomLevel()); z = Math.max(0, Math.min(layer.max || 19, z)); const n = Math.pow(2, z), ts = S.V.scale / n;
      const x0 = Math.floor((S.V.cx - S.W / 2 / S.V.scale) * n), x1 = Math.floor((S.V.cx + S.W / 2 / S.V.scale) * n);
      const y0 = Math.floor((S.V.cy - S.H / 2 / S.V.scale) * n), y1 = Math.floor((S.V.cy + S.H / 2 / S.V.scale) * n);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 500) return;
      for (let ty = Math.max(0, y0); ty <= Math.min(n - 1, y1); ty++) for (let tx = x0; tx <= x1; tx++) {
        const wx = ((tx % n) + n) % n, key = li + '/' + z + '/' + wx + '/' + ty + '/' + S.basemap; want.add(key);
        let img = tileCache.get(key); if (!img) { img = new Image(); img.alt = ''; img.dataset.k = key; img.src = layer.url(z, wx, ty); img.onerror = () => { img.style.visibility = 'hidden'; }; tileCache.set(key, img); }
        img.style.left = ((tx / n - S.V.cx) * S.V.scale + S.W / 2) + 'px'; img.style.top = ((ty / n - S.V.cy) * S.V.scale + S.H / 2) + 'px';
        img.style.width = img.style.height = (ts + 0.6) + 'px'; img.style.zIndex = li; img.style.opacity = layer.fade ? String(streetsOpacity(z)) : ''; if (img.parentNode !== box) box.appendChild(img);
      }
    });
    Array.from(box.children).forEach(img => { if (!want.has(img.dataset.k)) box.removeChild(img); });
    if (tileCache.size > 900) Array.from(tileCache.keys()).slice(0, 300).forEach(k => { if (!want.has(k)) tileCache.delete(k); });
  }

  /* ================= foco ================= */
  /** Conjunto do foco: nós e ligações da "rede do elemento" (caminho até a OLT + o que depende dele). */
  function focusSet(f) {
    if (!f || !S.data) return null; const Ls = new Set(), Ns = new Set();
    const addLinkEnds = l => ['from', 'to'].forEach(s => { const nid = l[s + '_node_id']; if (nid != null) { const m = isBox(boxOf(nid)) ? boxOf(nid) : markerOf(nid); if (m) Ns.add(m.id); } });
    const up = bid => { if (!S.pw) return; S.pw.trail(bid).forEach(s => { if (s.k === 'link') { Ls.add(s.link.id); addLinkEnds(s.link); } if ((s.k === 'box' || s.k === 'pon' || s.k === 'dio') && s.node) { const m = isBox(s.node) ? s.node : markerOf(s.node.id); if (m) Ns.add(m.id); } }); };
    const down = (bid, g) => { if (g > 25) return; linksOut(bid).forEach(l => { if (Ls.has(l.id)) return; Ls.add(l.id); addLinkEnds(l); const far = farBox(l, bid); if (far && isBox(far)) down(far.id, g + 1); }); };
    if (f.k === 'n') {
      const n = N(f.id); if (!n) return null;
      if (isBox(n)) { Ns.add(n.id); up(n.id); down(n.id, 0); }
      else { const ids = [n.id].concat(descendants(n.id).map(x => x.id)); const m = markerOf(n.id); if (m) Ns.add(m.id); S.data.links.forEach(l => { if (!fiberLink(l) && l.link_type !== 'wireless' && l.link_type !== 'ethernet') return; if (ids.indexOf(l.from_node_id) >= 0 || ids.indexOf(l.to_node_id) >= 0) { Ls.add(l.id); addLinkEnds(l); const far = farBox(l, null, ids); if (far && isBox(far)) down(far.id, 0); } }); }
    } else if (f.k === 'pon') { const n = N(f.id); const m = markerOf(f.id); if (m) Ns.add(m.id); S.data.nodes.filter(isBox).forEach(b => { const src = S.pw && S.pw.sourceOf(b.id); if (src && src.olt === n.id && src.port === f.port) { Ns.add(b.id); up(b.id); } }); }
    else if (f.k === 'l') { const l = Lk(f.id); if (!l) return null; Ls.add(l.id); addLinkEnds(l); [l.from_node_id, l.to_node_id].forEach(nid => { if (nid == null) return; const b = boxOf(nid); if (b && isBox(b)) up(b.id); }); const lp = S.pw && S.pw.linkPower(l.id); const farSide = lp && lp.dir ? lp.dir : 'to'; const far = l[farSide + '_node_id'] != null ? boxOf(l[farSide + '_node_id']) : null; if (far && isBox(far)) down(far.id, 0); }
    else if (f.k === 'route') S.data.links.forEach(l => { if (l.route_id === f.id) { Ls.add(l.id); addLinkEnds(l); } });
    else if (f.k === 'area') { const ids = areaTree(f.id); S.data.nodes.forEach(n => { const a = areaOfNode(n); if (a != null && ids.indexOf(a) >= 0 && n.lat != null) Ns.add(markerOf(n.id) ? markerOf(n.id).id : n.id); }); S.data.links.forEach(l => { const a = l.from_node_id != null ? markerOf(l.from_node_id) : null, b = l.to_node_id != null ? markerOf(l.to_node_id) : null; if ((a && Ns.has(a.id)) || (b && Ns.has(b.id))) Ls.add(l.id); }); }
    else if (f.k === 'poly') { S.data.nodes.forEach(n => { if (n.lat != null && n.parent_node_id == null && inPoly([+n.lat, +n.lng], f.pts)) Ns.add(n.id); }); S.data.links.forEach(l => { const ln = lineOf(l); if (ln && ln.some(p => inPoly(p, f.pts))) Ls.add(l.id); }); }
    else if (f.k === 'cons') { (f.ids || []).forEach(id => { Ns.add(id); up(id); }); }
    return { L: Ls, N: Ns };
  }
  function linksOut(bid) {
    // cabos ópticos que saem da caixa para outra caixa (a ponta na caixa ou num splitter dela), pelo sentido calculado
    const ids = [bid].concat(kids(bid).map(k => k.id)); const out = [];
    S.data.links.forEach(l => { if (!fiberLink(l)) return; const atA = ids.indexOf(l.from_node_id) >= 0, atB = ids.indexOf(l.to_node_id) >= 0; if (atA === atB) return;
      const lp = S.pw ? S.pw.linkPower(l.id) : null; const arriveSide = lp && lp.dir ? lp.dir : 'to'; const mySide = atA ? 'from' : 'to';
      if (arriveSide !== mySide) out.push(l); });
    return out;
  }
  function farBox(l, bid, ids) { ids = ids || [bid].concat(kids(bid).map(k => k.id)); const side = ids.indexOf(l.from_node_id) >= 0 ? 'to' : 'from'; const nid = l[side + '_node_id']; return nid != null ? boxOf(nid) : null; }
  function descendants(id) { const out = []; const walk = (pid, d) => { if (d > 6) return; kids(pid).forEach(k => { out.push(k); walk(k.id, d + 1); }); }; walk(id, 0); return out; }
  function areaOfNode(n) { let x = n, g = 0; while (x && x.area_id == null && x.parent_node_id != null && g++ < 6) x = N(x.parent_node_id); return x ? x.area_id : null; }
  function areaTree(aid) { const out = [aid]; let grew = true; while (grew) { grew = false; S.ix.A.forEach(a => { if (a.parent_area_id != null && out.indexOf(a.parent_area_id) >= 0 && out.indexOf(a.id) < 0) { out.push(a.id); grew = true; } }); } return out; }
  function areaName(aid) { const a = S.ix.A.get(aid); if (!a) return '—'; const p = a.parent_area_id != null ? S.ix.A.get(a.parent_area_id) : null; return (p ? p.name + ' › ' : '') + a.name; }
  function inPoly(p, P) { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { if (((P[i][0] > p[0]) !== (P[j][0] > p[0])) && (p[1] < (P[j][1] - P[i][1]) * (p[0] - P[i][0]) / (P[j][0] - P[i][0]) + P[i][1])) c = !c; } return c; }
  function setFocus(f, keepView) {
    S.focus = f; S.form = null; S.confirm = null; S.menu = null; S.fly = null; S.log = null;
    if (f && f.k !== 'cons') S.cons = null;
    if (f && !keepView) fitFocus();
    renderAll();
    if (f && (f.k === 'n' || f.k === 'l')) loadLog(f.k === 'n' ? 'node' : 'link', f.id);
  }
  function fitFocus() { const fs = focusSet(S.focus); if (!fs) return; const pts = []; fs.N.forEach(id => { const p = xyOf(id); if (p) pts.push(p); }); fs.L.forEach(id => (lineOf(Lk(id)) || []).forEach(p => pts.push(p))); if (pts.length) { measure(); fitPoints(pts, 18); } }
  function focusTitle(f) {
    if (f.k === 'n') return code(N(f.id)); if (f.k === 'l') return lcode(Lk(f.id)); if (f.k === 'pon') { const p = S.ix.P.get(f.port); return code(N(f.id)) + ' ' + (p ? p.label : ''); }
    if (f.k === 'route') { const r = S.ix.R.get(f.id); return r ? r.code + ' ' + r.name : 'rota'; } if (f.k === 'area') return 'área ' + areaName(f.id); if (f.k === 'poly') return 'área desenhada'; if (f.k === 'cons') return 'consulta'; return '';
  }

  /* ================= desenho do mapa ================= */
  let rafPending = false;
  function renderMap() { if (rafPending) return; rafPending = true; requestAnimationFrame(() => { rafPending = false; drawMap(); }); }
  function drawMap() {
    if (!S.data) return; measure(); renderTiles();
    const fs = focusSet(S.focus), hide = !!(fs && S.only), ob = S.obs;
    const inF = (k, id) => !fs || (k === 'l' ? fs.L.has(id) : fs.N.has(id));
    const lines = [], hits = [], marks = [], cabLbl = [], taken = [];
    const trace = S.edit && S.edit.kind === 'trace' ? S.edit : null;
    S.data.links.forEach(l => {
      if (l.link_type === 'cordao') return;
      const wire = l.link_type === 'wireless'; if (wire && !S.layers.radio) return; if (!wire && !S.layers.fibra) return;
      const on = inF('l', l.id); if (hide && !on) return;
      let ln = lineOf(l, trace && trace.id === l.id ? trace.pts : null);
      if (trace && trace.id === l.id && trace.ends) ln = [trace.ends.from || ln[0]].concat(ln.slice(1, -1), [trace.ends.to || ln[ln.length - 1]]);
      const ld = S.drag && S.drag.kind === 'loose' && S.drag.moved && S.drag.l.id === l.id ? S.drag : null; if (ld && ln) ln = ld.side === 'from' ? [ld.ll].concat(ln.slice(1)) : ln.slice(0, -1).concat([ld.ll]);
      if (!ln) return; const P = ln.map(scr); const d = 'M' + P.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L');
      const R = routeOf(l); const col = wire ? '#6d28d9' : (l.link_type === 'ethernet' ? '#475569' : (R ? R.color : '#475569'));
      const w = wire ? 3 : ({ backbone: 5, distribuicao: 3.5, drop: 2.2, ethernet: 2.5 }[l.link_type] || 3);
      const lit = !!(fs && on), dim = !!(fs && !on), isObs = !!ob.links[l.id];
      if (isObs && !dim) lines.push(`<path d="${d}" fill="none" stroke="#f59e0b" stroke-width="${w + 7}" opacity=".55" stroke-linejoin="round" stroke-linecap="round"/>`);
      // rodada 4, item 9: foco = contorno fino (BRANCO ~1,75 px de cada lado sobre satélite; ESCURO sem satélite) com um fio
      // escuro de 1 px por fora só no satélite (separa o branco da imagem); o resto esmaecido como antes
      if (lit) { const sat = /^sat/.test(S.basemap); if (sat) lines.push(`<path d="${d}" fill="none" stroke="#0b1f33" stroke-width="${w + HALO + 2}" opacity=".3" stroke-linejoin="round" stroke-linecap="round"/>`);
        lines.push(`<path class="halo" d="${d}" fill="none" stroke="${sat ? '#ffffff' : '#17324d'}" stroke-width="${w + HALO}" stroke-linejoin="round" stroke-linecap="round"/>`); }
      else lines.push(`<path d="${d}" fill="none" stroke="#1c2430" stroke-width="${w + 2}" opacity="${dim || wire ? 0 : 0.3}" stroke-linejoin="round" stroke-linecap="round"/>`);
      lines.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="${w}" opacity="${dim ? 0.22 : 1}" stroke-dasharray="${wire ? '1 7' : (l.lifecycle === 'projeto' ? '10 7' : 'none')}" stroke-linejoin="round" stroke-linecap="${wire ? 'round' : 'butt'}"/>`);
      hits.push(`<path class="hit" data-link="${l.id}" d="${d}" fill="none" stroke="transparent" stroke-width="14"/>`);
      if (!wire && (l.from_node_id == null || l.to_node_id == null)) ['from', 'to'].forEach((s, i) => { if (l[s + '_node_id'] == null) { const e = i === 0 ? P[0] : P[P.length - 1]; marks.push(`<button class="loose" data-link="${l.id}" data-side="${s}" title="${esc(lcode(l))} · ponta solta (pendente)${canEdit() ? ' · arraste até uma caixa ou site para encaixar; com CTO/CEO, clique aqui para criar a caixa' : ''}" style="left:${e[0] - 9}px;top:${e[1] - 9}px;opacity:${dim ? 0.4 : 1}">?</button>`); } });
      if (wire) { const m = [(P[0][0] + P[P.length - 1][0]) / 2, (P[0][1] + P[P.length - 1][1]) / 2]; marks.push(`<span class="wl" style="left:${m[0]}px;top:${m[1]}px;opacity:${dim ? 0.3 : 1}">${esc(lcode(l))} · ${km(S.pw ? S.pw.polyLen(ln) : 0)}</span>`); }
      if (!wire && S.layers.res && S.pw) (S.ix.resOf.get(l.id) || []).forEach(r => { if (r.t == null) return; const q = scr(pointAt(ln, +r.t)); marks.push(`<button class="res" data-res="${r.id}" data-link="${l.id}" title="Reserva técnica · ${num(r.meters)} m · ${esc(lcode(l))}${r.label ? ' · ' + esc(r.label) : ''}" style="left:${q[0] - 10}px;top:${q[1] - 10}px;opacity:${dim ? 0.3 : 1};color:${col}">${SVGI('M2 12h3M19 12h3M5 12a7 5 0 1 0 14 0a7 5 0 1 0 -14 0M8.5 12a3.5 2.5 0 1 0 7 0a3.5 2.5 0 1 0 -7 0', 16, 2.4)}</button>`); });
      // rodada 3, item 15: pílula "12F · 319 m" no meio do trecho, na cor da rota (posicionada depois, com colisão)
      if (!wire && l.medium === 'fibra' && S.pw) { const foc = S.focus && S.focus.k === 'l' && S.focus.id === l.id, ed = !!(trace && trace.id === l.id);
        if (ed || foc || (zoomLevel() >= 16.2 && !dim)) { const li = lenInfo(l); const tot = ed && !li.manual ? S.pw.polyLen(ln) * (1 + li.slack / 100) + li.reserves : li.total;
          const q = scr(pointAt(ln, 0.5)); const txt = (ed || foc ? lcode(l) + ' · ' : '') + (l.fiber_count ? l.fiber_count + 'F · ' : '') + (isObs && !ed ? 'em observação' : km(tot));
          cabLbl.push({ x: q[0], y: q[1], t: txt, col: isObs ? '#f59e0b' : col, pri: ed ? 3 : (foc ? 2 : (lit ? 1 : 0)), id: l.id, len: tot, ed: ed }); } }
    });
    // marcadores
    const fNode = S.focus && (S.focus.k === 'n' || S.focus.k === 'pon') ? S.focus.id : null;
    const fMark = fNode ? (isBox(N(fNode)) ? fNode : (markerOf(fNode) || {}).id) : null;
    S.data.nodes.forEach(n => {
      if (n.lat == null || n.lng == null || n.parent_node_id != null) return; if (isSite(n) && !S.layers.sites) return; if (isBox(n) && !S.layers.caixas) return; if (!isSite(n) && !isBox(n)) return;
      const on = inF('n', n.id) || fMark === n.id; if (hide && !on) return;
      const p = scr([+n.lat, +n.lng]); if (p[0] < -60 || p[1] < -60 || p[0] > S.W + 60 || p[1] > S.H + 60) return;
      { const r0 = isSite(n) ? 18 : 15, cw = String(code(n)).length * 7 + 14; taken.push([p[0] - r0, p[1] - r0, p[0] + r0, p[1] + r0], [p[0] - cw / 2, p[1] + r0, p[0] + cw / 2, p[1] + r0 + 34]); }
      // rodada 3, item 14: caixa = círculo claro com contorno escuro; site = quadrado arredondado; ícone geométrico (linguagem do mockup v1)
      const t = n.node_type, s = isSite(n) ? 32 : 26, mw = s;
      const pv = isBox(n) && S.pw ? S.pw.nodePower(n.id).p : null; const st = S.pw ? S.pw.status(pv) : 'none'; const isObs = !!ob.boxes[n.id];
      const sel = fMark === n.id || S.moveId === n.id; const rad = isSite(n) ? '9px' : '999px';
      const icon = MKI(t, isSite(n) ? 20 : 16);
      const inner = kids(n.id).filter(k => isBox(k)).length; const hasTower = t === 'pop' && kids(n.id).some(k => k.node_type === 'tower');
      const potBg = { ok: '#e2f3e8', baixa: '#fff4cc', abaixo: '#fbe4e2', none: '#f6f3ee' }[st], potFg = { ok: '#1f6b3a', baixa: '#5f4300', abaixo: '#7a221d', none: '#5f6672' }[st];
      marks.push(`<div class="mk ${isSite(n) ? 'site' : 'box'} ${n.lifecycle === 'projeto' ? 'proj' : ''} ${sel ? 'sel' : ''}" style="left:${p[0]}px;top:${p[1]}px;opacity:${fs && !on ? 0.4 : 1}">
        <button data-node="${n.id}" title="${esc(TAG[t] + ' ' + code(n) + (n.name && n.name !== n.code ? ' · ' + n.name : '') + (pv != null ? ' · previsto ' + fmt(pv) + ' dBm' : '') + (isObs ? ' · em observação' : ''))}" style="left:${-mw / 2}px;top:${-s / 2}px;width:${mw}px;height:${s}px;border-radius:${rad};cursor:${S.tool === 'sel' ? 'pointer' : 'crosshair'}">${icon}</button>
        ${hasTower ? `<span class="badge twr" title="Torre dentro do POP">${SVGI(IC.radio, 10, 2.6)}</span>` : ''}${inner ? `<span class="badge kids" title="${inner} caixa(s) dentro do POP">${inner}</span>` : ''}
        ${isObs ? '<span class="badge obs" title="Em observação: medido abaixo do previsto">!</span>' : ''}
        <div class="lbl" style="top:${s / 2 + 3}px"><span class="code" data-nl="${n.id}">${esc(code(n))}</span>${S.layers.pot && isBox(n) && pv != null ? `<span class="pot" style="background:${potBg};color:${potFg}">${fmt(pv)}</span>` : ''}</div></div>`);
    });
    // pílulas dos cabos: prioridade ao cabo em edição/foco, depois os mais longos; some se sobrepõe a outra pílula ou a um marcador
    cabLbl.sort((a, b) => b.pri - a.pri || b.len - a.len).forEach(c => { const w = c.t.length * 6.1 + 16, r = [c.x - w / 2, c.y - 9, c.x + w / 2, c.y + 9];
      if (c.pri < 2 && taken.some(o => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1])) return; taken.push(r);
      marks.push(`<span class="cl${c.pri >= 2 ? ' on' : ''}${c.ed ? ' ed' : ''}" data-cl="${c.id}" style="left:${c.x.toFixed(1)}px;top:${c.y.toFixed(1)}px;border-color:${c.col}">${esc(c.t)}</span>`); });
    if (S.pin) { const q = scr(S.pin); marks.push(`<svg class="pin" style="left:${q[0]}px;top:${q[1]}px" viewBox="0 0 24 24"><path d="M12 22s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" fill="#b42318" stroke="#fff" stroke-width="1.5"/><circle cx="12" cy="11" r="2.5" fill="#fff"/></svg>`); }
    $('#lines').innerHTML = lines.join('') + hits.join('');
    $('#marks').innerHTML = marks.join('');
    drawOverlay(); drawHandles(); drawBand(); drawChip(); drawScale(); drawDistPin();
  }
  /** Ícones dos marcadores (formas simples, traço uniforme). */
  const MKD = {
    cto: '<rect x="4" y="6.5" width="16" height="12" rx="2"/><path d="M4 11h16M8.5 11v7.5M12 11v7.5M15.5 11v7.5"/>',
    ceo: '<rect x="3" y="8.5" width="18" height="7" rx="3.5"/><circle cx="7.5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="16.5" cy="12" r="1" fill="currentColor"/>',
    pop: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="7.5" y="7.5" width="3.5" height="3.5"/><rect x="13" y="7.5" width="3.5" height="3.5"/><rect x="7.5" y="13" width="3.5" height="3.5"/><rect x="13" y="13" width="3.5" height="3.5"/>',
    tower: '<path d="M12 3v18M7 21l5-16 5 16M8.6 15.5h6.8"/><path d="M8.5 6.5a5 5 0 0 1 7 0" opacity=".9"/>'
  };
  const MKI = (t, sz) => `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MKD[t] || MKD.cto}</svg>`;
  function num(v) { return String(Math.round(+v * 100) / 100).replace('.', ','); }
  function pointAt(ln, t) { const tot = S.pw.polyLen(ln); let d = Math.max(0, Math.min(1, t)) * tot; for (let i = 1; i < ln.length; i++) { const sl = S.pw.haversine(ln[i - 1], ln[i]); if (d <= sl || i === ln.length - 1) { const k = sl ? Math.min(1, d / sl) : 0; return [ln[i - 1][0] + (ln[i][0] - ln[i - 1][0]) * k, ln[i - 1][1] + (ln[i][1] - ln[i - 1][1]) * k]; } d -= sl; } return ln[0]; }
  /** Projeção de um ponto (lat,lng) na polilinha: t (fração geodésica), distância em px na tela, segmento e ponto. */
  function projectOn(ln, ll) {
    const P = ln.map(scr), q = scr(ll); const segs = []; let tot = 0; for (let i = 1; i < ln.length; i++) { const sl = S.pw.haversine(ln[i - 1], ln[i]); segs.push(sl); tot += sl; }
    let best = null, acc = 0;
    for (let i = 1; i < P.length; i++) { const A = P[i - 1], B = P[i]; const dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy || 1; let u = ((q[0] - A[0]) * dx + (q[1] - A[1]) * dy) / L2; u = Math.max(0, Math.min(1, u)); const px = A[0] + u * dx, py = A[1] + u * dy, d = Math.hypot(q[0] - px, q[1] - py); if (!best || d < best.d) best = { d: d, i: i - 1, t: tot ? (acc + u * segs[i - 1]) / tot : 0, pt: unscr(px, py) }; acc += segs[i - 1]; }
    return best;
  }
  function nearLink(sx, sy, thr, onlyId) { const ll = unscr(sx, sy); let best = null; S.data.links.forEach(l => { if (!fiberLink(l) || (onlyId && l.id !== onlyId)) return; const ln = lineOf(l); if (!ln) return; const p = projectOn(ln, ll); if (p.d < thr && (!best || p.d < best.d)) best = Object.assign({ l: l }, p); }); return best; }
  /** Rodada 4, item 1: alvo de marcador com folga ("ímã"): círculo + 9 px ou o rótulo do código. Vale nos modos de desenho e ao
   *  soltar uma ponta; em zoom afastado o círculo de 26 px é pequeno demais para acertar. */
  function nodeHit(sx, sy, flt) {
    let best = null; S.data.nodes.forEach(n => { if (n.lat == null || n.parent_node_id != null || !(isBox(n) || isSite(n)) || (flt && !flt(n))) return; if (isSite(n) && !S.layers.sites) return; if (isBox(n) && !S.layers.caixas) return;
      const p = scr([+n.lat, +n.lng]); const r = (isSite(n) ? 32 : 26) / 2, cw = String(code(n)).length * 7 + 14; const dx = sx - p[0], dy = sy - p[1]; const d = Math.hypot(dx, dy);
      const hit = d <= r + 9 || (Math.abs(dx) <= cw / 2 && dy >= r && dy <= r + 22); if (hit && (!best || d < best.d)) best = { n: n, d: d }; });
    return best ? best.n : null;
  }
  function nearNode(sx, sy, thr, flt) { let best = null; S.data.nodes.forEach(n => { if (n.lat == null || n.parent_node_id != null || (flt && !flt(n))) return; const p = scr([+n.lat, +n.lng]); const d = Math.hypot(p[0] - sx, p[1] - sy); if (d < thr && (!best || d < best.d)) best = { n: n, d: d }; }); return best ? best.n : null; }

  /** Rodada 3, item 17: área = halo claro + contorno forte na cor da área + preenchimento translúcido. */
  const AREA_DEF = '#127a5b';
  const AREA_PAL = [['', 'Verde (padrão)'], ['#2563eb', 'Azul'], ['#c2410c', 'Laranja'], ['#7c3aed', 'Roxo'], ['#db2777', 'Rosa'], ['#a16207', 'Ocre'], ['#475569', 'Cinza']];
  function areaPath(P, col, closed) {
    const d = 'M' + P.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L') + (closed ? ' Z' : '');
    return `<path class="area-halo" d="${d}" fill="none" stroke="#ffffff" stroke-width="7" stroke-opacity=".85" stroke-linejoin="round"/><path class="area-line" d="${d}" fill="${closed ? col : 'none'}" fill-opacity=".14" stroke="${col}" stroke-width="3" stroke-linejoin="round"/>`;
  }
  function drawOverlay() {
    const out = [], areas = [];
    if (S.draw) { const from = S.draw.from != null ? xyOf(S.draw.from) : S.draw.fromXY; const pts = [from].concat(S.draw.mode === 'radio' ? [] : S.draw.pts); if (S.draw.cursor) pts.push(S.draw.cursor); const P = pts.map(scr); if (P.length > 1) { const d = 'M' + P.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L'); out.push(`<path d="${d}" fill="none" stroke="#1c2430" stroke-width="6" opacity=".25"/><path d="${d}" fill="none" stroke="${S.draw.mode === 'radio' ? '#6d28d9' : '#127a5b'}" stroke-width="3" stroke-dasharray="7 5"/>`); } S.draw.pts.forEach(p => { const q = scr(p); out.push(`<rect x="${q[0] - 4}" y="${q[1] - 4}" width="8" height="8" rx="2" fill="#fff" stroke="#127a5b" stroke-width="2"/>`); }); }
    const PP = S.focus && S.focus.k === 'poly' ? S.focus.pts : S.poly; if (PP && PP.length) { const P = PP.concat(S.tool === 'area' && S.cursor ? [S.cursor] : []).map(scr); (S.focus && S.focus.k === 'poly' ? areas : out).push(areaPath(P, AREA_DEF, !!(S.focus && S.focus.k === 'poly'))); }
    if (S.focus && S.focus.k === 'area') { const a = S.ix.A.get(S.focus.id); const g = a && a.geometry_json; if (g && g.length > 2) areas.push(areaPath(g.map(scr), a.color || AREA_DEF, true)); }
    $('#overlay').innerHTML = out.join(''); $('#areas').innerHTML = areas.join(''); // área fica por baixo dos cabos e marcadores
    const g = []; if (S.form && S.form.ll && (S.form.kind === 'site' || S.form.kind === 'box' || S.form.kind === 'res')) { const q = scr(S.form.ll); g.push(`<div class="ghost" style="left:${q[0]}px;top:${q[1]}px"><span>${esc(S.form.kind === 'res' ? 'reserva' : (S.form.codePreview || 'novo'))}</span></div>`); }
    if (g.length) $('#marks').insertAdjacentHTML('beforeend', g.join(''));
  }
  function drawHandles() {
    const h = []; const e = S.edit;
    if (e && e.kind === 'trace') {
      const l = Lk(e.id); let ln = lineOf(l, e.pts); if (e.ends) ln = [e.ends.from || ln[0]].concat(ln.slice(1, -1), [e.ends.to || ln[ln.length - 1]]); const P = ln.map(scr);
      for (let i = 0; i < P.length - 1; i++) { const m = [(P[i][0] + P[i + 1][0]) / 2, (P[i][1] + P[i + 1][1]) / 2]; h.push(`<button class="hd" data-h="mid" data-i="${i}" title="Arraste para criar uma dobra" style="left:${m[0] - 7}px;top:${m[1] - 7}px;width:14px;height:14px;border-radius:999px;cursor:copy">+</button>`); }
      for (let i = 1; i < P.length - 1; i++) h.push(`<button class="hd" data-h="vtx" data-i="${i - 1}" title="Arraste o ponto · botão direito remove" style="left:${P[i][0] - 6}px;top:${P[i][1] - 6}px;width:12px;height:12px;border-radius:2px;border-color:#1c2430;cursor:move"></button>`);
      [['from', 0, 'A'], ['to', P.length - 1, 'B']].forEach(([s, i, t]) => h.push(`<button class="hd" data-h="end" data-side="${s}" title="Ponta ${t}: solte em outra caixa ou site para trocar; solte no vazio para deixar solta" style="left:${P[i][0] - 9}px;top:${P[i][1] - 9}px;width:18px;height:18px;border-radius:999px;background:#e2f3e8;cursor:grab">${t}</button>`));
    }
    $('#handles').innerHTML = h.join('');
  }
  function drawBand() {
    const t = S.tool, d = S.draw, el = $('#band'); let txt = '';
    const from = d ? (d.from != null ? code(N(d.from)) : 'ponta solta') : ''; const dist = d && d.mode !== 'radio' && S.pw ? km(S.pw.polyLen([d.from != null ? xyOf(d.from) : d.fromXY].concat(d.pts, d.cursor ? [d.cursor] : []))) : '';
    const BT = { cto: 'CTO · clique no mapa; perto de um cabo faz sangria · Esc volta', ceo: 'CEO · clique no mapa; perto de um cabo faz sangria · Esc volta', res: 'Reserva técnica · clique sobre um cabo · Esc volta',
      fibra: d ? 'De ' + from + ' · ' + dist + ' · clique para dobrar · clique no destino · duplo clique deixa a ponta solta · Backspace desfaz · Esc cancela' : 'Cabo de fibra · clique no site ou caixa de origem (ou duplo clique no vazio para começar solto)',
      ethernet: d ? 'De ' + from + ' · ' + dist + ' · clique no site de destino · Esc cancela' : 'Ethernet · clique no site de origem',
      radio: d ? 'De ' + from + ' · clique no site do rádio B · Esc cancela' : 'Enlace de rádio · clique no site do rádio A', pop: 'POP · clique no mapa · Esc volta', tower: 'Torre · clique no mapa ou sobre um POP (fica dentro dele) · Esc volta',
      area: 'Área · clique para marcar os cantos · duplo clique fecha e mostra tudo dentro · Backspace desfaz · Esc cancela' };
    if (S.edit && S.edit.kind === 'trace') txt = 'Editando ' + lcode(Lk(S.edit.id)) + ' · arraste os pontos ▫ · duplo clique na linha ou “+” cria ponto · botão direito remove ponto · solte A/B sobre outra caixa/site para trocar (Shift: ponta solta) · Enter ou “Concluir” grava · Esc cancela';
    else if (S.moveId) txt = 'Movendo ' + code(N(S.moveId)) + ' · arraste o marcador (o site leva tudo o que está dentro) · Esc encerra';
    else txt = BT[t] || '';
    el.hidden = !txt; el.innerHTML = esc(txt) + (S.edit && S.edit.kind === 'trace' ? ' <button class="btn sm pri" data-act="trace-save">Concluir</button> <button class="btn sm" data-act="trace-cancel">Cancelar</button>' : '');
  }
  function drawChip() {
    const el = $('#chip'); if (!S.focus || !S.data) { el.hidden = true; return; } const fs = focusSet(S.focus);
    el.hidden = false; el.innerHTML = `<span>Foco: ${esc(focusTitle(S.focus))} · ${fs ? fs.N.size : 0} elemento(s), ${fs ? fs.L.size : 0} ligação(ões)</span><button data-act="only">${S.only ? 'Mostrar o resto' : 'Só o foco'}</button><button class="w" data-act="clear-focus">Mapa inteiro</button>`;
  }
  function drawScale() {
    const mpp = metersPerPx(); let sm = 10; [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000].forEach(v => { if (v / mpp <= 130) sm = v; });
    $('#scale-bar').style.width = Math.round(sm / mpp) + 'px'; $('#scale-txt').textContent = sm >= 1000 ? (sm / 1000) + ' km' : sm + ' m';
    $('#zoombox').title = 'Zoom ' + zoomLevel().toFixed(1).replace('.', ',');
  }

  /* ================= ferramentas (barra esquerda) ================= */
  const GROUPS = [
    { id: 'sel', label: 'Selecionar' },
    { id: 'ponto', label: 'Ponto', fly: 'PONTOS NO MAPA', items: [['cto', 'CTO', 'C'], ['ceo', 'CEO', 'E'], ['res', 'Reserva técnica', 'R']], note: 'CTO/CEO perto de um cabo = sangria. Reserva gruda no cabo.' },
    { id: 'lig', label: 'Ligação', fly: 'LIGAÇÕES', items: [['fibra', 'Cabo de fibra', 'F'], ['ethernet', 'Ethernet', ''], ['radio', 'Enlace de rádio', '']], note: 'Fibra: clique na origem, nos pontos e no destino. Rádio: site A → site B.' },
    { id: 'site', label: 'Site', fly: 'SITES', items: [['pop', 'POP', 'P'], ['tower', 'Torre', '']], note: 'Torre sobre um POP fica dentro dele. Equipamentos e CTOs do POP entram pelo painel do site.' },
    { id: 'area', label: 'Área' }
  ];
  const groupOf = id => ({ cto: 'ponto', ceo: 'ponto', res: 'ponto', fibra: 'lig', ethernet: 'lig', radio: 'lig', pop: 'site', tower: 'site' })[id] || null;
  function renderTools() {
    const g = canEdit(), tool = S.tool;
    $('#tools').innerHTML = GROUPS.filter(gr => g || gr.id === 'sel' || gr.id === 'area').map(gr => {
      const cur = gr.items ? S.last[gr.id] : gr.id; const act = gr.items ? groupOf(tool) === gr.id : tool === gr.id;
      const curLbl = gr.items ? (gr.items.find(x => x[0] === cur) || [0, gr.label])[1] : gr.label;
      return `<div class="tool"><button class="${act ? 'on' : ''}" data-group="${gr.id}" title="${esc(gr.items ? gr.label + ': ' + curLbl : gr.label)}" aria-expanded="${S.fly === gr.id}">${SVGI(IC[cur] || IC.sel, 20)}${esc(gr.label)}${gr.items ? '<span class="tri"></span>' : ''}</button>
        ${S.fly === gr.id ? `<div class="fly" role="menu"><h4>${esc(gr.fly)}</h4>${gr.items.map(x => `<button role="menuitem" class="${tool === x[0] ? 'on' : ''}" data-tool="${x[0]}">${SVGI(IC[x[0]])}<span>${esc(x[1])}</span><kbd>${x[2]}</kbd></button>`).join('')}<p>${esc(gr.note)}</p></div>` : ''}</div>`;
    }).join('');
  }
  function setTool(id) {
    if (!canEdit() && id !== 'sel' && id !== 'area') return;
    const g = groupOf(id); if (g) S.last[g] = id;
    S.tool = id; S.draw = null; S.form = null; S.confirm = null; S.menu = null; S.fly = null; S.moveId = null; if (id !== 'area') S.poly = null; if (S.edit) S.edit = null;
    renderAll();
  }
  $('#tools').addEventListener('click', e => {
    const t = e.target.closest('[data-tool]'); if (t) { setTool(t.dataset.tool); return; }
    const b = e.target.closest('[data-group]'); if (!b) return; const gr = GROUPS.find(x => x.id === b.dataset.group);
    if (gr.items) { const open = S.fly !== gr.id; setTool(S.last[gr.id]); S.fly = open ? gr.id : null; renderTools(); } else setTool(gr.id);
  });

  /* ================= eventos do mapa ================= */
  const vp = $('#vp');
  function evXY(e) { const r = vp.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  const toolNow = () => canEdit() || S.tool === 'area' ? S.tool : 'sel';
  /* Rodada 4, item 2: duplo clique detectado aqui (tempo e posição do mousedown), não pelo evento nativo "dblclick". O 1º clique
   * já redesenha marcadores/linhas (foco, painel); o elemento sob o cursor é trocado entre os cliques e o navegador deixa de
   * disparar click/dblclick (com um usuário real, ~150 ms entre os cliques; o teste antigo com dblclick instantâneo não pegava). */
  const DBL_MS = 450, DBL_PX = 8; let lastDown = null;
  vp.addEventListener('mousedown', e => {
    if (e.button !== 0) return; hideMenu(); if (S.fly) { S.fly = null; renderTools(); }
    const [x, y] = evXY(e); vp.focus({ preventScroll: true });
    const now = performance.now(); const isDbl = !!lastDown && now - lastDown.t < DBL_MS && Math.hypot(x - lastDown.x, y - lastDown.y) < DBL_PX;
    lastDown = isDbl ? null : { t: now, x: x, y: y };
    if (isDbl && !e.target.closest('.hd')) { e.preventDefault(); S.drag = null; return dblAt(e, x, y); }
    const hd = e.target.closest('.hd');
    if (hd) { e.preventDefault(); return handleDown(hd, x, y); }
    { const tl = toolNow(); if (tl === 'fibra' || tl === 'ethernet' || tl === 'radio') { const h = e.target.closest('[data-node],[data-nl]') || null; const hn = h ? N(+(h.dataset.node || h.dataset.nl)) : nodeHit(x, y); if (hn) { e.preventDefault(); return markerDown(hn.id, x, y, e); } } }
    const res = e.target.closest('[data-res]');
    if (res) { e.preventDefault(); const l = Lk(res.dataset.link), r = (S.ix.resOf.get(l.id) || []).find(q => q.id === +res.dataset.res); S.drag = { kind: 'res', l: l, r: r, sx: x, sy: y, moved: false }; return; }
    const mk = e.target.closest('[data-node],[data-nl]');
    if (mk) { e.preventDefault(); return markerDown(+(mk.dataset.node || mk.dataset.nl), x, y, e); }
    const lo = e.target.closest('.loose');
    if (lo && canEdit() && S.tool === 'sel' && !S.edit) { e.preventDefault(); S.drag = { kind: 'loose', l: Lk(+lo.dataset.link), side: lo.dataset.side, sx: x, sy: y, moved: false }; return; }
    const ln = e.target.closest('[data-link]');
    if (ln) { e.preventDefault(); return lineDown(+ln.dataset.link, x, y); }
    S.drag = { kind: 'pan', sx: x, sy: y, cx: S.V.cx, cy: S.V.cy, moved: false };
  });
  vp.addEventListener('mousemove', hoverDist); vp.addEventListener('mouseleave', () => { $('#dtip').hidden = true; $('#ddot').hidden = true; });
  window.addEventListener('mousemove', e => {
    if (!S.data) return; const [x, y] = evXY(e); const d = S.drag;
    if (d && d.kind === 'pan') { if (!d.moved && Math.hypot(x - d.sx, y - d.sy) < 4) return; d.moved = true; vp.style.cursor = 'grabbing'; S.V.cx = d.cx - (x - d.sx) / S.V.scale; S.V.cy = d.cy - (y - d.sy) / S.V.scale; renderMap(); return; }
    if (d && d.kind === 'node') { if (!d.moved && Math.hypot(x - d.sx, y - d.sy) < 3) return; d.moved = true; d.ll = unscr(x, y); const n = N(d.id); n.lat = d.ll[0]; n.lng = d.ll[1]; renderMap(); return; }
    if (d && d.kind === 'vtx') { S.edit.pts[d.i] = unscr(x, y); renderMap(); return; }
    if (d && d.kind === 'loose') { if (!d.moved && Math.hypot(x - d.sx, y - d.sy) < 4) return; d.moved = true; d.ll = unscr(x, y); renderMap(); return; }
    if (d && d.kind === 'end') { S.edit.ends = S.edit.ends || {}; S.edit.ends[d.side] = unscr(x, y); renderMap(); return; }
    if (d && d.kind === 'res') { if (!d.moved && Math.hypot(x - d.sx, y - d.sy) < 4) return; d.moved = true; const ln = lineOf(d.l); const p = projectOn(ln, unscr(x, y)); d.r.t = p.t; renderMap(); return; }
    if (S.draw || S.tool === 'area') { const r = vp.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return; const ll = unscr(x, y); if (S.draw) S.draw.cursor = ll; S.cursor = ll; renderMap(); }
  });
  window.addEventListener('mouseup', e => {
    const d = S.drag; if (!d) return; S.drag = null; vp.style.cursor = ''; const [x, y] = evXY(e);
    if (d.kind === 'pan') { if (!d.moved && e.target.closest && e.target.closest('#vp')) mapClick(x, y); return; }
    if (d.kind === 'node') { if (d.moved) saveMove(d.id, d.ll); else { const n = N(d.id); n.lat = d.ol[0]; n.lng = d.ol[1]; renderMap(); } return; }
    if (d.kind === 'vtx') { renderMap(); return; }
    if (d.kind === 'end') { endDrop(d.side, x, y, e.shiftKey); return; }
    if (d.kind === 'loose') { if (d.moved) looseDrop(d.l, d.side, x, y); else setFocus({ k: 'l', id: d.l.id }, true); return; }
    if (d.kind === 'res') { if (d.moved) post('/reservas/editar', { id: d.r.id, t: d.r.t.toFixed(10), revision: d.r.revision }, 'Reserva movida'); else { setFocus({ k: 'l', id: d.l.id }, true); if (canEdit()) openForm({ kind: 'res', lid: d.l.id, rid: d.r.id, m: String(d.r.meters), label: d.r.label || '' }); } }
  });
  vp.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = evXY(e); setZoomAt(zoomLevel() + (e.deltaY < 0 ? 0.25 : -0.25), x, y); }, { passive: false });
  function dblAt(e, x, y) {
    // rodada 3, item 8: em edição, duplo clique na linha do cabo cria um ponto (já arrastável); fora dela, duplo clique no cabo entra em edição
    if (S.edit && S.edit.kind === 'trace') { const le = e.target.closest('[data-link]'); if (le && +le.dataset.link === S.edit.id && !e.target.closest('.hd')) addVertex(x, y); return; }
    { const mk = e.target.closest('[data-node],[data-nl]'); if (mk) { const n = N(mk.dataset.node || mk.dataset.nl); if (isBox(n) && S.tool === 'sel') openDiagram(n.id); return; } }
    { const le = e.target.closest('[data-link]'); if (le && !e.target.closest('[data-res]') && S.tool === 'sel' && canEdit()) { const l = Lk(+le.dataset.link); if (l && l.link_type !== 'wireless') { hideMenu(); startTrace(l.id); } return; } }
    if (S.tool === 'area' && S.poly) { const P = S.poly.slice(); while (P.length > 1 && dist(scr(P[P.length - 1]), scr(P[P.length - 2])) < 8) P.pop(); if (P.length < 3) return toast('Marque pelo menos 3 pontos.'); S.poly = null; S.tool = 'sel'; setFocus({ k: 'poly', pts: P }, true); return; }
    if (S.tool === 'fibra' && canEdit()) {
      const ll = unscr(x, y);
      if (S.form && S.form.kind === 'cable') return; // o 1º clique já ligou num marcador (ímã): o 2º clique não começa outro cabo
      if (e.target.closest('[data-node],[data-nl]') || nodeHit(x, y)) return; // duplo clique num marcador = um clique (origem ou destino)
      if (!S.draw) { S.draw = { mode: 'fibra', from: null, fromXY: ll, pts: [], cursor: ll }; renderMap(); return; }
      const pts = S.draw.pts.slice(); while (pts.length && dist(scr(pts[pts.length - 1]), [x, y]) < 10) pts.pop();
      openCableForm(S.draw.from, null, pts, ll, 'fibra', S.draw.fromXY);
    }
  }
  vp.addEventListener('contextmenu', e => {
    e.preventDefault(); const [x, y] = evXY(e);
    const hd = e.target.closest('.hd'); if (hd && hd.dataset.h === 'vtx') { S.edit.pts.splice(+hd.dataset.i, 1); renderMap(); return; }
    const mk = e.target.closest('[data-node],[data-nl]'); if (mk) { const id = +(mk.dataset.node || mk.dataset.nl); setFocus({ k: 'n', id: id }, true); showMenu(x, y, { k: 'n', id: id }); return; }
    const ln = e.target.closest('[data-link]'); if (ln) { const id = +ln.dataset.link; setFocus({ k: 'l', id: id }, true); showMenu(x, y, { k: 'l', id: id, ll: unscr(x, y), sx: x, sy: y }); return; }
    hideMenu();
  });
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  function markerDown(id, x, y, e) {
    const n = N(id), tool = toolNow(); hideMenu();
    if (tool === 'fibra' || tool === 'ethernet' || tool === 'radio') return drawNode(id);
    if (S.moveId === id && canEdit()) { S.drag = { kind: 'node', id: id, sx: x, sy: y, moved: false, ol: [+n.lat, +n.lng] }; return; }
    if (S.edit && S.edit.kind === 'trace') return;
    if (tool === 'pop' || tool === 'tower') { if (n.node_type === 'pop' && tool === 'tower') return openForm({ kind: 'site', stype: 'tower', parent: n.id, ll: [+n.lat, +n.lng] }); return toast('Já existe um elemento aqui.'); }
    if (tool === 'cto' || tool === 'ceo') return toast('Já existe um elemento aqui. Clique num espaço vazio ou perto de um cabo (sangria).');
    if (tool === 'res') return toast('A reserva vai sobre um cabo.');
    if (tool === 'area') return;
    setFocus({ k: 'n', id: id }, true);
  }
  function lineDown(id, x, y) {
    const l = Lk(id), tool = toolNow(); hideMenu(); if (!l) return;
    if (S.edit && S.edit.kind === 'trace') return;
    if (tool === 'fibra' || tool === 'ethernet') { if (S.draw) { S.draw.pts.push(unscr(x, y)); renderMap(); return; } return toast('Comece num site ou numa caixa.'); }
    if (tool === 'res') { if (!fiberLink(l)) return toast('Reserva só em cabo de fibra.'); const nl = nearLink(x, y, 40, id); return openForm({ kind: 'res', lid: id, t: nl ? nl.t : 0.5, ll: nl ? nl.pt : unscr(x, y), m: '20', label: '' }); }
    if (tool === 'cto' || tool === 'ceo') { if (!fiberLink(l) && !nearLoose(x, y, looseThr() * 2)) return toast('Sangria só em cabo de fibra.'); return boxAt(tool, x, y, fiberLink(l) ? nearLink(x, y, 40, id) : null); }
    if (tool === 'pop' || tool === 'tower') return openForm({ kind: 'site', stype: tool, ll: unscr(x, y) });
    if (tool === 'area' || tool === 'radio') return;
    if (fiberLink(l)) { const ln = lineOf(l); S.dpin = ln ? { lid: id, ll: projectOn(ln, unscr(x, y)).pt } : null; $('#dtip').hidden = true; $('#ddot').hidden = true; }
    setFocus({ k: 'l', id: id }, true);
  }
  function mapClick(x, y) {
    const tool = toolNow(), ll = unscr(x, y);
    if (tool === 'pop' || tool === 'tower') { const p = nearNode(x, y, 20, n => n.node_type === 'pop'); return openForm(p && tool === 'tower' ? { kind: 'site', stype: 'tower', parent: p.id, ll: [+p.lat, +p.lng] } : { kind: 'site', stype: tool, ll: ll }); }
    if (tool === 'cto' || tool === 'ceo') return boxAt(tool, x, y, nearLink(x, y, 20));
    if (tool === 'fibra' || tool === 'ethernet') { if (S.draw) { S.draw.pts.push(ll); renderMap(); return; } return toast('Comece clicando no site ou na caixa de origem.'); }
    if (tool === 'radio') return toast(S.draw ? 'Clique no site de destino.' : 'Clique no site do rádio A.');
    if (tool === 'res') { const nl = nearLink(x, y, 14); if (nl) return openForm({ kind: 'res', lid: nl.l.id, t: nl.t, ll: nl.pt, m: '20', label: '' }); return toast('Clique sobre um cabo.'); }
    if (tool === 'area') { S.poly = (S.poly || []).concat([ll]); renderMap(); return; }
    if (S.edit || S.moveId) return;
    S.dpin = null;
    if (S.focus && S.focus.k !== 'cons') { S.pin = null; setFocus(null); } else renderMap();
  }
  function drawNode(id) {
    const n = N(id), d = S.draw, mode = d ? d.mode : S.tool;
    if (!d) {
      if (mode === 'radio') { if (!isSite(n)) return toast('Enlace de rádio liga dois sites.'); if (!radios(id).length) return toast(code(n) + ' não tem rádio. Adicione pelo painel do site.'); }
      if (mode === 'ethernet' && !isSite(n)) return toast('Ethernet liga sites.');
      S.draw = { mode: mode, from: id, pts: [], cursor: xyOf(id) }; S.form = null; renderAll(); return;
    }
    if (id === d.from) return toast('Escolha outro elemento como destino.');
    if (d.mode === 'radio') { if (!isSite(n) || !radios(id).length) return toast('O destino precisa ser um site com rádio.'); return openForm({ kind: 'radio', a: d.from, b: id }); }
    if (d.mode === 'ethernet' && !isSite(n)) return toast('Ethernet termina num site.');
    openCableForm(d.from, id, d.pts, null, d.mode, d.fromXY);
  }
  const radios = siteId => descendants(siteId).filter(x => x.node_type === 'radio');

  /* --- edição do traçado --- */
  function startTrace(id) { const l = Lk(id); if (!l || l.link_type === 'wireless') return; S.tool = 'sel'; S.moveId = null; S.edit = { kind: 'trace', id: id, pts: ((l.path_json || {}).pontos || []).map(p => [+p[0], +p[1]]), ends: null }; setFocus({ k: 'l', id: id }, true); }
  function handleDown(hd, x, y) {
    const e = S.edit; if (!e) return; const kind = hd.dataset.h;
    if (kind === 'mid') { const i = +hd.dataset.i; e.pts.splice(i, 0, unscr(x, y)); S.drag = { kind: 'vtx', i: i }; renderMap(); return; }
    if (kind === 'vtx') { S.drag = { kind: 'vtx', i: +hd.dataset.i }; return; }
    if (kind === 'end') S.drag = { kind: 'end', side: hd.dataset.side };
  }
  /** Rodada 3, item 8: a ponta só troca de caixa/site se for solta SOBRE um marcador. Mesmo marcador = nada muda (a porta fica);
   *  marcador diferente = troca e, ao concluir, pede a porta; no vazio volta ao lugar (Shift ao soltar deixa a ponta solta). */
  const endMarker = nid => { if (nid == null) return null; const b = boxOf(nid); return b && isBox(b) ? b : markerOf(nid); };
  function endDrop(side, x, y, shift) {
    const e = S.edit; const target = nodeHit(x, y); const l = Lk(e.id); const tag = 'Ponta ' + (side === 'from' ? 'A' : 'B');
    const other = side === 'from' ? 'to' : 'from'; const om = endMarker(l[other + '_node_id']); const cur = endMarker(l[side + '_node_id']);
    e.endTarget = e.endTarget || {}; e.ends = e.ends || {};
    const back = msg => { delete e.endTarget[side]; e.ends[side] = null; toast(msg); };
    if (target) {
      if (om && om.id === target.id) back('As duas pontas não podem ficar no mesmo elemento.');
      else if (cur && cur.id === target.id) back(tag + ' continua em ' + code(target) + ' (porta mantida).');
      else { e.endTarget[side] = { node: target.id }; e.ends[side] = [+target.lat, +target.lng]; toast(tag + ' vai para ' + code(target) + ' · ao concluir, escolha a porta'); }
    } else if (fiberLink(l) && (l[side + '_node_id'] == null || shift)) { e.endTarget[side] = { loose: unscr(x, y) }; toast(tag + ' solta aqui · Concluir grava'); }
    else back('A ponta só troca de caixa/site se for solta sobre um marcador' + (fiberLink(l) ? ' (Shift ao soltar deixa a ponta solta).' : '.'));
    renderMap();
  }
  /** Duplo clique na linha em edição: ponto novo no trecho mais próximo, já com alça para arrastar. */
  function addVertex(x, y) {
    const e = S.edit; const l = Lk(e.id); let ln = lineOf(l, e.pts); if (!ln) return; if (e.ends) ln = [e.ends.from || ln[0]].concat(ln.slice(1, -1), [e.ends.to || ln[ln.length - 1]]);
    const p = projectOn(ln, unscr(x, y)); e.pts.splice(p.i, 0, unscr(x, y)); renderMap();
  }
  function saveTrace() {
    const e = S.edit; if (!e) return; const l = Lk(e.id); const pj = l.path_json || {};
    const body = { id: l.id, revision: l.revision, path: JSON.stringify({ pontos: e.pts.map(p => [+p[0].toFixed(6), +p[1].toFixed(6)]), reservas: [], folga_pct: pj.folga_pct != null ? pj.folga_pct : '' }) };
    Object.keys(e.endTarget || {}).forEach(side => { const t = e.endTarget[side]; if (t.node) { body[side + '_node_id'] = t.node; body[side + '_port_id'] = ''; } else { body[side + '_node_id'] = ''; body[side + '_port_id'] = ''; body[side + '_lat'] = t.loose[0].toFixed(7); body[side + '_lng'] = t.loose[1].toFixed(7); } });
    const ask = Object.keys(e.endTarget || {}).filter(s => e.endTarget[s].node);
    S.edit = null; post('/links/editar', body, lcode(l) + ': traçado gravado').then(j => { const a2 = j && Lk(l.id) ? ask.filter(sd => portChoice(l.id, sd)) : []; if (a2.length) openForm({ kind: 'ports', link: l.id, ask: a2 }); });
  }
  function saveMove(id, ll) { const n = N(id); S.moveId = null; post('/nos/editar', { id: id, lat: ll[0].toFixed(7), lng: ll[1].toFixed(7), revision: n.revision }, code(n) + ' movido'); }

  /* --- rodada 3, item 11: distâncias no ponto do cabo sob o cursor (traçado e comprimento de cabo) --- */
  const endName = (l, side) => { const nid = l[side + '_node_id']; return nid == null ? 'ponta solta' : code(endMarker(nid)); };
  function distAt(l, ll) {
    const ln = lineOf(l); if (!ln || !S.pw || !fiberLink(l)) return null; const p = projectOn(ln, ll); const li = lenInfo(l); const tp = p.t * li.trace;
    const lp = S.pw.linkPower(l.id); const dir = lp && lp.dir ? lp.dir : null; const src = dir === 'from' ? 'to' : 'from'; const dst = src === 'from' ? 'to' : 'from';
    const res = S.ix.resOf.get(l.id) || [];
    // before = lado da origem do sinal (ou da ponta A, sem sentido). Reserva sem posição (cadastro antigo) fica no trecho até a próxima caixa.
    const part = before => { const tr = (src === 'from') === before ? tp : li.trace - tp;
      if (li.manual) return { tr: tr, cb: li.trace ? li.total * tr / li.trace : 0 };
      const rs = res.reduce((a, r) => { const m = +r.meters || 0; if (r.t == null) return before ? a : a + m; const isB = src === 'from' ? +r.t <= p.t : +r.t >= p.t; return isB === before ? a + m : a; }, 0);
      return { tr: tr, cb: tr * (1 + li.slack / 100) + rs }; };
    const a = part(true), b = part(false); const up = dir ? S.pw.upstream(l.id) : null;
    return { l: l, ll: p.pt, dir: dir, from: endName(l, src), to: endName(l, dst), a: a, b: b, up: up, olt: up ? { tr: up.trace + a.tr, cb: up.cable + a.cb, src: code(up.pon.node) + ' ' + up.pon.port.label } : null };
  }
  const mt = m => m >= 1000 ? (m / 1000).toFixed(3).replace('.', ',') + ' km' : Math.round(m) + ' m';
  function distLines(r) {
    const L = [lcode(r.l) + (r.dir ? ' · sinal ' + r.from + ' → ' + r.to : ' · sentido do sinal não determinado: medido a partir da ponta A (' + r.from + ')')];
    if (r.olt) L.push('Da ' + r.olt.src + ' até aqui: traçado ' + mt(r.olt.tr) + ' · cabo ' + mt(r.olt.cb));
    else if (r.dir) L.push('Da OLT/PON até aqui: caminho até a PON não determinado');
    L.push('De ' + r.from + ' até aqui: traçado ' + mt(r.a.tr) + ' · cabo ' + mt(r.a.cb));
    L.push('Daqui até ' + r.to + ': traçado ' + mt(r.b.tr) + ' · cabo ' + mt(r.b.cb));
    L.push('“cabo” = traçado + folga + reservas antes do ponto: é a medida comparável ao OTDR.');
    return L;
  }
  /* --- rodada 4, item 7: distância no cabo "estilo Google Maps" (ponto que segue a linha + balão; clique = cartão) --- */
  const kmS = m => m >= 1000 ? (m / 1000).toFixed(2).replace('.', ',') + ' km' : Math.round(m) + ' m';
  /** Modelo do mini-diagrama: [origem] —trecho— [caixa anterior] —trecho— (ponto) —trecho— [próxima caixa]. mode 'cb' = cabo, 'tr' = traçado. */
  function distModel(r, mode) {
    const k = mode === 'tr' ? 'tr' : 'cb'; const up = r.olt ? (k === 'tr' ? r.up.trace : r.up.cable) : null;
    const nodes = [], segs = [];
    if (r.olt) { nodes.push({ t: 'o', name: r.olt.src }, { t: 'b', name: r.from }); segs.push(up); } else nodes.push({ t: 'o', name: r.from });
    nodes.push({ t: 'p' }); segs.push(r.a[k]); nodes.push({ t: 'b', name: r.to }); segs.push(r.b[k]);
    const toPt = (up || 0) + r.a[k];
    const warn = !r.dir ? 'Sentido do sinal não determinado: origem = ponta A (' + r.from + ').' : (!r.olt ? 'Caminho até a PON não determinado: origem = ' + r.from + '.' : '');
    return { nodes: nodes, segs: segs, toPt: toPt, toNext: toPt + r.b[k], warn: warn, origin: nodes[0].name, next: r.to, mode: k };
  }
  const cut = (t, n) => (t = String(t || '')).length > n ? t.slice(0, n - 1) + '…' : t;
  function distSvg(m) {
    const W = 344, Y = 52, xs = m.nodes.length === 4 ? [12, 118, 226, 332] : [12, 172, 332]; const pi = m.nodes.findIndex(n => n.t === 'p');
    let g = `<svg class="dmini" width="${W}" height="96" viewBox="0 0 ${W} 96" role="img" aria-label="${esc('Da origem ' + m.origin + ' até o ponto ' + kmS(m.toPt) + '; até ' + m.next + ' ' + kmS(m.toNext))}">`;
    // chave em cima: origem → próxima caixa
    g += `<path d="M${xs[0]} 28 V22 H${xs[xs.length - 1]} V28 M${(xs[0] + xs[xs.length - 1]) / 2} 22 V17" fill="none" stroke="#5f6672" stroke-width="1.2"/><text x="${(xs[0] + xs[xs.length - 1]) / 2}" y="12" text-anchor="middle" class="dbr">${esc(kmS(m.toNext) + ' até ' + cut(m.next, 18))}</text>`;
    m.segs.forEach((v, i) => { const a = xs[i], b = xs[i + 1]; g += `<line x1="${a}" y1="${Y}" x2="${b}" y2="${Y}" stroke="${i < pi ? '#1a73e8' : '#9aa1ab'}" stroke-width="3" stroke-linecap="round"/><text x="${(a + b) / 2}" y="${Y - 7}" text-anchor="middle" class="dsg">${esc(kmS(v))}</text>`; });
    m.nodes.forEach((n, i) => { const x = xs[i]; const anc = i === 0 ? 'start' : (i === xs.length - 1 ? 'end' : 'middle'); const tx = i === 0 ? x - 6 : (i === xs.length - 1 ? x + 6 : x);
      if (n.t === 'p') g += `<circle cx="${x}" cy="${Y}" r="6" fill="#1a73e8" stroke="#fff" stroke-width="2"/><text x="${x}" y="${Y + 34}" text-anchor="middle" class="dpt">${esc(kmS(m.toPt))} da origem</text>`;
      else g += `<rect x="${x - 6}" y="${Y - 6}" width="12" height="12" rx="2" fill="${n.t === 'o' ? '#1c2430' : '#fff'}" stroke="#1c2430" stroke-width="2"/><text x="${tx}" y="${Y + 19}" text-anchor="${anc}" class="dnm">${esc(cut(n.name, m.nodes.length === 4 ? 15 : 22))}</text>`; });
    return g + '</svg>';
  }
  function distCard(r) {
    const m = distModel(r, S.dmode); const tg = (k, t) => `<button type="button" class="${m.mode === k ? 'on' : ''}" data-act="dist-mode" data-m="${k}" aria-pressed="${m.mode === k}">${t}</button>`;
    return `<div class="dhd"><b>${esc(lcode(r.l))}</b><span class="dtog" role="group" aria-label="Medir por">${tg('cb', 'cabo')}${tg('tr', 'traçado')}</span></div>${distSvg(m)}${m.warn ? `<div class="dwarn">${esc(m.warn)}</div>` : ''}<div class="dact"><button class="btn sm" data-act="dist-copy">Copiar</button><button class="btn sm" data-act="dist-close">Fechar</button></div>`;
  }
  /** Balão do cursor: um valor só (comprimento de cabo desde a OLT; sem caminho até a PON, desde a ponta de origem). */
  const distOne = r => r.olt ? kmS(r.olt.cb) + ' da OLT' : kmS(r.a.cb) + ' de ' + r.from + (r.dir ? '' : ' (ponta A)');
  function hoverDist(e) {
    const tip = $('#dtip'); const h = e.target && e.target.closest ? e.target.closest('path.hit[data-link]') : null;
    if (!h || S.drag || S.edit || S.draw || toolNow() !== 'sel' || !S.layers) { if (!tip.hidden) tip.hidden = true; $('#ddot').hidden = true; return; }
    const l = Lk(+h.dataset.link); const [x, y] = evXY(e); const r = l ? distAt(l, unscr(x, y)) : null; if (!r) { tip.hidden = true; $('#ddot').hidden = true; return; }
    const q = scr(r.ll); const dot = $('#ddot'); dot.hidden = false; dot.style.left = q[0] + 'px'; dot.style.top = q[1] + 'px';
    tip.classList.add('done'); tip.textContent = distOne(r); tip.hidden = false; tip.style.left = Math.max(4, Math.min(q[0] - tip.offsetWidth / 2, vp.clientWidth - tip.offsetWidth - 4)) + 'px'; tip.style.top = Math.max(8, q[1] - tip.offsetHeight - 14) + 'px';
  }
  function drawDistPin() {
    if (S.edit || S.draw) S.dpin = null; // em edição de traçado/desenho o ponto fixo some (não cobre as alças)
    const el = $('#dpin'), dot = $('#dpdot'); const d = S.dpin; const l = d ? Lk(d.lid) : null; const r = l ? distAt(l, d.ll) : null; if (!r) { el.hidden = true; dot.hidden = true; return; }
    const q = scr(r.ll); el.innerHTML = distCard(r); el.hidden = false; el.style.left = q[0] + 'px'; el.style.top = q[1] + 'px'; dot.hidden = false; dot.style.left = q[0] + 'px'; dot.style.top = q[1] + 'px';
  }
  function copyText(t) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t).then(() => toast('Distâncias copiadas.'), () => toast('Não foi possível copiar.', true));
    const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (x) { ok = false; } ta.remove(); toast(ok ? 'Distâncias copiadas.' : 'Não foi possível copiar.', !ok);
  }

  /* --- menu de contexto --- */
  function showMenu(x, y, m) {
    const g = canEdit(), items = [];
    const it = (t, fn, dg) => items.push({ t: t, fn: fn, dg: dg });
    if (m.k === 'n') {
      const n = N(m.id); if (!n) return;
      if (isBox(n)) it('Abrir diagrama', () => openDiagram(n.id));
      if (g && isSite(n)) { it('+ Equipamento / DIO', () => openForm({ kind: 'eq', site: n.id })); it('+ CTO/CEO dentro do site', () => openForm({ kind: 'box', bt: 'cto', parent: n.id })); if (n.node_type === 'pop') it('+ Torre dentro deste POP', () => openForm({ kind: 'site', stype: 'tower', parent: n.id, ll: [+n.lat, +n.lng] })); }
      if (g && isBox(n)) it('+ Splitter', () => openForm({ kind: 'spl', box: n.id }));
      if (g) it('Ligar a partir daqui (fibra)', () => { S.tool = 'fibra'; S.last.lig = 'fibra'; S.draw = { mode: 'fibra', from: n.id, pts: [], cursor: xyOf(n.id) }; renderAll(); });
      if (g) it('Mover', () => { S.moveId = n.id; S.tool = 'sel'; renderAll(); });
      it('Como chegar', () => goTo(n.id));
      it('Registrar pendência aqui', () => openForm({ kind: 'pend', node: n.id }));
      if (isBox(n)) it('Lançar medição', () => openForm({ kind: 'med', node: n.id }));
      if (g) it('Remover', () => askRemove('n', n.id), true);
      return openMenu(x, y, TAG[n.node_type] + ' — ' + code(n), items);
    }
    const l = Lk(m.id); if (!l) return;
    if (g && fiberLink(l)) { const nl = nearLink(m.sx, m.sy, 40, l.id); const pt = nl ? nl.pt : m.ll; it('+ Reserva aqui', () => openForm({ kind: 'res', lid: l.id, t: nl ? nl.t : 0.5, ll: pt, m: '20', label: '' })); const lz = nearLoose(m.sx, m.sy, looseThr());
      if (lz) { it('CTO na ponta solta', () => boxAt('cto', m.sx, m.sy, nl)); it('CEO na ponta solta', () => boxAt('ceo', m.sx, m.sy, nl)); } else { it('Sangria: inserir CTO aqui', () => openBoxForm('cto', pt, nl)); it('Sangria: inserir CEO aqui', () => openBoxForm('ceo', pt, nl)); } }
    if (g && l.link_type !== 'wireless') { it('Editar traçado', () => startTrace(l.id)); it('Inverter sentido', () => invert(l.id)); }
    it('Registrar pendência aqui', () => openForm({ kind: 'pend', link: l.id }));
    if (g) it('Remover', () => askRemove('l', l.id), true);
    openMenu(x, y, LKTAG[l.link_type] + ' — ' + lcode(l), items);
  }
  let menuItems = [];
  function openMenu(x, y, title, items) { menuItems = items; const el = $('#menu'); el.innerHTML = `<h4>${esc(title)}</h4>` + items.map((it, i) => `<button role="menuitem" data-mi="${i}" class="${it.dg ? 'dg' : ''}">${esc(it.t)}</button>`).join(''); el.hidden = false; el.style.left = Math.min(x + 10, S.W - 250) + 'px'; el.style.top = Math.min(y + 4, S.H - 30 - items.length * 32) + 'px'; }
  function hideMenu() { $('#menu').hidden = true; }
  $('#menu').addEventListener('mousedown', e => e.stopPropagation());
  $('#menu').addEventListener('click', e => { const b = e.target.closest('[data-mi]'); if (!b) return; hideMenu(); menuItems[+b.dataset.mi].fn(); });
  function goTo(id) { const p = xyOf(id); if (!p) return; window.open('https://www.google.com/maps/dir/?api=1&destination=' + p[0].toFixed(6) + ',' + p[1].toFixed(6), '_blank', 'noopener'); }

  /* --- teclado --- */
  document.addEventListener('keydown', e => {
    const k = e.key || ''; const inField = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '');
    if (!$('#dg-wrap').hidden || !$('#modal-wrap').hidden) return; // diagrama/modal tratam o próprio teclado
    if (k === 'Escape') { if (inField) { e.target.blur(); return; } S.dpin = null; if (S.edit) { S.edit = null; load(true); } S.tool = 'sel'; S.draw = null; S.form = null; S.confirm = null; S.fly = null; S.moveId = null; S.poly = null; hideMenu(); closeSearch(); renderAll(); return; }
    if (inField) return;
    // rodada 3, item 10: Ctrl+Z desfaz; Ctrl+Y ou Ctrl+Shift+Z refaz
    if ((e.ctrlKey || e.metaKey) && ((k === 'y' || k === 'Y') || ((k === 'z' || k === 'Z') && e.shiftKey))) { e.preventDefault(); return redo(); }
    if ((k === 'z' || k === 'Z') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); return undo(); }
    if (k === 'Enter' && S.edit) return saveTrace();
    if (k === 'Backspace' && (S.draw || (S.tool === 'area' && S.poly))) { e.preventDefault(); if (S.draw) { if (S.draw.pts.length) S.draw.pts.pop(); else S.draw = null; } else S.poly.pop(); renderAll(); return; }
    if (k === 'Delete' && S.focus && canEdit() && (S.focus.k === 'n' || S.focus.k === 'l')) return askRemove(S.focus.k, S.focus.id);
    const map = { v: 'sel', c: 'cto', e: 'ceo', r: 'res', f: 'fibra', p: 'pop', a: 'area' }; const tl = map[k.toLowerCase()];
    if (tl && !e.ctrlKey && !e.metaKey && !e.altKey) setTool(tl);
  });

  /* ================= painel ================= */
  const pill = lf => `<span class="pill p-${esc(lf || 'ativo')}">${esc(LIFE[lf] || 'Ativo')}</span>`;
  const statBadge = p => { const st = S.pw ? S.pw.status(p) : 'none'; const c = { ok: ['#e2f3e8', '#1f6b3a'], baixa: ['#fff4cc', '#5f4300'], abaixo: ['#fbe4e2', '#7a221d'], none: ['#f6f3ee', '#5f6672'] }[st]; return `<span class="badge-n" style="background:${c[0]};color:${c[1]}">${fmt(p)}</span>`; };
  const fld = (id, label, val, opts, extra) => {
    const cls = 'fld' + (extra && extra.full ? ' full' : '');
    if (opts === 'textarea') return `<div class="${cls}"><label for="${id}">${esc(label)}</label><textarea id="${id}" data-f="${esc(extra.f)}"${extra.ro ? ' readonly' : ''}>${esc(val)}</textarea></div>`;
    if (Array.isArray(opts)) return `<div class="${cls}"><label for="${id}">${esc(label)}</label><select id="${id}" data-f="${esc(extra.f)}">${opts.map(o => `<option value="${esc(o[0])}"${String(o[0]) === String(val == null ? '' : val) ? ' selected' : ''}>${esc(o[1])}</option>`).join('')}</select></div>`;
    return `<div class="${cls}"><label for="${id}">${esc(label)}</label><input id="${id}" data-f="${esc(extra.f)}" value="${esc(val)}"${extra.type ? ' type="' + extra.type + '"' : ''}${extra.ph ? ' placeholder="' + esc(extra.ph) + '"' : ''}></div>`;
  };
  const lifeOpts = [['ativo', 'Ativo'], ['projeto', 'Projeto'], ['desativado', 'Desativado']];
  const areaOpts = () => [['', 'Sem área']].concat(Array.from(S.ix.A.values()).sort((a, b) => areaName(a.id).localeCompare(areaName(b.id))).map(a => [a.id, areaName(a.id)]));

  function renderPanel() {
    const el = $('#panel'); if (!S.data) { el.innerHTML = '<div class="note">Carregando o mapa…</div>'; return; }
    let h = '';
    if (S.confirm) h = confirmPanel(); else if (S.form) h = formPanel(S.form); else if (S.cons) h = consPanel(); else if (!S.focus) h = homePanel(); else h = focusPanel(S.focus);
    el.innerHTML = h;
    const first = el.querySelector('[data-autofocus]'); if (first) first.focus();
  }
  function homePanel() {
    const boxes = S.data.nodes.filter(isBox), fib = S.data.links.filter(fiberLink);
    const kmTot = fib.reduce((a, l) => a + lenInfo(l).total, 0); const nCli = Object.values(S.data.client_rx || {}).reduce((a, m) => a + (m.n || 0), 0);
    let h = `<div class="h">REDE</div><div class="kpis"><div class="kpi"><b>${boxes.length}</b><span>caixas</span></div><div class="kpi"><b>${km(kmTot)}</b><span>de fibra</span></div><div class="kpi"><b>${nCli}</b><span>clientes c/ sinal</span></div></div>`;
    const obs = Object.keys(S.obs.boxes);
    h += `<div class="h">EM OBSERVAÇÃO (${obs.length})</div>`;
    h += obs.length ? obs.map(id => { const o = S.obs.boxes[id], n = N(id); const sus = Object.keys(S.obs.links).filter(k => S.obs.links[k] === +id).map(k => lcode(Lk(k))); return `<button class="card-btn" data-go="n:${id}"><b>${esc(code(n))} · ${esc(n.name || '')}</b><span>${o.src === 'clientes' ? 'Média dos clientes' : 'Medido'} ${fmt(o.real)} dBm; previsto ${fmt(o.prev)} (${fmt(o.diff)} dB). Trecho suspeito: ${esc(sus.join(', ') || 'entrada da caixa')}.</span></button>`; }).join('')
      : '<div class="note" style="background:#e2f3e8;color:#1f6b3a;margin-top:6px">Nenhuma caixa medida abaixo do previsto.</div>';
    const iss = S.ix.issues;
    if (iss.length) h += `<div class="h">PENDÊNCIAS DE CAMPO (${iss.length})</div>` + iss.slice(0, 12).map(i => `<button class="row-btn" data-go="${i.node_id ? 'n:' + i.node_id : 'l:' + i.link_id}"><b>${esc(i.node_id ? code(N(i.node_id)) : lcode(Lk(i.link_id)))}</b><small>${esc(i.description)} · ${esc(i.actor_label || i.actor_key)}</small></button>`).join('');
    const pend = [];
    S.data.links.forEach(l => { if (fiberLink(l) && (l.from_node_id == null || l.to_node_id == null)) pend.push(['l:' + l.id, lcode(l), 'cabo com ponta solta']); });
    boxes.forEach(n => { if (n.node_type === 'cto' && n.lifecycle !== 'projeto' && S.pw && S.pw.nodePower(n.id).p == null) pend.push(['n:' + n.id, code(n), kids(n.id).some(k => k.node_type === 'splitter') ? 'sem previsto: ' + (S.pw.nodePower(n.id).why || 'origem do sinal não definida') : 'sem splitter']); });
    h += `<div class="h">PENDÊNCIAS DE CADASTRO (${pend.length})</div>` + pend.slice(0, 40).map(p => `<button class="row-btn" data-go="${p[0]}"><b>${esc(p[1])}</b><small>${esc(p[2])}</small></button>`).join('');
    h += `<div class="note">Busque ou clique em qualquer elemento: o mapa mostra só a rede dele.${canEdit() ? '' : ' Perfil técnico: consulta, medição e pendência de campo.'}</div>`;
    if (canEdit()) h += `<div class="acts"><button class="btn" data-act="kml">Importar cabos (KML/KMZ)</button></div>`;
    return h;
  }
  function header(tag, lf, isObs, opts) {
    opts = opts || {};
    return `<div class="ph"><span class="tag">${esc(tag)}</span>${lf !== null ? pill(lf) : ''}${isObs ? '<span class="pill p-obs">em observação</span>' : ''}<span class="sp"></span>
      ${opts.diag ? `<button class="btn pri sm" data-act="diag" data-id="${opts.diag}" title="Abrir o diagrama da caixa (duplo clique no mapa também abre)">${SVGI('M3 4h7v16H3zM10 8h4l4-3M14 12h7M10 16h4l4 3', 13, 2.2)}Diagrama</button>` : ''}
      ${opts.go ? `<button class="btn sm" data-act="goto" data-id="${opts.go}" title="Abrir rota no Google Maps">${SVGI('M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 7.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5', 13, 2.2)}Como chegar</button>` : ''}
      <button class="btn x" data-act="close" aria-label="Fechar">×</button></div>`;
  }
  const coordLink = id => { const p = xyOf(id); return p ? `<a data-act="center" data-id="${id}" title="Centralizar no mapa">${p[0].toFixed(6)}, ${p[1].toFixed(6)}</a>` : ''; };
  /* --- rodada 3, item 12: balanço de perdas (mesma conta do power.js; o total bate com o previsto) --- */
  const sg = v => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(2).replace('.', ',');
  const kmTxt = k => k.toFixed(k >= 10 ? 1 : 2).replace('.', ',') + ' km';
  const attTxt = a => String(+a.toFixed(3)).replace('.', ',');
  function budgetHtml(bid) {
    if (!S.pw || !S.pw.budget) return ''; const b = S.pw.budget(bid); if (b.p == null) return '';
    const line = `Sai ${fmt(b.tx)} (${esc(code(b.src.node))} ${esc(b.src.port.label)}) → distância ${sg(-b.dist)} (${kmTxt(b.km)} × ${attTxt(b.att)}) → emendas/conectores ${sg(-b.splice)} → splitters ${sg(-b.spl)} → <b>previsto ${sg(b.total)} dBm</b>`;
    const rows = b.steps.map(st => {
      if (st.k === 'link') return `<li><i><b>${esc(lcode(st.link))}</b> · ${kmTxt(st.m / 1000)} × ${attTxt(b.att)} = ${sg(-st.dist)} · ${st.n} fusões × ${String(st.each).replace('.', ',')} = ${sg(-st.splice)}</i><span>chega ${sg(st.p)}</span></li>`;
      if (st.k === 'dio') return `<li><i><b>${esc(code(st.node))} ${esc(st.port ? st.port.label : '')}</b> · ${st.n} conectores × ${String(st.each).replace('.', ',')} = ${sg(-st.loss)}</i><span>sai ${sg(st.p)}</span></li>`;
      if (st.k === 'adapt') return `<li><i><b>${esc(st.port ? st.port.label : 'porta')}</b> · adaptador do splitter conectorizado · 1 conector × ${String(st.each).replace('.', ',')} = ${sg(-st.loss)}</i><span>sai ${sg(st.p)}</span></li>`;
      const box = st.node.parent_node_id != null ? N(st.node.parent_node_id) : null; const a = st.node.attrs_json || {}; const r = String(a.razao || '');
      const plugP = a.conectorizado && a.porta_id != null ? (S.data.ports || []).find(p => p.id === +a.porta_id) : null;
      const pl = plugP && st.port ? 'P' + plugP.port_num + '·S' + st.port.port_num : (st.port ? st.port.label : '');
      return `<li><i><b>${esc((box ? code(box) + ' · ' : '') + code(st.node))} ${esc(r)}${plugP ? ' conectorizado' : ''}</b> ${esc(pl)} = ${sg(-st.loss)}</i><span>sai ${sg(st.p)}</span></li>`; }).join('');
    return `<details class="budget"><summary><span class="bh">BALANÇO DE PERDAS</span><span class="bl">${line}</span></summary><ol><li><i><b>${esc(code(b.src.node))} ${esc(b.src.port.label)}</b> · Tx</i><span>sai ${sg(b.tx)}</span></li>${rows}</ol></details>`;
  }
  function budgetLinkHtml(l, lp) {
    if (!S.pw || !S.pw.budgetLink) return ''; const b = S.pw.budgetLink(l.id); if (!b) return '';
    const leave = lp && lp.dir && lp.leave && lp.leave.p != null ? lp.leave.p : null; const arr = lp && lp.dir ? lp.arrive.p : null;
    return `<div class="budget"><div class="bh">BALANÇO DO TRECHO</div><div class="bl">${leave != null ? 'Entra ' + sg(leave) + ' → ' : ''}distância ${sg(-b.dist)} (${kmTxt(b.m / 1000)} × ${attTxt(b.att)}) → emendas ${sg(-b.splice)} (${b.n} × ${String(b.each).replace('.', ',')}) → <b>${arr != null ? 'chega ' + sg(arr) + ' dBm' : 'perda ' + sg(-b.loss) + ' dB'}</b></div></div>`;
  }
  function trailHtml(bid, hiLink) {
    if (!S.pw) return ''; const steps = S.pw.trail(bid); const m = lastMeasure(bid); const avg = clientAvg(bid);
    const X = v => Math.max(0, Math.min(100, (v + 32) / 27 * 100)); const ob = S.obs;
    let h = `<div class="h" style="justify-content:space-between"><span>DAQUI ATÉ A OLT</span><span class="legend"><span class="lg-d"></span>previsto<span class="lg-c"></span>técnico${avg != null ? '<span class="lg-t"></span>clientes' : ''}</span></div><div class="trail">`;
    steps.forEach((s, i) => {
      const last = i === steps.length - 1, hero = i === 0;
      if (s.k === 'link') { const R = routeOf(s.link); const col = ob.links[s.link.id] ? '#f59e0b' : (R ? R.color : '#64748b'); const hi = hiLink === s.link.id;
        h += `<div class="st" style="min-height:26px"><div class="rail"><i style="width:${hi ? 7 : 5}px;background:${col}"></i></div><button data-go="l:${s.link.id}" style="${hi ? 'background:#e2f3e8' : ''}"><span class="tt"><b style="font-size:11.5px;font-weight:600;color:${ob.links[s.link.id] ? '#5f4300' : '#5f6672'}">${esc(lcode(s.link))} · ${km(lenInfo(s.link).total)}${s.loss != null ? ' · −' + dec(s.loss) + ' dB' : ''}${ob.links[s.link.id] ? ' · suspeito' : ''}</b></span></button></div>`; return; }
      if (s.k === 'none') { h += `<div class="st" style="min-height:32px"><div class="rail"><b style="border-color:#b42318;border-radius:3px"></b></div><button disabled><span class="tt"><b style="color:#b42318;font-size:12px">origem não determinada</b><small>${esc(s.why || '')}</small></span></button></div>`; return; }
      const isB = s.k === 'box'; const n = s.node; const isO = isB && !!ob.boxes[n.id];
      const real = hero && m ? +m.value_dbm : null; const prev = hero && m && m.port_id && S.pw ? S.pw.portPower(m.port_id).p : s.p;
      const title = isB ? code(n) : (code(n) + ' ' + (s.port ? s.port.label : ''));
      const sub = isB ? (esc(n.name || '') + (s.leg ? ' · sai por ' + esc(s.leg) : '') + (hero && m ? ' · técnico ' + esc(dateBR(m.measured_on)) : '')) : (s.k === 'pon' ? 'PON · Tx' : 'DIO');
      h += `<div class="st" style="min-height:${hero ? 54 : (isB ? 40 : 32)}px;${isO ? 'background:#fff4cc;border-radius:6px' : ''}"><div class="rail"><i style="width:${hero || last ? 0 : 3}px;background:#c9ced6"></i><b style="border-radius:${isB ? '999px' : '3px'};border-color:${isO ? '#b45309' : '#1c2430'};background:${s.k === 'pon' ? '#1c2430' : (isO ? '#f59e0b' : '#fff')}"></b></div>
        <button data-go="${s.k === 'pon' ? 'pon:' + n.id + ':' + s.port.id : 'n:' + n.id}" style="${hero ? 'background:#e2f3e8' : ''}"><span class="tt"><b style="font-size:${isB ? 13 : 12}px">${esc(title)}</b>${sub ? `<small>${sub}</small>` : ''}</span>
        ${isB && prev != null ? `<span class="bar" style="width:${hero ? 120 : 92}px"><span class="d" style="left:${X(prev)}%"></span>${real != null ? `<span class="c" style="left:${X(real)}%;background:${isO ? '#f59e0b' : '#22c55e'}"></span>` : ''}${hero && avg != null ? `<span class="t" style="left:${X(avg)}%"></span>` : ''}</span>` : ''}
        <span class="num" style="font-size:${hero ? 15 : 12}px">${fmt(prev)}${hero && real != null ? `<small style="font-size:11px;color:${isO ? '#b45309' : '#15803d'}">${fmt(real)}</small>` : ''}${hero && avg != null ? `<small style="font-size:11px;color:#7c3aed">${fmt(avg)}</small>` : ''}</span></button></div>`;
    });
    return h + '</div>';
  }
  const dateBR = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : String(d || ''); };
  function chipsHtml(title, links) {
    if (!links.length) return '';
    return `<div class="h">${esc(title)}</div><div class="chips">` + links.map(l => { const R = routeOf(l); const lp = S.pw ? S.pw.linkPower(l.id) : null; const p = lp ? lp.arrive.p : null; return `<button class="chip" data-go="l:${l.id}" title="${esc(l.description || '')}" style="border-style:${l.lifecycle === 'projeto' ? 'dashed' : 'solid'}"><i style="background:${R ? R.color : '#475569'}"></i>${esc(lcode(l))}<small>${p != null ? fmt(p) : km(lenInfo(l).total)}</small></button>`; }).join('') + '</div>';
  }
  function logHtml() {
    const L = S.log; if (!L) return `<div class="h" style="margin-top:20px;padding-top:12px;border-top:1px solid #e2e5ea">REGISTRO</div><div class="log"><span class="muted">carregando…</span></div>`;
    const rows = L.rows.length ? L.rows.map(r => `<div class="log ${r.undone_by ? 'undone' : ''}"><span><small>${esc(whenBR(r.created_at))} · ${esc(r.actor_label || r.actor_key)}</small> — ${esc(r.summary || r.action)}${r.undone_by ? ' (desfeito)' : ''}</span>${r.can_undo && canEdit() ? `<button class="btn sm" data-act="undo">↶ Desfazer</button>` : ''}</div>`).join('') : '<div class="log"><span class="muted">sem alterações registradas</span></div>';
    return `<div class="h" style="margin-top:20px;padding-top:12px;border-top:1px solid #e2e5ea">REGISTRO</div>${rows}<div class="note muted" style="font-size:12px">Fotos: anexar ou câmera do celular — futuro.</div>`;
  }
  const whenBR = s => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(s || '')); if (!m) return String(s || ''); const today = new Date(); const same = +m[1] === today.getFullYear() && +m[2] === today.getMonth() + 1 && +m[3] === today.getDate(); return (same ? 'hoje' : m[3] + '/' + m[2]) + ' ' + m[4] + ':' + m[5]; };
  function loadLog(type, id) {
    fetch(API + '/historico?entidade=' + type + '&id=' + id, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(r => r.json()).then(j => {
      if (!j.ok || !S.focus || S.focus.id !== id) return; S.log = j.data; if (j.data.undo) S.user.undo = j.data.undo.count; renderTop(); if (!S.form && !S.confirm) renderPanel();
    }).catch(() => {});
  }

  function focusPanel(f) {
    const g = canEdit();
    if (f.k === 'n') {
      const n = N(f.id); if (!n) return homePanel();
      if (isBox(n)) return boxPanel(n, g);
      if (isSite(n)) return sitePanel(n, g);
      return eqPanel(n, g);
    }
    if (f.k === 'l') return linkPanel(Lk(f.id), g);
    if (f.k === 'pon') return ponPanel(f, g);
    return setPanel(f, g);
  }
  function sumKpis(fs) {
    const bx = Array.from(fs.N).map(N).filter(isBox), ctos = bx.filter(n => n.node_type === 'cto');
    const kmT = Array.from(fs.L).map(Lk).filter(l => l && fiberLink(l)).reduce((a, l) => a + lenInfo(l).total, 0);
    const free = ctos.reduce((a, n) => a + freePorts(n), 0); let worst = null; ctos.forEach(n => { const p = S.pw ? S.pw.nodePower(n.id).p : null; if (p != null && (worst == null || p < worst)) worst = p; });
    const nob = bx.filter(n => S.obs.boxes[n.id]).length;
    return `<div class="kpis two" style="margin-top:14px"><div class="kpi"><b>${bx.length}</b><span>caixas</span></div><div class="kpi"><b>${km(kmT)}</b><span>de cabo de fibra</span></div><div class="kpi"><b>${free}</b><span>portas livres</span></div><div class="kpi"><b style="color:${nob ? '#5f4300' : 'inherit'}">${nob ? nob : fmt(worst)}</b><span>${nob ? 'em observação' : 'pior previsto'}</span></div></div>`;
  }
  function freePorts(n) {
    // saídas de cliente livres: portas "Porta n" da CTO sem cliente vinculado e sem cabo (o cordão do splitter na porta é
    // o normal desde a rodada 3: não ocupa); sem portas cadastradas, conta saídas livres de splitter
    const fo = portsOf(n.id).filter(p => p.port_role === 'fo');
    const used = id => S.data.links.some(l => l.from_port_id === id || l.to_port_id === id);
    const cabled = id => S.data.links.some(l => l.link_type !== 'cordao' && (l.from_port_id === id || l.to_port_id === id));
    if (fo.length) return fo.filter(p => !cabled(p.id) && p.status === 'livre' && !(S.data.bound_ports || []).includes(p.id)).length;
    return kids(n.id).filter(k => k.node_type === 'splitter').reduce((a, s) => a + portsOf(s.id).filter(p => p.port_role === 'spl_out' && !used(p.id)).length, 0);
  }
  function boxPanel(n, g) {
    const pv = S.pw ? S.pw.nodePower(n.id) : { p: null }; const m = lastMeasure(n.id); const avg = clientAvg(n.id); const o = S.obs.boxes[n.id];
    const parent = n.parent_node_id != null ? N(n.parent_node_id) : null;
    let h = header(TAG[n.node_type] + (parent ? ' · NO ' + code(parent) : ''), n.lifecycle, !!o, { diag: n.id, go: n.id });
    h += `<div class="ttl">${esc(code(n))} <span>${esc(n.name && n.name !== n.code ? n.name : '')}</span></div>`;
    h += `<div class="sub">${n.node_type === 'cto' ? freePorts(n) + ' porta(s) livre(s) · ' : ''}Área ${esc(areaOfNode(n) != null ? areaName(areaOfNode(n)) : '—')} · ${coordLink(n.id)}</div>`;
    if (n.description) h += `<div class="sub" style="color:#1c2430;margin-top:4px">${esc(n.description)}</div>`;
    if (g) { const cap = (n.attrs_json || {}).capacity; h += `<div class="grid2" data-edit="node" data-id="${n.id}" data-rev="${n.revision}">${fld('e-cd', 'Código', n.code, null, { f: 'code' })}${fld('e-nm', 'Nome', n.name, null, { f: 'name' })}${fld('e-ds', 'Descrição', n.description || '', 'textarea', { f: 'notes', full: true })}${fld('e-lf', 'Situação', n.lifecycle, lifeOpts, { f: 'lifecycle' })}${parent ? '' : fld('e-ar', 'Área', n.area_id == null ? '' : n.area_id, areaOpts().concat([['__new', '+ Nova área']]), { f: 'area_id' })}${n.node_type === 'cto' ? fld('e-cap', 'Capacidade (portas)', cap == null ? '' : cap, [['', '—'], ['4', '4'], ['8', '8'], ['12', '12'], ['16', '16'], ['24', '24']], { f: 'capacity' }) : ''}</div>`; }
    if (o) { const sus = Object.keys(S.obs.links).filter(k => S.obs.links[k] === n.id).map(k => lcode(Lk(k))); h += `<div class="alert">Atenção: ${dec(o.diff)} dB abaixo do previsto. Suspeito: ${esc(sus.join(', ') || 'trecho de entrada')}.</div>`; }
    h += budgetHtml(n.id) + trailHtml(n.id);
    if (pv.p == null && pv.why) h += `<div class="note muted" style="font-size:12px">Previsto não determinado: ${esc(pv.why)}.</div>`;
    h += chipsHtml('CABOS QUE SAEM DAQUI', linksOut(n.id));
    // splitters
    const spl = kids(n.id).filter(k => k.node_type === 'splitter');
    h += `<div class="h">SPLITTERS (${spl.length})</div>` + spl.map(s => { const r = String((s.attrs_json || {}).razao || ''); const inP = S.pw ? S.pw.splIn(s.id) : { p: null }; const src = splInSource(s); return `<div class="det"><button class="l" data-act="diag" data-id="${n.id}"><b>${esc(code(s))} · ${esc(/^1x/.test(r) ? r + ' balanceado' : r + ' desbalanceado')}</b><small>entrada: ${esc(src)} · ${fmt(inP.p)} dBm</small></button>${g ? `<button class="btn x" data-act="rm-node" data-id="${s.id}" title="Remover ${esc(code(s))}" style="color:#b42318">×</button>` : ''}</div>`; }).join('');
    if (g) h += `<button class="btn" style="margin-top:6px" data-act="add-spl" data-id="${n.id}">+ Splitter</button>`;
    h += `<div class="sub" style="margin-top:8px">Fusões e fibra a fibra: duplo clique na caixa ou “Diagrama”.</div>`;
    // medições
    const ms = S.ix.meas.get(n.id) || [];
    h += `<div class="h">MEDIÇÕES DO TÉCNICO (${ms.length})${avg != null ? ' · MÉDIA DOS CLIENTES ' + fmt(avg) + ' dBm' : ''}</div>` + ms.slice(0, 4).map(x => `<div class="log"><span><b>${fmt(+x.value_dbm)} dBm</b> <small>${esc(dateBR(x.measured_on))} · ${esc(x.actor_label || x.actor_key)}${x.port_id && S.ix.P.get(x.port_id) ? ' · ' + esc(code(N(S.ix.P.get(x.port_id).node_id))) + ' ' + esc(S.ix.P.get(x.port_id).label) : ''}${x.note ? ' · ' + esc(x.note) : ''}</small></span></div>`).join('');
    const iss = S.ix.issues.filter(i => i.node_id === n.id);
    if (iss.length) h += `<div class="h">PENDÊNCIAS DE CAMPO (${iss.length})</div>` + iss.map(i => `<div class="log"><span>${esc(i.description)} <small>${esc(whenBR(i.reported_at))} · ${esc(i.actor_label || i.actor_key)}</small></span>${g ? `<button class="btn sm" data-act="resolve" data-id="${i.id}">Resolver</button>` : ''}</div>`).join('');
    const acts = [`<button class="btn" data-act="med" data-id="${n.id}">Lançar medição</button>`, `<button class="btn cau" data-act="pend" data-id="${n.id}">Registrar pendência aqui</button>`];
    if (g) { const nc = !hasFeed(n) && n.parent_node_id == null ? nearestCable(n) : null; if (nc) acts.unshift(`<button class="btn" style="border-color:#127a5b;color:#127a5b" data-act="attach" data-id="${n.id}" data-link="${nc.l.id}">Encaixar no ${esc(lcode(nc.l))} (sangria)</button>`); if (n.parent_node_id == null) acts.push(`<button class="btn" data-act="move" data-id="${n.id}">Mover</button>`); acts.push(`<button class="btn dg" data-act="rm" data-k="n" data-id="${n.id}">Remover</button>`); }
    if (parent) acts.unshift(`<button class="btn" data-go="n:${parent.id}">← ${esc(code(parent))}</button>`);
    h += `<div class="acts">${acts.join('')}</div>`;
    return h + logHtml();
  }
  function splInSource(s) {
    const inp = portsOf(s.id).find(p => p.port_role === 'spl_in'); if (!inp) return 'sem entrada';
    const l = S.data.links.find(x => x.from_port_id === inp.id || x.to_port_id === inp.id); if (!l) return 'sem ligação';
    const side = l.from_port_id === inp.id ? 'to' : 'from'; const on = N(l[side + '_node_id']);
    if (l.link_type === 'cordao' && on && on.node_type === 'splitter') { const p = S.ix.P.get(l[side + '_port_id']); return code(on) + ' ' + (p ? p.label : ''); }
    return 'cabo ' + lcode(l);
  }
  function hasFeed(n) { return S.pw ? S.pw.nodePower(n.id).p != null || S.data.links.some(l => fiberLink(l) && [l.from_node_id, l.to_node_id].some(x => x != null && (x === n.id || (N(x) && N(x).parent_node_id === n.id)))) : true; }
  function nearestCable(n) { let best = null; S.data.links.forEach(l => { if (!fiberLink(l) || l.from_node_id === n.id || l.to_node_id === n.id) return; const ln = lineOf(l); if (!ln) return; const p = projectOn(ln, [+n.lat, +n.lng]); const mpp = metersPerPx(); const dm = p.d * mpp; if (dm < 150 && (!best || dm < best.dm)) best = Object.assign({ l: l, dm: dm }, p); }); return best; }
  function sitePanel(n, g) {
    const inside = descendants(n.id); const parent = n.parent_node_id != null ? N(n.parent_node_id) : null; const fs = focusSet(S.focus);
    let h = header(TAG[n.node_type] + (parent ? ' · DENTRO DE ' + code(parent) : ''), n.lifecycle, false, { go: n.id });
    h += `<div class="ttl">${esc(code(n))} <span>${esc(n.name && n.name !== n.code ? n.name : '')}</span></div><div class="sub">Área ${esc(n.area_id != null ? areaName(n.area_id) : '—')} · ${coordLink(n.id)}</div>`;
    if (n.description) h += `<div class="sub" style="color:#1c2430;margin-top:4px">${esc(n.description)}</div>`;
    if (g) h += `<div class="grid2" data-edit="node" data-id="${n.id}" data-rev="${n.revision}">${fld('e-cd', 'Código', n.code, null, { f: 'code' })}${fld('e-nm', 'Nome', n.name, null, { f: 'name' })}${fld('e-ds', 'Descrição', n.description || '', 'textarea', { f: 'notes', full: true })}${fld('e-lf', 'Situação', n.lifecycle, lifeOpts, { f: 'lifecycle' })}${parent ? '' : fld('e-ar', 'Área', n.area_id == null ? '' : n.area_id, areaOpts().concat([['__new', '+ Nova área']]), { f: 'area_id' })}</div>`;
    if (fs) h += sumKpis(fs);
    const used = id => S.data.links.filter(l => l.from_port_id === id || l.to_port_id === id).length;
    h += `<div class="h">DENTRO DESTE SITE (${inside.length})</div>` + inside.map(c => { const ps = portsOf(c.id); const sub = isBox(c) ? (c.name || '') + ' · ' + (S.pw ? fmt(S.pw.nodePower(c.id).p) + ' dBm' : '') : c.node_type === 'tower' ? 'torre dentro do POP' : c.node_type === 'radio' ? (S.data.links.filter(l => l.link_type === 'wireless' && (l.from_node_id === c.id || l.to_node_id === c.id)).map(l => lcode(l)).join(', ') || 'sem enlace') : ps.filter(p => used(p.id)).length + ' de ' + ps.length + ' portas em uso';
      return `<div class="det"><button class="l" data-go="n:${c.id}"><b>${esc(TAG[c.node_type])} ${esc(code(c))}${c.name && c.name !== c.code ? ' · ' + esc(c.name) : ''}</b><small>${esc(sub)}</small></button>${isBox(c) ? `<button class="btn sm" data-act="diag" data-id="${c.id}">Diagrama</button>` : ''}${g ? `<button class="btn x" data-act="rm" data-k="n" data-id="${c.id}" style="color:#b42318" title="Remover ${esc(code(c))}">×</button>` : ''}</div>`; }).join('');
    if (g) h += `<div class="acts" style="margin-top:6px"><button class="btn" data-act="add-eq" data-id="${n.id}">+ Equipamento / DIO</button><button class="btn" data-act="add-box" data-id="${n.id}">+ CTO/CEO no site</button>${n.node_type === 'pop' ? `<button class="btn" data-act="add-tower" data-id="${n.id}">+ Torre</button>` : ''}</div>`;
    const out = []; S.data.links.forEach(l => { if (!fiberLink(l) && l.link_type !== 'ethernet' && l.link_type !== 'wireless') return; const ids = [n.id].concat(inside.map(x => x.id)); const a = ids.indexOf(l.from_node_id) >= 0, b = ids.indexOf(l.to_node_id) >= 0; if (a !== b) out.push(l); });
    h += chipsHtml('CABOS QUE SAEM DAQUI', out);
    const iss = S.ix.issues.filter(i => i.node_id === n.id); if (iss.length) h += `<div class="h">PENDÊNCIAS DE CAMPO (${iss.length})</div>` + iss.map(i => `<div class="log"><span>${esc(i.description)} <small>${esc(whenBR(i.reported_at))}</small></span>${g ? `<button class="btn sm" data-act="resolve" data-id="${i.id}">Resolver</button>` : ''}</div>`).join('');
    h += `<div class="acts"><button class="btn cau" data-act="pend" data-id="${n.id}">Registrar pendência aqui</button>${g ? `<button class="btn" data-act="move" data-id="${n.id}">Mover</button><button class="btn dg" data-act="rm" data-k="n" data-id="${n.id}">Remover</button>` : ''}</div>`;
    return h + logHtml();
  }
  function eqPanel(n, g) {
    const site = holder(n.id); const ps = portsOf(n.id); const A = n.attrs_json || {};
    let h = header(TAG[n.node_type] || n.node_type.toUpperCase(), n.lifecycle, false, { go: n.id });
    h += `<div class="ttl">${esc(code(n))} <span>${esc(n.name && n.name !== n.code ? n.name : '')}</span></div><div class="sub">Dentro de ${esc(code(site))} · sem coordenada própria</div>`;
    if (n.description) h += `<div class="sub" style="color:#1c2430">${esc(n.description)}</div>`;
    if (g) h += `<div class="grid2" data-edit="node" data-id="${n.id}" data-rev="${n.revision}">${fld('e-cd', 'Código', n.code, null, { f: 'code' })}${fld('e-nm', 'Nome', n.name, null, { f: 'name' })}${fld('e-ds', 'Descrição', n.description || '', 'textarea', { f: 'notes', full: true })}${n.node_type === 'olt' ? fld('e-tx', 'Tx padrão das PON (dBm)', A.tx_padrao_dbm == null ? '' : String(A.tx_padrao_dbm).replace('.', ','), null, { f: 'tx_padrao_dbm' }) : ''}</div>`;
    const usedBy = id => S.data.links.filter(l => l.from_port_id === id || l.to_port_id === id);
    const rows = ps.map(p => { const u = usedBy(p.id); if (!u.length && p.port_role !== 'pon') return ''; const tx = p.port_role === 'pon' ? ((p.attrs_json || {}).tx_dbm != null ? +(p.attrs_json || {}).tx_dbm : (A.tx_padrao_dbm != null ? +A.tx_padrao_dbm : null)) : null;
      return `<div class="det"><button class="l" ${p.port_role === 'pon' ? `data-go="pon:${n.id}:${p.id}"` : ''}><b>${esc(p.label)}${p.port_role === 'pon' ? ' · ' + (tx != null ? fmt(tx) + ' dBm' : 'sem Tx') : ''}</b><small>${esc(u.map(l => (l.link_type === 'cordao' ? 'cordão → ' : '') + lcode(l) + ' (' + portTxt(l.from_port_id === p.id ? l.to_node_id : l.from_node_id, l.from_port_id === p.id ? l.to_port_id : l.from_port_id) + ')').join(' · ') || 'livre')}</small></button>${g && p.port_role === 'pon' ? `<button class="btn sm" data-act="pon-tx" data-id="${p.id}">Tx</button>` : ''}</div>`; }).join('');
    h += `<div class="h">PORTAS ${n.node_type === 'olt' ? '(PON) E' : ''} EM USO</div>${rows || '<div class="sub">Nenhuma porta em uso.</div>'}`;
    if (g && ps.length) h += `<button class="btn" style="margin-top:6px" data-act="cord" data-id="${n.id}">+ Cordão / ligação interna</button>`;
    h += `<div class="acts"><button class="btn" data-go="n:${site.id}">← ${esc(code(site))}</button>${g ? `<button class="btn dg" data-act="rm" data-k="n" data-id="${n.id}">Remover</button>` : ''}</div>`;
    return h + logHtml();
  }
  function ponPanel(f) {
    const n = N(f.id), p = S.ix.P.get(f.port); const fs = focusSet(f); const A = n.attrs_json || {}; const tx = (p.attrs_json || {}).tx_dbm != null ? +(p.attrs_json || {}).tx_dbm : (A.tx_padrao_dbm != null ? +A.tx_padrao_dbm : null);
    const boxes = Array.from(fs.N).map(N).filter(isBox);
    let h = header('PON', null, false); h += `<div class="ttl">${esc(code(n))} · ${esc(p.label)}</div><div class="sub">Potência de saída ${tx != null ? fmt(tx) + ' dBm' : 'não cadastrada'} · em ${esc(code(markerOf(n.id)))}</div>`;
    h += sumKpis(fs) + `<div class="h">CAIXAS ALIMENTADAS (${boxes.length})</div>` + boxes.map(b => `<div class="det"><button class="l" data-go="n:${b.id}"><b>${esc(code(b))}</b><small>${esc(b.name || '')}</small></button>${statBadge(S.pw.nodePower(b.id).p)}</div>`).join('');
    return h + `<div class="acts"><button class="btn" data-go="n:${n.id}">← ${esc(code(n))}</button></div>`;
  }
  function linkPanel(l, g) {
    if (!l) return homePanel(); const wire = l.link_type === 'wireless'; const R = routeOf(l); const li = lenInfo(l); const lp = S.pw ? S.pw.linkPower(l.id) : null;
    let h = header(LKTAG[l.link_type] + (l.fiber_count ? ' · ' + l.fiber_count + 'FO' : ''), l.lifecycle, !!S.obs.links[l.id]);
    h += `<div class="ttl">${esc(lcode(l))} <span>${esc(wire ? '' : (R ? R.code + ' ' + R.name : 'sem rota'))}</span></div>`;
    h += `<div class="sub">${km(li.total)} · ${esc(LK[l.link_type])}${l.description ? ' · ' + esc(l.description) : ''}</div>`;
    if (g && !wire) {
      h += `<div class="grid2" data-edit="link" data-id="${l.id}" data-rev="${l.revision}">${fld('e-cd', 'Código', l.code, null, { f: 'code' })}${l.link_type !== 'ethernet' ? fld('e-tp', 'Tipo', l.link_type, [['backbone', 'Backbone'], ['distribuicao', 'Distribuição'], ['drop', 'Drop']], { f: 'link_type' }) : ''}${fld('e-ds', 'Descrição', l.description || '', 'textarea', { f: 'description', full: true })}`;
      if (l.link_type !== 'ethernet') {
        h += fld('e-fo', 'Fibras', l.fiber_count == null ? '' : l.fiber_count, [['', '—']].concat(['1', '2', '4', '6', '8', '12', '24', '36', '48', '72', '96', '144'].map(v => [v, v + 'FO'])), { f: 'fiber_count' });
        if ((+l.fiber_count || 0) > 12) h += fld('e-tb', 'Fibras por tubo', String(tubeSize(l)), [['12', '12 por tubo (padrão)'], ['6', '6 por tubo']], { f: 'tubo_fibras' });
        h += fld('e-rt', 'Rota', l.route_id == null ? '' : l.route_id, [['', 'Sem rota']].concat(Array.from(S.ix.R.values()).map(r => [r.id, r.code + ' ' + r.name]), [['__new', '+ Nova rota']]), { f: 'route_id' });
        if (R) { h += `<div class="fld" data-edit-route="${R.id}" data-rev="${R.revision}"><label for="e-rc">Cor da rota</label><select id="e-rc" data-rf="color">${PAL.concat(PAL.some(p => p[0] === R.color) ? [] : [[R.color, R.color]]).map(p => `<option value="${p[0]}"${p[0] === R.color ? ' selected' : ''}>${p[1]}</option>`).join('')}</select></div><div class="fld" data-edit-route="${R.id}" data-rev="${R.revision}"><label for="e-rn">Nome da rota</label><input id="e-rn" data-rf="name" value="${esc(R.name)}"></div>`; }
        h += fld('e-fg', 'Folga %', (l.path_json || {}).folga_pct != null ? String(l.path_json.folga_pct).replace('.', ',') : '', null, { f: 'folga', ph: String(S.data.power ? S.data.power.slack_pct : 0) });
        h += fld('e-ln', 'Comprimento manual (m)', l.length_m == null ? '' : String(l.length_m).replace('.', ','), null, { f: 'length_m', ph: 'calculado: ' + Math.round(li.calc) });
      }
      h += fld('e-lf', 'Situação', l.lifecycle, lifeOpts, { f: 'lifecycle' }) + '</div>';
    }
    if (S.obs.links[l.id]) h += `<div class="alert">Trecho suspeito: a caixa ${esc(code(N(S.obs.links[l.id])))} mede abaixo do previsto e a caixa anterior está normal.</div>`;
    if (!wire && fiberLink(l)) h += budgetLinkHtml(l, lp);
    if (!wire) { const bn = l.to_node_id != null ? boxOf(l.to_node_id) : null, an = l.from_node_id != null ? boxOf(l.from_node_id) : null; const far = lp && lp.dir ? (lp.dir === 'to' ? bn : an) : (bn && isBox(bn) ? bn : an); if (far && isBox(far)) h += trailHtml(far.id, l.id); }
    const end = side => { const nid = l[side + '_node_id']; const p = lp ? (lp.dir === side ? lp.arrive.p : null) : null; return `<div class="det"><button class="l" ${nid != null ? `data-go="n:${nid}"` : ''}><b>Ponta ${side === 'from' ? 'A' : 'B'} · ${esc(portTxt(nid, l[side + '_port_id']))}</b><small>${nid == null ? 'pendente: “Editar traçado” e arraste a ponta até uma caixa' : (p != null ? 'chega com ' + fmt(p) + ' dBm (previsto)' : (lp && lp.dir && lp.dir !== side ? 'sai com ' + fmt(lp.leave ? lp.leave.p : null) + ' dBm' : 'sinal não determinado'))}</small></button>${g && nid != null && !wire ? `<button class="btn sm" data-act="ports" data-id="${l.id}">Portas</button>` : ''}</div>`; };
    h += `<div class="h">DETALHES</div>` + end('from') + end('to');
    if (!wire) h += `<div class="det"><button class="l"><b>Comprimento ${km(li.total)}${li.manual ? ' (manual)' : ''}</b><small>traçado ${km(li.trace)} + folga ${num(li.slack)}% + reservas ${num(li.reserves)} m${li.manual ? ' · calculado ' + km(li.calc) : ''}${lp && lp.loss != null ? ' · perda ' + dec(lp.loss) + ' dB' : ''}</small></button></div>`;
    (S.ix.resOf.get(l.id) || []).forEach(r => { h += `<div class="det"><button class="l" ${g ? `data-act="res-edit" data-id="${r.id}" data-link="${l.id}"` : ''}><b>Reserva ${num(r.meters)} m${r.label ? ' · ' + esc(r.label) : ''}</b><small>${r.t == null ? 'sem posição (reserva antiga): vale no total' : 'a ' + Math.round(+r.t * 100) + '% do traçado'}</small></button>${g ? `<button class="btn x" data-act="res-rm" data-id="${r.id}" style="color:#b42318" title="Remover reserva">×</button>` : ''}</div>`; });
    if (!wire && l.link_type !== 'ethernet' && (l.fiber_count || 0) > 0) h += fibersHtml(l, lp);
    const iss = S.ix.issues.filter(i => i.link_id === l.id); if (iss.length) h += `<div class="h">PENDÊNCIAS DE CAMPO (${iss.length})</div>` + iss.map(i => `<div class="log"><span>${esc(i.description)} <small>${esc(whenBR(i.reported_at))}</small></span>${g ? `<button class="btn sm" data-act="resolve" data-id="${i.id}">Resolver</button>` : ''}</div>`).join('');
    h += `<div class="acts"><button class="btn cau" data-act="pend-l" data-id="${l.id}">Registrar pendência aqui</button>${g ? (wire ? '' : `<button class="btn" data-act="trace" data-id="${l.id}">Editar traçado</button><button class="btn" data-act="invert" data-id="${l.id}">Inverter sentido</button>`) + `<button class="btn dg" data-act="rm" data-k="l" data-id="${l.id}">Remover</button>` : ''}</div>`;
    return h + logHtml();
  }
  function fibersHtml(l, lp) {
    const fo = Math.min(l.fiber_count, 144); const used = S.ix.fcOf.get(l.id) || []; const pw = lp ? lp.arrive.p : null;
    const lit = pw != null && S.pw && S.pw.litFibers ? S.pw.litFibers(l.id) : null;
    const act = lit ? lit.set : new Set(); let h = `<div class="h">FIBRAS DO CABO · acesa = leva sinal da OLT</div><div class="fibs">`;
    const ts = tubeSize(l);
    for (let i = 1; i <= fo; i++) { const g = fiberTag(l, i); if (ts && g.k === 1) h += `<div class="tube"><i style="background:${g.tcol[1]};color:${['amarelo', 'branco', 'aqua'].indexOf(g.tcol[0]) >= 0 ? '#1c2430' : '#fff'}">T${g.t}</i> ${esc(g.tcol[0])} · F${i}–F${Math.min(i + ts - 1, fo)}</div>`; const c = g.col; const on = act.has(i); const inUse = used.some(u => u.fiber === i);
      h += `<button class="fib" title="${esc(fiberName(l, i))}${on ? ' · ativa · chega com ' + fmt(pw) + ' dBm (previsto)' : (inUse ? ' · emendada, sem sinal determinado' : ' · livre')}" style="background:${c[1]};color:${['amarelo', 'branco', 'aqua'].indexOf(c[0]) >= 0 ? '#1c2430' : '#fff'};opacity:${on ? 1 : (inUse ? 0.7 : 0.32)};box-shadow:${on ? '0 0 0 2px #fff,0 0 0 4px #127a5b' : 'none'}">${g.k}</button>`; }
    h += '</div>';
    const far = lp && lp.dir ? l[lp.dir + '_node_id'] : null;
    const how = lit ? { escolhida: 'fibra escolhida neste cabo', dio: 'pela fibra a fibra do site', padrao: 'padrão: porta n do DIO = fibra n', emenda: 'pelas emendas da caixa de origem', suposto: 'suposto: saída de splitter sem fibra definida = F1', passante: 'passante: mesmas fibras do cabo que chega' }[lit.how] : '';
    h += `<div class="sub" style="color:#1c2430;margin-top:8px">${act.size ? Array.from(act).sort((a, b) => a - b).map(i => fiberName(l, i)).join(', ') + ' → ' + esc(far != null ? code(boxOf(far)) : 'ponta solta') + ' · ' + fmt(pw) + ' dBm' + (how ? ` <small class="muted">(${esc(how)})</small>` : '') : (pw != null ? 'Sinal chega (previsto ' + fmt(pw) + ' dBm), mas nenhuma fibra deste cabo está ligada a uma fibra acesa na origem.' : 'Nenhuma fibra com sinal determinado.')}</div>`;
    // ponta no DIO/OLT: escolher a fibra acesa (padrão: porta n do DIO = fibra n)
    ['from', 'to'].forEach(side => { const n = N(l[side + '_node_id']); if (!canEdit() || !n || (n.node_type !== 'dio' && n.node_type !== 'olt')) return; const p = S.ix.P.get(l[side + '_port_id']); const k = side === 'from' ? 'fibra_a' : 'fibra_b'; const cur = (l.attrs_json || {})[k];
      h += `<div class="grid2" data-edit="link" data-id="${l.id}" data-rev="${l.revision}">${fld('e-' + k, 'Fibra acesa na ponta ' + (side === 'from' ? 'A' : 'B') + ' (' + code(n) + (p ? ' · ' + p.label : '') + ')', cur == null ? '' : cur, [['', 'Padrão: ' + (n.node_type === 'dio' && p && p.port_num <= fo ? 'F' + p.port_num + ' (porta ' + p.port_num + ' do DIO)' : 'F1')]].concat(fiberOpts(l)), { f: k, full: true })}</div>`; });
    return h;
  }
  function setPanel(f, g) {
    const fs = focusSet(f); if (!fs) return homePanel(); const ns = Array.from(fs.N).map(N).filter(n => n && (isBox(n) || isSite(n)));
    const det = ns.map(n => `<div class="det"><button class="l" data-go="n:${n.id}"><b>${esc(TAG[n.node_type])} ${esc(code(n))}</b><small>${esc(n.name || '')}</small></button>${isBox(n) ? (S.obs.boxes[n.id] ? '<span class="badge-n" style="background:#f59e0b">obs</span>' : statBadge(S.pw ? S.pw.nodePower(n.id).p : null)) : ''}</div>`).join('');
    let h = '';
    if (f.k === 'route') { const R = S.ix.R.get(f.id); h = header('ROTA', null, false) + `<div class="ttl">${esc(R.code)} <span>${esc(R.name)}</span></div><div class="sub">Cabos e caixas desta rota</div>`;
      if (g) h += `<div class="grid2"><div class="fld" data-edit-route="${R.id}" data-rev="${R.revision}"><label for="e-rn">Nome</label><input id="e-rn" data-rf="name" value="${esc(R.name)}"></div><div class="fld" data-edit-route="${R.id}" data-rev="${R.revision}"><label for="e-rc">Cor</label><select id="e-rc" data-rf="color">${PAL.map(p => `<option value="${p[0]}"${p[0] === R.color ? ' selected' : ''}>${p[1]}</option>`).join('')}</select></div></div>`; }
    else if (f.k === 'area') { const A = S.ix.A.get(f.id); h = header('ÁREA', null, false) + `<div class="ttl">${esc(areaName(f.id))}</div><div class="sub">Elementos cadastrados nesta área${A && A.geometry_json ? ' · com polígono' : ''}</div>`;
      if (g) h += `<div class="grid2"><div class="fld" data-edit-area="${A.id}" data-rev="${A.revision}"><label for="e-an">Nome</label><input id="e-an" data-af="name" value="${esc(A.name)}"></div><div class="fld" data-edit-area="${A.id}" data-rev="${A.revision}"><label for="e-ap">Dentro de</label><select id="e-ap" data-af="parent_area_id">${[['', '—']].concat(Array.from(S.ix.A.values()).filter(x => x.id !== A.id).map(x => [x.id, areaName(x.id)])).map(o => `<option value="${o[0]}"${String(o[0]) === String(A.parent_area_id == null ? '' : A.parent_area_id) ? ' selected' : ''}>${esc(o[1])}</option>`).join('')}</select></div><div class="fld" data-edit-area="${A.id}" data-rev="${A.revision}"><label for="e-acor">Cor</label><select id="e-acor" data-af="color">${AREA_PAL.concat(A.color && !AREA_PAL.some(p => p[0] === A.color) ? [[A.color, A.color]] : []).map(p => `<option value="${p[0]}"${p[0] === (A.color || '') ? ' selected' : ''}>${esc(p[1])}</option>`).join('')}</select></div></div>`; }
    else if (f.k === 'poly') h = header('ÁREA', null, false) + `<div class="ttl">Área desenhada</div><div class="sub">Polígono com ${f.pts.length} cantos</div>`;
    else if (f.k === 'cons') h = header('CONSULTA', null, false) + '<div class="ttl">Resultado da consulta</div>';
    h += sumKpis(fs) + `<div class="h">ELEMENTOS (${ns.length})</div>${det}`;
    const acts = [];
    if (f.k === 'poly' && g) acts.push(`<button class="btn pri" data-act="save-area">Salvar como área…</button>`);
    if (f.k === 'area' && g) { acts.push(`<button class="btn" data-act="assign-area" data-id="${f.id}">Atribuir caixas do polígono</button>`); acts.push(`<button class="btn dg" data-act="rm-area" data-id="${f.id}">Remover área</button>`); }
    if (f.k === 'route' && g) acts.push(`<button class="btn dg" data-act="rm-route" data-id="${f.id}">Remover rota</button>`);
    return h + (acts.length ? `<div class="acts">${acts.join('')}</div>` : '');
  }
  function consPanel() {
    const c = S.cons; const opt = (v, t) => [v, t];
    const areas = [opt('', 'Todas')].concat(Array.from(S.ix.A.values()).map(a => opt(a.id, areaName(a.id))));
    const srcs = [opt('', 'Todas')]; S.data.nodes.filter(n => n.node_type === 'olt').forEach(n => { srcs.push(opt(n.id + '|', code(n) + ' (todas as PON)')); portsOf(n.id).filter(p => p.port_role === 'pon').forEach(p => srcs.push(opt(n.id + '|' + p.id, code(n) + ' · ' + p.label))); });
    const sel = (id, t, key, o) => `<div class="fld"><label for="${id}">${t}</label><select id="${id}" data-cons="${key}">${o.map(x => `<option value="${esc(x[0])}"${String(x[0]) === String(c[key] || '') ? ' selected' : ''}>${esc(x[1])}</option>`).join('')}</select></div>`;
    const ids = consIds();
    let h = `<div class="ph"><b style="font-size:15px">Consulta</b><span class="sp"></span><button class="btn x" data-act="close-cons" aria-label="Fechar consulta">×</button></div><div class="sub">Filtros combinados; o mapa destaca só o resultado.</div><div class="grid2">`
      + sel('cf-ar', 'Área', 'area', areas) + sel('cf-src', 'OLT / PON', 'src', srcs) + sel('cf-rt', 'Rota', 'route', [opt('', 'Todas')].concat(Array.from(S.ix.R.values()).map(r => opt(r.id, r.code + ' ' + r.name))))
      + sel('cf-oc', 'Ocupação', 'ocup', [opt('', 'Todas'), opt('livre', 'Com porta livre (< 80%)'), opt('quase', 'Quase cheia (≥ 80%)'), opt('cheia', 'Cheia')])
      + sel('cf-lf', 'Situação', 'life', [opt('', 'Todas'), opt('ativo', 'Ativo'), opt('projeto', 'Projeto'), opt('desativado', 'Desativado')])
      + sel('cf-sn', 'Sinal', 'obs', [opt('', 'Todos'), opt('obs', 'Em observação'), opt('semprev', 'Sem previsto'), opt('baixa', 'Margem baixa / abaixo')]) + '</div>';
    h += `<div class="ph" style="margin-top:12px"><b>${ids.length} resultado(s)</b><span class="sp"></span><button class="btn sm" data-act="clear-cons">Limpar filtros</button></div><div class="res-list">`;
    h += ids.map(id => { const n = N(id); const o = !!S.obs.boxes[id]; return `<div class="det"><button class="l" data-go="n:${id}"><b><span class="tag">${esc(TAG[n.node_type])}</span> ${esc(code(n))}</b><small>${esc(n.name || '')}${n.node_type === 'cto' ? ' · ' + occTxt(n) : ''}</small></button>${o ? '<span class="badge-n" style="background:#f59e0b">obs</span>' : statBadge(S.pw ? S.pw.nodePower(id).p : null)}</div>`; }).join('');
    return h + '</div>';
  }
  function occ(n) { const total = portsOf(n.id).filter(p => p.port_role === 'fo').length || +((n.attrs_json || {}).capacity || 0); if (!total) return null; return { used: total - freePorts(n), total: total }; }
  function occTxt(n) { const o = occ(n); return o ? o.used + '/' + o.total + ' portas em uso' : 'capacidade não cadastrada'; }
  function consIds() {
    const c = S.cons; if (!c) return [];
    return S.data.nodes.filter(n => { if (!isBox(n)) return false;
      if (c.area && (areaOfNode(n) == null || areaTree(+c.area).indexOf(areaOfNode(n)) < 0)) return false;
      if (c.life && n.lifecycle !== c.life) return false;
      if (c.src) { const q = c.src.split('|'); const s = S.pw ? S.pw.sourceOf(n.id) : null; if (!s || s.olt !== +q[0] || (q[1] && s.port !== +q[1])) return false; }
      if (c.route) { const t = S.pw ? S.pw.trail(n.id) : []; if (!t.some(s => s.k === 'link' && s.link.route_id === +c.route)) return false; }
      if (c.ocup) { if (n.node_type !== 'cto') return false; const o = occ(n); if (!o) return false; const r = o.used / o.total; if (c.ocup === 'livre' && r >= 0.8) return false; if (c.ocup === 'quase' && (r < 0.8 || r >= 1)) return false; if (c.ocup === 'cheia' && r < 1) return false; }
      if (c.obs === 'obs' && !S.obs.boxes[n.id]) return false;
      if (c.obs === 'semprev' && !(n.node_type === 'cto' && S.pw && S.pw.nodePower(n.id).p == null)) return false;
      if (c.obs === 'baixa') { const st = S.pw ? S.pw.status(S.pw.nodePower(n.id).p) : 'none'; if (st !== 'baixa' && st !== 'abaixo') return false; }
      return true; }).map(n => n.id);
  }
  function applyCons() { S.focus = { k: 'cons', ids: consIds() }; renderAll(); }
  function confirmPanel() {
    const c = S.confirm; let codeTxt = '', txt = '';
    if (c.k === 'l') { const l = Lk(c.id); codeTxt = lcode(l); txt = l.link_type === 'wireless' ? 'O enlace some; os rádios continuam.' : 'O cabo e suas reservas somem; as caixas continuam.'; }
    else { const n = N(c.id); codeTxt = code(n); const ins = descendants(n.id); const ids = [n.id].concat(ins.map(x => x.id)); const nl = S.data.links.filter(l => ids.indexOf(l.from_node_id) >= 0 || ids.indexOf(l.to_node_id) >= 0).length;
      txt = (ins.length ? ins.length + ' item(ns) dentro saem junto. ' : '') + (nl ? nl + ' ligação(ões) ligadas a ele: os cabos de fibra ficam com ponta solta; cordões, ethernet e rádio são removidos.' : 'Nada depende dele.') + ' Depois, dá para desfazer.';
      c.release = nl > 0 || ins.length > 0; }
    return `<div class="confirm"><h3>Remover ${esc(codeTxt)}?</h3><p>${esc(txt)}</p>${c.msg ? `<p><b>${esc(c.msg)}</b></p>` : ''}<div class="acts" style="margin-top:12px"><button class="btn" style="background:#b42318;color:#fff;border:0" data-act="rm-yes">${c.release ? 'Remover e soltar cabos' : 'Remover'}</button><button class="btn" data-act="rm-no">Cancelar</button></div></div>`;
  }

  /* ================= formulários ================= */
  function openForm(f) { S.form = f; S.confirm = null; S.menu = null; hideMenu(); if (f.ll) S.draw = null; renderAll(); }
  /** Rodada 3, item 9: ponta solta "?" vira caixa (ferramenta CTO/CEO clicada perto dela) ou encaixa numa caixa/site existente (arrastando o "?"). */
  function nearLoose(sx, sy, thr) { let best = null; S.data.links.forEach(l => { if (!fiberLink(l)) return; const ln = lineOf(l); if (!ln) return; ['from', 'to'].forEach((s, i) => { if (l[s + '_node_id'] != null) return; const ll = i ? ln[ln.length - 1] : ln[0]; const q = scr(ll); const d = Math.hypot(q[0] - sx, q[1] - sy); if (d < thr && (!best || d < best.d)) best = { l: l, side: s, ll: ll, d: d }; }); }); return best; }
  function openLooseBox(bt, lz) { openForm({ kind: 'box', bt: bt, ll: lz.ll, modo: 'ponta', loose: { lid: lz.l.id, side: lz.side, code: lcode(lz.l), ll: lz.ll } }); }
  /** Rodada 4, item 1c: perto de uma PONTA SOLTA (até ~30 px de tela ou ~20 m) o clique de CTO/CEO é ponta, nunca sangria.
   *  Entre esse raio e o dobro, perto de um cabo: sangria, mas o formulário oferece "Encaixar como ponta". Se houver dúvida
   *  (ponta a mais de 12 px ou outro cabo perto), o formulário mostra a escolha. */
  const looseThr = () => Math.max(30, Math.min(60, 20 / metersPerPx()));
  function boxAt(bt, x, y, nl) {
    const thr = looseThr(), lz = nearLoose(x, y, thr * 2), ll = unscr(x, y);
    if (!lz) return openBoxForm(bt, nl ? nl.pt : ll, nl);
    const near = nl ? { lid: nl.l.id, code: lcode(nl.l), pt: nl.pt } : null; const loose = { lid: lz.l.id, side: lz.side, code: lcode(lz.l), ll: lz.ll };
    const modo = lz.d <= thr ? 'ponta' : (near ? 'sangria' : 'livre');
    openForm({ kind: 'box', bt: bt, ll: modo === 'ponta' ? lz.ll : (modo === 'sangria' ? near.pt : ll), click: ll, loose: loose, near: near, modo: modo, amb: lz.d > 12 || !!(near && near.lid !== loose.lid) || modo !== 'ponta', sang: 'sim' });
  }
  /** Há porta a escolher na ponta (mais de uma opção)? Sem escolha, não pergunta. */
  function portChoice(lid, side) { const l = Lk(lid); if (!l) return false; const nid = l[side + '_node_id']; if (nid == null) return false; const b = boxOf(nid) || N(nid); return endOpts(isBox(b) || isSite(b) ? b.id : nid, side === 'from' ? 'a' : 'b', l.link_type === 'ethernet' ? 'ethernet' : 'fibra').length > 1; }
  function attachEnd(l, side, nid, quiet) { return post('/links/editar', { id: l.id, revision: l.revision, [side + '_node_id']: nid, [side + '_port_id']: '' }, null, null, quiet); }
  function looseDrop(l, side, x, y) {
    const target = nodeHit(x, y); const other = endMarker(l[(side === 'from' ? 'to' : 'from') + '_node_id']); const tag = 'Ponta ' + (side === 'from' ? 'A' : 'B');
    if (!target) { const ll = unscr(x, y); return post('/links/editar', { id: l.id, revision: l.revision, [side + '_node_id']: '', [side + '_port_id']: '', [side + '_lat']: ll[0].toFixed(7), [side + '_lng']: ll[1].toFixed(7) }, lcode(l) + ': ponta solta movida'); }
    if (other && other.id === target.id) { renderMap(); return toast('As duas pontas não podem ficar no mesmo elemento.'); }
    attachEnd(l, side, target.id).then(j => { if (!j) return; const ch = portChoice(l.id, side); toast(lcode(l) + ': ' + tag + ' encaixada em ' + code(target) + (ch ? '' : ' (sem porta a escolher)'), false, true); if (ch) openForm({ kind: 'ports', link: l.id, ask: [side] }); });
  }
  function openBoxForm(bt, ll, nl) { openForm({ kind: 'box', bt: bt, ll: ll, near: nl ? { lid: nl.l.id, code: lcode(nl.l) } : null, sang: nl ? 'sim' : 'nao' }); }
  function openCableForm(a, b, pts, xy, mode, fromXY) { S.draw = null; const an = a != null ? N(a) : null; const fl = an && isBox(an) && S.pw ? S.pw.trail(an.id).find(s => s.k === 'link') : null; openForm({ kind: 'cable', mode: mode, a: a, b: b, pts: pts, xy: xy, fromXY: fromXY, route: fl && fl.link.route_id != null ? String(fl.link.route_id) : '', lk: mode === 'ethernet' ? 'ethernet' : (an && isSite(an) ? 'backbone' : 'distribuicao') }); }
  /** Opções de ponta: valor "nodeId|portId" (porta vazia = no próprio site/caixa: passante ou a definir). */
  function endOpts(nid, side, mode) {
    const n = N(nid), out = []; if (!n) return out; const usedP = id => S.data.links.filter(l => l.from_port_id === id || l.to_port_id === id);
    if (isSite(n)) {
      const fams = mode === 'ethernet' ? ['eth', 'sfp'] : ['pon', 'dio', 'sfp', 'fo'];
      descendants(n.id).filter(isEq).concat(descendants(n.id).filter(x => x.node_type === 'dio')).forEach(eq => portsOf(eq.id).forEach(p => { if (fams.indexOf(p.port_role) < 0) return; const u = usedP(p.id); const free = !u.length || (p.port_role === 'dio' && u.length === 1 && u[0].link_type === 'cordao'); if (free) out.push([eq.id + '|' + p.id, code(eq) + ' · ' + p.label + (p.port_role === 'dio' && u.length ? ' (cordão de ' + portTxt(u[0].from_port_id === p.id ? u[0].to_node_id : u[0].from_node_id, u[0].from_port_id === p.id ? u[0].to_port_id : u[0].from_port_id) + ')' : '')]); }));
      out.sort((x, y) => x[1].localeCompare(y[1], 'pt', { numeric: true }));
      out.push([n.id + '|', 'Definir a porta depois']);
    } else if (isBox(n)) {
      kids(n.id).filter(k => k.node_type === 'splitter').forEach(s => portsOf(s.id).forEach(p => { if (usedP(p.id).length) return; if (side === 'b' && p.port_role === 'spl_in') out.push([s.id + '|' + p.id, code(s) + ' · entrada']); if (side === 'a' && p.port_role === 'spl_out') out.push([s.id + '|' + p.id, code(s) + ' · ' + p.label + ((p.attrs_json || {}).percentual != null ? ' (' + p.attrs_json.percentual + '%)' : '')]); }));
      out.push([n.id + '|', 'Passante / definir no diagrama']);
    } else out.push([n.id + '|', code(n)]);
    return out;
  }
  function formPanel(f) {
    const F = (id, label, val, opts, ex) => fld(id, label, val, opts, Object.assign({ f: id }, ex || {}));
    let title = '', sub = '', body = '', del = false;
    if (f.kind === 'site') { title = f.stype === 'tower' ? 'NOVA TORRE' : 'NOVO POP'; sub = f.parent ? 'Dentro de ' + code(N(f.parent)) + '.' : 'Equipamentos, DIO e CTOs do POP entram depois, pelo painel do site.'; body = F('name', 'Nome', f.name || '') + F('code', 'Código (vazio = automático)', '', null, { ph: f.stype === 'tower' ? 'TOR-nnn' : 'POP-nnn' }) + F('notes', 'Descrição', '', 'textarea') + F('lifecycle', 'Situação', 'ativo', lifeOpts) + (f.parent ? '' : F('area_id', 'Área', '', areaOpts())); }
    else if (f.kind === 'box') { title = 'NOVA ' + f.bt.toUpperCase(); const modo = f.loose ? (f.modo || 'ponta') : null; const sangOn = f.near && (!f.loose || modo === 'sangria');
      sub = f.parent ? 'Dentro de ' + code(N(f.parent)) + ' (mesmo ponto, diagrama próprio).' : modo === 'ponta' ? 'Na ponta solta do ' + f.loose.code + ': a ponta encaixa na caixa nova.' : (modo === 'sangria' ? 'Sangria no cabo ' + f.near.code + ' (há uma ponta solta perto).' : (modo === 'livre' ? 'Caixa solta, perto da ponta solta do ' + f.loose.code + '.' : (f.near ? 'Perto do cabo ' + f.near.code + '.' : 'Clique no mapa definiu a posição.')));
      body = (f.loose && f.amb ? F('modo', 'Onde fica a caixa', modo, [['ponta', 'Encaixar como ponta do ' + f.loose.code]].concat(f.near ? [['sangria', 'Sangria no ' + f.near.code]] : [], [['livre', 'Só posicionar a caixa']]), { full: true }) : '') + F('bt', 'Tipo', f.bt, [['cto', 'CTO'], ['ceo', 'CEO']]) + F('name', 'Nome', f.name || '', null, { ph: 'ex.: Encruzilhada' }) + F('code', 'Código (vazio = automático)', '', null, { ph: f.bt.toUpperCase() + '-nnn' }) + F('notes', 'Descrição', '', 'textarea')
        + (f.bt === 'cto' ? F('capacity', 'Capacidade (portas de cliente)', '8', [['', '—'], ['4', '4'], ['8', '8'], ['12', '12'], ['16', '16'], ['24', '24']]) : '')
        + F('splitter', 'Splitter inicial', f.bt === 'cto' ? '1x8' : '', [['', 'Nenhum']].concat(BAL_OPTS.map(r => [r, r + ' balanceado']), UNB_OPTS.map(r => [r, r + ' desbalanceado'])))
        + F('lifecycle', 'Situação', 'ativo', lifeOpts) + (f.parent ? '' : F('area_id', 'Área', '', areaOpts()))
        + (sangOn ? (f.loose ? '' : F('sang', 'Sangria no ' + f.near.code, f.sang, [['sim', 'Sim: dividir o cabo e ligar a caixa'], ['nao', 'Não: só posicionar a caixa']]))
          + F('fspl', 'Fibra que vai para o splitter (opcional)', f.fspl || '', [['', 'Nenhuma: todas passam direto (passante)']].concat(fiberOpts(Lk(f.near.lid)))) + '<div class="sub" style="margin:-4px 0 8px">Na sangria, cada fibra do trecho A passa para a de mesmo número no trecho B (0 dB). A fibra escolhida é fundida na entrada do splitter e a mesma fibra do trecho B fica livre.</div>' : ''); }
    else if (f.kind === 'cable') { const isE = f.mode === 'ethernet'; title = isE ? 'NOVA LIGAÇÃO ETHERNET' : 'NOVO CABO DE FIBRA'; const ao = f.a != null ? endOpts(f.a, 'a', f.mode) : [], bo = f.b != null ? endOpts(f.b, 'b', f.mode) : [];
      const len = S.pw ? S.pw.polyLen([f.a != null ? xyOf(f.a) : f.fromXY].concat(f.pts, [f.b != null ? xyOf(f.b) : f.xy])) : 0;
      sub = (f.a != null ? code(N(f.a)) : 'ponta solta') + ' → ' + (f.b != null ? code(N(f.b)) : 'ponta solta (pendente)') + ' · traçado ' + km(len);
      body = F('code', 'Código (vazio = automático)', '', null, { ph: isE ? 'ET-nnn' : 'CB-nnn' }) + (isE ? '' : F('lk', 'Tipo', f.lk, [['backbone', 'Backbone'], ['distribuicao', 'Distribuição'], ['drop', 'Drop']]) + F('fo', 'Fibras', '12', ['1', '2', '4', '6', '8', '12', '24', '36', '48', '72', '96', '144'].map(v => [v, v + 'FO'])))
        + (f.a != null ? F('ap', 'Ponta A · porta', ao[0] ? ao[0][0] : '', ao) : '') + (f.b != null ? F('bp', 'Ponta B · porta', bo[0] ? bo[0][0] : '', bo) : '')
        + (isE ? '' : F('route', 'Rota', f.route || '', [['', 'Sem rota']].concat(Array.from(S.ix.R.values()).map(r => [r.id, r.code + ' ' + r.name]))) + F('folga', 'Folga %', '', null, { ph: String(S.data.power ? S.data.power.slack_pct : 0) }))
        + F('description', 'Descrição', '', 'textarea') + F('lifecycle', 'Situação', 'ativo', lifeOpts); }
    else if (f.kind === 'radio') { title = 'NOVO ENLACE DE RÁDIO'; sub = code(N(f.a)) + ' ⇢ ' + code(N(f.b)); body = F('ra', 'Rádio A', '', radios(f.a).map(r => [r.id, code(r) + ' ' + (r.name || '')])) + F('rb', 'Rádio B', '', radios(f.b).map(r => [r.id, code(r) + ' ' + (r.name || '')])) + F('lifecycle', 'Situação', 'ativo', lifeOpts); }
    else if (f.kind === 'res') { title = f.rid ? 'RESERVA TÉCNICA' : 'NOVA RESERVA TÉCNICA'; sub = 'No cabo ' + lcode(Lk(f.lid)) + '. Fica presa ao traçado (posição relativa).'; body = F('m', 'Metros', f.m) + F('label', 'Local / rótulo', f.label || '', null, { ph: 'ex.: poste da esquina' }); del = !!f.rid; }
    else if (f.kind === 'eq') { title = 'NOVO EQUIPAMENTO / DIO'; sub = 'Dentro de ' + code(N(f.site)) + '.'; const t = f.et || 'olt';
      body = F('et', 'Tipo', t, [['olt', 'OLT'], ['dio', 'DIO'], ['switch', 'Switch'], ['router', 'Roteador'], ['radio', 'Rádio'], ['server', 'Servidor'], ['other', 'Outro']], { act: 'eq-type' }) + F('name', 'Nome / modelo', '', null, { ph: t === 'olt' ? 'ex.: Hioso 192.168.0.87' : '' }) + F('code', 'Código (vazio = automático)', '');
      if (t === 'olt') body += F('ports_pon', 'Portas PON', '4', [['2', '2'], ['4', '4'], ['8', '8'], ['16', '16']]) + F('ports_sfp', 'Uplinks SFP', '2') + F('tx', 'Tx padrão das PON (dBm)', '', null, { ph: 'ex.: 7' });
      else if (t === 'dio') body += F('cap', 'Capacidade', '24', [['12', '12'], ['24', '24'], ['36', '36'], ['48', '48'], ['72', '72'], ['96', '96'], ['144', '144']]);
      else body += F('ports_eth', 'Portas ethernet', t === 'radio' ? '1' : '8') + F('ports_sfp', 'Portas SFP', t === 'switch' ? '2' : '0'); }
    else if (f.kind === 'spl') { const box = N(f.box); title = 'NOVO SPLITTER'; sub = 'Dentro de ' + code(box) + '.'; const outs = [['', 'Cabo que chega na caixa']]; kids(box.id).filter(k => k.node_type === 'splitter').forEach(s => portsOf(s.id).filter(p => p.port_role === 'spl_out' && !S.data.links.some(l => l.from_port_id === p.id || l.to_port_id === p.id)).forEach(p => outs.push([p.id, code(s) + ' · ' + p.label + ((p.attrs_json || {}).percentual != null ? ' (' + p.attrs_json.percentual + '%)' : '')])));
      body = F('razao', 'Razão', '1x8', BAL_OPTS.map(r => [r, r + ' balanceado']).concat(UNB_OPTS.map(r => [r, r + ' desbalanceado (derivação ' + r.split('/')[0] + '%)']))) + F('from', 'Entrada vem de', '', outs); }
    else if (f.kind === 'pend') { title = 'PENDÊNCIA DE CAMPO'; sub = (f.node ? code(N(f.node)) : lcode(Lk(f.link))) + ' · vai para a fila do gestor; a rede não muda.'; body = F('kindp', 'Tipo', 'divergencia', [['divergencia', 'Divergência com o cadastro'], ['dano', 'Dano / defeito'], ['cadastro', 'Falta cadastrar'], ['outro', 'Outro']]) + F('description', 'Descrição', '', 'textarea'); }
    else if (f.kind === 'med') { const box = N(f.node); title = 'LANÇAR MEDIÇÃO'; sub = code(box) + ' · valor medido pelo técnico (dBm).'; const where = [['', 'Na caixa (saída de cliente)']]; kids(box.id).filter(k => k.node_type === 'splitter').forEach(s => portsOf(s.id).filter(p => p.port_role === 'spl_out').forEach(p => where.push([p.id, code(s) + ' · ' + p.label])));
      body = F('value', 'Valor (dBm)', '', null, { ph: 'ex.: -18,5' }) + F('date', 'Data', new Date().toISOString().slice(0, 10), null, { type: 'date' }) + F('port', 'Onde', '', where) + F('note', 'Observação', '', 'textarea'); }
    else if (f.kind === 'cord') { const eq = N(f.node); const site = holder(eq.id); title = 'LIGAÇÃO INTERNA'; sub = 'Cordão óptico (PON → DIO, SFP) ou ethernet dentro de ' + code(site) + '.'; const mine = portsOf(eq.id).filter(p => !S.data.links.some(l => l.from_port_id === p.id || l.to_port_id === p.id) || p.port_role === 'dio').map(p => [p.id, p.label]);
      const others = []; descendants(site.id).filter(x => x.id !== eq.id && (isEq(x) || x.node_type === 'dio')).forEach(x => portsOf(x.id).forEach(p => { const u = S.data.links.filter(l => l.from_port_id === p.id || l.to_port_id === p.id); if (!u.length || (p.port_role === 'dio' && u.length === 1 && u[0].link_type !== 'cordao')) others.push([x.id + '|' + p.id, code(x) + ' · ' + p.label]); }));
      body = F('mine', 'Porta de ' + code(eq), '', mine) + F('other', 'Liga em', '', others); }
    else if (f.kind === 'ports') { const l = Lk(f.link); title = 'PORTAS DO ' + lcode(l); sub = 'Troque a porta de cada ponta (a ponta pode ir para um splitter da caixa).';
      const side = (s, w) => { const nid = l[s + '_node_id']; if (nid == null) return ''; const b = boxOf(nid) || N(nid); const o = endOpts(isBox(b) || isSite(b) ? b.id : nid, w, l.link_type === 'ethernet' ? 'ethernet' : 'fibra'); const cur = nid + '|' + (l[s + '_port_id'] || ''); if (!o.some(x => x[0] === cur)) o.unshift([cur, portTxt(nid, l[s + '_port_id']) + ' (atual)']); return F(s + 'p', 'Ponta ' + (s === 'from' ? 'A' : 'B'), cur, o); };
      body = side('from', 'a') + side('to', 'b'); if (f.ask) sub = f.ask.map(s => 'Ponta ' + (s === 'from' ? 'A' : 'B') + ' agora em ' + code(endMarker(l[s + '_node_id']))).join(' e ') + ': escolha a porta (ou deixe para definir depois).'; }
    else if (f.kind === 'pontx') { const p = S.ix.P.get(f.port); title = 'TX DA ' + p.label; sub = 'Vazio = usa o padrão da OLT.'; body = F('tx', 'Tx (dBm)', (p.attrs_json || {}).tx_dbm != null ? String(p.attrs_json.tx_dbm).replace('.', ',') : ''); }
    else if (f.kind === 'area') { title = 'SALVAR ÁREA'; sub = 'Polígono com ' + f.pts.length + ' cantos. Depois, atribua as caixas e sites de dentro.'; body = F('name', 'Nome', '', null, { ph: 'ex.: Lade' }) + F('parent', 'Dentro de', '', [['', '—']].concat(Array.from(S.ix.A.values()).map(a => [a.id, areaName(a.id)]))) + F('acor', 'Cor', '', AREA_PAL); }
    else if (f.kind === 'newarea') { title = 'NOVA ÁREA'; sub = 'Já atribuída a ' + code(N(f.node)) + '. O contorno pode ser desenhado depois (ferramenta Área).'; body = F('name', 'Nome', '', null, { ph: 'ex.: Lade' }) + F('parent', 'Dentro de', '', [['', '—']].concat(Array.from(S.ix.A.values()).map(a => [a.id, areaName(a.id)]))) + F('acor', 'Cor', '', AREA_PAL); }
    else if (f.kind === 'route') { title = 'NOVA ROTA'; sub = 'Já atribuída ao ' + lcode(Lk(f.link)) + '.'; body = F('name', 'Nome', '', null, { ph: 'ex.: Lade / Russo' }) + F('color', 'Cor', PAL[S.ix.R.size % PAL.length][0], PAL.map(p => [p[0], p[1]])); }
    return `<div class="form" data-form="${f.kind}"><div class="ftitle">${esc(title)}</div><div class="fsub">${esc(sub)}</div>${body}<div class="acts"><button class="btn pri" data-act="form-save">Salvar</button><button class="btn" data-act="form-cancel">Cancelar</button>${del ? '<button class="btn dg" data-act="form-del">Remover</button>' : ''}</div></div>`;
  }
  /** Opções de fibra de um cabo (número, cor ABNT e tubo). */
  function fiberOpts(l) { const n = Math.max(1, Math.min(+((l || {}).fiber_count) || 1, 144)); const o = []; for (let i = 1; i <= n; i++) o.push([String(i), fiberName(l, i)]); return o; }
  function fiberName(l, i) { const g = fiberTag(l, i); return g.txt + ' ' + g.col[0] + (g.t ? ' (F' + i + ')' : ''); }
  /** Rodada 3, item 6: cabo acima de 12FO por tubo de 6 ou 12 fibras (attrs_json.tubo_fibras; padrão 12). Numeração do modelo segue F1..Fn. */
  function tubeSize(l) { if (!l || (+l.fiber_count || 0) <= 12) return 0; return +((l.attrs_json || {}).tubo_fibras) === 6 ? 6 : 12; }
  function fiberTag(l, f) { const ts = tubeSize(l); if (!ts) return { t: 0, k: f, txt: 'F' + f, col: ABNT[(f - 1) % 12] }; const t = Math.ceil(f / ts), k = f - (t - 1) * ts; return { t: t, k: k, txt: 'T' + t + '·F' + k, col: ABNT[(k - 1) % 12], tcol: ABNT[(t - 1) % 12] }; }
  const fv = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const numTxt = v => String(v || '').replace(',', '.').replace('−', '-');
  function saveForm() {
    const f = S.form; if (!f) return;
    if (f.kind === 'site') { const p = f.parent ? N(f.parent) : null; return post('/nos', { node_type: f.stype, name: fv('name') || (f.stype === 'tower' ? 'Torre' : 'POP'), code: fv('code'), notes: fv('notes'), lifecycle: fv('lifecycle'), area_id: fv('area_id'), lat: (p ? +p.lat : f.ll[0]).toFixed(7), lng: (p ? +p.lng : f.ll[1]).toFixed(7), parent_node_id: f.parent || '' }, 'Site criado', r => { S.form = null; setFocus({ k: 'n', id: r.data.node.id }, true); }); }
    if (f.kind === 'box') {
      const bt = fv('bt') || f.bt; const spl = fv('splitter'); const name = fv('name') || bt.toUpperCase();
      const modo = f.loose ? (fv('modo') || f.modo || 'ponta') : null; const at = f.loose ? (modo === 'ponta' ? (f.loose.ll || f.ll) : (modo === 'sangria' ? f.near.pt : (f.click || f.ll))) : f.ll;
      if (f.near && (f.loose ? modo === 'sangria' : fv('sang') === 'sim')) return post('/links/dividir', { id: f.near.lid, lat: at[0].toFixed(7), lng: at[1].toFixed(7), node_type: bt, name: name, code: fv('code'), notes: fv('notes'), lifecycle: fv('lifecycle'), capacity: fv('capacity'), splitter: spl, area_id: fv('area_id'), fibra_splitter: fv('fspl') }, null, r => { S.form = null; toast(code(r.data.box) + ' em sangria: ' + r.data.a.code + ' e ' + r.data.b.code + (fv('fspl') ? '' : ' · fibras passantes'), false, true); setFocus({ k: 'n', id: r.data.box.id }, true); });
      const p = f.parent ? N(f.parent) : null;
      return post('/nos', { node_type: bt, name: name, code: fv('code'), notes: fv('notes'), lifecycle: fv('lifecycle'), area_id: fv('area_id'), parent_node_id: f.parent || '', lat: p ? '' : at[0].toFixed(7), lng: p ? '' : at[1].toFixed(7), attrs: bt === 'cto' && fv('capacity') ? JSON.stringify({ capacity: +fv('capacity') }) : '' }, null, r => {
        const id = r.data.node.id; const done = () => { S.form = null; toast(code(r.data.node) + ' criada' + (modo === 'ponta' ? ' na ponta do ' + f.loose.code : '') + ' · a ferramenta continua ativa (Esc volta)', false, true); setFocus({ k: 'n', id: id }, true); };
        const lz = modo === 'ponta' ? Lk(f.loose.lid) : null;
        if (lz && lz[f.loose.side + '_node_id'] == null) return attachEnd(lz, f.loose.side, id, true).then(() => { if (spl) post('/nos', { node_type: 'splitter', name: 'Splitter ' + spl, parent_node_id: id, attrs: JSON.stringify({ razao: spl }), ligar_portas: '1' }, null, done, true); else done(); });
        if (spl) post('/nos', { node_type: 'splitter', name: 'Splitter ' + spl, parent_node_id: id, attrs: JSON.stringify({ razao: spl }), ligar_portas: '1' }, null, done, true); else done();
      });
    }
    if (f.kind === 'cable') {
      const isE = f.mode === 'ethernet'; const ap = (fv('ap') || (f.a != null ? f.a + '|' : '')).split('|'), bp = (fv('bp') || (f.b != null ? f.b + '|' : '')).split('|');
      const body = { link_type: isE ? 'ethernet' : fv('lk'), code: fv('code'), description: fv('description'), lifecycle: fv('lifecycle'), from_node_id: f.a != null ? ap[0] : '', from_port_id: f.a != null ? ap[1] : '', to_node_id: f.b != null ? bp[0] : '', to_port_id: f.b != null ? bp[1] : '' };
      if (f.a == null) { body.from_lat = f.fromXY[0].toFixed(7); body.from_lng = f.fromXY[1].toFixed(7); }
      if (f.b == null) { body.to_lat = f.xy[0].toFixed(7); body.to_lng = f.xy[1].toFixed(7); }
      if (!isE) { body.fiber_count = fv('fo'); body.route_id = fv('route'); const fg = numTxt(fv('folga')); if (f.pts.length || fg !== '') body.path = JSON.stringify({ pontos: f.pts.map(p => [+p[0].toFixed(6), +p[1].toFixed(6)]), reservas: [], folga_pct: fg === '' ? '' : +fg }); }
      return post('/links', body, null, r => { S.form = null; S.draw = null; const w = (r.data.warnings || []).join(' '); toast(r.data.link.code + ' criado' + (body.to_node_id === '' ? ' · ponta solta (pendente)' : '') + (w ? ' · ' + w : ''), false, true); setFocus({ k: 'l', id: r.data.link.id }, true); });
    }
    if (f.kind === 'radio') return post('/links', { link_type: 'wireless', from_node_id: fv('ra'), to_node_id: fv('rb'), lifecycle: fv('lifecycle') }, null, r => { S.form = null; S.draw = null; toast(r.data.link.code + ': enlace criado', false, true); setFocus({ k: 'l', id: r.data.link.id }, true); });
    if (f.kind === 'res') { const m = numTxt(fv('m')); if (f.rid) return post('/reservas/editar', { id: f.rid, meters: m, label: fv('label') }, 'Reserva alterada', () => { S.form = null; }); return post('/reservas', { link_id: f.lid, t: (+f.t).toFixed(10), meters: m, label: fv('label') }, 'Reserva de ' + m + ' m criada', () => { S.form = null; }); }
    if (f.kind === 'eq') { const t = fv('et'); const body = { node_type: t, name: fv('name') || TAG[t], code: fv('code'), parent_node_id: f.site };
      if (t === 'olt') { body.ports_pon = fv('ports_pon'); body.ports_sfp = fv('ports_sfp'); const tx = numTxt(fv('tx')); if (tx !== '') body.attrs = JSON.stringify({ tx_padrao_dbm: tx }); }
      else if (t === 'dio') body.attrs = JSON.stringify({ capacidade: +fv('cap') }); else { body.ports_eth = fv('ports_eth'); body.ports_sfp = fv('ports_sfp'); }
      return post('/nos', body, null, r => { S.form = null; toast(code(r.data.node) + ' adicionado em ' + code(N(f.site)), false, true); load(true); }); }
    if (f.kind === 'spl') { const from = fv('from'); return post('/nos', { node_type: 'splitter', name: 'Splitter ' + fv('razao'), parent_node_id: f.box, attrs: JSON.stringify({ razao: fv('razao') }) }, null, r => {
      const sid = r.data.node.id; const fin = () => { S.form = null; toast(code(r.data.node) + ' adicionado em ' + code(N(f.box)), false, true); load(true); };
      if (!from) return fin(); fetch(API, { credentials: 'same-origin' }).then(x => x.json()).then(j => { const inp = j.data.ports.find(p => p.node_id === sid && p.port_role === 'spl_in'); const src = S.ix.P.get(+from); post('/links', { link_type: 'cordao', from_node_id: src.node_id, from_port_id: src.id, to_node_id: sid, to_port_id: inp.id }, null, fin, true); }); }, true); }
    if (f.kind === 'pend') return post('/pendencias', Object.assign({ kind: fv('kindp'), description: fv('description') }, f.node ? { node_id: f.node } : { link_id: f.link }), 'Pendência registrada · vai para a fila do gestor', () => { S.form = null; });
    if (f.kind === 'med') return post('/medicoes', { node_id: f.node, value_dbm: numTxt(fv('value')), measured_on: fv('date'), port_id: fv('port'), note: fv('note') }, 'Medição lançada', () => { S.form = null; });
    if (f.kind === 'cord') { const mine = S.ix.P.get(+fv('mine')); const o = fv('other').split('|'); if (!mine || o.length < 2) return toast('Escolha as duas portas.', true); const eth = mine.media === 'rj45' || (S.ix.P.get(+o[1]) || {}).media === 'rj45';
      return post('/links', { link_type: eth ? 'ethernet' : 'cordao', from_node_id: f.node, from_port_id: mine.id, to_node_id: o[0], to_port_id: o[1] }, 'Ligação interna criada', () => { S.form = null; }); }
    if (f.kind === 'ports') { const l = Lk(f.link); const body = { id: l.id, revision: l.revision }; ['from', 'to'].forEach(s => { const v = fv(s + 'p'); if (!v) return; const q = v.split('|'); body[s + '_node_id'] = q[0]; body[s + '_port_id'] = q[1] || ''; }); return post('/links/editar', body, 'Portas alteradas', () => { S.form = null; }); }
    if (f.kind === 'pontx') return post('/portas/editar', { id: f.port, tx_dbm: numTxt(fv('tx')) }, 'Tx alterado', () => { S.form = null; });
    if (f.kind === 'area') return post('/areas', { name: fv('name'), parent_area_id: fv('parent'), color: fv('acor'), geometry: JSON.stringify(f.pts.map(p => [+p[0].toFixed(6), +p[1].toFixed(6)])) }, null, r => { S.form = null; toast('Área ' + r.data.area.name + ' criada', false, true); load(true).then(() => setFocus({ k: 'area', id: r.data.area.id }, true)); });
    if (f.kind === 'newarea') { const nid = f.node; return post('/areas', { name: fv('name'), parent_area_id: fv('parent'), color: fv('acor') }, null, r => { const ar = r.data.area; S.form = null; const n = N(nid);
        post('/nos/editar', { id: nid, revision: n.revision, area_id: ar.id }, null, () => { toast('Área ' + ar.name + ' criada e atribuída a ' + code(n), false, true); }, true); }); }
    if (f.kind === 'route') return post('/rotas', { name: fv('name'), color: fv('color'), link_id: f.link }, null, r => { S.form = null; toast('Rota ' + r.data.route.code + ' criada', false, true); load(true); });
  }

  /* ================= escrita ================= */
  function post(path, body, okMsg, after, quiet) {
    if (S.busy && !quiet) return Promise.resolve(null);
    S.busy = true; const fd = new FormData(); Object.keys(body).forEach(k => { if (body[k] !== undefined && body[k] !== null) fd.append(k, body[k]); });
    return fetch(API + path, { method: 'POST', body: fd, credentials: 'same-origin', headers: { Accept: 'application/json', 'X-CSRF-Token': CFG.csrf || '' } })
      .then(r => r.json().catch(() => ({ ok: false, message: 'Resposta inválida do servidor (' + r.status + ').' })).then(j => ({ s: r.status, j: j })))
      .then(({ s, j }) => {
        S.busy = false;
        if (!j.ok) { if (s === 409 && j.can_release && S.confirm) { S.confirm.msg = j.message; renderPanel(); return null; } toast(j.message || ('Erro ' + s), true); if (s === 409) load(true); return null; }
        if (okMsg) toast(okMsg, false, true);
        const p = load(true); if (after) after(j); return p.then(() => { if (S.focus && (S.focus.k === 'n' || S.focus.k === 'l')) loadLog(S.focus.k === 'n' ? 'node' : 'link', S.focus.id); return j; });
      })
      .catch(e => { S.busy = false; toast('Falha de rede: nada foi salvo. ' + (e.message || ''), true); return null; });
  }
  function undo() {
    if (!canEdit()) return; post('/desfazer', {}, null, j => toast(j.data && j.data.message || 'Desfeito.'));
  }
  /** Refazer = desfazer o desfazer mais recente do próprio usuário (servidor confere conflito como no desfazer). */
  function redo() {
    if (!canEdit()) return; post('/refazer', {}, null, j => toast(j.data && j.data.message || 'Refeito.'));
  }
  function askRemove(k, id) { if (!canEdit()) return; S.confirm = { k: k, id: id }; S.form = null; renderPanel(); }
  function doRemove() {
    const c = S.confirm; if (!c) return;
    if (c.k === 'l') { const l = Lk(c.id); return post('/links/excluir', { id: c.id, revision: l.revision }, lcode(l) + ' removido', () => { S.confirm = null; S.focus = null; }); }
    const n = N(c.id); const back = n.parent_node_id != null ? { k: 'n', id: n.parent_node_id } : null;
    post('/nos/excluir', { id: c.id, revision: n.revision, soltar_cabos: c.release ? '1' : '' }, null, j => { S.confirm = null; S.focus = back; toast(code(n) + ' removido' + (j.data.released ? ' · ' + j.data.released + ' cabo(s) com ponta solta' : ''), false, true); });
  }
  function invert(id) { const l = Lk(id); const pts = ((l.path_json || {}).pontos || []).slice().reverse(); const pj = l.path_json || {}; post('/links/editar', { id: l.id, revision: l.revision, from_node_id: l.to_node_id == null ? '' : l.to_node_id, to_node_id: l.from_node_id == null ? '' : l.from_node_id, from_port_id: l.to_port_id || '', to_port_id: l.from_port_id || '', from_lat: l.to_lat == null ? '' : l.to_lat, from_lng: l.to_lng == null ? '' : l.to_lng, to_lat: l.from_lat == null ? '' : l.from_lat, to_lng: l.from_lng == null ? '' : l.from_lng, path: pts.length || pj.folga_pct != null ? JSON.stringify({ pontos: pts, reservas: [], folga_pct: pj.folga_pct != null ? pj.folga_pct : '' }) : '' }, lcode(l) + ': sentido invertido'); }

  /* --- autosave das edições inline --- */
  function inlineSave(el) {
    const box = el.closest('[data-edit]'); const f = el.dataset.f; if (!box || !f) return;
    const kind = box.dataset.edit, id = +box.dataset.id, rev = box.dataset.rev; const val = el.value.trim(); const wrap = el.closest('.fld'); wrap.classList.add('saving');
    const done = () => wrap.classList.remove('saving');
    if (kind === 'node') {
      const n = N(id); const body = { id: id, revision: rev };
      if (f === 'capacity' || f === 'tx_padrao_dbm') { const a = Object.assign({}, n.attrs_json || {}); if (val === '') delete a[f]; else a[f] = f === 'capacity' ? +val : numTxt(val); body.attrs = JSON.stringify(a); }
      else body[f] = val;
      if (f === 'area_id' && val === '__new') { done(); return openForm({ kind: 'newarea', node: id }); }
      if (f === 'code' && val === '') { done(); return; }
      return post('/nos/editar', body, null, null).then(done);
    }
    if (kind === 'link') {
      const l = Lk(id); const body = { id: id, revision: rev };
      if (f === 'route_id' && val === '__new') { done(); return openForm({ kind: 'route', link: id }); }
      if (f === 'tubo_fibras') { const a = Object.assign({}, l.attrs_json || {}); if (val === '12') delete a[f]; else a[f] = +val; body.attrs = JSON.stringify(a); }
      else if (f === 'fibra_a' || f === 'fibra_b') { const a = Object.assign({}, l.attrs_json || {}); if (val === '') delete a[f]; else a[f] = +val; body.attrs = JSON.stringify(a); }
      else if (f === 'folga') { const pj = l.path_json || {}; body.path = JSON.stringify({ pontos: pj.pontos || [], reservas: [], folga_pct: val === '' ? '' : +numTxt(val) }); }
      else if (f === 'length_m') body.length_m = numTxt(val);
      else body[f] = val;
      return post('/links/editar', body, null, null).then(done);
    }
  }
  const panel = $('#panel');
  panel.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.cons !== undefined) { S.cons[el.dataset.cons] = el.value; return applyCons(); }
    if (el.dataset.rf) { const w = el.closest('[data-edit-route]'); return post('/rotas/editar', { id: w.dataset.editRoute, revision: w.dataset.rev, [el.dataset.rf]: el.value.trim() }, 'Rota alterada'); }
    if (el.dataset.af) { const w = el.closest('[data-edit-area]'); return post('/areas/editar', { id: w.dataset.editArea, revision: w.dataset.rev, [el.dataset.af]: el.value.trim() }, 'Área alterada'); }
    if (S.form && el.id === 'et') { S.form.et = el.value; return renderPanel(); }
    if (S.form && el.id === 'bt') { S.form.bt = el.value; return renderPanel(); }
    if (S.form && el.id === 'modo') { const f = S.form; f.modo = el.value; f.ll = el.value === 'ponta' ? f.loose.ll : (el.value === 'sangria' && f.near ? f.near.pt : f.click || f.ll); renderPanel(); return renderMap(); }
    if (el.closest('[data-edit]')) inlineSave(el);
  });
  panel.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { if (S.form) { e.preventDefault(); saveForm(); } else e.target.blur(); } });
  panel.addEventListener('click', e => {
    const go = e.target.closest('[data-go]'); if (go && !go.disabled) { const q = go.dataset.go.split(':'); if (q[0] === 'n') return setFocus({ k: 'n', id: +q[1] }); if (q[0] === 'l') return setFocus({ k: 'l', id: +q[1] }); if (q[0] === 'pon') return setFocus({ k: 'pon', id: +q[1], port: +q[2] }); return; }
    const b = e.target.closest('[data-act]'); if (!b) return; const a = b.dataset.act, id = b.dataset.id ? +b.dataset.id : null;
    const acts = {
      close: () => setFocus(null), 'close-cons': () => { S.cons = null; setFocus(null); }, 'clear-cons': () => { S.cons = {}; applyCons(); },
      diag: () => openDiagram(id), goto: () => goTo(id), center: () => { const p = xyOf(id); if (p) { const w = W(p[0], p[1]); S.V.cx = w[0]; S.V.cy = w[1]; renderMap(); } },
      'form-save': saveForm, 'form-cancel': () => { S.form = null; renderAll(); }, 'form-del': () => post('/reservas/excluir', { id: S.form.rid }, 'Reserva removida', () => { S.form = null; }),
      'rm-yes': doRemove, 'rm-no': () => { S.confirm = null; renderPanel(); }, rm: () => askRemove(b.dataset.k, id), 'rm-node': () => askRemove('n', id),
      undo: undo, med: () => openForm({ kind: 'med', node: id }), pend: () => openForm({ kind: 'pend', node: id }), 'pend-l': () => openForm({ kind: 'pend', link: id }),
      resolve: () => post('/pendencias/resolver', { id: id }, 'Pendência resolvida'), move: () => { S.moveId = id; S.tool = 'sel'; renderAll(); },
      'add-spl': () => openForm({ kind: 'spl', box: id }), 'add-eq': () => openForm({ kind: 'eq', site: id }), 'add-box': () => openForm({ kind: 'box', bt: 'cto', parent: id }),
      'add-tower': () => { const n = N(id); openForm({ kind: 'site', stype: 'tower', parent: id, ll: [+n.lat, +n.lng] }); }, cord: () => openForm({ kind: 'cord', node: id }),
      'pon-tx': () => openForm({ kind: 'pontx', port: id }), ports: () => openForm({ kind: 'ports', link: id }), trace: () => startTrace(id), invert: () => invert(id),
      'res-edit': () => { const r = (S.ix.resOf.get(+b.dataset.link) || []).find(x => x.id === id); openForm({ kind: 'res', lid: +b.dataset.link, rid: id, m: String(r.meters), label: r.label || '' }); },
      'res-rm': () => post('/reservas/excluir', { id: id }, 'Reserva removida'),
      'save-area': () => openForm({ kind: 'area', pts: S.focus.pts }), 'rm-area': () => post('/areas/excluir', { id: id }, 'Área removida', () => { S.focus = null; }),
      'rm-route': () => post('/rotas/excluir', { id: id }, 'Rota removida', () => { S.focus = null; }),
      'assign-area': () => assignArea(id), kml: openKml
    };
    if (acts[a]) acts[a]();
  });
  function assignArea(aid) {
    const A = S.ix.A.get(aid); if (!A || !A.geometry_json || A.geometry_json.length < 3) return toast('A área não tem polígono: atribua pela caixa (campo Área).', true);
    const todo = S.data.nodes.filter(n => n.lat != null && n.parent_node_id == null && (isBox(n) || isSite(n)) && n.area_id !== aid && inPoly([+n.lat, +n.lng], A.geometry_json));
    if (!todo.length) return toast('Nenhuma caixa ou site novo dentro do polígono.');
    let chain = Promise.resolve(); todo.forEach(n => { chain = chain.then(() => post('/nos/editar', { id: n.id, area_id: aid, revision: n.revision }, null, null, true)); });
    chain.then(() => toast(todo.length + ' elemento(s) atribuídos à área ' + A.name, false, true));
  }
  // "Encaixar no cabo" precisa do ponto mais próximo: calcula aqui e manda a sangria com a caixa existente.
  panel.addEventListener('click', e => { const b = e.target.closest('[data-act="attach"]'); if (!b) return; e.stopImmediatePropagation(); const n = N(b.dataset.id); const nc = nearestCable(n); if (!nc) return toast('Nenhum cabo a menos de 150 m.', true); post('/links/dividir', { id: nc.l.id, revision: nc.l.revision, lat: nc.pt[0].toFixed(7), lng: nc.pt[1].toFixed(7), node_id: n.id }, null, r => toast(code(n) + ' encaixada no ' + lcode(nc.l) + ': virou ' + r.data.a.code + ' e ' + r.data.b.code, false, true)); }, true);

  /* ================= topo: desfazer, consulta, busca ================= */
  /** Resumo do histórico em forma de ação ("CTO-020: posição alterado" → "mover CTO-020"); o resto vai como veio. */
  function actTxt(sm) {
    let t = String(sm || 'última alteração').replace(/^refeito: /, ''); let m;
    if ((m = /^(.+?): posição alterad[oa]$/.exec(t))) return 'mover ' + m[1];
    if ((m = /^(.+?) criad[oa]( · .*)?$/.exec(t))) return 'criar ' + m[1];
    if ((m = /^(.+?) removid[oa]\b/.exec(t))) return 'remover ' + m[1];
    return t;
  }
  function renderTop() {
    const u = $('#btn-undo'); u.hidden = !canEdit(); u.disabled = !S.user.undo; $('#undo-n').textContent = S.user.undo ? '(' + S.user.undo + ')' : '';
    const ut = S.user.undo ? 'Desfazer: ' + actTxt(S.user.undo_label) + ' (Ctrl+Z)' : 'Nada para desfazer'; u.title = ut;
    $('#urbox').hidden = !canEdit(); const fu = $('#fl-undo'), fr = $('#fl-redo'); fu.disabled = !S.user.undo; fu.title = ut;
    fr.disabled = !S.user.redo_label; fr.title = S.user.redo_label ? 'Refazer: ' + actTxt(S.user.redo_label) + ' (Ctrl+Y)' : 'Nada para refazer';
    $('#role-badge').hidden = canEdit(); $('#btn-params').hidden = !canEdit(); $('#btn-cons').classList.toggle('on', !!S.cons);
  }
  $('#btn-undo').addEventListener('click', undo);
  $('#fl-undo').addEventListener('click', undo); $('#fl-redo').addEventListener('click', redo);
  $('#urbox').addEventListener('mousedown', e => e.stopPropagation());
  $('#dpin').addEventListener('mousedown', e => e.stopPropagation());
  $('#dpin').addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (!b) return; const d = S.dpin, l = d ? Lk(d.lid) : null; const r = l ? distAt(l, d.ll) : null;
    if (b.dataset.act === 'dist-mode') { S.dmode = b.dataset.m === 'tr' ? 'tr' : 'cb'; return drawDistPin(); }
    if (b.dataset.act === 'dist-copy' && r) { const m = distModel(r, S.dmode); copyText([lcode(r.l) + ' · por ' + (m.mode === 'tr' ? 'traçado' : 'comprimento de cabo'), 'Da origem (' + m.origin + ') até o ponto: ' + kmS(m.toPt), 'Da origem até ' + m.next + ': ' + kmS(m.toNext)].concat(m.warn ? [m.warn] : [], ['', ...distLines(r)]).join('\n') + '\nPonto: ' + r.ll[0].toFixed(6) + ', ' + r.ll[1].toFixed(6)); }
    if (b.dataset.act === 'dist-close') { S.dpin = null; renderMap(); } });
  $('#btn-cons').addEventListener('click', () => { if (S.cons) { S.cons = null; setFocus(null); } else { S.cons = {}; S.form = null; S.confirm = null; applyCons(); } });
  const busca = $('#busca');
  function parseCoord(q) {
    q = q.trim(); let m = /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(q) || /[?&](?:q|query|ll|destination)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/.exec(q) || /^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(q.replace(/,(\d)/g, (s, d, i, str) => str.indexOf('.') < 0 && /\d,\d+\s*[,;]/.test(str) ? '.' + d : s));
    if (m) { const a = +m[1], b = +m[2]; if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return [a, b]; }
    const dms = /(\d+)[°º]\s*(\d+)['’]\s*([\d.,]+)["”]?\s*([NS])[,\s]+(\d+)[°º]\s*(\d+)['’]\s*([\d.,]+)["”]?\s*([WOEL])/i.exec(q);
    if (dms) { const cv = (d, mi, s, h) => (+d + +mi / 60 + parseFloat(s.replace(',', '.')) / 3600) * (/[SWO]/i.test(h) ? -1 : 1); return [cv(dms[1], dms[2], dms[3], dms[4]), cv(dms[5], dms[6], dms[7], dms[8])]; }
    return null;
  }
  function searchItems(q) {
    q = (q || '').trim().toLowerCase(); if (!q) return []; const out = [], has = s => (s || '').toString().toLowerCase().indexOf(q) >= 0;
    const c = parseCoord(q); if (c) out.push({ tag: 'COORD.', label: c[0].toFixed(6) + ', ' + c[1].toFixed(6), sub: 'marcar o ponto no mapa', f: { k: 'pin', ll: c } });
    S.data.nodes.forEach(n => { if (n.node_type === 'splitter') return; if (has(n.code) || has(n.name) || has(n.description)) { const site = isEq(n) || (isBox(n) && n.parent_node_id != null) ? holder(n.id) : null; out.push({ tag: TAG[n.node_type] || n.node_type, label: code(n), sub: (n.name || '') + (n.description ? ' · ' + n.description : '') + (site ? ' · em ' + code(site) : '') + (isBox(n) ? ' · caminho até a OLT' : ' · tudo que alimenta'), f: { k: 'n', id: n.id } }); }
      if (n.node_type === 'olt') portsOf(n.id).filter(p => p.port_role === 'pon').forEach(p => { const lbl = code(n) + ' ' + p.label; if (has(lbl) || (has('pon') && has(n.code))) out.push({ tag: 'PON', label: lbl, sub: 'tudo que esta PON alimenta', f: { k: 'pon', id: n.id, port: p.id } }); }); });
    S.data.links.forEach(l => { if (l.link_type === 'cordao') return; if (has(l.code) || has(l.label) || has(l.description)) out.push({ tag: LKTAG[l.link_type], label: lcode(l), sub: portTxt(l.from_node_id, null).split(' ·')[0] + ' → ' + portTxt(l.to_node_id, null).split(' ·')[0] + (l.description ? ' · ' + l.description : ''), f: { k: 'l', id: l.id } }); });
    S.ix.R.forEach(r => { if (has(r.code) || has(r.name) || has('rota')) out.push({ tag: 'ROTA', label: r.code + ' ' + r.name, sub: 'cabos e caixas da rota', f: { k: 'route', id: r.id } }); });
    S.ix.A.forEach(a => { if (has(a.name) || has(a.code) || has('área') || has('area')) out.push({ tag: 'ÁREA', label: areaName(a.id), sub: 'tudo nesta área', f: { k: 'area', id: a.id } }); });
    return out.slice(0, 14);
  }
  function renderSearch() {
    const el = $('#busca-res'); const s = S.search; if (!s.open || !s.q.trim()) { el.hidden = true; return; }
    s.items = searchItems(s.q); el.hidden = false;
    el.innerHTML = s.items.length ? s.items.map((it, i) => `<button class="sr-item ${i === s.idx ? 'on' : ''}" role="option" data-sr="${i}"><span class="tag">${esc(it.tag)}</span><span style="min-width:0"><b>${esc(it.label)}</b><small>${esc(it.sub)}</small></span></button>`).join('') : '<div class="sub" style="padding:10px">Nada encontrado. Dica: cole uma coordenada ou link do Google Maps.</div>';
  }
  function pick(it) { if (!it) return; closeSearch(); busca.value = it.label; if (it.f.k === 'pin') { S.pin = it.f.ll; const w = W(it.f.ll[0], it.f.ll[1]); S.V.cx = w[0]; S.V.cy = w[1]; if (zoomLevel() < 16) S.V.scale = 256 * Math.pow(2, 17); renderMap(); return; } setFocus(it.f); }
  function closeSearch() { S.search.open = false; renderSearch(); }
  busca.addEventListener('input', () => { S.search.q = busca.value; S.search.open = true; S.search.idx = 0; renderSearch(); });
  busca.addEventListener('focus', () => { S.search.open = true; renderSearch(); });
  busca.addEventListener('blur', () => setTimeout(closeSearch, 150));
  busca.addEventListener('keydown', e => { const s = S.search; if (e.key === 'ArrowDown') { e.preventDefault(); s.idx = Math.min(s.items.length - 1, s.idx + 1); renderSearch(); } else if (e.key === 'ArrowUp') { e.preventDefault(); s.idx = Math.max(0, s.idx - 1); renderSearch(); } else if (e.key === 'Enter') { pick(s.items[s.idx] || s.items[0]); busca.blur(); } else if (e.key === 'Escape') { busca.value = ''; s.q = ''; closeSearch(); busca.blur(); } });
  $('#busca-res').addEventListener('mousedown', e => { const b = e.target.closest('[data-sr]'); if (b) { e.preventDefault(); pick(S.search.items[+b.dataset.sr]); } });

  /* ================= camadas, zoom, chip ================= */
  function renderLayers() {
    const LY = [['sites', 'Sites (POP, torre)', ''], ['caixas', 'Caixas (CTO, CEO)', ''], ['fibra', 'Cabos', 'cor da rota'], ['radio', 'Enlaces de rádio', ''], ['pot', 'Potência prevista', 'sob a caixa'], ['res', 'Reservas técnicas', '']];
    $('#layers').innerHTML = LY.map(x => `<label><input type="checkbox" data-ly="${x[0]}"${S.layers[x[0]] ? ' checked' : ''}><span>${x[1]}</span><small>${x[2]}</small></label>`).join('') + '<hr><div class="sec">FUNDO</div>' + Object.keys(BASEMAPS).map(k => `<label><input type="radio" name="bm" data-bm="${k}"${S.basemap === k ? ' checked' : ''}><span>${BASEMAPS[k].label}</span></label>`).join('') + '<hr><div class="sec" style="font-weight:400;letter-spacing:0">Futuro: clientes no mapa.</div>';
  }
  $('#btn-layers').addEventListener('click', () => { const el = $('#layers'); el.hidden = !el.hidden; if (!el.hidden) renderLayers(); });
  $('#layers').addEventListener('change', e => { const t = e.target; if (t.dataset.ly) S.layers[t.dataset.ly] = t.checked; if (t.dataset.bm) S.basemap = t.dataset.bm; savePrefs(); renderMap(); });
  $('#layers-wrap').addEventListener('mousedown', e => e.stopPropagation());
  $('#zoombox').addEventListener('click', e => { const b = e.target.closest('[data-zoom]'); if (!b) return; if (b.dataset.zoom === 'fit') { if (S.focus) fitFocus(); else fitAll(); renderMap(); return; } setZoomAt(zoomLevel() + (+b.dataset.zoom), S.W / 2, S.H / 2); });
  $('#zoombox').addEventListener('mousedown', e => e.stopPropagation());
  $('#chip').addEventListener('mousedown', e => e.stopPropagation());
  $('#chip').addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (!b) return; if (b.dataset.act === 'only') { S.only = !S.only; renderMap(); drawChip(); } else { S.cons = null; S.pin = null; setFocus(null); fitAll(); renderMap(); } });
  $('#band').addEventListener('mousedown', e => e.stopPropagation());
  $('#band').addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (!b) return; if (b.dataset.act === 'trace-save') saveTrace(); else { S.edit = null; load(true); } });

  /* ================= toast ================= */
  let toastT = null;
  function toast(msg, err, withUndo) {
    const el = $('#toast'); clearTimeout(toastT); el.className = err ? 'err' : ''; el.hidden = false;
    el.innerHTML = `<span>${esc(msg)}</span>${withUndo && canEdit() ? '<button data-act="t-undo">Desfazer</button>' : ''}`;
    toastT = setTimeout(() => { el.hidden = true; }, err ? 7000 : (withUndo ? 6500 : 3200));
  }
  $('#toast').addEventListener('mousedown', e => e.stopPropagation());
  $('#toast').addEventListener('click', e => { if (e.target.closest('[data-act="t-undo"]')) { $('#toast').hidden = true; undo(); } });

  /* ================= KML/KMZ (ação secundária) ================= */
  function openKml() {
    const w = $('#modal-wrap'); w.hidden = false;
    w.innerHTML = `<div class="modal" role="dialog" aria-label="Importar cabos"><h3>Importar cabos de KML/KMZ</h3><div class="sub">Cada linha do arquivo vira um cabo entre as caixas/sites mais próximos das pontas. Primeiro a prévia; nada é gravado sem confirmar.</div>
      <div class="grid2"><div class="fld full"><label for="k-file">Arquivo</label><input id="k-file" type="file" accept=".kml,.kmz"></div><div class="fld"><label for="k-raio">Raio das pontas (m)</label><input id="k-raio" value="25"></div><div class="fld"><label for="k-tipo">Tipo</label><select id="k-tipo"><option value="distribuicao">Distribuição</option><option value="backbone">Backbone</option><option value="drop">Drop</option></select></div></div>
      <div id="k-out"></div><div class="acts"><button class="btn pri" id="k-prev">Prévia</button><button class="btn" id="k-ok" hidden>Importar selecionados</button><button class="btn" id="k-close">Fechar</button></div></div>`;
    let b64 = '';
    const send = conf => { const fd = { kml_b64: b64, raio_m: $('#k-raio').value, tipo: $('#k-tipo').value }; if (conf) { fd.confirmar = '1'; fd.selecionados = Array.from(w.querySelectorAll('[data-k]:checked')).map(x => x.dataset.k).join(','); }
      return post('/importar-cabos', fd, null, j => { if (conf) { w.hidden = true; toast(j.message, false, true); return; } const rows = j.data.linhas; $('#k-out').innerHTML = `<table><tr><th></th><th>Linha</th><th>Origem → destino</th><th>Situação</th></tr>${rows.map(r => `<tr><td>${r.status === 'ok' ? `<input type="checkbox" data-k="${r.indice}" checked>` : ''}</td><td>${esc(r.nome || ('#' + (r.indice + 1)))}</td><td>${esc((r.origem || {}).nome || '?')} → ${esc((r.destino || {}).nome || '?')}</td><td>${esc(r.status)}${r.mensagem ? ' · ' + esc(r.mensagem) : ''}</td></tr>`).join('')}</table>`; $('#k-ok').hidden = !rows.some(r => r.status === 'ok'); }, true); };
    $('#k-prev').onclick = () => { const f = $('#k-file').files[0]; if (!f) return toast('Escolha o arquivo.', true); const r = new FileReader(); r.onload = () => { b64 = String(r.result).split(',')[1] || ''; send(false); }; r.readAsDataURL(f); };
    $('#k-ok').onclick = () => send(true); $('#k-close').onclick = () => { w.hidden = true; };
  }

  /* ================= parâmetros do mapa (gestor) ================= */
  const PARAMS = [['slack_pct', 'Folga padrão dos cabos (%)', 'sobre o traçado; cabo com folga própria não muda', 0, 100],
    ['atten_db_km', 'Atenuação da fibra (dB/km)', '1490 nm', 0.1, 1], ['fusion_db', 'Perda de fusão (dB)', 'por emenda', 0, 1], ['connector_db', 'Perda de conector (dB)', 'por conector', 0, 2],
    ['onu_min_dbm', 'ONU mínima (dBm)', 'abaixo disso fica crítico', -40, -10], ['obs_threshold_db', 'Margem de observação (dB)', 'faixa de atenção acima da mínima', 0, 20]];
  function openParams() {
    if (!canEdit()) return;
    const w = $('#modal-wrap'), P = (S.data && S.data.power) || {}; w.hidden = false;
    const fmt = v => (v == null ? '' : String(+(+v).toFixed(3)).replace('.', ','));
    w.innerHTML = `<div class="modal small" role="dialog" aria-label="Parâmetros do mapa"><h3>Parâmetros do mapa</h3><div class="sub">Valem para a rede toda: potência, distância e alertas. Cada alteração fica registrada na auditoria.</div>
      <div class="grid2">${PARAMS.map(([k, lb, hint, mn, mx]) => `<div class="fld"><label for="pm-${k}">${lb}</label><input id="pm-${k}" data-k="${k}" inputmode="decimal" value="${fmt(P[k])}" autocomplete="off"><span class="hint">${hint} · ${String(mn).replace('.', ',')} a ${String(mx).replace('.', ',')}</span></div>`).join('')}</div>
      <div id="pm-err" class="perr" role="alert" hidden></div><div class="acts"><button class="btn pri" id="pm-ok">Salvar</button><button class="btn" id="pm-close">Fechar</button></div></div>`;
    const bad = []; const err = m => { const e = $('#pm-err'); e.textContent = m; e.hidden = !m; };
    $('#pm-close').onclick = () => { w.hidden = true; };
    $('#pm-ok').onclick = () => {
      const body = {}; bad.length = 0;
      PARAMS.forEach(([k, lb, , mn, mx]) => { const t = $('#pm-' + k).value.trim().replace(',', '.'); const n = +t; if (t === '' || !isFinite(n) || n < mn || n > mx) bad.push(lb + ': entre ' + String(mn).replace('.', ',') + ' e ' + String(mx).replace('.', ',')); else body[k] = t; });
      if (bad.length) return err(bad.join(' · '));
      err('');
      post('/parametros', body, null, j => { w.hidden = true; toast(j.message); });
    };
    $('#pm-slack_pct').focus();
  }
  $('#btn-params').addEventListener('click', openParams);

  /* ================= diagrama ================= */
  function openDiagram(id) {
    const n = N(id); if (!n || !isBox(n)) return;
    if (!window.MapDiagram) return toast('Diagrama indisponível.', true);
    window.MapDiagram.open({ box: n, api: API, csrf: CFG.csrf, data: S.data, power: S.pw, canEdit: canEdit(), user: S.user, onClose: changed => { if (changed) load(true); }, toast: toast });
  }

  /* ================= render geral e início ================= */
  function renderAll() { renderTools(); renderTop(); renderPanel(); renderMap(); }
  window.addEventListener('resize', () => renderMap());
  $('#home-link').href = CFG.home || '/dashboard';
  if (CFG.pin) S.pin = [+CFG.pin.lat, +CFG.pin.lng];
  measure(); renderPanel();
  load(false).then(() => {
    if (CFG.focus && N(CFG.focus)) setFocus({ k: 'n', id: CFG.focus });
    else if (S.pin) { const w = W(S.pin[0], S.pin[1]); S.V.cx = w[0]; S.V.cy = w[1]; S.V.scale = 256 * Math.pow(2, 17); renderMap(); }
  });
  // API mínima para testes de navegador e para o diagrama
  window.MapaApp = { state: S, load: load, setFocus: setFocus, focusSet: focusSet, post: post, undo: undo, redo: redo, scr: scr, unscr: unscr };
})();
