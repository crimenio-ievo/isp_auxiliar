<?php
// Roteador do servidor embutido (só para o teste de navegador): arquivos estáticos de public/, o resto vai ao front controller.
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$file = __DIR__ . '/../../public' . $path;
if ($path !== '/' && is_file($file)) {
    // o servidor embutido roda na raiz do repositório: "return false" procuraria o arquivo lá, não em public/
    $types = ['css' => 'text/css', 'js' => 'application/javascript', 'svg' => 'image/svg+xml', 'png' => 'image/png', 'ico' => 'image/x-icon', 'woff2' => 'font/woff2', 'json' => 'application/json'];
    header('Content-Type: ' . ($types[strtolower(pathinfo($file, PATHINFO_EXTENSION))] ?? 'application/octet-stream'));
    readfile($file);

    return true;
}
$_SERVER['SCRIPT_NAME'] = '/index.php';
require __DIR__ . '/../../public/index.php';
