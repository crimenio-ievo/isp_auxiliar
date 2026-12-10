<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Core\AccessControl;
use App\Core\Csrf;
use App\Core\Request;
use App\Core\Response;
use App\Infrastructure\Local\LocalRepository;
use App\Infrastructure\Map\MapChangeGroup;
use App\Infrastructure\Map\MapCodes;
use App\Infrastructure\Map\MapHistory;
use App\Infrastructure\Map\MapRepository;

/**
 * Fase A do /mapa: rotas, áreas, reservas com posição relativa, registro/desfazer, medição do técnico e
 * pendência de campo. Topologia (rotas, áreas, reservas, desfazer) exige gestor + CSRF "map". Medição e pendência
 * aceitam também técnico (só acrescentam; decisão 7 do PLANO §12).
 */
final class MapOpsController
{
    private const COLOR_RE = '/^#[0-9a-fA-F]{6}$/';

    public function __construct(
        private LocalRepository $localRepository,
        private MapRepository $mapRepository,
        private MapHistory $history,
        private MapCodes $codes,
    ) {
    }

    /* ---------------- rotas ---------------- */

    public function createRoute(Request $request): Response
    {
        $g = $this->guard($request, true);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        $name = trim((string) $request->input('name', ''));
        $color = trim((string) $request->input('color', '#2563eb'));
        if ($name === '' || mb_strlen($name) > 120) {
            return $this->fail('Nome da rota é obrigatório (até 120 caracteres).', 422);
        }
        if (preg_match(self::COLOR_RE, $color) !== 1) {
            return $this->fail('Cor inválida (#rrggbb).', 422);
        }
        $linkId = $request->input('link_id') !== null && $request->input('link_id') !== '' ? (int) $request->input('link_id') : null;

        return $this->tx(function () use ($providerId, $name, $color, $linkId, $request): array {
            $code = $this->codes->next($providerId, 'route');
            $grp = $this->begin($providerId, 'route.create', $code . ' ' . $name . ' criada');
            $this->pdo()->prepare('INSERT INTO map_routes (provider_id, code, name, color, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NOW(), NOW())')
                ->execute([$providerId, $code, $name, $color, trim((string) $request->input('description', '')) ?: null]);
            $id = (int) $this->pdo()->lastInsertId();
            $grp->created('route', $id);
            if ($linkId !== null) {
                // "+ Nova rota" no painel do cabo: cria e já atribui, numa entrada só do histórico.
                $link = $this->mapRepository->findLink($providerId, $linkId);
                if ($link === null) {
                    throw new \DomainException('Cabo não encontrado.');
                }
                $grp->touch('link', $linkId);
                $this->mapRepository->updateLink($providerId, $linkId, null, ['route_id' => $id]);
            }
            $grp->commit();

            return ['route' => $this->history->snapshot($providerId, 'route', $id)];
        });
    }

    public function updateRoute(Request $request): Response
    {
        $g = $this->guard($request, true);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        $id = (int) $request->input('id');
        $route = $this->history->snapshot($providerId, 'route', $id);
        if ($route === null) {
            return $this->fail('Rota não encontrada.', 404);
        }
        if (($c = $this->revision($request, $route)) !== null) {
            return $c;
        }
        $sets = [];
        foreach (['name' => 120, 'color' => 9, 'description' => 2000] as $f => $max) {
            if ($request->input($f) === null) {
                continue;
            }
            $v = trim((string) $request->input($f));
            if (($f === 'name' && ($v === '' || mb_strlen($v) > $max)) || ($f === 'color' && preg_match(self::COLOR_RE, $v) !== 1) || mb_strlen($v) > $max) {
                return $this->fail($f === 'color' ? 'Cor inválida (#rrggbb).' : 'Campo ' . $f . ' inválido.', 422);
            }
            $sets[$f] = $v === '' ? null : $v;
        }
        if ($sets === []) {
            return $this->fail('Nada para alterar.', 422);
        }

        return $this->tx(function () use ($providerId, $id, $route, $sets): array {
            $grp = $this->begin($providerId, 'route.update' . (count($sets) === 1 ? ':' . array_key_first($sets) : ''), $route['code'] . ': ' . implode(', ', array_map(static fn ($k) => ['name' => 'nome', 'color' => 'cor', 'description' => 'descrição'][$k], array_keys($sets))) . ' alterado');
            $grp->touch('route', $id);
            $cols = implode(', ', array_map(static fn ($k) => "{$k} = ?", array_keys($sets)));
            $this->pdo()->prepare("UPDATE map_routes SET {$cols}, revision = revision + 1, updated_at = NOW() WHERE id = ? AND provider_id = ?")
                ->execute([...array_values($sets), $id, $providerId]);
            $grp->commit();

            return ['route' => $this->history->snapshot($providerId, 'route', $id)];
        });
    }

    public function deleteRoute(Request $request): Response
    {
        $g = $this->guard($request, true);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        $id = (int) $request->input('id');
        $route = $this->history->snapshot($providerId, 'route', $id);
        if ($route === null) {
            return $this->fail('Rota não encontrada.', 404);
        }

        return $this->tx(function () use ($providerId, $id, $route): array {
            $grp = $this->begin($providerId, 'route.delete', $route['code'] . ' removida');
            // Cabos ficam sem rota (registrado para o desfazer devolver a rota a cada um).
            $links = $this->mapRepository->idsWhere('map_links', $providerId, 'route_id = ?', [$id]);
            foreach ($links as $lid) {
                $grp->touch('link', $lid);
                $this->mapRepository->updateLink($providerId, $lid, null, ['route_id' => null]);
            }
            $grp->touch('route', $id);
            $this->pdo()->prepare('DELETE FROM map_routes WHERE id = ? AND provider_id = ?')->execute([$id, $providerId]);
            $grp->commit();

            return ['id' => $id, 'links' => count($links)];
        });
    }

    /* ---------------- áreas ---------------- */

    public function createArea(Request $request): Response
    {
        $g = $this->guard($request, true);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        $name = trim((string) $request->input('name', ''));
        if ($name === '' || mb_strlen($name) > 120) {
            return $this->fail('Nome da área é obrigatório (até 120 caracteres).', 422);
        }
        $parent = $this->optId($request->input('parent_area_id'));
        if ($parent !== null && $this->history->snapshot($providerId, 'area', $parent) === null) {
            return $this->fail('Área-mãe não encontrada.', 422);
        }
        $geo = $this->geometry($request->input('geometry'));
        if ($geo === false) {
            return $this->fail('Polígono inválido (lista de [lat, lng], de 3 a 500 pontos).', 422);
        }
        $color = $this->areaColor($request->input('color'));
        if ($color === false) {
            return $this->fail('Cor inválida (use #rrggbb).', 422);
        }
        $geo = self::areaGeo($geo, $color);

        return $this->tx(function () use ($providerId, $name, $parent, $geo): array {
            $code = $this->codes->next($providerId, 'area');
            $grp = $this->begin($providerId, 'area.create', 'área ' . $name . ' criada');
            $this->pdo()->prepare('INSERT INTO map_areas (provider_id, parent_area_id, code, name, geometry_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NOW(), NOW())')
                ->execute([$providerId, $parent, $code, $name, $geo]);
            $id = (int) $this->pdo()->lastInsertId();
            $grp->created('area', $id);
            $grp->commit();

            return ['area' => $this->history->snapshot($providerId, 'area', $id)];
        });
    }

    public function updateArea(Request $request): Response
    {
        $g = $this->guard($request, true);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        $id = (int) $request->input('id');
        $area = $this->history->snapshot($providerId, 'area', $id);
        if ($area === null) {
            return $this->fail('Área não encontrada.', 404);
        }
        if (($c = $this->revision($request, $area)) !== null) {
            return $c;
        }
        $sets = [];
        if ($request->input('name') !== null) {
            $name = trim((string) $request->input('name'));
            if ($name === '' || mb_strlen($name) > 120) {
                return $this->fail('Nome da área é obrigatório (até 120 caracteres).', 422);
            }
            $sets['name'] = $name;
        }
        if ($request->input('parent_area_id') !== null) {
            $parent = $this->optId($request->input('parent_area_id'));
            // Sem ciclo: a nova mãe não pode ser a própria área nem descendente dela.
            for ($cur = $parent, $guard = 0; $cur !== null && $guard < 50; $guard++) {
                if ($cur === $id) {
                    return $this->fail('Área-mãe inválida (geraria um ciclo).', 422);
                }
                $row = $this->history->snapshot($providerId, 'area', $cur);
                if ($row === null) {
                    return $this->fail('Área-mãe não encontrada.', 422);
                }
                $cur = $row['parent_area_id'] === null ? null : (int) $row['parent_area_id'];
            }
            $sets['parent_area_id'] = $parent;
        }
        if ($request->input('geometry') !== null || $request->input('color') !== null) {
            // rodada 3, item 17: a cor mora junto da geometria (ver areaGeo); muda uma sem perder a outra
            [$pts, $cor] = self::splitAreaGeo($area['geometry_json'] ?? null);
            if ($request->input('geometry') !== null) {
                $pts = $this->geometry($request->input('geometry'));
                if ($pts === false) {
                    return $this->fail('Polígono inválido.', 422);
                }
            }
            if ($request->input('color') !== null) {
                $cor = $this->areaColor($request->input('color'));
                if ($cor === false) {
                    return $this->fail('Cor inválida (use #rrggbb).', 422);
                }
            }
            $sets['geometry_json'] = self::areaGeo($pts, $cor);
        }
        if ($sets === []) {
            return $this->fail('Nada para alterar.', 422);
        }

        return $this->tx(function () use ($providerId, $id, $area, $sets): array {
            $grp = $this->begin($providerId, 'area.update' . (array_keys($sets) === ['name'] ? ':name' : ''), 'área ' . $area['name'] . ' alterada');
            $grp->touch('area', $id);
            $cols = implode(', ', array_map(static fn ($k) => "{$k} = ?", array_keys($sets)));
            $this->pdo()->prepare("UPDATE map_areas SET {$cols}, revision = revision + 1, updated_at = NOW() WHERE id = ? AND provider_id = ?")
                ->execute([...array_values($sets), $id, $providerId]);
            $grp->commit();

            return ['area' => $this->history->snapshot($providerId, 'area', $id)];
        });
    }

    public function deleteArea(Request $request): Response
    {
        $g = $this->guard($request, true);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        $id = (int) $request->input('id');
        $area = $this->history->snapshot($providerId, 'area', $id);
        if ($area === null) {
            return $this->fail('Área não encontrada.', 404);
        }
        $kids = $this->mapRepository->idsWhere('map_areas', $providerId, 'parent_area_id = ?', [$id]);
        if ($kids !== []) {
            return $this->fail('A área tem ' . count($kids) . ' área(s) dentro: mova ou remova antes.', 409);
        }

        return $this->tx(function () use ($providerId, $id, $area): array {
            $grp = $this->begin($providerId, 'area.delete', 'área ' . $area['name'] . ' removida');
            $nodes = $this->mapRepository->idsWhere('map_nodes', $providerId, 'area_id = ?', [$id]);
            foreach ($nodes as $nid) {
                $grp->touch('node', $nid);
                $this->mapRepository->updateNode($providerId, $nid, null, ['area_id' => null]);
            }
            $grp->touch('area', $id);
            $this->pdo()->prepare('DELETE FROM map_areas WHERE id = ? AND provider_id = ?')->execute([$id, $providerId]);
            $grp->commit();

            return ['id' => $id, 'nodes' => count($nodes)];
        });
    }

    /* ---------------- reservas (posição relativa t) ---------------- */

    public function createReserve(Request $request): Response
    {
        $g = $this->guard($request, true);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        $linkId = (int) $request->input('link_id');
        $link = $this->mapRepository->findLink($providerId, $linkId);
        if ($link === null || $link['medium'] !== 'fibra') {
            return $this->fail('Reserva só em cabo de fibra.', 422);
        }
        [$t, $m, $label, $err] = $this->reserveInput($request, true);
        if ($err !== null) {
            return $this->fail($err, 422);
        }

        return $this->tx(function () use ($providerId, $linkId, $link, $t, $m, $label): array {
            $grp = $this->begin($providerId, 'reserve.create', ($link['code'] ?? '#' . $linkId) . ': reserva de ' . $this->num($m) . ' m');
            $this->pdo()->prepare('INSERT INTO map_link_reserves (provider_id, link_id, t, meters, label, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NOW(), NOW())')
                ->execute([$providerId, $linkId, $t, $m, $label]);
            $id = (int) $this->pdo()->lastInsertId();
            $grp->created('reserve', $id);
            $grp->commit();

            return ['reserve' => $this->history->snapshot($providerId, 'reserve', $id)];
        });
    }

    public function updateReserve(Request $request): Response
    {
        $g = $this->guard($request, true);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        $id = (int) $request->input('id');
        $res = $this->history->snapshot($providerId, 'reserve', $id);
        if ($res === null) {
            return $this->fail('Reserva não encontrada.', 404);
        }
        if (($c = $this->revision($request, $res)) !== null) {
            return $c;
        }
        [$t, $m, $label, $err] = $this->reserveInput($request, false);
        if ($err !== null) {
            return $this->fail($err, 422);
        }
        $sets = array_filter(['t' => $t, 'meters' => $m, 'label' => $label], static fn ($v) => $v !== null);
        if ($request->input('label') !== null && $label === null) {
            $sets['label'] = null;
        }
        if ($sets === []) {
            return $this->fail('Nada para alterar.', 422);
        }
        $link = $this->mapRepository->findLink($providerId, (int) $res['link_id']);

        return $this->tx(function () use ($providerId, $id, $sets, $link): array {
            $what = isset($sets['meters']) ? 'reserva alterada para ' . $this->num((float) $sets['meters']) . ' m' : (isset($sets['t']) ? 'reserva movida' : 'reserva alterada');
            $grp = $this->begin($providerId, 'reserve.update', ($link['code'] ?? '') . ': ' . $what);
            $grp->touch('reserve', $id);
            $cols = implode(', ', array_map(static fn ($k) => "{$k} = ?", array_keys($sets)));
            $this->pdo()->prepare("UPDATE map_link_reserves SET {$cols}, revision = revision + 1, updated_at = NOW() WHERE id = ? AND provider_id = ?")
                ->execute([...array_values($sets), $id, $providerId]);
            $grp->commit();

            return ['reserve' => $this->history->snapshot($providerId, 'reserve', $id)];
        });
    }

    public function deleteReserve(Request $request): Response
    {
        $g = $this->guard($request, true);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        $id = (int) $request->input('id');
        $res = $this->history->snapshot($providerId, 'reserve', $id);
        if ($res === null) {
            return $this->fail('Reserva não encontrada.', 404);
        }
        $link = $this->mapRepository->findLink($providerId, (int) $res['link_id']);

        return $this->tx(function () use ($providerId, $id, $res, $link): array {
            $grp = $this->begin($providerId, 'reserve.delete', ($link['code'] ?? '') . ': reserva de ' . $this->num((float) $res['meters']) . ' m removida');
            $grp->touch('reserve', $id);
            $this->pdo()->prepare('DELETE FROM map_link_reserves WHERE id = ? AND provider_id = ?')->execute([$id, $providerId]);
            $grp->commit();

            return ['id' => $id];
        });
    }

    /** @return array{0: ?float, 1: ?float, 2: ?string, 3: ?string} t, metros, rótulo, erro */
    private function reserveInput(Request $request, bool $creating): array
    {
        $t = $m = null;
        $label = null;
        $rawT = $request->input('t');
        if ($rawT !== null && $rawT !== '') {
            if (!is_numeric($rawT) || (float) $rawT < 0 || (float) $rawT > 1) {
                return [null, null, null, 'Posição da reserva inválida (0 a 1).'];
            }
            $t = round((float) $rawT, 10);
        }
        $rawM = $request->input('meters');
        if ($creating || ($rawM !== null && $rawM !== '')) {
            $rawM = str_replace(',', '.', (string) $rawM);
            if (!is_numeric($rawM) || (float) $rawM <= 0 || (float) $rawM > 10000) {
                return [null, null, null, 'Metros da reserva inválidos (maior que 0, até 10000).'];
            }
            $m = round((float) $rawM, 2);
        }
        if ($request->input('label') !== null) {
            $label = mb_substr(trim((string) $request->input('label')), 0, 60) ?: null;
        }

        return [$t, $m, $label, null];
    }

    /* ---------------- registro e desfazer ---------------- */

    public function history(Request $request): Response
    {
        $g = $this->guard($request, false, false);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId, $canEdit] = $g;
        $type = (string) $request->query('entidade', '');
        $id = (int) $request->query('id', 0);
        [$actorKey] = MapController::actor();
        $undoable = $canEdit ? $this->history->undoableGroups($providerId, $actorKey, 1) : [];
        $next = $undoable[0]['group_id'] ?? null;
        $rows = isset(MapHistory::TABLES[$type]) && $id > 0 ? $this->history->ofEntity($providerId, $type, $id) : [];
        if ($type === 'node' && $id > 0) {
            // Registro da caixa inclui medições (append-only) e pendências.
            foreach ($this->mapRepository->extras($providerId)['measurements'] as $m) {
                if ((int) $m['node_id'] === $id) {
                    $rows[] = ['id' => 0, 'group_id' => null, 'actor_key' => $m['actor_key'], 'actor_label' => $m['actor_label'], 'action' => 'measure.create',
                        'summary' => 'medido ' . $this->num((float) $m['value_dbm']) . ' dBm em ' . date('d/m/Y', strtotime((string) $m['measured_on'])), 'created_at' => $m['created_at'], 'undo_of' => null, 'undone_by' => null];
                }
            }
            usort($rows, static fn ($a, $b) => strcmp((string) $b['created_at'], (string) $a['created_at']));
        }

        return $this->ok(['rows' => array_map(static fn (array $r): array => $r + ['can_undo' => $next !== null && $r['group_id'] === $next], array_slice($rows, 0, 20)),
            'undo' => ['count' => $canEdit ? count($this->history->undoableGroups($providerId, $actorKey)) : 0, 'next' => $next, 'summary' => $undoable[0]['summary'] ?? null]]);
    }

    public function undo(Request $request): Response
    {
        $g = $this->guard($request, true);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        [$actorKey, $actorLabel] = MapController::actor();
        $pdo = $this->pdo();
        $pdo->beginTransaction();
        try {
            $r = $this->history->undo($providerId, $actorKey, $actorLabel, (string) $request->input('group', ''));
            if (!$r['ok']) {
                $pdo->rollBack();

                return $this->fail($r['message'], 409);
            }
            $this->localRepository->log(null, $actorKey, 'map.undo', 'map_history', null, ['group' => $r['group'], 'undo_group' => $r['undo_group']]);
            $pdo->commit();
        } catch (\DomainException $e) {
            $pdo->rollBack();

            return $this->fail($e->getMessage(), 409);
        } catch (\Throwable) {
            $pdo->rollBack();

            return $this->fail('Não foi possível desfazer.', 500);
        }

        return $this->ok($r + ['undo' => ['count' => count($this->history->undoableGroups($providerId, $actorKey))]]);
    }

    /** Rodada 3, item 10: refazer = desfazer o desfazer mais recente do próprio usuário (mesmas regras de conflito). */
    public function redo(Request $request): Response
    {
        $g = $this->guard($request, true);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        [$actorKey, $actorLabel] = MapController::actor();
        $pdo = $this->pdo();
        $pdo->beginTransaction();
        try {
            $r = $this->history->redo($providerId, $actorKey, $actorLabel, (string) $request->input('group', ''));
            if (!$r['ok']) {
                $pdo->rollBack();

                return $this->fail(str_replace('Não dá para desfazer', 'Não dá para refazer', $r['message']), 409);
            }
            $this->localRepository->log(null, $actorKey, 'map.redo', 'map_history', null, ['group' => $r['group'], 'redo_group' => $r['undo_group']]);
            $pdo->commit();
        } catch (\DomainException $e) {
            $pdo->rollBack();

            return $this->fail(str_replace('Não dá para desfazer', 'Não dá para refazer', $e->getMessage()), 409);
        } catch (\Throwable) {
            $pdo->rollBack();

            return $this->fail('Não foi possível refazer.', 500);
        }

        return $this->ok($r + ['undo' => ['count' => count($this->history->undoableGroups($providerId, $actorKey))]]);
    }

    /* ---------------- campo: medição e pendência (gestor e técnico) ---------------- */

    public function createMeasurement(Request $request): Response
    {
        $g = $this->guard($request, false);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        $node = $this->mapRepository->findNode($providerId, (int) $request->input('node_id'));
        if ($node === null || !in_array($node['node_type'], ['cto', 'ceo'], true)) {
            return $this->fail('Medição é lançada numa CTO ou CEO.', 422);
        }
        $portId = $this->optId($request->input('port_id'));
        if ($portId !== null) {
            $port = $this->mapRepository->findPort($providerId, $portId);
            $owner = $port === null ? null : $this->mapRepository->findNode($providerId, (int) $port['node_id']);
            if ($owner === null || ($owner['id'] !== $node['id'] && $owner['parent_node_id'] !== $node['id'])) {
                return $this->fail('A porta não é desta caixa nem de um splitter dela.', 422);
            }
        }
        $raw = str_replace([',', '−'], ['.', '-'], trim((string) $request->input('value_dbm', '')));
        if (!is_numeric($raw) || (float) $raw < -50 || (float) $raw > 10) {
            return $this->fail('Valor medido inválido (dBm, de −50 a +10).', 422);
        }
        $date = trim((string) $request->input('measured_on', date('Y-m-d')));
        $d = \DateTimeImmutable::createFromFormat('!Y-m-d', $date);
        if ($d === false || $d->format('Y-m-d') !== $date || $d > new \DateTimeImmutable('tomorrow') || $d < new \DateTimeImmutable('2000-01-01')) {
            return $this->fail('Data da medição inválida (AAAA-MM-DD, até hoje).', 422);
        }
        $note = mb_substr(trim((string) $request->input('note', '')), 0, 500) ?: null;
        [$actorKey, $actorLabel] = MapController::actor();

        return $this->tx(function () use ($providerId, $node, $portId, $raw, $date, $note, $actorKey, $actorLabel): array {
            $this->pdo()->prepare('INSERT INTO map_measurements (provider_id, node_id, port_id, value_dbm, measured_on, note, actor_key, actor_label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())')
                ->execute([$providerId, $node['id'], $portId, round((float) $raw, 2), $date, $note, $actorKey, $actorLabel]);
            $id = (int) $this->pdo()->lastInsertId();
            $this->localRepository->log(null, $actorKey, 'map.measure.create', 'map_measurement', $id, ['node_id' => $node['id'], 'port_id' => $portId, 'value_dbm' => (float) $raw, 'measured_on' => $date]);

            return ['measurement' => ['id' => $id, 'node_id' => $node['id'], 'port_id' => $portId, 'value_dbm' => round((float) $raw, 2), 'measured_on' => $date, 'note' => $note, 'actor_key' => $actorKey, 'actor_label' => $actorLabel]];
        });
    }

    public function createIssue(Request $request): Response
    {
        $g = $this->guard($request, false);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        $nodeId = $this->optId($request->input('node_id'));
        $linkId = $this->optId($request->input('link_id'));
        if (($nodeId === null) === ($linkId === null)) {
            return $this->fail('A pendência aponta para uma caixa/site ou para um cabo.', 422);
        }
        if (($nodeId !== null && $this->mapRepository->findNode($providerId, $nodeId) === null) || ($linkId !== null && $this->mapRepository->findLink($providerId, $linkId) === null)) {
            return $this->fail('Elemento da pendência não encontrado.', 422);
        }
        $desc = trim((string) $request->input('description', ''));
        $kind = trim((string) $request->input('kind', 'divergencia'));
        if ($desc === '' || mb_strlen($desc) > 1000) {
            return $this->fail('Descreva a pendência (até 1000 caracteres).', 422);
        }
        if (!in_array($kind, ['divergencia', 'dano', 'cadastro', 'outro'], true)) {
            return $this->fail('Tipo de pendência inválido.', 422);
        }
        [$actorKey, $actorLabel] = MapController::actor();

        return $this->tx(function () use ($providerId, $nodeId, $linkId, $desc, $kind, $actorKey, $actorLabel): array {
            $this->pdo()->prepare("INSERT INTO map_field_issues (provider_id, node_id, link_id, kind, description, status, actor_key, actor_label, reported_at) VALUES (?, ?, ?, ?, ?, 'aberta', ?, ?, NOW())")
                ->execute([$providerId, $nodeId, $linkId, $kind, $desc, $actorKey, $actorLabel]);
            $id = (int) $this->pdo()->lastInsertId();
            $grp = $this->history->begin($providerId, $actorKey, $actorLabel, 'issue.create', 'pendência de campo: ' . mb_substr($desc, 0, 120));
            $grp->created('issue', $id);
            $grp->commit();

            return ['issue' => $this->history->snapshot($providerId, 'issue', $id)];
        });
    }

    public function resolveIssue(Request $request): Response
    {
        $g = $this->guard($request, true);
        if ($g instanceof Response) {
            return $g;
        }
        [$providerId] = $g;
        $id = (int) $request->input('id');
        $issue = $this->history->snapshot($providerId, 'issue', $id);
        if ($issue === null) {
            return $this->fail('Pendência não encontrada.', 404);
        }
        if ($issue['status'] !== 'aberta') {
            return $this->fail('A pendência já foi resolvida.', 409);
        }
        [$actorKey] = MapController::actor();
        $note = mb_substr(trim((string) $request->input('note', '')), 0, 500) ?: null;

        return $this->tx(function () use ($providerId, $id, $issue, $actorKey, $note): array {
            $grp = $this->begin($providerId, 'issue.resolve', 'pendência resolvida: ' . mb_substr((string) $issue['description'], 0, 100));
            $grp->touch('issue', $id);
            $this->pdo()->prepare("UPDATE map_field_issues SET status = 'resolvida', resolved_by = ?, resolved_at = NOW(), resolution_note = ?, revision = revision + 1 WHERE id = ? AND provider_id = ?")
                ->execute([$actorKey, $note, $id, $providerId]);
            $grp->commit();

            return ['issue' => $this->history->snapshot($providerId, 'issue', $id)];
        });
    }

    /* ---------------- apoio ---------------- */

    /**
     * Leitura (gestor ou técnico) / escrita. $edit = só gestor (topologia). Escrita sempre exige CSRF "map".
     *
     * @return array{0: int, 1: bool}|Response [provider_id, pode editar]
     */
    private function guard(Request $request, bool $edit, bool $write = true): array|Response
    {
        $user = is_array($_SESSION['user'] ?? null) ? $_SESSION['user'] : [];
        $access = $this->localRepository->accessProfileForUser($user);
        $gestor = AccessControl::isGestor($access);
        $read = $gestor || !empty($access['is_technician']);
        if (!$read || ($edit && !$gestor)) {
            return $this->fail($read ? 'O perfil técnico só consulta o mapa e lança medição ou pendência.' : 'Acesso negado.', 403);
        }
        if ($write && !Csrf::verify($request, 'map')) {
            return $this->fail('Sessão do mapa expirada. Recarregue a página.', 419);
        }
        $providerId = $this->localRepository->currentProviderId();
        if ($providerId === null) {
            return $this->fail('Provedor não configurado.', 500);
        }

        return [$providerId, $gestor];
    }

    private function begin(int $providerId, string $action, string $summary): MapChangeGroup
    {
        [$actorKey, $actorLabel] = MapController::actor();

        return $this->history->begin($providerId, $actorKey, $actorLabel, $action, $summary);
    }

    /** @param callable(): array<string, mixed> $fn */
    private function tx(callable $fn): Response
    {
        $pdo = $this->pdo();
        $pdo->beginTransaction();
        try {
            $data = $fn();
            $pdo->commit();
        } catch (\DomainException $e) {
            $pdo->rollBack();

            return $this->fail($e->getMessage(), 422);
        } catch (\Throwable) {
            $pdo->rollBack();

            return $this->fail('Não foi possível salvar.', 500);
        }

        return $this->ok($data);
    }

    /** @param array<string, mixed> $current */
    private function revision(Request $request, array $current): ?Response
    {
        $raw = $request->input('revision');
        if ($raw === null || $raw === '' || (int) $raw === (int) ($current['revision'] ?? 0)) {
            return null;
        }

        return Response::json(['ok' => false, 'conflict' => true, 'message' => 'Outra pessoa alterou este item enquanto você editava. Recarregue para ver a versão atual.', 'current' => $current], 409, ['Cache-Control' => 'private, no-store']);
    }

    private function geometry(mixed $raw): string|false|null
    {
        if ($raw === null || $raw === '') {
            return null;
        }
        $pts = is_string($raw) ? json_decode($raw, true) : $raw;
        if (!is_array($pts) || !array_is_list($pts) || count($pts) < 3 || count($pts) > 500) {
            return false;
        }
        $out = [];
        foreach ($pts as $p) {
            if (!is_array($p) || count($p) !== 2 || !is_numeric($p[0] ?? null) || !is_numeric($p[1] ?? null) || abs((float) $p[0]) > 90 || abs((float) $p[1]) > 180) {
                return false;
            }
            $out[] = [round((float) $p[0], 6), round((float) $p[1], 6)];
        }

        return json_encode($out);
    }

    /** Cor da área: null = não enviada; '' = sem cor (padrão); '#rrggbb'; false = inválida. */
    private function areaColor(mixed $raw): string|false|null
    {
        if ($raw === null) {
            return null;
        }
        $c = strtolower(trim((string) $raw));
        if ($c === '') {
            return '';
        }

        return preg_match('/^#[0-9a-f]{6}$/', $c) === 1 ? $c : false;
    }

    /**
     * Rodada 3, item 17 (sem migration): geometry_json guarda a lista [[lat, lng], ...] como sempre; quando a área tem
     * cor, guarda {"pontos": [...], "cor": "#rrggbb"}. MapRepository devolve geometry_json (lista) e color separados.
     */
    private static function areaGeo(?string $pointsJson, ?string $color): ?string
    {
        if ($color === null || $color === '') {
            return $pointsJson;
        }

        return json_encode(['pontos' => $pointsJson === null ? [] : json_decode($pointsJson, true), 'cor' => $color]);
    }

    /** @return array{0: ?string, 1: ?string} [lista de pontos em JSON ou null, cor ou null] */
    private static function splitAreaGeo(mixed $stored): array
    {
        $d = is_string($stored) ? json_decode($stored, true) : $stored;
        if (is_array($d) && array_key_exists('pontos', $d)) {
            $pts = is_array($d['pontos']) && $d['pontos'] !== [] ? json_encode($d['pontos']) : null;

            return [$pts, isset($d['cor']) && is_string($d['cor']) ? $d['cor'] : null];
        }

        return [is_array($d) && $d !== [] ? json_encode($d) : null, null];
    }

    private function optId(mixed $v): ?int
    {
        $t = trim((string) $v);

        return preg_match('/^[1-9][0-9]{0,18}$/', $t) === 1 ? (int) $t : null;
    }

    private function num(float $v): string
    {
        return rtrim(rtrim(number_format($v, 2, ',', ''), '0'), ',');
    }

    private function pdo(): \PDO
    {
        return $this->mapRepository->pdo();
    }

    /** @param array<string, mixed> $data */
    private function ok(array $data): Response
    {
        return Response::json(['ok' => true, 'data' => $data], 200, ['Cache-Control' => 'private, no-store']);
    }

    private function fail(string $message, int $status): Response
    {
        return Response::json(['ok' => false, 'message' => $message], $status, ['Cache-Control' => 'private, no-store']);
    }
}
