// A5: a potência prevista do /mapa novo (modules/isp_map/mapa/power.js) sobre a rede de demonstração (seed) tem de
// bater com a do protótipo (docs/mapa_fase_a/prototipo/MapaV3.dc.html, função fresh()) em ±1 dB por caixa.
// O protótipo é executado como está (as funções dele), só com um DCLogic mínimo. Somente leitura.
// Uso: node tests/map/power_fase_a.js   (com DB_* apontando para um banco onde scripts/seed_mapa_demo.php rodou)
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const root = path.resolve(__dirname, '../..');
let fail = 0; const ck = (l, c, x = '') => { if (!c) fail++; console.log((c ? '[OK]  ' : '[FALHA] ') + l + ' ' + x); };

// --- protótipo ---
const html = fs.readFileSync(path.join(root, 'docs/mapa_fase_a/prototipo/MapaV3.dc.html'), 'utf8');
const src = html.slice(html.indexOf('class Component extends DCLogic'), html.lastIndexOf('</script>'));
const Comp = new Function('DCLogic', src + '\nreturn Component;')(class { constructor(p) { this.props = p; } setState() {} });
const proto = new Comp({}); const st = proto.state;
const pr = {};
st.nodes.filter(n => n.type === 'cto' || n.type === 'ceo').forEach(n => { pr[n.code] = { box: proto.boxPow(n, st), prev: proto.prevAt(n, st), real: proto.real(n.id, st) }; });
const pob = proto.obsMap(st);

// --- implementação ---
const data = JSON.parse(execFileSync('php', [path.join(root, 'tests/map/dump_api.php')], { cwd: root, encoding: 'utf8' })).data;
const MP = require(path.join(root, 'modules/isp_map/mapa/power.js'));
const pw = MP.build(data); const byCode = {}; data.nodes.forEach(n => { if (n.node_type === 'cto') byCode[n.code] = n; });
const meas = {}; (data.measurements || []).forEach(m => { if (!meas[m.node_id]) meas[m.node_id] = m; });
const ob = pw.observations(id => meas[id] || null, () => null);
const f = v => v == null ? 'null' : v.toFixed(2);
Object.keys(pr).sort().forEach(code => {
  const n = byCode[code]; const mine = n ? pw.nodePower(n.id).p : undefined; const want = pr[code].box;
  ck(`${code} previsto ${f(mine)} × protótipo ${f(want)}`, (want == null && mine == null) || (want != null && mine != null && Math.abs(mine - want) <= 1), mine == null ? '(' + pw.nodePower(n.id).why + ')' : '');
});
// medição no SP-1 da CTO-015 (protótipo: medSp)
const m15 = meas[byCode['CTO-015'].id]; const p15 = pw.portPower(m15.port_id).p;
ck(`CTO-015 previsto no SP-1 ${f(p15)} × protótipo ${f(pr['CTO-015'].prev)}`, Math.abs(p15 - pr['CTO-015'].prev) <= 1);
const mineObs = Object.keys(ob.boxes).map(id => data.nodes.find(n => n.id === +id).code).sort();
const protoObs = Object.keys(pob.boxes).map(id => st.nodes.find(n => n.id === id).code).sort();
ck('caixas em observação iguais ao protótipo', JSON.stringify(mineObs) === JSON.stringify(protoObs), mineObs.join(',') + ' × ' + protoObs.join(','));
const mineL = Object.keys(ob.links).map(id => data.links.find(l => l.id === +id).code).sort();
const protoL = Object.keys(pob.links).sort();
ck('cabos suspeitos iguais ao protótipo', JSON.stringify(mineL) === JSON.stringify(protoL), mineL.join(',') + ' × ' + protoL.join(','));
// observação pela média dos clientes (telemetria): CTO-011 com −25 (previsto −19,05) → caixa em observação e o
// cabo que chega (CB-012) suspeito, porque a CTO-010 está normal; o mesmo vale no protótipo com clientes simulados
const id11 = byCode['CTO-011'].id; const ob2 = pw.observations(id => meas[id] || null, id => id === id11 ? -25 : null);
st.clients = [{ id: 'c1', cto: 'CTO-011', on: true, rx: -25, name: 'x', login: 'x', porta: 1 }]; st.nodes.find(n => n.id === 'CTO-011').med = null;
const pob2 = proto.obsMap(st);
ck('média dos clientes ≤ previsto − 3 dB: CTO-011 em observação (como no protótipo)', !!ob2.boxes[id11] && !!pob2.boxes['CTO-011'], JSON.stringify(ob2.boxes[id11]));
ck('cabo de chegada CB-012 suspeito (como no protótipo)', Object.keys(ob2.links).map(k => data.links.find(l => l.id === +k).code).join() === 'CB-012' && Object.keys(pob2.links).join() === 'CB-012');
// trilha da CTO-014 termina na PON 2 passando pelo DIO
const t = pw.trail(byCode['CTO-014'].id).map(s => s.k === 'link' ? s.link.code : (s.node ? s.node.code + (s.port ? ':' + s.port.label : '') : s.k));
ck('trilha CTO-014 → … → DIO-01 → OLT-01 PON 2', t[0] === 'CTO-014' && t.includes('CB-001') && t.includes('DIO-01:DIO 6') && t[t.length - 1] === 'OLT-01:PON 2', t.join(' › '));
// fibra ativa do CB-001 = F6
const fc = (data.fiber_connections || []).filter(x => x.a_link_id === data.links.find(l => l.code === 'CB-001').id).map(x => x.a_fiber);
ck('CB-001 fibra ativa F6', fc.length && fc.every(x => x === 6), fc.join(','));
console.log(fail ? 'HOUVE FALHAS' : 'TUDO OK'); process.exit(fail ? 1 : 0);
