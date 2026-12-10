// Sem navegador, banco ou integrações: executa as funções reais do app.js.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(`${__dirname}/../../public/assets/js/app.js`, 'utf8');
function loadFunction(name) {
    const match = new RegExp(`^(?:async )?function ${name}\\(`, 'm').exec(source);
    assert.ok(match, name);
    const end = source.indexOf('\n}', match.index) + 2;
    return source.slice(match.index, end);
}
const storage = new Map();
const context = vm.createContext({
    Blob,
    FormData: class { constructor(form) { this.fields = form.fields; } entries() { return this.fields; } },
    window: {localStorage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, value),
    }},
    photoInput: null, citySelect: null, signatureInput: null, acceptanceSelect: null,
    cepInput: null, contractCommercialForm: null,
    updatePlanOptions() {}, updateGeoMapButton() {},
    localDraftSaves: new WeakMap(), autosaveTimer: null,
    maybeAutoCaptureGeolocation() {}, getPhotoItems: () => [], photoUploader: null, photoCount: null,
    focusFieldOnSubmit() {},
    document: {createElement: () => ({setAttribute() {}, focus() {this.focused = true;}})},
});
for (const name of ['safeJsonParse', 'getDraftStorageKey', 'isDraftSecurityField',
    'sanitizeLocalDraft', 'readDraftStorage', 'writeDraftStorage', 'collectFormState',
    'applyDraftToField', 'restoreDraftToForm', 'getFormUploadSizeError',
    'showLocalDraftStatus', 'collectFileState', 'saveDraftFromForm', 'scheduleDraftSave',
    'clearDraftStorageKeys', 'wireAutosave']) {
    vm.runInContext(loadFunction(name), context);
}
(async () => {
    const form = {dataset: {draftKey: 'client-create'}, elements: [
        {name: '_csrf', type: 'hidden', value: 'server-token'},
        {name: 'checkpoint_token', type: 'hidden', value: 'checkpoint'},
        {name: 'draft_id', type: 'hidden', value: 'server-draft'},
        {name: 'send_request_id', type: 'hidden', value: 'server-request'},
        {name: 'senha', type: 'password', value: 'credential'},
        {name: 'nome_completo', type: 'text', value: 'Exemplo sintético'},
        {name: 'assinatura_cliente', type: 'hidden', value: 'signature-image'},
    ], querySelector: () => null};
    form.elements.forEach((element) => { element.hasAttribute = () => false; });
    const payload = context.collectFormState(form);
    assert.deepEqual(Object.keys(payload), ['nome_completo', 'assinatura_cliente']);
    storage.set('client-create', JSON.stringify({
        _csrf: 'old-token', checkpoint_token: 'old-checkpoint', draft_id: 'old-draft',
        send_request_id: 'old-request', senha: 'old-password', nome_completo: 'Restaurado',
    }));
    const restored = context.readDraftStorage(form);
    assert.deepEqual(Object.keys(restored), ['nome_completo']);
    await context.restoreDraftToForm(form);
    assert.equal(form.elements[0].value, 'server-token');
    assert.equal(form.elements[1].value, 'checkpoint');
    assert.equal(form.elements[2].value, 'server-draft');
    assert.equal(form.elements[3].value, 'server-request');
    assert.equal(form.elements[4].value, 'credential');
    assert.equal(form.elements[5].value, 'Restaurado');
    context.writeDraftStorage(form, {_csrf: 'bad', api_token: 'bad', nome_completo: 'Novo'});
    assert.deepEqual(JSON.parse(storage.get('client-create')), {nome_completo: 'Novo'});
    const uploadForm = {dataset: {postMaxBytes: 8388608, uploadMaxBytes: 2097152},
        querySelector: () => null, fields: Array.from({length: 3}, () => ['fotos[]', {size: 346570}])};
    assert.equal(context.getFormUploadSizeError(uploadForm), '');
    uploadForm.fields = [['fotos[]', {size: 2097153}]];
    assert.match(context.getFormUploadSizeError(uploadForm), /limite por arquivo/);
    uploadForm.fields = Array.from({length: 5}, () => ['fotos[]', {size: 1800000}]);
    assert.match(context.getFormUploadSizeError(uploadForm), /Envio maior que o limite/);
    uploadForm.fields = [['assinatura_cliente', 'x'.repeat(8388608)]];
    assert.match(context.getFormUploadSizeError(uploadForm), /Envio maior que o limite/);
    uploadForm.dataset = {postMaxBytes: 0, uploadMaxBytes: 0};
    assert.equal(context.getFormUploadSizeError(uploadForm), '');
    uploadForm.querySelector = () => ({});
    assert.match(context.getFormUploadSizeError(uploadForm), /Aguarde/);
    // O rascunho local NUNCA pode cancelar nem adiar o envio: o submit original segue sozinho.
    const realCollectFileState = context.collectFileState;
    function submitFixture(files = {}) {
        const handlers = [];
        const target = {dataset: {draftKey: 'submit-test'}, elements: [
            {name: 'nome_completo', type: 'text', value: 'Antes'},
            {name: 'assinatura_cliente', type: 'hidden', value: 'assinatura-sintética'},
        ], status: null, requestSubmitCalls: 0, fields: [], checkValidity: () => true,
        querySelector: (selector) => (String(selector).includes('data-local-draft-status') ? target.status : null),
        querySelectorAll: () => [],
        prepend: (status) => {target.status = status;},
        addEventListener: (type, handler, capture) => handlers.push({type, handler, capture}),
        requestSubmit() { target.requestSubmitCalls++; },
        // Dispara o evento submit como o navegador: sincronamente, em todos os listeners.
        submit() {
            const event = {type: 'submit', defaultPrevented: false, preventDefault() {this.defaultPrevented = true;}};
            handlers.filter((h) => h.type === 'submit').forEach((h) => h.handler(event));
            return event;
        },
        };
        context.collectFileState = async () => files;
        context.wireAutosave(target);
        return target;
    }
    function cancelers(source) {
        // Nenhum listener de submit do fluxo de rascunho pode chamar preventDefault ou requestSubmit.
        const body = loadFunction('wireAutosave');
        const idx = body.indexOf("form.addEventListener('submit', () => {");
        assert.ok(idx > -1, 'Listener de submit do rascunho existe.');
        return body.slice(idx, body.indexOf('});', idx));
    }
    const draftListener = cancelers();
    assert.ok(!/preventDefault|requestSubmit|\.submit\(|await /.test(draftListener), 'Listener do rascunho não cancela, reenvia nem espera.');
    assert.ok(!/function wireDraftSubmit/.test(source), 'Portão wireDraftSubmit removido.');

    let releaseFiles;
    let reads = 0;
    const submitting = submitFixture();
    context.collectFileState = () => {reads++; return new Promise((resolve) => {releaseFiles = resolve;});};
    const evt = submitting.submit();
    assert.equal(evt.defaultPrevented, false, 'Submit não é cancelado enquanto os arquivos são lidos.');
    assert.equal(submitting.requestSubmitCalls, 0, 'Nenhum requestSubmit é necessário.');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(reads, 1, 'O rascunho é salvo em paralelo ao envio.');
    submitting.elements[0].value = 'Durante leitura';
    releaseFiles({'fotos_instalacao[]': [{dataUrl: 'data:image/jpeg;base64,AA=='}]});
    await new Promise((resolve) => setImmediate(resolve));
    const saved = JSON.parse(storage.get('submit-test'));
    assert.equal(saved.assinatura_cliente, 'assinatura-sintética');
    assert.ok(saved.__files);

    // Quota cheia: aviso neutro (sem alerta vermelho) e o envio não é cancelado.
    const quota = submitFixture();
    const originalSet = context.window.localStorage.setItem;
    context.window.localStorage.setItem = () => {throw new Error('QuotaExceededError');};
    const quotaEvent = quota.submit();
    await new Promise((resolve) => setImmediate(resolve));
    context.window.localStorage.setItem = originalSet;
    assert.equal(quotaEvent.defaultPrevented, false, 'Quota cheia não bloqueia o envio.');
    assert.ok(quota.status, 'O aviso do rascunho local aparece.');
    assert.doesNotMatch(String(quota.status.className), /alert--error/, 'Falha automática do rascunho não usa o alerta vermelho.');
    assert.notEqual(quota.status.getAttribute?.('role'), 'alert');
    assert.match(quota.status.textContent, /não impede o envio/);
    assert.doesNotMatch(quota.status.textContent, /reduza as fotos/);
    // Leitura de arquivo que falha também não cancela.
    const readFail = submitFixture();
    context.collectFileState = async () => {throw new Error('FileReader falhou');};
    const failEvent = readFail.submit();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(failEvent.defaultPrevented, false, 'Erro ao ler fotos não bloqueia o envio.');
    // Navegador sem requestSubmit e sem HTMLFormElement: nada no fluxo depende deles.
    delete readFail.requestSubmit;
    assert.equal(readFail.submit().defaultPrevented, false);

    // Autosave ignora campos de arquivo ainda em compressão (evita ler a foto original gigante).
    context.collectFileState = realCollectFileState;
    function fileInput(name, processing) {
        const input = {type: 'file', name, files: [new Blob(['x'])], dataset: processing ? {photoProcessing: '1'} : {}};
        return input;
    }
    const FileReaderReal = global.FileReader;
    context.FileReader = class { readAsDataURL() { this.result = 'data:image/jpeg;base64,AA=='; setImmediate(() => this.onload()); } };
    const processingForm = {querySelectorAll: () => [fileInput('fotos_instalacao[]', true), fileInput('outra[]', false)]};
    const state = await context.collectFileState(processingForm);
    assert.deepEqual(Object.keys(state), ['outra[]'], 'Campo em compressão fica fora do autosave.');
    assert.equal(FileReaderReal === context.FileReader, false);
    let activeReads = 0;
    let maxReads = 0;
    context.collectFileState = async () => {
        activeReads++; maxReads = Math.max(maxReads, activeReads);
        await Promise.resolve(); activeReads--; return {};
    };
    await Promise.all([context.saveDraftFromForm(quota), context.saveDraftFromForm(quota)]);
    assert.equal(maxReads, 1, 'Autosave e submit são serializados por formulário.');
    console.log('OK: rascunhos antigos/novos preservam tokens do servidor e excluem credenciais.');
    console.log('OK: 3 fotos, limites por arquivo/POST, assinatura grande e compressão pendente.');
    console.log('OK: o rascunho local nunca cancela nem adia o envio (nem com quota cheia ou erro de leitura); falha automática vira aviso neutro; campos em compressão ficam fora do autosave; salvamentos serializados.');
})().catch((error) => {console.error(error); process.exitCode = 1;});
