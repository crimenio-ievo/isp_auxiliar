<?php

declare(strict_types=1);

/*
 * Rodada 4, item 8: /mapa dentro do layout do ISP Auxiliar (barra lateral do sistema + área de conteúdo inteira).
 * O mapa roda num iframe do mesmo domínio (/mapa?embed=1): CSS e atalhos do mapa (V/C/E/R/F/P/A, Esc, Ctrl+Z/Y)
 * ficam isolados do sistema (Ctrl+K da busca global, estilos globais), o diagrama em tela cheia cobre a área do mapa
 * e os links de dentro do mapa abrem na janela de cima (<base target="_top">). A barra do sistema começa só com
 * ícones e pode ser expandida (fica lembrado no navegador).
 */

$e = static fn (string $s): string => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
$hideHeader = true;
$hideFooter = true;

ob_start();
?>
<style>
    body.map-shell { overflow: hidden; }
    body.map-shell .main-content { width: 100%; max-width: none; margin: 0; padding: 0; display: block; height: calc(100vh - var(--topbar-stack-height, 0px)); overflow: hidden; }
    body.map-shell .map-frame { display: block; width: 100%; height: 100%; border: 0; background: #eef1f4; }
    body.map-shell .map-nav-toggle { position: fixed; left: 14px; bottom: 14px; z-index: 30; width: 44px; height: 36px; border: 1px solid var(--border, #d8dde3); border-radius: 8px; background: #fff; color: var(--ink-muted, #5f6672); cursor: pointer; font: 600 15px/1 inherit; }
    body.map-shell .app-nav { padding-bottom: 60px; }
    body.map-shell .map-nav-toggle:hover { color: var(--ink, #1c2430); }
    body.map-shell.map-nav-open .shell { grid-template-columns: 200px minmax(0, 1fr); }
    body.map-shell.map-nav-open .app-nav { align-items: stretch; padding-inline: 12px; }
    body.map-shell.map-nav-open .app-nav__list { align-items: stretch; }
    body.map-shell.map-nav-open .app-nav__link { flex-direction: row; justify-content: flex-start; gap: 10px; width: auto; padding: 0 10px; }
    body.map-shell.map-nav-open .app-nav__link-label { display: inline; font-size: 13.5px; }
    body.map-shell.map-nav-open .app-nav__link[data-tooltip]::after { display: none; }
    body.map-shell.map-nav-open .map-nav-toggle { width: 176px; }
    @media (max-width: 760px) { body.map-shell .map-nav-toggle { display: none; } }
</style>
<iframe class="map-frame" id="map-frame" src="<?= $e($frameSrc); ?>" title="Mapa da rede" allow="clipboard-write; geolocation"></iframe>
<button type="button" class="map-nav-toggle" id="map-nav-toggle" aria-expanded="false" aria-controls="map-frame" title="Expandir menu">»</button>
<script>
(function () {
    var b = document.body, t = document.getElementById('map-nav-toggle'), f = document.getElementById('map-frame');
    b.classList.add('map-shell');
    var set = function (open) {
        b.classList.toggle('map-nav-open', open); t.setAttribute('aria-expanded', open ? 'true' : 'false');
        t.textContent = open ? '« Recolher' : '»'; t.title = open ? 'Recolher menu' : 'Expandir menu';
        try { localStorage.setItem('isp.mapa.nav', open ? '1' : '0'); } catch (x) {}
        // o mapa mede a própria área no resize da janela dele
        setTimeout(function () { try { f.contentWindow.dispatchEvent(new Event('resize')); } catch (x) {} }, 30);
    };
    var saved = '0'; try { saved = localStorage.getItem('isp.mapa.nav') || '0'; } catch (x) {}
    set(saved === '1');
    t.addEventListener('click', function () { set(!b.classList.contains('map-nav-open')); f.focus(); });
    f.addEventListener('load', function () { f.focus(); });
})();
</script>
<?php
$content = (string) ob_get_clean();

require __DIR__ . '/../layouts/app.php';
