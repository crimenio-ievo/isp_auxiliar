/*
 * Novo /mapa (fase A, A5): potência prevista calculada no navegador sobre o grafo NODE → PORT → LINK.
 * Sem dependência de DOM: também roda em Node (tests/map/power_fase_a.js) com module.exports.
 *
 * Regras (decisão 6 do PLANO §12; parâmetros vêm de GET /api/mapa → data.power, nunca fixos aqui):
 *  - PON: Tx da porta (attrs.tx_dbm) ou o padrão da OLT (attrs.tx_padrao_dbm). Sem Tx → "não determinado".
 *  - DIO: a porta passa o sinal do cordão interno para o cabo externo, perdendo dio_connectors × connector_db.
 *  - Cabo: comprimento (manual ou traçado × (1+folga) + reservas) × atenuação + fusões nas pontas: cada ponta real vale
 *    metade de fusions_per_cable × fusion_db (padrão: 1 fusão por ponta). Rodada 4, item 3: ponta de SANGRIA (attrs_json
 *    sangria_from|sangria_to = caixa, gravado pela sangria; cadastro anterior: a caixa tem ligação 'passante' do cabo)
 *    vale 0 quando a fibra passa direto; a fibra que entra no splitter da caixa de sangria conta a fusão.
 *    Cordão (link_type 'cordao') não soma perda.
 *  - Splitter: entrada (spl_in) → saída (spl_out) com a perda do catálogo; desbalanceado: saída de menor % =
 *    derivação, a outra = passagem. Cascata por porta = cordão de spl_out para spl_in de outro splitter.
 *  - Caixa (CTO/CEO) sem porta na ponta do cabo = passante: o cabo sai com o sinal que chega na caixa.
 *  - O sentido NÃO vem de from/to: a propagação procura, a partir de cada saída, o caminho até uma PON (D10).
 *    Ciclos são cortados; com mais de um caminho, vale o de maior potência (e a trilha mostra esse caminho).
 *  - Faltou dado (PON sem Tx, ponta solta, porta indefinida, splitter sem entrada) → null + motivo.
 */
(function (root) {
  'use strict';

  function haversine(a, b) {
    const r = Math.PI / 180, s1 = Math.sin((b[0] - a[0]) * r / 2), s2 = Math.sin((b[1] - a[1]) * r / 2);
    const h = s1 * s1 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * s2 * s2;
    return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function polyLen(P) { let s = 0; for (let i = 1; i < P.length; i++) s += haversine(P[i - 1], P[i]); return s; }

  function build(data) {
    const P = data.power || {};
    const att = num(P.atten_db_km, 0.35), fus = num(P.fusion_db, 0.1), con = num(P.connector_db, 0.5);
    const fusN = num(P.fusions_per_cable, 2), dioN = num(P.dio_connectors, 2), slackDef = num(P.slack_pct, 0);
    const BAL = P.balanced || {}, UNB = P.unbalanced || {};
    const onuMin = num(P.onu_min_dbm, -27), obsThr = num(P.obs_threshold_db, 3);

    const N = new Map(), PT = new Map(), L = new Map(), FCB = new Map();
    (data.fiber_connections || []).forEach(fc => push(FCB, fc.box_node_id, fc));
    const portsOf = new Map(), linksOfPort = new Map(), linksOfNode = new Map(), kids = new Map(), resOf = new Map();
    (data.nodes || []).forEach(n => { N.set(n.id, n); });
    (data.nodes || []).forEach(n => { if (n.parent_node_id != null) push(kids, n.parent_node_id, n); });
    (data.ports || []).forEach(p => { PT.set(p.id, p); push(portsOf, p.node_id, p); });
    (data.reserves || []).forEach(r => push(resOf, r.link_id, r));
    (data.links || []).forEach(l => {
      L.set(l.id, l);
      [['from', l.from_node_id, l.from_port_id], ['to', l.to_node_id, l.to_port_id]].forEach(([side, nid, pid]) => {
        if (nid != null) push(linksOfNode, nid, { l: l, side: side, port: pid });
        if (pid != null) push(linksOfPort, pid, { l: l, side: side });
      });
    });

    function num(v, d) { const x = parseFloat(v); return isFinite(x) ? x : d; }
    function push(m, k, v) { if (!m.has(k)) m.set(k, []); m.get(k).push(v); }
    const isBox = n => !!n && (n.node_type === 'cto' || n.node_type === 'ceo');
    const isSite = n => !!n && (n.node_type === 'pop' || n.node_type === 'tower');
    const isOptical = l => l.medium === 'fibra';

    function coordOf(nid) { let n = N.get(nid), g = 0; while (n && (n.lat == null || n.lng == null) && n.parent_node_id != null && g++ < 6) n = N.get(n.parent_node_id); return n && n.lat != null ? [+n.lat, +n.lng] : null; }
    function endXY(l, side) { return l[side + '_node_id'] != null ? coordOf(l[side + '_node_id']) : (l[side + '_lat'] != null ? [+l[side + '_lat'], +l[side + '_lng']] : null); }
    function line(l) { const a = endXY(l, 'from'), b = endXY(l, 'to'); if (!a || !b) return null; const pts = ((l.path_json || {}).pontos || []).map(p => [+p[0], +p[1]]); return [a].concat(pts, [b]); }
    /** Comprimento: manual prevalece; senão traçado × (1 + folga) + reservas (fórmula atual, decisão 2). */
    function lengthInfo(l) {
      const ln = line(l); const trace = ln ? polyLen(ln) : 0; const pj = l.path_json || {};
      const slack = pj.folga_pct != null ? +pj.folga_pct : slackDef; const res = (resOf.get(l.id) || []).reduce((a, r) => a + (+r.meters || 0), 0);
      const calc = trace * (1 + slack / 100) + res;
      return { trace: trace, slack: slack, reserves: res, calc: calc, total: l.length_m != null ? +l.length_m : calc, manual: l.length_m != null, hasLine: !!ln };
    }
    function linkLoss(l) {
      if (l.link_type === 'cordao') return 0;
      return lengthInfo(l).total / 1000 * att + fusN * fus;
    }
    const fusEnd = fusN / 2;
    /** Ponta `end` do cabo é ponto de sangria (a fibra pode passar direto pela caixa)? */
    function sangEnd(l, end) {
      const nid = l[end + '_node_id']; if (nid == null) return false; const b = boxOf(nid); if (!b || !isBox(b)) return false;
      const mk = (l.attrs_json || {})['sangria_' + end]; if (mk != null && mk !== '') return +mk === b.id;
      return (FCB.get(b.id) || []).some(fc => fc.splice === 'passante' && (fc.a_link_id === l.id || fc.b_link_id === l.id));
    }
    function boxOf(nid) { let n = N.get(nid), g = 0; while (n && !isBox(n) && !isSite(n) && n.parent_node_id != null && g++ < 6) n = N.get(n.parent_node_id); return n || null; }

    /** Perda do splitter na saída (porta). */
    function splLoss(spl, port) {
      const razao = String(((spl.attrs_json || {}).razao) || '');
      if (/^1x\d+$/.test(razao)) { const v = BAL[razao]; return v == null ? null : +v; }
      const m = /^(\d+)\/(\d+)$/.exec(razao); if (!m) return null;
      const pct = port && port.attrs_json && port.attrs_json.percentual != null ? +port.attrs_json.percentual : (port && port.port_num === 1 ? +m[1] : +m[2]);
      const lo = Math.min(+m[1], +m[2]), hi = Math.max(+m[1], +m[2]); const row = UNB[lo + '/' + hi]; if (!row) return null;
      return pct <= 50 ? +row[0] : +row[1];
    }
    function txOf(olt, port) {
      const a = port.attrs_json || {}; if (a.tx_dbm != null && isFinite(+a.tx_dbm)) return +a.tx_dbm;
      const d = olt.attrs_json || {}; return d.tx_padrao_dbm != null && isFinite(+d.tx_padrao_dbm) ? +d.tx_padrao_dbm : null;
    }

    const busy = new Set(), memo = new Map();
    const better = (a, b) => (!b || b.p == null) ? a : (!a || a.p == null) ? b : (a.p >= b.p ? a : b);

    /** Sinal que chega na ponta `side` do link L (vindo da outra ponta). pass = a fibra segue direto (passante) depois dessa ponta. */
    function arrival(l, side, pass) {
      if (!isOptical(l)) return { p: null, why: 'ligação não óptica' };
      const o = side === 'from' ? 'to' : 'from'; const on = l[o + '_node_id'];
      if (on == null) return { p: null, why: (l.code || 'cabo') + ' com ponta solta' };
      const out = outPower(on, l[o + '_port_id'], l.id);
      if (out.p == null) return { p: null, why: out.why, link: l, out: out };
      if (l.link_type === 'cordao') return { p: out.p, link: l, side: side, out: out, loss: 0, nf: 0, dist: 0 };
      const nf = (out.kind === 'pass' && l[o + '_port_id'] == null && sangEnd(l, o) ? 0 : fusEnd) + (pass && sangEnd(l, side) ? 0 : fusEnd);
      const dist = lengthInfo(l).total / 1000 * att, loss = dist + nf * fus;
      return { p: out.p - loss, link: l, side: side, out: out, loss: loss, nf: nf, dist: dist };
    }
    /** Sinal que SAI do nó pela porta (ou pela caixa, sem porta) para dentro do link `via`. */
    function outPower(nid, pid, via) {
      const key = nid + '|' + (pid == null ? '' : pid) + '|' + via;
      if (memo.has(key)) return memo.get(key);
      if (busy.has(key) || busy.size > 200) return { p: null, why: 'caminho em ciclo' };
      busy.add(key);
      const r = outPowerRaw(nid, pid, via);
      busy.delete(key); memo.set(key, r); return r;
    }
    function outPowerRaw(nid, pid, via) {
      const n = N.get(nid); if (!n) return { p: null, why: 'elemento inexistente' };
      const port = pid != null ? PT.get(pid) : null;
      if (n.node_type === 'olt') {
        if (!port || port.port_role !== 'pon') return { p: null, why: (n.code || n.name) + ': porta não é PON' };
        const tx = txOf(n, port); return tx == null ? { p: null, why: (n.code || n.name) + ' ' + port.label + ' sem Tx (cadastre na PON ou na OLT)' } : { p: tx, kind: 'pon', node: n, port: port };
      }
      if (n.node_type === 'dio') {
        if (!port) return { p: null, why: (n.code || n.name) + ': porta do DIO não definida' };
        let best = null; (linksOfPort.get(port.id) || []).forEach(e => { if (e.l.id !== via) best = better(arrival(e.l, e.side), best); });
        if (!best || best.p == null) return { p: null, why: best ? best.why : (n.code || n.name) + ' ' + port.label + ' sem cordão da PON' };
        return { p: best.p - dioN * con, kind: 'dio', node: n, port: port, input: best, loss: dioN * con };
      }
      if (n.node_type === 'splitter') {
        if (!port || port.port_role !== 'spl_out') return { p: null, why: 'entrada de splitter não alimenta cabo' };
        const inp = splIn(n); const loss = splLoss(n, port);
        if (inp.p == null) return { p: null, why: inp.why };
        if (loss == null) return { p: null, why: (n.code || 'splitter') + ' sem perda no catálogo' };
        return { p: inp.p - loss, kind: 'spl', node: n, port: port, input: inp, loss: loss };
      }
      if (isBox(n)) {
        if (port) return { p: null, why: 'porta de cliente da caixa não alimenta cabo' };
        const inp = boxIn(n.id, via); return inp.p == null ? { p: null, why: inp.why } : { p: inp.p, kind: 'pass', node: n, input: inp };
      }
      if (isSite(n) && port == null) { const l = L.get(via); return { p: null, why: (l ? (l.code || 'cabo') + ' chega no ' : 'cabo chega no ') + (n.code || n.name) + ' sem porta definida (escolha a porta do DIO ou da PON)' }; }
      return { p: null, why: (n.code || n.name) + ' não é fonte óptica' };
    }
    /** Sinal na entrada do splitter. */
    function splIn(s, pass) {
      const a = s.attrs_json || {};
      if (a.conectorizado && a.porta_id != null) return plugIn(s, +a.porta_id);
      const inp = (portsOf.get(s.id) || []).find(p => p.port_role === 'spl_in');
      if (!inp) return { p: null, why: (s.code || 'splitter') + ' sem porta de entrada' };
      let best = null; (linksOfPort.get(inp.id) || []).forEach(e => { best = better(arrival(e.l, e.side, pass), best); });
      return best || { p: null, why: (s.code || 'splitter') + ': entrada sem ligação' };
    }
    /**
     * Rodada 4, item 5: splitter conectorizado plugado na porta de atendimento (lado externo dela). Entrada = sinal que
     * chega na porta pelo lado interno (cordão da saída do splitter da caixa, ou cabo) − 1 conector (adaptador da porta).
     */
    function plugIn(s, portId) {
      const port = PT.get(portId); const who = (s.code || 'splitter') + ' conectorizado';
      if (!port) return { p: null, why: who + ': porta de encaixe inexistente' };
      let best = null; (linksOfPort.get(port.id) || []).forEach(e => { best = better(arrival(e.l, e.side), best); });
      if (!best || best.p == null) return { p: null, why: best && best.why ? best.why : who + ': ' + port.label + ' sem alimentação (ligue uma saída de splitter nela)' };
      return { p: best.p - con, kind: 'adapt', node: s, port: port, input: best, loss: con, link: best.link };
    }
    /** Sinal que chega na caixa (cabo passante ou na entrada de um splitter dela). */
    function boxIn(bid, exclude) {
      let best = null;
      (linksOfNode.get(bid) || []).forEach(e => { if (e.l.id !== exclude && e.port == null && isOptical(e.l) && e.l.link_type !== 'cordao') best = better(arrival(e.l, e.side, true), best); });
      (kids.get(bid) || []).forEach(k => { if (k.node_type === 'splitter') { const r = splIn(k, true); if (r && r.p != null && r.link && r.link.link_type !== 'cordao') best = better(r, best); } });
      return best || { p: null, why: 'caixa sem cabo de chegada com sinal' };
    }

    const splitters = bid => (kids.get(bid) || []).filter(k => k.node_type === 'splitter');
    const feedsSplitter = (port) => (linksOfPort.get(port.id) || []).some(e => { const o = e.side === 'from' ? 'to' : 'from'; const on = N.get(e.l[o + '_node_id']); return on && on.node_type === 'splitter' && e.l.link_type === 'cordao'; });
    /** Previsto da caixa: pior saída "de cliente" (prototipo: portPow). Sem splitter: sinal que chega. */
    function boxPrevisto(bid) {
      const n = N.get(bid); if (!n) return { p: null, why: 'caixa inexistente' };
      const S = splitters(bid); if (!S.length) return boxIn(bid, null);
      let worst = null, reason = null;
      S.forEach(s => {
        const inp = splIn(s); if (inp.p == null) { reason = reason || inp.why; return; }
        const outs = (portsOf.get(s.id) || []).filter(p => p.port_role === 'spl_out');
        const razao = String(((s.attrs_json || {}).razao) || '');
        let cands = [];
        if (/^1x/.test(razao)) { if (!outs.some(feedsSplitter)) cands = outs.slice(0, 1); }
        else { const der = outs.slice().sort((a, b) => ((a.attrs_json || {}).percentual || a.port_num) - ((b.attrs_json || {}).percentual || b.port_num))[0]; if (der && !(linksOfPort.get(der.id) || []).length) cands = [der]; }
        cands.forEach(o => { const loss = splLoss(s, o); if (loss == null) return; const v = { p: inp.p - loss, kind: 'spl', node: s, port: o, input: inp, loss: loss }; if (!worst || v.p < worst.p) worst = v; });
      });
      return worst || { p: null, why: reason || 'sem saída de cliente livre' };
    }
    /** Potência numa porta de saída de splitter (medição do técnico no splitter/porta). */
    function portPower(portId) {
      const port = PT.get(portId); if (!port) return { p: null, why: 'porta inexistente' };
      const n = N.get(port.node_id); if (!n || n.node_type !== 'splitter') return { p: null, why: 'porta não é de splitter' };
      if (port.port_role === 'spl_in') return splIn(n);
      return outPowerRaw(n.id, port.id, -1);
    }
    function nodePower(nid) { const n = N.get(nid); if (!n) return { p: null }; return n.node_type === 'cto' ? boxPrevisto(nid) : (isBox(n) ? boxIn(nid, null) : { p: null }); }

    /** Trilha "Daqui até a OLT": caixa no topo; cabos e caixas anteriores até DIO/PON (o caminho que deu o previsto). */
    function trail(bid) {
      const n = N.get(bid); const top = nodePower(bid);
      const steps = [{ k: 'box', node: n, p: top.p, why: top.why, first: true }];
      let x = top, g = 0;
      while (x && g++ < 80) {
        if (x.kind === 'spl' || x.kind === 'pass' || x.kind === 'adapt') { x = x.input; continue; }
        if (!x.link) { steps.push({ k: 'none', why: x.why || 'origem não definida' }); break; }
        const cable = x.link.link_type !== 'cordao';
        if (cable) steps.push({ k: 'link', link: x.link, p: x.p, loss: x.loss });
        const o = x.out;
        if (!o || o.p == null) { steps.push({ k: 'none', why: (o && o.why) || x.why || 'origem não definida' }); break; }
        if (o.kind === 'pon') { steps.push({ k: 'pon', node: o.node, port: o.port, p: o.p }); break; }
        if (o.kind === 'dio') { steps.push({ k: 'dio', node: o.node, port: o.port, p: o.p }); x = o.input; continue; }
        if (cable) {
          const box = o.kind === 'pass' ? o.node : boxOf(o.node.id);
          const leg = o.kind === 'pass' ? 'passante' : ((o.node.code || 'SP') + ' ' + (o.port ? o.port.label : ''));
          if (box) steps.push({ k: 'box', node: box, p: nodePower(box.id).p, leg: leg });
        }
        x = o;
      }
      return steps;
    }

    /**
     * Rodada 3, item 11: distância da PON até a ponta de ORIGEM do cabo `lid`, pelo mesmo caminho que deu o previsto
     * (o da trilha). Soma traçado e comprimento de cabo (folga + reservas) dos cabos anteriores; cordões não contam.
     * Devolve { trace, cable, pon: {node, port}, hops } ou null (sem sentido determinado / sem PON).
     */
    function upstream(lid) {
      const lp = linkPower(lid); if (!lp || !lp.dir || lp.arrive.p == null) return null;
      let x = lp.arrive.out, tr = 0, cb = 0, hops = 0, g = 0;
      while (x && g++ < 80) {
        if (x.kind === 'pon') return { trace: tr, cable: cb, pon: { node: x.node, port: x.port }, hops: hops };
        if (x.kind !== 'dio' && x.kind !== 'spl' && x.kind !== 'pass') return null;
        let a = x.input; if (a && a.kind === 'adapt') a = a.input; if (!a || !a.link) return null;
        if (a.link.link_type !== 'cordao') { const li = lengthInfo(a.link); tr += li.trace; cb += li.total; hops++; }
        x = a.out;
      }
      return null;
    }

    /**
     * Rodada 3, item 12: balanço de perdas da caixa, pelo MESMO caminho de nodePower (o total bate com o previsto).
     * Devolve { p, tx, src:{node,port}, km, att, dist, splice, spl, steps:[...] } (steps da PON até a caixa) ou { p:null, why }.
     *  dist = Σ comprimento × atenuação; splice = Σ fusões por cabo (fusions_per_cable × fusion_db) + conectores do DIO;
     *  spl = Σ perdas de splitter. tx − dist − splice − spl = p.
     */
    function budget(bid) {
      const top = nodePower(bid); if (top.p == null) return { p: null, why: top.why };
      const steps = []; let x = top, g = 0, dist = 0, m = 0, spc = 0, spl = 0, tx = null, src = null;
      while (x && g++ < 120) {
        if (x.kind === 'spl') { spl += x.loss; steps.push({ k: 'spl', node: x.node, port: x.port, loss: x.loss, p: x.p }); x = x.input; continue; }
        if (x.kind === 'pass') { x = x.input; continue; }
        if (x.kind === 'adapt') { spc += x.loss; steps.push({ k: 'adapt', node: x.node, port: x.port, loss: x.loss, n: 1, each: con, p: x.p }); x = x.input; continue; }
        if (x.kind === 'dio') { spc += x.loss; steps.push({ k: 'dio', node: x.node, port: x.port, loss: x.loss, n: dioN, each: con, p: x.p }); x = x.input; continue; }
        if (x.kind === 'pon') { tx = x.p; src = { node: x.node, port: x.port }; break; }
        if (x.link) {
          if (x.link.link_type !== 'cordao') { const li = lengthInfo(x.link); const d = x.dist != null ? x.dist : li.total / 1000 * att, nf = x.nf != null ? x.nf : fusN, f = nf * fus; dist += d; m += li.total; spc += f; steps.push({ k: 'link', link: x.link, m: li.total, dist: d, splice: f, n: nf, each: fus, p: x.p }); }
          x = x.out; continue;
        }
        return { p: null, why: x.why || 'origem não definida' };
      }
      if (tx == null) return { p: null, why: 'origem não definida' };
      return { p: top.p, tx: tx, src: src, km: m / 1000, att: att, dist: dist, splice: spc, spl: spl, steps: steps.reverse(), total: tx - dist - spc - spl };
    }
    /** Só o trecho do cabo: distância × atenuação + fusões (a mesma linkLoss). */
    function budgetLink(lid) { const l = L.get(lid); if (!l || !isOptical(l) || l.link_type === 'cordao') return null; const li = lengthInfo(l); const lp = linkPower(lid); const a = lp && lp.dir && lp.arrive.nf != null ? lp.arrive : null; const nf = a ? a.nf : fusN, dist = li.total / 1000 * att;
      return { m: li.total, att: att, dist: dist, splice: nf * fus, n: nf, each: fus, loss: dist + nf * fus }; }

    /** Cabo: sinal que chega em cada ponta (sentido = de onde vier o sinal). */
    function linkPower(lid) {
      const l = L.get(lid); if (!l) return null;
      const atTo = l.to_node_id != null ? arrival(l, 'to', l.to_port_id == null) : { p: null }, atFrom = l.from_node_id != null ? arrival(l, 'from', l.from_port_id == null) : { p: null };
      // sinal só "chega" numa ponta se não for o próprio cabo alimentando de volta: escolhe a ponta com sinal maior vindo do outro lado
      const dir = atTo.p != null && (atFrom.p == null || atTo.p >= atFrom.p) ? 'to' : (atFrom.p != null ? 'from' : null);
      const arrive = dir === 'to' ? atTo : (dir === 'from' ? atFrom : { p: null, why: atTo.why || atFrom.why });
      return { dir: dir, arrive: arrive, leave: dir ? (dir === 'to' ? atTo.out : atFrom.out) : null, length: lengthInfo(l), loss: isOptical(l) ? (arrive.loss != null ? arrive.loss : linkLoss(l)) : null };
    }

    /**
     * Rodada 3, item 4: fibras do cabo que levam sinal, olhando a ponta de ORIGEM (sentido calculado por linkPower).
     *  - Ponta num DIO/OLT: attrs_json.fibra_a / fibra_b do cabo (editável no painel); senão a fibra a fibra gravada no
     *    site para aquela porta; senão o padrão "porta n do DIO = fibra n do cabo" (PON direto: F1).
     *  - Ponta numa caixa (ou splitter dela) com fibra a fibra: a fibra acende se do outro lado da emenda houver uma
     *    fibra acesa de um cabo que CHEGA na caixa ou uma saída de splitter com sinal.
     *  - Caixa sem fibra a fibra para este cabo (cadastro antigo): saída de splitter → F1 (suposição); passante → as
     *    mesmas fibras acesas do cabo que alimenta a caixa (número com número).
     * Devolve { set: Set<número>, how: 'dio'|'padrao'|'emenda'|'suposto'|'passante' } ou null (sem sinal no cabo).
     */
    const litMemo = new Map(), litBusy = new Set();
    function litFibers(lid) {
      if (litMemo.has(lid)) return litMemo.get(lid); if (litBusy.has(lid) || litBusy.size > 200) return null;
      litBusy.add(lid); const r = litRaw(lid); litBusy.delete(lid); litMemo.set(lid, r); return r;
    }
    function litRaw(lid) {
      const l = L.get(lid); if (!l || !isOptical(l)) return null; const lp = linkPower(lid); if (!lp || !lp.dir) return null;
      const src = lp.dir === 'to' ? 'from' : 'to'; const nid = l[src + '_node_id']; const n = N.get(nid); if (!n) return null;
      const cnt = Math.max(1, Math.min(+l.fiber_count || 1, 144)); const ok = f => Number.isInteger(f) && f >= 1 && f <= cnt;
      const pid = l[src + '_port_id']; const port = pid != null ? PT.get(pid) : null; const box = boxOf(nid);
      const fcs = box ? (FCB.get(box.id) || []).filter(x => x.a_link_id === lid || x.b_link_id === lid) : [];
      if (n.node_type === 'dio' || n.node_type === 'olt') {
        const at = +((l.attrs_json || {})[src === 'from' ? 'fibra_a' : 'fibra_b']); if (ok(at)) return { set: new Set([at]), how: 'escolhida' };
        const fc = port ? fcs.find(x => (x.a_link_id === lid && x.b_port_id === port.id) || (x.b_link_id === lid && x.a_port_id === port.id)) : null;
        if (fc) { const f = fc.a_link_id === lid ? fc.a_fiber : fc.b_fiber; if (ok(f)) return { set: new Set([f]), how: 'dio' }; }
        const def = n.node_type === 'dio' && port && ok(+port.port_num) ? +port.port_num : 1; return { set: new Set([def]), how: 'padrao' };
      }
      if (fcs.length) {
        const set = new Set(); const inBox = id => { const b = id != null ? boxOf(id) : null; return !!b && !!box && b.id === box.id; };
        fcs.forEach(x => { const mineA = x.a_link_id === lid; const f = mineA ? x.a_fiber : x.b_fiber; const oL = mineA ? x.b_link_id : x.a_link_id, oF = mineA ? x.b_fiber : x.a_fiber, oP = mineA ? x.b_port_id : x.a_port_id;
          if (oL != null) { const om = L.get(oL); const olp = om ? linkPower(oL) : null; if (!om || !olp || !olp.dir || !inBox(om[olp.dir + '_node_id'])) return; const ol = litFibers(oL); if (ol && ol.set.has(oF)) set.add(f); return; }
          const op = oP != null ? PT.get(oP) : null; if (op && op.port_role === 'spl_out') { const sp = N.get(op.node_id); if (sp && outPowerRaw(sp.id, op.id, -1).p != null) set.add(f); } });
        return { set: set, how: 'emenda' };
      }
      if (port && port.port_role === 'spl_out') return { set: new Set([1]), how: 'suposto' };
      const out = lp.leave; const inp = out && out.input && out.input.link ? out.input.link : null; const il = inp ? litFibers(inp.id) : null;
      return { set: new Set(il ? Array.from(il.set).filter(ok) : []), how: 'passante' };
    }

    /** PON que alimenta a caixa (para a consulta "OLT/PON"). */
    function sourceOf(bid) { const t = trail(bid); const s = t.find(x => x.k === 'pon'); return s ? { olt: s.node.id, port: s.port.id } : null; }

    /** Observação (ESPEC): medida (técnico) ou média dos clientes ≤ previsto − limiar. Se a caixa anterior está normal, o cabo que chega fica em observação. */
    function observations(lastMeasure, clientAvg) {
      const boxes = {}, links = {};
      N.forEach(n => {
        if (n.node_type !== 'cto') return;
        const m = lastMeasure(n.id); const avg = clientAvg ? clientAvg(n.id) : null;
        const prev = m && m.port_id ? portPower(m.port_id).p : nodePower(n.id).p;
        const real = avg != null ? avg : (m ? +m.value_dbm : null);
        if (prev != null && real != null && real - prev <= -obsThr) boxes[n.id] = { real: real, prev: prev, diff: real - prev, src: avg != null ? 'clientes' : 'tecnico' };
      });
      Object.keys(boxes).forEach(id => {
        const t = trail(+id); const lk = t.find(s => s.k === 'link'); if (!lk) return;
        const up = t.slice(t.indexOf(lk) + 1).find(s => s.k === 'box');
        if (!up || !boxes[up.node.id]) links[lk.link.id] = +id;
      });
      return { boxes: boxes, links: links };
    }

    function status(p) { if (p == null) return 'none'; const m = p - onuMin; return m >= 3 ? 'ok' : (m >= 0 ? 'baixa' : 'abaixo'); }

    return { nodePower: nodePower, boxIn: (b) => boxIn(b, null), splIn: (sid) => splIn(N.get(sid)), portPower: portPower, trail: trail, linkPower: linkPower, lengthInfo: lengthInfo, line: line, linkLoss: linkLoss,
      sourceOf: sourceOf, observations: observations, litFibers: litFibers, upstream: upstream, budget: budget, budgetLink: budgetLink, status: status, onuMin: onuMin, obsThr: obsThr, splLoss: splLoss, sangEnd: sangEnd, coordOf: coordOf, endXY: endXY, polyLen: polyLen, haversine: haversine };
  }

  const api = { build: build, haversine: haversine, polyLen: polyLen };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MapPower = api;
})(typeof window !== 'undefined' ? window : this);
