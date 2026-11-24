<?php
// Imprime o JSON de GET /api/mapa como gestor fictício (somente leitura). Usado por tests/map/power_fase_a.js.
require dirname(__DIR__, 2) . '/backend/bootstrap/app.php';
$app = bootstrapApplication();
$_SERVER['SCRIPT_NAME'] = '/index.php'; $_SERVER['HTTP_HOST'] = 'localhost'; $_SERVER['REQUEST_METHOD'] = 'GET'; $_SERVER['REQUEST_URI'] = '/api/mapa';
$_SESSION = ['user' => ['id' => 0, 'login' => getenv('MAP_DUMP_LOGIN') ?: 'zz_teste_manager', 'role' => getenv('MAP_DUMP_ROLE') ?: 'manager']];
$req = App\Core\Request::fromGlobals(); App\Core\Url::setBasePath($req->basePath());
echo $app->handle($req)->body();
