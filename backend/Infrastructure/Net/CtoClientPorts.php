<?php

declare(strict_types=1);

namespace App\Infrastructure\Net;

use PDO;

/**
 * Rodada 4, item 5: quais pontos de uma CTO recebem cliente.
 *
 * Porta 'fo' da CTO tem lado interno (alimentação: cordão de uma saída de splitter DA PRÓPRIA CAIXA, ligado pelo
 * diagrama) e lado externo (drop do cliente OU um splitter conectorizado plugado nela). O cordão interno não ocupa a
 * porta para cliente; qualquer outra ligação do mapa ocupa (cabo, PON, cordão para fora).
 *
 * Splitter conectorizado plugado = nó 'splitter' filho da CTO com attrs_json {conectorizado: true, porta_id: <porta fo>}
 * (sem ligação no mapa: o encaixe é o próprio attrs). A porta com plug fica ocupada; as saídas (spl_out) dele viram
 * pontos de cliente "P16·S1" e aceitam vínculo como uma porta. Sem migration: client_network_bindings.cto_port_id já
 * aponta para map_ports (qualquer porta); a regra de "porta de cliente" é daqui.
 */
final class CtoClientPorts
{
    /** Condição SQL (alias p = map_ports): ligação do mapa que ocupa a porta para cliente (o cordão interno não conta). */
    public const BLOCKING_LINK = "EXISTS (SELECT 1 FROM map_links l WHERE l.provider_id = p.provider_id AND (l.from_port_id = p.id OR l.to_port_id = p.id)
        AND NOT (l.link_type = 'cordao' AND EXISTS (SELECT 1 FROM map_nodes sx WHERE sx.provider_id = p.provider_id
            AND sx.id = IF(l.from_port_id = p.id, l.to_node_id, l.from_node_id) AND sx.node_type = 'splitter' AND sx.parent_node_id = p.node_id)))";

    /** Condição SQL (alias p): há splitter conectorizado plugado na porta. */
    public const PLUGGED = "EXISTS (SELECT 1 FROM map_nodes sp WHERE sp.provider_id = p.provider_id AND sp.parent_node_id = p.node_id
        AND sp.node_type = 'splitter' AND CAST(JSON_UNQUOTE(JSON_EXTRACT(sp.attrs_json, '$.porta_id')) AS UNSIGNED) = p.id)";

    public function __construct(private PDO $pdo)
    {
    }

    /** Rótulo do ponto de cliente de um splitter plugado: "P16·S1". */
    public static function label(int $portNum, int $outNum): string
    {
        return 'P' . $portNum . '·S' . $outNum;
    }

    /**
     * Saídas de splitters conectorizados plugados nas CTOs dadas.
     *
     * @param list<int> $ctoIds
     * @return list<array{id:int,cto_id:int,porta_id:int,porta_num:int,num:int,rotulo:string,status:string,splitter_id:int,splitter_code:?string,razao:string,em_ligacao:bool}>
     */
    public function pluggedOutputs(int $providerId, array $ctoIds): array
    {
        if ($ctoIds === []) {
            return [];
        }
        $marks = implode(',', array_fill(0, count($ctoIds), '?'));
        $st = $this->pdo->prepare(
            "SELECT o.id, o.port_num, o.status, s.id AS sid, s.code, s.parent_node_id AS cto, s.attrs_json, fp.id AS fpid, fp.port_num AS fpnum,
                    EXISTS (SELECT 1 FROM map_links l WHERE l.provider_id = o.provider_id AND (l.from_port_id = o.id OR l.to_port_id = o.id)) AS em_ligacao
               FROM map_nodes s
               JOIN map_ports fp ON fp.provider_id = s.provider_id AND fp.node_id = s.parent_node_id AND fp.port_role = 'fo'
                    AND fp.id = CAST(JSON_UNQUOTE(JSON_EXTRACT(s.attrs_json, '$.porta_id')) AS UNSIGNED)
               JOIN map_ports o ON o.provider_id = s.provider_id AND o.node_id = s.id AND o.port_role = 'spl_out'
              WHERE s.provider_id = ? AND s.node_type = 'splitter' AND s.parent_node_id IN ({$marks})
              ORDER BY s.parent_node_id, fp.port_num, o.port_num"
        );
        $st->execute(array_merge([$providerId], $ctoIds));
        $out = [];
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $attrs = json_decode((string) $r['attrs_json'], true);
            $out[] = [
                'id' => (int) $r['id'], 'cto_id' => (int) $r['cto'], 'porta_id' => (int) $r['fpid'], 'porta_num' => (int) $r['fpnum'],
                'num' => (int) $r['port_num'], 'rotulo' => self::label((int) $r['fpnum'], (int) $r['port_num']), 'status' => (string) $r['status'],
                'splitter_id' => (int) $r['sid'], 'splitter_code' => $r['code'] !== null ? (string) $r['code'] : null,
                'razao' => is_array($attrs) ? (string) ($attrs['razao'] ?? '') : '', 'em_ligacao' => (int) $r['em_ligacao'] === 1,
            ];
        }

        return $out;
    }

    /**
     * Ponto de cliente da CTO: devolve null se a porta pode receber cliente, senão o motivo (texto para o técnico).
     * Vale para porta 'fo' da CTO e para saída de splitter conectorizado plugado nela.
     *
     * @param array<string,mixed> $cto
     * @param array<string,mixed>|null $port
     */
    public function refusal(int $providerId, array $cto, ?array $port): ?string
    {
        if ($port === null) {
            return 'A porta não pertence a esta CTO.';
        }
        $label = (string) $port['label'];
        if ($port['port_role'] === 'fo' && (int) $port['node_id'] === (int) $cto['id']) {
            $st = $this->pdo->prepare('SELECT ' . self::PLUGGED . ' AS plug, ' . self::BLOCKING_LINK . ' AS blk FROM map_ports p WHERE p.provider_id = ? AND p.id = ?');
            $st->execute([$providerId, (int) $port['id']]);
            $r = $st->fetch(PDO::FETCH_ASSOC) ?: ['plug' => 0, 'blk' => 0];
            if ((int) $r['plug'] === 1) {
                return $label . ' tem um splitter conectorizado plugado: vincule o cliente numa saída dele (P' . (int) $port['port_num'] . '·S1, …).';
            }
            if ((int) $r['blk'] === 1) {
                return $label . ' está em uma ligação do mapa (alimentação/derivação) e não pode receber cliente.';
            }

            return null;
        }
        if ($port['port_role'] === 'spl_out') {
            foreach ($this->pluggedOutputs($providerId, [(int) $cto['id']]) as $o) {
                if ($o['id'] === (int) $port['id']) {
                    return $o['em_ligacao'] ? $o['rotulo'] . ' está em uma ligação do mapa e não pode receber cliente.' : null;
                }
            }
        }

        return 'A porta não pertence a esta CTO.';
    }

    /** Rótulo para o técnico (porta 'fo' → label; saída plugada → "P16·S1"). */
    public function displayLabel(int $providerId, array $cto, array $port): string
    {
        if ($port['port_role'] === 'spl_out') {
            foreach ($this->pluggedOutputs($providerId, [(int) $cto['id']]) as $o) {
                if ($o['id'] === (int) $port['id']) {
                    return $o['rotulo'];
                }
            }
        }

        return (string) $port['label'];
    }
}
