<?php

declare(strict_types=1);

namespace App\Services\Reports;

/**
 * Contrato de um relatório da área /relatorios. Cada relatório é uma classe própria, registrada
 * explicitamente em ReportController::reports(); não existe construtor genérico de relatórios.
 */
interface Report
{
    /** Identificador estável, usado na URL (/relatorios/<id>). */
    public function id(): string;

    public function name(): string;

    public function description(): string;

    /** Habilidade de AccessControl::can() exigida (admin e gestor sempre passam). */
    public function permission(): string;

    /**
     * Filtros aceitos pela tela.
     *
     * @return list<array{name: string, label: string, type: string, default: string}>
     */
    public function filters(): array;
}
