/**
 * JS base da interface.
 *
 * Mantemos apenas o necessario para comportamento do menu responsivo nesta
 * etapa, evitando dependencias externas e scripts excessivos.
 */
document.documentElement.classList.add('app-ready');

const citySelect = document.querySelector('[data-city-select]');
const stateInput = document.querySelector('[data-city-state]');
const ibgeInput = document.querySelector('[data-city-ibge]');
const cepInput = document.querySelector('[data-cep-input]');
const cepHelp = cepInput ? cepInput.closest('.field')?.querySelector('.field-help') : null;
const appBasePath = (document.body?.dataset?.basePath || '').replace(/\/$/, '');
let cepLookupInFlight = false;
const signaturePad = document.querySelector('[data-signature-pad]');
const signatureCanvas = document.querySelector('[data-signature-canvas]');
const signatureInput = document.querySelector('[data-signature-input]');
const signatureClearButton = document.querySelector('[data-signature-clear]');
const signatureHelp = document.querySelector('[data-signature-help]');
const acceptanceSelect = document.querySelector('[data-acceptance-select]');
const remoteSignatureSelect = document.querySelector('[data-remote-signature-select]');
const remoteSignatureReason = document.querySelector('[data-remote-signature-reason]');
const photoInput = document.querySelector('[data-install-photos]');
const photoPickButton = document.querySelector('[data-photo-pick]');
const photoCameraButton = document.querySelector('[data-photo-camera]');
const photoCameraInput = document.querySelector('[data-photo-camera-input]');
const photoInputContainer = document.querySelector('[data-photo-inputs]');
const photoPreview = document.querySelector('[data-photo-preview]');
const photoCount = document.querySelector('[data-photo-count]');
const photoUploader = document.querySelector('[data-photo-uploader]');
const acceptanceForm = document.querySelector('[data-acceptance-form]');
const acceptanceDocumentInput = document.querySelector('[data-acceptance-document-input]');
const acceptanceDocumentHelp = acceptanceDocumentInput ? acceptanceDocumentInput.closest('.field')?.querySelector('[data-acceptance-document-help]') : null;
const cpfInput = document.querySelector('[data-cpf-input]');
const loginInput = document.querySelector('[data-login-input]');
const systemLoginInput = document.querySelector('[data-system-login-input]');
const geoButton = document.querySelector('[data-geo-button]');
const geoMapButton = document.querySelector('[data-geo-map]');
const geoCoordinateInput = document.querySelector('[data-geo-coordinate]');
const geoAccuracyInput = document.querySelector('[data-geo-accuracy]');
const geoCapturedAtInput = document.querySelector('[data-geo-captured-at]');
const geoHelp = document.querySelector('[data-geo-help]');
const mapModal = document.querySelector('[data-map-modal]');
const mapCanvas = document.querySelector('[data-map-canvas]');
const mapCloseButton = document.querySelector('[data-map-close]');
const mapConfirmButton = document.querySelector('[data-map-confirm]');
const mapUseGpsButton = document.querySelector('[data-map-use-gps]');
const mapStatus = document.querySelector('[data-map-status]');
const installationTypeSelect = document.querySelector('[data-install-type-select]');
const localDiciSelect = document.querySelector('[data-local-dici-select]');
const planSelect = document.querySelector('[data-plan-select]');
const planHelp = document.querySelector('[data-plan-help]');
const contractCommercialForm = document.querySelector('[data-contract-commercial-form]');
const digitalContractModal = document.querySelector('[data-digital-contract-modal]');
const digitalContractConfirmButton = document.querySelector('[data-digital-contract-confirm]');
const digitalContractCancelButtons = document.querySelectorAll('[data-digital-contract-cancel]');
let pendingDigitalContractForm = null;
let digitalContractSubmitting = false;
let signatureContext = null;
let isDrawing = false;
let hasSignatureStroke = false;
let lastPoint = null;
let activePointerId = null;
let autosaveTimer = null;
const localDraftSaves = new WeakMap();
let autoGeoRequested = false;
let mapInstance = null;
let mapMarker = null;
let pendingMapCoordinate = null;
const remoteValidationTimers = new Map();
const photoCompressionConfig = {
    maxWidth: 1280,
    maxHeight: 1280,
    quality: 0.72,
};

function safeJsonParse(value, fallback = null) {
    try {
        return JSON.parse(value);
    } catch (error) {
        return fallback;
    }
}

function getDraftStorageKey(form) {
    return form?.dataset?.draftKey || '';
}

function normalizeDigitalContractValue(value, fallback = '-') {
    const normalized = String(value || '').trim();
    return normalized === '' || normalized === '-' ? fallback : normalized;
}

function setDigitalContractText(selector, value, fallback = '-') {
    const target = digitalContractModal?.querySelector(selector);
    if (target) {
        target.textContent = normalizeDigitalContractValue(value, fallback);
    }
}

function openDigitalContractModal(button) {
    if (!digitalContractModal) {
        return;
    }

    pendingDigitalContractForm = button.closest('form');
    const reasonField = digitalContractModal.querySelector('[data-digital-contract-reason]');
    const reasonError = digitalContractModal.querySelector('[data-digital-contract-reason-error]');
    const signatureModeField = digitalContractModal.querySelector('[data-digital-contract-signature-mode]');
    const reasonWrapper = digitalContractModal.querySelector('[data-digital-contract-reason-wrapper]');
    if (signatureModeField instanceof HTMLSelectElement) {
        signatureModeField.value = 'remote';
    }
    if (reasonWrapper instanceof HTMLElement) {
        reasonWrapper.hidden = false;
    }
    if (reasonField instanceof HTMLTextAreaElement) {
        reasonField.value = '';
    }
    if (reasonError instanceof HTMLElement) {
        reasonError.hidden = true;
    }
    digitalContractSubmitting = false;
    if (digitalContractConfirmButton instanceof HTMLButtonElement) {
        digitalContractConfirmButton.disabled = false;
        digitalContractConfirmButton.textContent = 'Confirmar envio do contrato';
    }

    setDigitalContractText('[data-digital-contract-client-name]', button.dataset.clientName || '-');
    setDigitalContractText('[data-digital-contract-client-document]', button.dataset.clientDocument || '-');
    setDigitalContractText('[data-digital-contract-client-phone]', button.dataset.clientPhone || '-', 'Não cadastrado');
    setDigitalContractText('[data-digital-contract-client-email]', button.dataset.clientEmail || '-', 'Não cadastrado');

    const pendingMessage = digitalContractModal.querySelector('[data-digital-contract-pending-message]');
    if (pendingMessage instanceof HTMLElement) {
        pendingMessage.hidden = button.dataset.contractPending !== '1';
    }

    setDigitalContractText(
        '[data-digital-contract-action]',
        button.dataset.contractAction === 'reutilizado'
            ? 'Já existe aceite pendente. O mesmo link será reenviado/reutilizado.'
            : 'Será gerado um novo link de aceite digital para assinatura.'
    );

    digitalContractModal.hidden = false;
    document.body.classList.add('modal-open');

    if (digitalContractConfirmButton instanceof HTMLButtonElement) {
        digitalContractConfirmButton.focus({ preventScroll: true });
    }
}

function closeDigitalContractModal() {
    if (!digitalContractModal) {
        return;
    }

    digitalContractModal.hidden = true;
    document.body.classList.remove('modal-open');
    pendingDigitalContractForm = null;
    digitalContractSubmitting = false;
    if (digitalContractConfirmButton instanceof HTMLButtonElement) {
        digitalContractConfirmButton.disabled = false;
        digitalContractConfirmButton.textContent = 'Confirmar envio do contrato';
    }
}

document.querySelectorAll('[data-digital-contract-open]').forEach((button) => {
    button.addEventListener('click', () => {
        openDigitalContractModal(button);
    });
});

digitalContractCancelButtons.forEach((button) => {
    button.addEventListener('click', closeDigitalContractModal);
});

if (digitalContractModal) {
    digitalContractModal.addEventListener('click', (event) => {
        if (event.target === digitalContractModal) {
            closeDigitalContractModal();
        }
    });
}

const digitalContractSignatureMode = digitalContractModal?.querySelector('[data-digital-contract-signature-mode]');
if (digitalContractSignatureMode instanceof HTMLSelectElement) {
    digitalContractSignatureMode.addEventListener('change', () => {
        const reasonWrapper = digitalContractModal?.querySelector('[data-digital-contract-reason-wrapper]');
        const reasonError = digitalContractModal?.querySelector('[data-digital-contract-reason-error]');
        if (reasonWrapper instanceof HTMLElement) {
            reasonWrapper.hidden = digitalContractSignatureMode.value === 'local';
        }
        if (reasonError instanceof HTMLElement) {
            reasonError.hidden = true;
        }
    });
}

if (digitalContractConfirmButton instanceof HTMLButtonElement) {
    digitalContractConfirmButton.addEventListener('click', () => {
        if (digitalContractSubmitting) {
            return;
        }

        if (!(pendingDigitalContractForm instanceof HTMLFormElement)) {
            closeDigitalContractModal();
            return;
        }

        const reasonField = digitalContractModal?.querySelector('[data-digital-contract-reason]');
        const reasonError = digitalContractModal?.querySelector('[data-digital-contract-reason-error]');
        const signatureModeField = digitalContractModal?.querySelector('[data-digital-contract-signature-mode]');
        const signatureMode = signatureModeField instanceof HTMLSelectElement && signatureModeField.value === 'local' ? 'local' : 'remote';
        const reason = reasonField instanceof HTMLTextAreaElement ? reasonField.value.trim() : '';
        if (signatureMode === 'remote' && reason === '') {
            if (reasonError instanceof HTMLElement) {
                reasonError.hidden = false;
            }
            if (reasonField instanceof HTMLTextAreaElement) {
                reasonField.focus();
            }
            return;
        }

        digitalContractSubmitting = true;
        const confirmInput = pendingDigitalContractForm.querySelector('[data-digital-contract-confirm-input]');
        if (confirmInput instanceof HTMLInputElement) {
            confirmInput.value = '1';
        }
        const reasonInput = pendingDigitalContractForm.querySelector('[data-digital-contract-reason-input]');
        if (reasonInput instanceof HTMLInputElement) {
            reasonInput.value = reason;
        }
        const signatureModeInput = pendingDigitalContractForm.querySelector('[data-digital-contract-signature-mode-input]');
        if (signatureModeInput instanceof HTMLInputElement) {
            signatureModeInput.value = signatureMode;
        }

        digitalContractConfirmButton.disabled = true;
        digitalContractConfirmButton.textContent = 'Enviando...';
        pendingDigitalContractForm.submit();
    });
}

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && digitalContractModal && !digitalContractModal.hidden) {
        closeDigitalContractModal();
    }
});

function isDraftSecurityField(name) {
    return /(?:csrf|token|password|senha|secret|credential|session|nonce)/i.test(name)
        || ['draft_id', 'send_request_id', '__proto__', 'constructor', 'prototype'].includes(name);
}

function sanitizeLocalDraft(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return null;
    }

    return Object.fromEntries(Object.entries(payload).filter(([name]) => !isDraftSecurityField(name)));
}

function readDraftStorage(form) {
    const key = getDraftStorageKey(form);

    if (!key) {
        return null;
    }

    try {
        const stored = window.localStorage.getItem(key);
        return stored ? sanitizeLocalDraft(safeJsonParse(stored, null)) : null;
    } catch (error) {
        return null;
    }
}

function writeDraftStorage(form, payload) {
    const key = getDraftStorageKey(form);

    if (!key) {
        throw new Error('Rascunho local sem identificação.');
    }

    try {
        window.localStorage.setItem(key, JSON.stringify(sanitizeLocalDraft(payload)));
    } catch (error) {
        throw new Error('Não foi possível salvar o rascunho neste navegador: armazenamento cheio ou indisponível. Os dados continuam nesta página. Libere espaço ou reduza as fotos e tente novamente.');
    }
}

function showLocalDraftStatus(form, message, failed = false) {
    let status = form.querySelector('[data-local-draft-status]');
    if (!status) {
        status = document.createElement('p');
        status.setAttribute('data-local-draft-status', '');
        status.setAttribute('tabindex', '-1');
        form.prepend(status);
    }
    status.className = failed ? 'alert alert--error' : 'field-help';
    status.setAttribute('role', failed ? 'alert' : 'status');
    status.textContent = message;
    return status;
}

function clearDraftStorageKeys(keys) {
    if (!Array.isArray(keys)) {
        return;
    }

    for (const key of keys) {
        if (!key) {
            continue;
        }

        try {
            window.localStorage.removeItem(String(key));
        } catch (error) {
            // Ignorado de proposito.
        }
    }
}

function dataUrlToFile(dataUrl, fileName = 'arquivo.jpg') {
    const parts = String(dataUrl || '').split(',');
    const header = parts[0] || '';
    const base64 = parts[1] || '';
    const mimeMatch = header.match(/data:(.*?);base64/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }

    return new File([bytes], fileName, { type: mimeType });
}

function createImageFromFile(file) {
    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file);
        const image = new Image();

        image.onload = () => {
            URL.revokeObjectURL(objectUrl);
            resolve(image);
        };

        image.onerror = (error) => {
            URL.revokeObjectURL(objectUrl);
            reject(error);
        };

        image.src = objectUrl;
    });
}

async function compressPhotoFile(file) {
    if (!(file instanceof File) || !String(file.type || '').startsWith('image/')) {
        return file;
    }

    const image = await createImageFromFile(file);
    const width = image.naturalWidth || image.width || 0;
    const height = image.naturalHeight || image.height || 0;

    if (width === 0 || height === 0) {
        return file;
    }

    const ratio = Math.min(
        photoCompressionConfig.maxWidth / width,
        photoCompressionConfig.maxHeight / height,
        1
    );

    if (ratio >= 1 && file.size <= 1500000) {
        return file;
    }

    const targetWidth = Math.max(1, Math.round(width * ratio));
    const targetHeight = Math.max(1, Math.round(height * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const context = canvas.getContext('2d');
    if (!context) {
        return file;
    }

    context.drawImage(image, 0, 0, targetWidth, targetHeight);

    const blob = await new Promise((resolve) => {
        canvas.toBlob((result) => resolve(result), 'image/jpeg', photoCompressionConfig.quality);
    });

    if (!blob) {
        return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'foto';
    const newName = `${baseName}.jpg`;

    return new File([blob], newName, {
        type: 'image/jpeg',
        lastModified: file.lastModified || Date.now(),
    });
}

async function compressPhotoFiles(files) {
    const compressed = [];

    for (const file of files) {
        try {
            compressed.push(await compressPhotoFile(file));
        } catch (error) {
            compressed.push(file);
        }
    }

    return compressed;
}

function replaceFileInputFiles(input, files) {
    const transfer = createDataTransfer();

    if (!transfer) {
        return;
    }

    for (const file of files) {
        if (file instanceof File) {
            transfer.items.add(file);
        }
    }

    input.files = transfer.files;
}

async function hydrateDraftFiles(form, payload) {
    if (!payload || !payload.__files || !photoInput) {
        return;
    }

    const files = payload.__files[photoInput.name];

    if (!Array.isArray(files) || files.length === 0) {
        return;
    }

    try {
        const transfer = createDataTransfer();

        if (!transfer) {
            return;
        }

        for (const item of files) {
            if (!item || !item.dataUrl) {
                continue;
            }

            transfer.items.add(dataUrlToFile(item.dataUrl, item.name || 'foto.jpg'));
        }

        photoInput.files = transfer.files;
        refreshPhotoQueue();
    } catch (error) {
        if (photoUploader) {
            photoUploader.classList.add('is-invalid');
        }
        if (photoCount) {
            photoCount.textContent = 'Não foi possível restaurar as fotos anteriores, anexe novamente.';
            photoCount.dataset.tone = 'error';
        }
    }
}

function createDataTransfer() {
    try {
        return new DataTransfer();
    } catch (error) {
        return null;
    }
}

function getPhotoInputs() {
    if (!photoInputContainer) {
        return [];
    }

    return Array.from(photoInputContainer.querySelectorAll('input[type="file"][name="fotos_instalacao[]"]'));
}

function getPhotoItems() {
    const items = [];

    getPhotoInputs().forEach((input) => {
        Array.from(input.files || []).forEach((file, index) => {
            items.push({ input, file, index });
        });
    });

    return items;
}

function refreshPhotoQueue() {
    const items = getPhotoItems();

    if (photoCount) {
        const totalBytes = items.reduce((total, item) => total + item.file.size, 0);
        photoCount.textContent = `${items.length} foto${items.length === 1 ? '' : 's'} anexada${items.length === 1 ? '' : 's'} — ${(totalBytes / 1048576).toFixed(2)} MB`;
        photoCount.dataset.tone = items.length > 0 ? 'success' : 'neutral';
    }

    if (photoUploader) {
        photoUploader.classList.remove('is-invalid');
    }

    if (photoPreview) {
        photoPreview.innerHTML = '';

        items.forEach((itemData, previewIndex) => {
            const { input, file, index } = itemData;
            const item = document.createElement('div');
            item.className = 'photo-chip';

            const thumb = document.createElement('div');
            thumb.className = 'photo-chip__thumb';

            const image = document.createElement('img');
            image.alt = file.name || `Foto ${previewIndex + 1}`;
            image.loading = 'lazy';
            image.src = URL.createObjectURL(file);
            image.addEventListener('load', () => {
                URL.revokeObjectURL(image.src);
            }, { once: true });
            thumb.appendChild(image);

            const meta = document.createElement('div');
            meta.className = 'photo-chip__meta';
            meta.innerHTML = `<strong>${file.name}</strong><span>${Math.ceil(file.size / 1024)} KB</span>`;

            const removeButton = document.createElement('button');
            removeButton.type = 'button';
            removeButton.className = 'photo-chip__remove';
            removeButton.textContent = 'Remover';
            removeButton.addEventListener('click', () => {
                const files = Array.from(input.files || []);
                const transfer = createDataTransfer();

                if (files.length <= 1 || !transfer) {
                    input.remove();
                } else {
                    files.forEach((currentFile, currentIndex) => {
                        if (currentIndex !== index) {
                            transfer.items.add(currentFile);
                        }
                    });

                    try {
                        input.files = transfer.files;
                    } catch (error) {
                        input.remove();
                    }
                }

                refreshPhotoQueue();
                if (photoInputContainer?.closest('form')) {
                    scheduleDraftSave(photoInputContainer.closest('form'));
                }
            });

            const content = document.createElement('div');
            content.className = 'photo-chip__content';
            content.appendChild(meta);

            item.appendChild(thumb);
            item.appendChild(content);
            item.appendChild(removeButton);
            photoPreview.appendChild(item);
        });
    }
}

function wirePhotoPicker(button, input, multiple = true) {
    if (!button || !input) {
        return;
    }

    let activeInput = input;

    const attachChangeHandler = (fileInput) => {
        fileInput.addEventListener('change', () => {
            if (!fileInput.files || fileInput.files.length === 0) {
                return;
            }

            const selectedFiles = Array.from(fileInput.files);
            const nextInput = fileInput.cloneNode(false);
            nextInput.value = '';
            nextInput.multiple = Boolean(multiple);
            fileInput.insertAdjacentElement('afterend', nextInput);
            activeInput = nextInput;
            attachChangeHandler(nextInput);

            fileInput.dataset.photoProcessing = '1';
            void (async () => {
                try {
                    const compressedFiles = await compressPhotoFiles(selectedFiles);
                    replaceFileInputFiles(fileInput, compressedFiles);
                    refreshPhotoQueue();

                    if (fileInput.form) {
                        scheduleDraftSave(fileInput.form);
                    }
                } finally {
                    delete fileInput.dataset.photoProcessing;
                }
            })();
        });
    };

    attachChangeHandler(activeInput);

    button.addEventListener('click', () => {
        activeInput.multiple = Boolean(multiple);
        activeInput.click();
    });
}

function collectFormState(form) {
    const state = {};

    Array.from(form.elements).forEach((element) => {
        if (!element.name || element.disabled || isDraftSecurityField(element.name) || element.type === 'password') {
            return;
        }

        if (element.type === 'file') {
            return;
        }

        if (element.type === 'checkbox') {
            state[element.name] = element.checked;
            return;
        }

        if (element.type === 'radio') {
            if (element.checked) {
                state[element.name] = element.value;
            }
            return;
        }

        if (element.tagName === 'SELECT' && element.multiple) {
            state[element.name] = Array.from(element.selectedOptions).map((option) => option.value);
            return;
        }

        state[element.name] = element.value;
    });

    return state;
}

async function collectFileState(form) {
    const fileInputs = Array.from(form.querySelectorAll('input[type="file"]'));

    if (fileInputs.length === 0) {
        return {};
    }

    const filesState = {};

    for (const input of fileInputs) {
        if (!input.name || !input.files || input.files.length === 0) {
            continue;
        }

        const items = [];

        for (const file of Array.from(input.files)) {
            const dataUrl = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(file);
            });

            items.push({
                name: file.name,
                type: file.type,
                size: file.size,
                dataUrl,
            });
        }

        filesState[input.name] = [
            ...(filesState[input.name] || []),
            ...items,
        ];
    }

    return filesState;
}

async function saveDraftFromForm(form) {
    const previous = localDraftSaves.get(form) || Promise.resolve();
    const saving = previous.catch(() => {}).then(async () => {
        try {
            const files = await collectFileState(form);
            const payload = collectFormState(form);

            if (Object.keys(files).length > 0) {
                payload.__files = files;
            }

            writeDraftStorage(form, payload);
            showLocalDraftStatus(form, 'Rascunho salvo neste navegador.');
        } catch (error) {
            showLocalDraftStatus(form, 'Falha ao salvar o rascunho local. Libere espaço ou reduza as fotos e tente novamente. Os dados continuam nesta página.', true);
            throw error;
        }
    });
    localDraftSaves.set(form, saving);
    return saving;
}

function wireDraftSubmit(form) {
    let pending = false;
    let saved = false;
    // Registrado depois dos validadores existentes; requestSubmit os executa novamente.
    // O rascunho local é só conveniência: se falhar (quota cheia, armazenamento
    // indisponível), o alerta continua visível, mas o envio ao servidor segue.
    // O servidor já guarda rascunho e fotos desde o primeiro passo.
    form.addEventListener('submit', async (event) => {
        if (event.defaultPrevented || saved) {
            return;
        }
        event.preventDefault();
        if (pending) {
            return;
        }
        pending = true;
        const submitter = event.submitter;
        try {
            if (autosaveTimer) {
                window.clearTimeout(autosaveTimer);
            }
            try {
                await saveDraftFromForm(form);
            } catch (error) {
                // Alerta já exibido por saveDraftFromForm; não bloqueia o envio.
            }
            saved = true;
            if (typeof form.requestSubmit === 'function') {
                form.requestSubmit(submitter || undefined);
            } else {
                // Sem requestSubmit (ex.: Safari anterior ao iOS 16). O submit() nativo
                // não reemite o evento; os validadores já aprovaram este mesmo envio.
                HTMLFormElement.prototype.submit.call(form);
            }
        } catch (error) {
            form.querySelector('[data-local-draft-status]')?.focus();
        } finally {
            saved = false;
            pending = false;
        }
    });
}

function clearDraftStorageAndServer(form) {
    const key = getDraftStorageKey(form);
    if (key) {
        try {
            window.localStorage.removeItem(key);
        } catch (error) {
            // Ignorado.
        }
    }

    const endpoint = form?.dataset?.clearDraftEndpoint || '';

    if (endpoint && key) {
        const body = new URLSearchParams({ key });
        getPhotoInputs().forEach((input) => {
            if ((input.files || []).length > 0) {
                input.remove();
            } else {
                input.value = '';
            }
        });
        refreshPhotoQueue();
        return fetch(buildAppUrl(endpoint), {
            method: 'POST',
            headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            },
            body,
            credentials: 'same-origin',
            keepalive: true,
        }).catch(() => {});
    }

    return Promise.resolve();
}

function applyDraftToField(element, value) {
    if (element.type === 'checkbox') {
        element.checked = Boolean(value);
        return;
    }

    if (element.type === 'radio') {
        element.checked = element.value === value;
        return;
    }

    if (element.tagName === 'SELECT' && element.multiple && Array.isArray(value)) {
        Array.from(element.options).forEach((option) => {
            option.selected = value.includes(option.value);
        });
        return;
    }

    element.value = value ?? '';
}

async function restoreDraftToForm(form) {
    if (form?.dataset?.skipDraftRestore === '1') {
        return;
    }

    const payload = readDraftStorage(form) || safeJsonParse(form.dataset.draftJson || '', null) || null;

    if (!payload) {
        return;
    }

    Array.from(form.elements).forEach((element) => {
        if (!element.name || element.disabled || element.type === 'file' || element.type === 'password' || isDraftSecurityField(element.name)) {
            return;
        }

        if (element.hasAttribute('data-skip-draft-restore')) {
            return;
        }

        if (Object.prototype.hasOwnProperty.call(payload, element.name)) {
            applyDraftToField(element, payload[element.name]);
        }
    });

    if (photoInput) {
        await hydrateDraftFiles(form, payload);
    }

    if (citySelect) {
        syncCityMetadata();
    }

    updatePlanOptions();
    updateGeoMapButton();

    if (signatureInput && payload.assinatura_cliente) {
        signatureInput.value = payload.assinatura_cliente;
    }

    if (acceptanceSelect) {
        updateAcceptanceVisibility();
    }

    if (typeof payload.cep === 'string' && cepInput) {
        setCepHelp(payload.cep.replace(/\D+/g, '').length === 8 ? 'CEP restaurado do rascunho.' : 'CEP restaurado do rascunho.', 'neutral');
    }

    if (typeof payload.login === 'string') {
        const loginInput = form.querySelector('[data-login-input]');
        if (loginInput) {
            loginInput.value = payload.login;
        }
    }

    if (contractCommercialForm) {
        updateCommercialSection(true);
    }
}

function scheduleDraftSave(form) {
    if (autosaveTimer) {
        window.clearTimeout(autosaveTimer);
    }

    autosaveTimer = window.setTimeout(() => {
        saveDraftFromForm(form).catch(() => {});
    }, 150);
}

function getFormUploadSizeError(form) {
    if (form.querySelector('[data-photo-processing="1"]')) {
        return 'Aguarde a preparação das fotos antes de enviar.';
    }

    const postLimit = Number(form.dataset.postMaxBytes || 0);
    const fileLimit = Number(form.dataset.uploadMaxBytes || 0);
    // Reserva para cabeçalhos multipart, boundary e controles de envio.
    let estimatedBytes = 65536;
    for (const [name, value] of new FormData(form).entries()) {
        const bytes = typeof value === 'string' ? new Blob([value]).size : value.size;
        if (typeof value !== 'string' && fileLimit > 0 && bytes > fileLimit) {
            return `Uma foto ultrapassa o limite por arquivo de ${(fileLimit / 1048576).toFixed(2)} MB. Reduza a foto antes de enviar.`;
        }
        estimatedBytes += bytes + new Blob([name]).size + 1024;
    }
    if (postLimit > 0 && estimatedBytes > postLimit) {
        return `Envio maior que o limite: aproximadamente ${(estimatedBytes / 1048576).toFixed(2)} MB para um limite de ${(postLimit / 1048576).toFixed(2)} MB. Reduza o tamanho ou a quantidade de fotos.`;
    }
    return '';
}

function wireAutosave(form) {
    if (!form) {
        return;
    }

    const clearKeys = safeJsonParse(form.dataset.clearDraftKeys || '[]', []);
    clearDraftStorageKeys(clearKeys);

    restoreDraftToForm(form)
        .then(() => {
            updatePlanOptions();
            maybeAutoCaptureGeolocation();
        })
        .catch(() => {});

    form.addEventListener('input', () => scheduleDraftSave(form));
    form.addEventListener('change', async () => {
        scheduleDraftSave(form);

        if (form.dataset.draftKey && form.dataset.draftKey.startsWith('client-acceptance')) {
            if (photoInput && photoInput.files && photoInput.files.length > 0) {
                await saveDraftFromForm(form).catch(() => {});
            }
        }
    });

    const clearButton = form.querySelector('[data-clear-form]');

    if (clearButton) {
        clearButton.addEventListener('click', async () => {
            await clearDraftStorageAndServer(form);
            window.location.href = buildAppUrl('/clientes/novo');
        });
    }

    const focusFieldOnSubmit = (field) => {
        if (!field) {
            return;
        }

        if (typeof field.focus === 'function') {
            field.focus({ preventScroll: true });
        }

        if (typeof field.scrollIntoView === 'function') {
            field.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    };

    form.addEventListener('submit', (event) => {
        if (typeof form.checkValidity === 'function' && !form.checkValidity()) {
            event.preventDefault();

            const invalidFields = Array.from(form.querySelectorAll(':invalid'));
            invalidFields.forEach((field) => field.setAttribute('aria-invalid', 'true'));
            const firstInvalid = invalidFields[0] || null;
            if (firstInvalid) {
                focusFieldOnSubmit(firstInvalid);
            }

            if (typeof form.reportValidity === 'function') {
                form.reportValidity();
            }
            return;
        }

        const sizeError = getFormUploadSizeError(form);
        if (sizeError) {
            event.preventDefault();
            window.alert(sizeError);
            return;
        }

        if (photoUploader) {
            const hasPhotos = getPhotoItems().length > 0;
            if (!hasPhotos) {
                event.preventDefault();
                photoUploader.classList.add('is-invalid');
                if (photoCount) {
                    photoCount.textContent = 'Envie ao menos uma foto da instalacao.';
                    photoCount.dataset.tone = 'error';
                }
                focusFieldOnSubmit(photoUploader);
            }
        }
    }, true);
}

function buildAppUrl(path) {
    const normalizedPath = `/${String(path || '').replace(/^\/+/, '')}`;

    if (!appBasePath) {
        return normalizedPath;
    }

    return `${appBasePath}${normalizedPath}`;
}

const clientSearchForm = document.querySelector('[data-client-search-form]');
const clientSearchInput = document.querySelector('[data-client-search-input]');
const clientSearchPanel = document.querySelector('[data-client-search-panel]');
const clientSearchStatus = document.querySelector('[data-client-search-status]');
const clientSearchResults = document.querySelector('[data-client-search-results]');
let clientSearchTimer = null;
let clientSearchAbortController = null;
let clientSearchPayload = [];
let clientSearchLoading = false;

function setClientSearchLoading(isLoading, query = '') {
    clientSearchLoading = Boolean(isLoading);

    if (!clientSearchPanel || !clientSearchStatus) {
        return;
    }

    clientSearchPanel.classList.toggle('is-loading', clientSearchLoading);
    clientSearchPanel.setAttribute('aria-busy', clientSearchLoading ? 'true' : 'false');

    if (clientSearchLoading) {
        clientSearchStatus.textContent = query ? `Buscando "${query}"...` : 'Buscando...';
    }
}

function closeClientSearchSuggestions() {
    clientSearchPayload = [];

    if (!clientSearchPanel || !clientSearchResults || !clientSearchStatus) {
        return;
    }

    clientSearchPanel.hidden = true;
    clientSearchPanel.classList.remove('is-loading');
    clientSearchPanel.setAttribute('aria-busy', 'false');
    clientSearchStatus.textContent = 'Digite ao menos 3 caracteres para pesquisar clientes.';
    clientSearchResults.innerHTML = '';
}

function renderClientSearchSuggestions(results = [], query = '') {
    if (!clientSearchPanel || !clientSearchStatus || !clientSearchResults) {
        return;
    }

    const normalizedQuery = String(query || '').trim();
    clientSearchResults.innerHTML = '';
    clientSearchPayload = Array.isArray(results) ? results.slice(0, 10) : [];

    if (!normalizedQuery || normalizedQuery.length < 3) {
        closeClientSearchSuggestions();
        return;
    }

    clientSearchPanel.hidden = false;
    clientSearchPanel.classList.remove('is-loading');
    clientSearchPanel.setAttribute('aria-busy', 'false');

    if (clientSearchPayload.length === 0) {
        clientSearchStatus.textContent = 'Nenhum resultado encontrado.';
        clientSearchResults.innerHTML = '<div class="client-search-empty">Nenhum resultado para essa busca.</div>';
        return;
    }

    clientSearchStatus.textContent = `Mostrando ${clientSearchPayload.length} resultado${clientSearchPayload.length === 1 ? '' : 's'}.`;

    clientSearchResults.innerHTML = clientSearchPayload.map((item, index) => {
        const name = String(item.name || 'Cliente');
        const login = String(item.login || '-');
        const plan = String(item.plan || '-');
        const city = String(item.city || '-');
        const neighborhood = String(item.neighborhood || '').trim();
        const phone = String(item.phone || '-');
        const statusLabel = String(item.status_label || item.status || 'Outro');
        const statusClass = String(item.status_class || 'client-status-other');
        const statusNote = String(item.status_note || '').trim();
        const cardClass = String(item.card_class || 'client-result-card');
        const locality = [neighborhood, city].filter((part) => part).join(' / ');
        const locationText = locality || '-';

        return `
            <article class="${cardClass}" data-client-search-index="${index}">
                <div class="client-result-card__header">
                    <div class="client-result-card__identity">
                        <div class="client-result-card__headline">
                            <h3 class="client-result-card__name">${escapeHtml(name)}</h3>
                            <span class="client-status-badge ${escapeHtml(statusClass)}">${escapeHtml(statusLabel)}</span>
                        </div>
                    </div>
                    <div class="client-result-card__status client-result-card__status--compact">
                        <a class="button button--ghost button--small" href="${escapeHtml(String(item.url || '#'))}">Ver</a>
                    </div>
                </div>
                <div class="client-result-card__summary">
                    <span>${escapeHtml(login)}</span>
                    <span>${escapeHtml(plan)}</span>
                    <span>${escapeHtml(locationText)}</span>
                    <span>${escapeHtml(phone)}</span>
                </div>
                ${statusClass === 'client-status-blocked' && statusNote ? `<div class="client-result-card__note">${escapeHtml(statusNote)}</div>` : ''}
            </article>
        `;
    }).join('');
}

function openFirstClientSearchResult() {
    const firstResult = clientSearchPayload[0];

    if (!firstResult || !firstResult.url) {
        return false;
    }

    window.location.href = String(firstResult.url);
    return true;
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

async function fetchClientSearchSuggestions(query) {
    const normalizedQuery = String(query || '').trim();

    if (!clientSearchPanel || !clientSearchStatus || !clientSearchResults) {
        return;
    }

    if (normalizedQuery.length < 3) {
        closeClientSearchSuggestions();
        return;
    }

    clientSearchPayload = [];

    if (clientSearchAbortController) {
        clientSearchAbortController.abort();
    }

    clientSearchAbortController = new AbortController();
    clientSearchPanel.hidden = false;
    setClientSearchLoading(true, normalizedQuery);
    clientSearchResults.innerHTML = '';

    try {
        const response = await fetch(buildAppUrl(`/clientes/buscar?q=${encodeURIComponent(normalizedQuery)}`), {
            headers: { Accept: 'application/json' },
            credentials: 'same-origin',
            signal: clientSearchAbortController.signal,
        });
        const payload = await response.json().catch(() => ({ results: [] }));

        if (!response.ok || payload.status !== 'success') {
            renderClientSearchSuggestions([], normalizedQuery);
            return;
        }

        renderClientSearchSuggestions(Array.isArray(payload.results) ? payload.results : [], normalizedQuery);
    } catch (error) {
        if (error && error.name === 'AbortError') {
            return;
        }

        renderClientSearchSuggestions([], normalizedQuery);
    }
}

if (clientSearchInput instanceof HTMLInputElement) {
    clientSearchInput.addEventListener('input', () => {
        clientSearchPayload = [];

        if (clientSearchTimer) {
            window.clearTimeout(clientSearchTimer);
        }

        const value = clientSearchInput.value;
        clientSearchTimer = window.setTimeout(() => {
            void fetchClientSearchSuggestions(value);
        }, 300);
    });

    clientSearchInput.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            if (clientSearchAbortController) {
                clientSearchAbortController.abort();
            }
            closeClientSearchSuggestions();
            clientSearchInput.blur();
            return;
        }

        if (event.key === 'Enter') {
            event.preventDefault();
            if (!openFirstClientSearchResult()) {
                void fetchClientSearchSuggestions(clientSearchInput.value);
            }
        }
    });

    clientSearchInput.addEventListener('focus', () => {
        if (clientSearchInput.value.trim().length >= 3) {
            void fetchClientSearchSuggestions(clientSearchInput.value);
        }
    });
}

if (clientSearchForm instanceof HTMLFormElement) {
    clientSearchForm.addEventListener('submit', (event) => {
        event.preventDefault();
        void fetchClientSearchSuggestions(clientSearchInput instanceof HTMLInputElement ? clientSearchInput.value : '');
    });
}

function normalizeLoginValue(value) {
    return (value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

function formatPhoneValue(value) {
    const digits = String(value || '').replace(/\D+/g, '').slice(0, 11);

    if (digits.length === 0) {
        return '';
    }

    const ddd = digits.slice(0, 2);
    const rest = digits.slice(2);

    if (digits.length <= 2) {
        return `(${ddd}`;
    }

    if (digits.length <= 6) {
        return `(${ddd}) ${rest}`;
    }

    if (digits.length <= 10) {
        return `(${ddd}) ${rest.slice(0, 4)}-${rest.slice(4)}`;
    }

    return `(${ddd}) ${rest.slice(0, 1)} ${rest.slice(1, 5)}-${rest.slice(5)}`;
}

function validateCpfValue(value, { strict = false } = {}) {
    const digits = String(value || '').replace(/\D+/g, '');

    if (digits.length === 0) {
        return strict
            ? { valid: false, message: 'Informe um CPF ou CNPJ valido.' }
            : { valid: true, message: '' };
    }

    if (digits.length < 11 && digits.length !== 14) {
        return strict
            ? { valid: false, message: 'CPF deve ter 11 digitos ou CNPJ deve ter 14 digitos.' }
            : { valid: true, message: '' };
    }

    if (digits.length === 11) {
        if (/^(\d)\1{10}$/.test(digits)) {
            return { valid: false, message: 'CPF invalido.' };
        }

        for (let t = 9; t < 11; t += 1) {
            let sum = 0;
            for (let i = 0; i < t; i += 1) {
                sum += parseInt(digits[i], 10) * ((t + 1) - i);
            }
            const digit = ((10 * sum) % 11) % 10;
            if (parseInt(digits[t], 10) !== digit) {
                return { valid: false, message: 'CPF invalido.' };
            }
        }

        return { valid: true, message: '' };
    }

    if (digits.length === 14) {
        if (/^(\d)\1{13}$/.test(digits)) {
            return { valid: false, message: 'CNPJ invalido.' };
        }

        const calcDigit = (base) => {
            let length = base.length;
            let pos = length - 7;
            let sum = 0;

            for (let i = length; i >= 1; i -= 1) {
                sum += parseInt(base[length - i], 10) * pos--;
                if (pos < 2) {
                    pos = 9;
                }
            }

            return sum % 11 < 2 ? 0 : 11 - (sum % 11);
        };

        const first = calcDigit(digits.slice(0, 12));
        if (parseInt(digits[12], 10) !== first) {
            return { valid: false, message: 'CNPJ invalido.' };
        }

        const second = calcDigit(digits.slice(0, 13));
        if (parseInt(digits[13], 10) !== second) {
            return { valid: false, message: 'CNPJ invalido.' };
        }

        return { valid: true, message: '' };
    }

    return strict
        ? { valid: false, message: 'CPF deve ter 11 digitos ou CNPJ deve ter 14 digitos.' }
        : { valid: true, message: '' };
}

function validatePhoneValue(value, { strict = false } = {}) {
    const digits = String(value || '').replace(/\D+/g, '');

    if (digits.length === 0) {
        return strict
            ? { valid: false, message: 'Informe um telefone com DDD.' }
            : { valid: true, message: '' };
    }

    return {
        valid: digits.length === 10 || digits.length === 11,
        message: 'Telefone invalido. Use DDD e 10 ou 11 digitos.',
    };
}

function validateEmailValue(value) {
    if (!String(value || '').trim()) {
        return { valid: true, message: '' };
    }

    return {
        valid: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim()),
        message: 'E-mail invalido.',
    };
}

function applyLiveValidation(input, validator, normalizer = null, options = {}) {
    if (!input) {
        return;
    }

    const field = input.closest('.field');
    const feedback = field ? field.querySelector('[data-live-feedback]') : null;
    const defaultFeedback = feedback ? feedback.textContent.trim() : '';
    const settings = {
        validateOnInput: true,
        validateOnBlur: true,
        ...options,
    };

    const setFeedback = (message, tone = 'neutral') => {
        if (!feedback) {
            return;
        }

        feedback.textContent = message;
        feedback.dataset.tone = tone;
    };

    const runValidation = (strict = false) => {
        if (typeof normalizer === 'function') {
            const normalized = normalizer(input.value);
            if (input.value !== normalized) {
                input.value = normalized;
            }
        }

        const result = validator(input.value, { strict });

        if (result.valid) {
            input.setCustomValidity('');
            input.removeAttribute('aria-invalid');
            setFeedback(defaultFeedback, 'neutral');
            return;
        }

        input.setCustomValidity(result.message);
        input.setAttribute('aria-invalid', 'true');
        setFeedback(result.message, 'error');
    };

    if (settings.validateOnInput) {
        input.addEventListener('input', runValidation);
    }

    if (settings.validateOnBlur) {
        input.addEventListener('blur', () => {
            runValidation(true);
        });
    }

    runValidation(false);
}

function setRemoteFieldMessage(input, feedback, message, tone = 'neutral') {
    if (!feedback) {
        return;
    }

    feedback.textContent = message;
    feedback.dataset.tone = tone;

    if (!input) {
        return;
    }

    if (tone === 'error') {
        input.setCustomValidity(message);
        input.setAttribute('aria-invalid', 'true');
        return;
    }

    if (input.validationMessage === message || input.validationMessage === '') {
        input.setCustomValidity('');
        input.removeAttribute('aria-invalid');
    }
}

async function validateRemoteClientField(type, input, feedback, normalizer, minLength = 1, endpointPath = '/api/cliente/validar', expectedExists = false) {
    if (!input) {
        return;
    }

    const normalized = typeof normalizer === 'function' ? normalizer(input.value) : String(input.value || '');
    const value = normalized.trim();

    if (value.length < minLength) {
        return;
    }

    const localValidity = input.checkValidity();
    if (!localValidity) {
        return;
    }

    const url = buildAppUrl(`${endpointPath}?type=${encodeURIComponent(type)}&value=${encodeURIComponent(value)}`);

    setRemoteFieldMessage(input, feedback, 'Consultando MkAuth...', 'loading');

    try {
        const response = await fetch(url, {
            headers: { 'Accept': 'application/json' },
            credentials: 'same-origin',
        });

        const payload = await response.json();

        if (!response.ok || payload.status !== 'success') {
            setRemoteFieldMessage(input, feedback, 'Nao foi possivel consultar agora. Tente novamente.', 'warning');
            return;
        }

        if (Boolean(payload.exists) !== Boolean(expectedExists)) {
            setRemoteFieldMessage(
                input,
                feedback,
                payload.message || (expectedExists ? 'Usuario nao encontrado.' : 'Registro ja existe.'),
                'error'
            );
            return;
        }

        setRemoteFieldMessage(input, feedback, payload.message || 'Disponivel para uso.', 'success');
    } catch (error) {
        setRemoteFieldMessage(input, feedback, 'Nao foi possivel consultar agora. Tente novamente.', 'warning');
    }
}

function scheduleRemoteClientValidation(type, input, feedback, normalizer, minLength, delayMs = 450, endpointPath = '/api/cliente/validar', expectedExists = false) {
    if (!input) {
        return;
    }

    const key = `${type}:${input.name || type}`;
    const previous = remoteValidationTimers.get(key);

    if (previous) {
        window.clearTimeout(previous);
    }

    const timer = window.setTimeout(() => {
        validateRemoteClientField(type, input, feedback, normalizer, minLength, endpointPath, expectedExists).catch(() => {});
    }, delayMs);

    remoteValidationTimers.set(key, timer);
}

function syncCityMetadata() {
    if (!citySelect || !stateInput || !ibgeInput) {
        return;
    }

    const selected = citySelect.selectedOptions[0];
    const uf = selected ? selected.dataset.uf || '' : '';
    const ibge = selected ? selected.dataset.ibge || '' : '';

    stateInput.value = uf;
    ibgeInput.value = ibge;
}

if (citySelect && stateInput && ibgeInput) {
    citySelect.addEventListener('change', syncCityMetadata);
    syncCityMetadata();
}

function updatePlanOptions() {
    if (!planSelect || !installationTypeSelect || !localDiciSelect) {
        return;
    }

    const selectedType = String(installationTypeSelect.value || '').toLowerCase();
    const selectedLocal = String(localDiciSelect.value || '').toLowerCase();
    let visibleCount = 0;
    let selectedStillVisible = false;

    Array.from(planSelect.options).forEach((option) => {
        const optionLabel = String(option.textContent || '').trim().toLowerCase();
        const looksLikePlaceholder = optionLabel.includes('selecione tipo de instalação e local dici')
            || optionLabel.includes('selecione tipo de instalacao e local dici');

        if (!option.value || looksLikePlaceholder) {
            option.hidden = false;
            option.disabled = !option.value || looksLikePlaceholder;
            if (looksLikePlaceholder && option.selected) {
                option.selected = false;
            }
            return;
        }

        const matches = option.dataset.installType === selectedType
            && (option.dataset.localDici === selectedLocal || option.dataset.localDici === 'any');

        option.hidden = !matches;
        option.disabled = !matches;

        if (matches) {
            visibleCount += 1;
            if (option.selected) {
                selectedStillVisible = true;
            }
        }
    });

    if (!selectedStillVisible) {
        planSelect.value = '';
    }

    const typeLabel = selectedType === 'radio' ? 'radio' : 'fibra';
    const localLabel = selectedLocal === 'r' ? 'rural' : 'urbano';

    if (planHelp) {
        planHelp.textContent = visibleCount > 0
            ? `${visibleCount} plano${visibleCount === 1 ? '' : 's'} disponivel${visibleCount === 1 ? '' : 'is'} para ${typeLabel} ${localLabel}.`
            : `Nenhum plano ativo encontrado para ${typeLabel} ${localLabel}. Verifique os planos no MkAuth.`;
        planHelp.dataset.tone = visibleCount > 0 ? 'success' : 'warning';
    }
}

if (installationTypeSelect) {
    installationTypeSelect.addEventListener('change', updatePlanOptions);
}

if (localDiciSelect) {
    localDiciSelect.addEventListener('change', updatePlanOptions);
}

function parseMoneyFieldValue(value) {
    const text = String(value || '').trim();

    if (!text) {
        return 0;
    }

    const normalized = text
        .replace(/[^\d,.-]/g, '')
        .replace(/\.(?=\d{3}(?:\D|$))/g, '')
        .replace(/,/g, '.');

    const parsed = Number(normalized);

    return Number.isFinite(parsed) ? parsed : 0;
}

function formatMoneyFieldValue(value) {
    const parsed = Number(value) || 0;

    return parsed.toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
}

function formatLocalDate(date) {
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0'),
    ].join('-');
}

function calculateNextBillingDateFromDay(dueDayValue) {
    const dueDay = Number.parseInt(String(dueDayValue || '').replace(/\D+/g, ''), 10);

    if (!Number.isFinite(dueDay) || dueDay < 1 || dueDay > 31) {
        return '';
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const current = new Date(today.getFullYear(), today.getMonth(), Math.min(dueDay, new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate()));
    current.setHours(0, 0, 0, 0);

    if (current >= today) {
        return formatLocalDate(current);
    }

    const nextMonth = new Date(today.getFullYear(), today.getMonth() + 1, Math.min(dueDay, new Date(today.getFullYear(), today.getMonth() + 2, 0).getDate()));
    nextMonth.setHours(0, 0, 0, 0);

    return formatLocalDate(nextMonth);
}

function readCommercialConfig() {
    if (!contractCommercialForm) {
        return null;
    }

    return safeJsonParse(contractCommercialForm.closest('form')?.dataset.contractCommercialConfig || '{}', {});
}

function markCommercialManual(input) {
    if (!input) {
        return;
    }

    if (input.matches('[data-adhesion-type-input]')) {
        return;
    }

    input.dataset.manualValue = '1';
}

function setCommercialValue(input, value, allowOverride = false) {
    if (!input) {
        return;
    }

    if (allowOverride || input.dataset.manualValue !== '1' || input.value.trim() === '') {
        input.value = value;
        input.dataset.manualValue = '0';
    }
}

function updateCommercialSection(force = false) {
    if (!contractCommercialForm) {
        return;
    }

    const config = readCommercialConfig() || {};
    const installTypeInput = contractCommercialForm.querySelector('[data-install-type-select]');
    const typeSelect = contractCommercialForm.querySelector('[data-adhesion-type-input]');
    const valueInput = contractCommercialForm.querySelector('[data-adhesion-value-input]');
    const parcelsInput = contractCommercialForm.querySelector('[data-adhesion-parcels-input]');
    const parcelValueInput = contractCommercialForm.querySelector('[data-adhesion-parcel-value-input]');
    const firstDueInput = contractCommercialForm.querySelector('[data-adhesion-first-due-input]');
    const fidelityInput = contractCommercialForm.querySelector('[data-adhesion-fidelity-input]');
    const authorizerInput = contractCommercialForm.querySelector('[data-adhesion-authorizer-input]');
    const benefitInput = contractCommercialForm.querySelector('[data-adhesion-benefit-input]');
    const dueDaySelect = contractCommercialForm.querySelector('[name="vencimento"]');

    const defaultAdhesionType = 'cheia';
    const baseValue = Number(config.valor_adesao_padrao || 0);
    const promoValue = Number(config.valor_adesao_promocional || 0);
    const discountPercent = Number(config.percentual_desconto_promocional || 0);
    const maxParcels = Math.max(1, Number(config.parcelas_maximas_adesao || 1));
    const defaultFidelity = Math.max(1, Number(config.fidelidade_meses_padrao || 12));

    if (typeSelect && !typeSelect.value) {
        typeSelect.value = defaultAdhesionType;
        typeSelect.dataset.manualValue = '0';
    }

    const currentType = String(typeSelect?.value || defaultAdhesionType);
    const previousType = String(contractCommercialForm.dataset.lastAdhesionType || '');
    const adhesionTypeChanged = previousType !== '' && previousType !== currentType;
    contractCommercialForm.dataset.lastAdhesionType = currentType;
    let adhesionValue = parseMoneyFieldValue(valueInput?.value);
    const isTypingAdhesionValue = document.activeElement === valueInput;
    const shouldReset = force || adhesionTypeChanged;

    if (shouldReset) {
        if (valueInput) {
            valueInput.dataset.manualValue = '0';
        }
        if (parcelsInput) {
            parcelsInput.dataset.manualValue = '0';
            parcelsInput.value = '1';
        }
        if (benefitInput) {
            benefitInput.dataset.manualValue = '0';
        }
    }

    const resolveConfiguredAdhesionValue = () => {
        if (currentType === 'isenta') {
            return 0;
        }

        if (currentType === 'promocional') {
            return promoValue > 0
                ? promoValue
                : Math.max(0, baseValue - (baseValue * Math.max(0, discountPercent) / 100));
        }

        return baseValue;
    };

    if (valueInput) {
        const valueLocked = currentType === 'cheia' || currentType === 'isenta';
        valueInput.readOnly = valueLocked;
        valueInput.classList.toggle('is-readonly', valueLocked);
        valueInput.setAttribute('aria-disabled', valueLocked ? 'true' : 'false');
    }

    if (shouldReset || valueInput?.dataset.manualValue !== '1' || !valueInput?.value.trim()) {
        adhesionValue = resolveConfiguredAdhesionValue();

        if (!isTypingAdhesionValue || force) {
            setCommercialValue(valueInput, formatMoneyFieldValue(adhesionValue), true);
        }
    }

    const parcelsValue = Number.parseInt(String(parcelsInput?.value || '1').replace(/\D+/g, ''), 10);
    if (parcelsInput) {
        parcelsInput.max = String(maxParcels);
        if (shouldReset || parcelsInput.dataset.manualValue !== '1' || !parcelsInput.value) {
            parcelsInput.value = '1';
            parcelsInput.dataset.manualValue = '0';
        } else if (parcelsValue > maxParcels) {
            parcelsInput.value = String(maxParcels);
        }
    }

    const currentParcels = Math.max(1, Number.parseInt(String(parcelsInput?.value || '1').replace(/\D+/g, ''), 10) || 1);
    const parcelValue = currentParcels > 0 ? (adhesionValue / currentParcels) : 0;
    if (parcelValueInput) {
        parcelValueInput.value = formatMoneyFieldValue(parcelValue);
    }

    if (fidelityInput) {
        if (force || fidelityInput.dataset.manualValue !== '1' || !fidelityInput.value) {
            fidelityInput.value = String(defaultFidelity);
            fidelityInput.dataset.manualValue = '0';
        }
    }

    if (benefitInput) {
        const benefitValue = currentType === 'isenta'
            ? baseValue
            : Math.max(0, baseValue - adhesionValue);

        if (shouldReset || benefitInput.dataset.manualValue !== '1' || !benefitInput.value.trim()) {
            setCommercialValue(benefitInput, formatMoneyFieldValue(benefitValue), true);
        }
    }

    if (authorizerInput && force && authorizerInput.value.trim() === '') {
        authorizerInput.value = '';
        authorizerInput.dataset.manualValue = '0';
    }

    if (authorizerInput) {
        authorizerInput.required = currentType === 'promocional' || currentType === 'isenta';
        authorizerInput.closest('.field')?.classList.toggle('field--required', authorizerInput.required);
    }

    if (firstDueInput && dueDaySelect) {
        if (shouldReset || firstDueInput.dataset.manualValue !== '1' || !firstDueInput.value) {
            const computedDate = calculateNextBillingDateFromDay(dueDaySelect.value);
            if (computedDate) {
                firstDueInput.value = computedDate;
                firstDueInput.dataset.manualValue = '0';
            }
        }
    }
}

if (contractCommercialForm) {
    const commercialInputs = contractCommercialForm.querySelectorAll('input, select, textarea');

    commercialInputs.forEach((input) => {
        input.addEventListener('input', () => {
            markCommercialManual(input);
            updateCommercialSection();
        });

        input.addEventListener('change', () => {
            markCommercialManual(input);
            updateCommercialSection();
        });
    });

    const adhesionValueInput = contractCommercialForm.querySelector('[data-adhesion-value-input]');
    if (adhesionValueInput) {
        adhesionValueInput.addEventListener('blur', () => {
            const parsed = parseMoneyFieldValue(adhesionValueInput.value);
            if (adhesionValueInput.value.trim() === '') {
                adhesionValueInput.dataset.manualValue = '0';
                updateCommercialSection(true);
                return;
            }

            adhesionValueInput.value = formatMoneyFieldValue(parsed);
            adhesionValueInput.dataset.manualValue = '1';
            updateCommercialSection();
        });
    }

    const adhesionTypeInput = contractCommercialForm.querySelector('[data-adhesion-type-input]');
    if (adhesionTypeInput) {
        adhesionTypeInput.addEventListener('change', () => {
            const valueInput = contractCommercialForm.querySelector('[data-adhesion-value-input]');
            const parcelsInput = contractCommercialForm.querySelector('[data-adhesion-parcels-input]');
            const benefitInput = contractCommercialForm.querySelector('[data-adhesion-benefit-input]');
            const parcelValueInput = contractCommercialForm.querySelector('[data-adhesion-parcel-value-input]');

            if (valueInput) {
                valueInput.dataset.manualValue = '0';
                valueInput.value = '';
            }
            if (parcelsInput) {
                parcelsInput.dataset.manualValue = '0';
                parcelsInput.value = '1';
            }
            if (parcelValueInput) {
                parcelValueInput.value = '0,00';
            }
            if (benefitInput) {
                benefitInput.dataset.manualValue = '0';
            }

            updateCommercialSection(true);
        });
    }

    if (installationTypeSelect) {
        installationTypeSelect.addEventListener('change', () => {
            const typeSelect = contractCommercialForm.querySelector('[data-adhesion-type-input]');
            const valueInput = contractCommercialForm.querySelector('[data-adhesion-value-input]');
            const benefitInput = contractCommercialForm.querySelector('[data-adhesion-benefit-input]');

            if (typeSelect) {
                typeSelect.dataset.manualValue = '0';
            }
            if (valueInput) {
                valueInput.dataset.manualValue = '0';
            }
            if (benefitInput) {
                benefitInput.dataset.manualValue = '0';
            }

            updateCommercialSection(true);
        });
    }

    if (localDiciSelect) {
        localDiciSelect.addEventListener('change', () => updateCommercialSection());
    }

    const dueDaySelect = contractCommercialForm.querySelector('[name="vencimento"]');
    if (dueDaySelect) {
        dueDaySelect.addEventListener('change', () => {
            const firstDueInput = contractCommercialForm.querySelector('[data-adhesion-first-due-input]');
            if (firstDueInput && (firstDueInput.dataset.manualValue !== '1' || !firstDueInput.value)) {
                firstDueInput.value = calculateNextBillingDateFromDay(dueDaySelect.value);
                firstDueInput.dataset.manualValue = '0';
            }
        });
    }

    updateCommercialSection(true);
}

const upgradeForm = document.querySelector('[data-upgrade-form]');

if (upgradeForm) {
    const planSelect = upgradeForm.querySelector('[data-upgrade-plan-select]');
    const currentTechnologyInput = upgradeForm.querySelector('[data-upgrade-current-technology]');
    const currentTechnologyFamilyInput = upgradeForm.querySelector('[data-upgrade-current-technology-family]');
    const currentMonthlyValueInput = upgradeForm.querySelector('[data-upgrade-current-monthly-value]');
    const newTechnologyHiddenInput = upgradeForm.querySelector('input[name="nova_tecnologia"]');
    const newTechnologyDisplayInput = upgradeForm.querySelector('[data-upgrade-new-technology-display]');
    const benefitDescriptionInput = upgradeForm.querySelector('[data-upgrade-benefit-description]');
    const benefitValueInput = upgradeForm.querySelector('[data-upgrade-benefit-value]');
    const monthlyValueInput = upgradeForm.querySelector('[data-upgrade-monthly-value]');
    const fidelityInput = upgradeForm.querySelector('[data-upgrade-fidelity]');
    const monthlyDisplay = upgradeForm.querySelector('[data-upgrade-monthly-display]');
    const benefitFlagsInput = upgradeForm.querySelector('[data-upgrade-benefit-flags]');
    const benefitSummary = upgradeForm.querySelector('[data-upgrade-benefit-summary]');
    const benefitOtherWrapper = upgradeForm.querySelector('[data-upgrade-other-benefit-wrapper]');
    const benefitOtherTextInput = upgradeForm.querySelector('[data-upgrade-benefit-other-text]');
    const benefitOtherTextValueInput = upgradeForm.querySelector('[data-upgrade-benefit-other-text-value]');
    const benefitCheckboxes = Array.from(upgradeForm.querySelectorAll('[data-upgrade-benefit-checkbox]'));
    const operationTypeSelect = upgradeForm.querySelector('[data-upgrade-operation-type]');
    const signatureModeSelect = upgradeForm.querySelector('select[name="signature_mode"]');
    const sameValueConfirm = upgradeForm.querySelector('[data-upgrade-same-value-confirm]');
    const reviewOperation = upgradeForm.querySelector('[data-upgrade-review-operation]');
    const reviewSignature = upgradeForm.querySelector('[data-upgrade-review-signature]');
    const reviewNewTechnology = upgradeForm.querySelector('[data-upgrade-review-new-technology]');
    const reviewNewPlan = upgradeForm.querySelector('[data-upgrade-review-new-plan]');
    const reviewNewValue = upgradeForm.querySelector('[data-upgrade-review-new-value]');
    const reviewFidelity = upgradeForm.querySelector('[data-upgrade-review-fidelity]');
    const reviewBenefit = upgradeForm.querySelector('[data-upgrade-review-benefit]');
    const reviewConfirmedInput = upgradeForm.querySelector('input[name="review_confirmed"]');

    const markReviewDirty = () => {
        if (reviewConfirmedInput instanceof HTMLInputElement) {
            reviewConfirmedInput.checked = false;
        }
    };

    const normalizeTechnologyFamily = (value) => {
        const text = String(value || '').trim().toLowerCase();
        if (text === 'fibra' || text.includes('fibra') || text === 'f') {
            return 'fibra';
        }
        if (text === 'radio' || text.includes('radio') || text.includes('rádio') || text === 'r') {
            return 'radio';
        }
        return '';
    };

    const currentTechnologyFamily = () => {
        const fromField = normalizeTechnologyFamily(currentTechnologyFamilyInput?.dataset?.upgradeCurrentTechnologyFamily || '');
        if (fromField) {
            return fromField;
        }

        return normalizeTechnologyFamily(currentTechnologyInput?.value || '');
    };

    const readCurrentMonthlyValue = () => parseMoneyFieldValue(String(currentMonthlyValueInput?.value || '0'));
    const buildBenefitFlags = () => {
        const flags = {};

        for (const checkbox of benefitCheckboxes) {
            const flag = String(checkbox?.dataset?.upgradeBenefitCheckbox || '').trim();
            if (!flag) {
                continue;
            }

            flags[flag] = Boolean(checkbox.checked);
        }

        return flags;
    };

    const shouldAutoSet = (element) => {
        if (!(element instanceof HTMLElement)) {
            return true;
        }

        return element.dataset.manualTouched !== '1';
    };

    const setBenefitFlags = (flags) => {
        const normalized = flags && typeof flags === 'object' ? flags : {};

        for (const checkbox of benefitCheckboxes) {
            const flag = String(checkbox?.dataset?.upgradeBenefitCheckbox || '').trim();
            if (!flag) {
                continue;
            }

            if (!shouldAutoSet(checkbox)) {
                continue;
            }

            checkbox.checked = Boolean(normalized[flag]);
        }
    };

    const buildBenefitDescription = (flags, otherText = '') => {
        const activeFlags = Object.values(flags || {}).filter((value) => Boolean(value));

        if (activeFlags.length === 2 && flags.radio_to_fiber && flags.adhesion_waiver) {
            return 'migração de tecnologia de rádio para fibra óptica, com isenção da taxa de adesão/instalação';
        }

        if (activeFlags.length === 2 && flags.plan_upgrade && flags.adhesion_waiver) {
            return 'upgrade de plano, com isenção da taxa de adesão/instalação';
        }

        const parts = [];

        if (flags.radio_to_fiber) {
            parts.push('migração de tecnologia de rádio para fibra óptica');
        }

        if (flags.adhesion_waiver) {
            parts.push('isenção da taxa de adesão/instalação');
        }

        if (flags.plan_upgrade) {
            parts.push('upgrade de plano');
        }

        if (flags.retention) {
            parts.push('condição comercial especial para retenção do cliente');
        }

        if (flags.other_benefit) {
            const text = String(otherText || '').trim();
            parts.push(text || 'outro benefício');
        }

        const filtered = parts.filter((value) => String(value || '').trim() !== '');
        if (filtered.length === 0) {
            return '';
        }

        if (filtered.length === 1) {
            return filtered[0];
        }

        const last = filtered.pop();
        return `${filtered.join(', ')} e ${last}`;
    };

    const renderBenefitSummary = (monthlyValueText, benefitDescriptionText) => {
        if (!benefitSummary) {
            return;
        }

        const monthlyLabel = monthlyValueText ? `Novo valor mensal: ${monthlyValueText}` : 'Novo valor mensal: -';
        const benefitLabel = benefitDescriptionText ? `Benefício: ${benefitDescriptionText}` : 'Benefício: -';
        benefitSummary.textContent = `${monthlyLabel} | ${benefitLabel}`;
    };

    const applyUpgradeDefaults = () => {
        if (!planSelect) {
            return;
        }

        const selectedOption = planSelect.selectedOptions[0];
        const installType = String(selectedOption?.dataset.upgradeInstallType || '').toLowerCase();
        const optionTechnology = String(selectedOption?.dataset.upgradeTechnology || '').trim();
        const monthlyValue = String(selectedOption?.dataset.upgradeMonthlyValue || selectedOption?.dataset.monthlyValue || '').trim();
        const selectedTechnology = optionTechnology || (installType === 'radio' ? 'Rádio' : (installType === 'fibra' ? 'Fibra' : ''));
        const currentFamily = currentTechnologyFamily();
        const currentMonthly = readCurrentMonthlyValue();
        const newMonthly = parseMoneyFieldValue(monthlyValue);
        const selectedPlan = String(planSelect.value || '').trim();
        const currentPlan = String(upgradeForm.dataset.upgradeCurrentPlanId || upgradeForm.querySelector('input[name="plano_atual"]')?.value || '').trim();
        const newFamily = normalizeTechnologyFamily(selectedTechnology);
        const movingFromRadioToFiber = currentFamily === 'radio' && newFamily === 'fibra';
        const isRetention = selectedPlan !== '' && selectedPlan !== currentPlan && newMonthly > 0 && currentMonthly > 0 && newMonthly < currentMonthly && !movingFromRadioToFiber;
        const isUpgrade = selectedPlan !== '' && selectedPlan !== currentPlan && newMonthly >= currentMonthly && !movingFromRadioToFiber;
        const suggestionFlags = {
            radio_to_fiber: movingFromRadioToFiber,
            adhesion_waiver: movingFromRadioToFiber,
            plan_upgrade: isUpgrade,
            retention: isRetention,
            other_benefit: false,
        };
        const otherBenefitCheckbox = benefitCheckboxes.find((checkbox) => checkbox.dataset.upgradeBenefitCheckbox === 'other_benefit') || null;
        const otherBenefitChecked = Boolean(otherBenefitCheckbox && otherBenefitCheckbox.checked);
        const flags = {
            radio_to_fiber: Boolean(buildBenefitFlags().radio_to_fiber),
            adhesion_waiver: Boolean(buildBenefitFlags().adhesion_waiver),
            plan_upgrade: Boolean(buildBenefitFlags().plan_upgrade),
            retention: Boolean(buildBenefitFlags().retention),
            other_benefit: otherBenefitChecked,
        };

        if (newTechnologyHiddenInput) {
            newTechnologyHiddenInput.value = selectedTechnology;
        }

        if (newTechnologyDisplayInput) {
            newTechnologyDisplayInput.value = selectedTechnology;
        }

        if (monthlyValueInput && monthlyValue !== '') {
            monthlyValueInput.value = formatMoneyFieldValue(parseMoneyFieldValue(monthlyValue));
        }

        const formattedMonthly = formatMoneyFieldValue(newMonthly || 0);
        if (monthlyDisplay) {
            monthlyDisplay.textContent = `R$ ${formattedMonthly}`;
        }

        if (benefitCheckboxes.length > 0) {
            for (const checkbox of benefitCheckboxes) {
                const flag = String(checkbox?.dataset?.upgradeBenefitCheckbox || '').trim();
                if (!flag || checkbox.dataset.manualTouched === '1') {
                    continue;
                }

                checkbox.checked = Boolean(suggestionFlags[flag]);
            }
        }

        const currentFlags = buildBenefitFlags();
        const currentOtherBenefitCheckbox = benefitCheckboxes.find((checkbox) => checkbox.dataset.upgradeBenefitCheckbox === 'other_benefit') || null;
        const currentOtherBenefitChecked = Boolean(currentOtherBenefitCheckbox && currentOtherBenefitCheckbox.checked);

        if (benefitOtherWrapper) {
            benefitOtherWrapper.hidden = !currentOtherBenefitChecked;
        }
        if (benefitOtherTextInput && !currentOtherBenefitChecked) {
            benefitOtherTextInput.value = '';
        }
        if (benefitOtherTextValueInput) {
            benefitOtherTextValueInput.value = currentOtherBenefitChecked ? String(benefitOtherTextInput?.value || '').trim() : '';
        }

        const otherText = String(benefitOtherTextInput?.value || '').trim();
        const benefitDescription = buildBenefitDescription(currentFlags, otherText);

        if (benefitDescriptionInput) {
            benefitDescriptionInput.value = benefitDescription;
        }

        if (benefitFlagsInput) {
            benefitFlagsInput.value = JSON.stringify(currentFlags);
        }

        if (benefitValueInput && shouldAutoSet(benefitValueInput)) {
            benefitValueInput.value = formatMoneyFieldValue(1200);
        }

        if (fidelityInput && !String(fidelityInput.value || '').trim()) {
            fidelityInput.value = '12';
        }

        renderBenefitSummary(formattedMonthly ? `R$ ${formattedMonthly}` : '', benefitDescription);

        if (sameValueConfirm) {
            sameValueConfirm.hidden = String(operationTypeSelect?.value || '') !== 'upgrade' || Math.abs(currentMonthly - newMonthly) >= 0.005;
            const checkbox = sameValueConfirm.querySelector('input[name="confirm_same_value"]');
            if (checkbox && sameValueConfirm.hidden) {
                checkbox.checked = false;
            }
        }

        if (reviewOperation) {
            const operationType = String(operationTypeSelect?.value || '');
            reviewOperation.textContent = operationType === 'migration'
                ? 'Migração de tecnologia'
                : (operationType === 'upgrade' ? 'Upgrade de plano' : 'Selecione a operação');
        }
        if (reviewSignature) {
            reviewSignature.textContent = String(signatureModeSelect?.value || '') === 'local' ? 'Local' : 'Remota';
        }
        if (reviewNewTechnology) {
            reviewNewTechnology.textContent = selectedTechnology || '-';
        }
        if (reviewNewPlan) {
            reviewNewPlan.textContent = String(selectedOption?.dataset.upgradePlanName || selectedOption?.textContent || '-').trim();
        }
        if (reviewNewValue) {
            reviewNewValue.textContent = `R$ ${formattedMonthly}`;
        }
        if (reviewFidelity) {
            reviewFidelity.textContent = `${String(fidelityInput?.value || '0')} meses`;
        }
        if (reviewBenefit) {
            reviewBenefit.textContent = benefitDescription || '-';
        }
    };

    if (planSelect) {
        planSelect.addEventListener('change', () => {
            planSelect.setCustomValidity('');
            markReviewDirty();
            applyUpgradeDefaults();
        });
    }

    if (operationTypeSelect) {
        operationTypeSelect.addEventListener('change', () => {
            markReviewDirty();
            applyUpgradeDefaults();
        });
    }

    if (signatureModeSelect) {
        signatureModeSelect.addEventListener('change', () => {
            markReviewDirty();
            applyUpgradeDefaults();
        });
    }

    if (fidelityInput) {
        fidelityInput.addEventListener('input', () => {
            markReviewDirty();
            applyUpgradeDefaults();
        });
    }

    for (const checkbox of benefitCheckboxes) {
        checkbox.addEventListener('change', () => {
            checkbox.dataset.manualTouched = '1';
            markReviewDirty();
            if (checkbox.dataset.upgradeBenefitCheckbox === 'other_benefit' && benefitOtherWrapper) {
                benefitOtherWrapper.hidden = !checkbox.checked;
            }
            applyUpgradeDefaults();
        });
    }

    if (benefitOtherTextInput) {
        benefitOtherTextInput.addEventListener('input', () => {
            if (benefitOtherTextValueInput) {
                benefitOtherTextValueInput.value = String(benefitOtherTextInput.value || '').trim();
            }
            benefitOtherTextInput.dataset.manualTouched = '1';
            markReviewDirty();
            applyUpgradeDefaults();
        });
    }

    if (benefitValueInput) {
        benefitValueInput.addEventListener('input', () => {
            benefitValueInput.dataset.manualTouched = '1';
            markReviewDirty();
        });
    }

    upgradeForm.addEventListener('submit', (event) => {
        const selectedOption = planSelect?.selectedOptions?.[0] || null;
        const operationType = String(operationTypeSelect?.value || '');
        const currentFamily = currentTechnologyFamily();
        const newFamily = normalizeTechnologyFamily(String(selectedOption?.dataset.upgradeTechnology || ''))
            || normalizeTechnologyFamily(String(selectedOption?.dataset.upgradeInstallType || ''));
        const currentPlanId = String(upgradeForm.dataset.upgradeCurrentPlanId || '').trim().toLowerCase();
        const newPlanId = String(planSelect?.value || '').trim().toLowerCase();
        let message = '';

        if (operationType === 'migration' && currentFamily && newFamily && currentFamily === newFamily) {
            message = 'Migração exige tecnologias diferentes. Para manter a mesma tecnologia, use Upgrade.';
        } else if (operationType === 'upgrade' && currentPlanId && newPlanId && currentPlanId === newPlanId) {
            message = 'Upgrade exige um plano novo diferente do plano atual.';
        }

        if (message) {
            event.preventDefault();
            planSelect?.setCustomValidity(message);
            planSelect?.reportValidity();
            return;
        }

        planSelect?.setCustomValidity('');
    });

    applyUpgradeDefaults();
}

const upgradeActionModals = Array.from(document.querySelectorAll('[data-upgrade-action-modal]'));

if (upgradeActionModals.length > 0) {
    const closeUpgradeActionModal = (modal) => {
        if (!(modal instanceof HTMLElement)) {
            return;
        }

        modal.hidden = true;
    };

    for (const opener of document.querySelectorAll('[data-upgrade-action-open]')) {
        opener.addEventListener('click', () => {
            const targetId = String(opener.getAttribute('data-upgrade-action-open') || '').trim();
            const modal = targetId ? document.getElementById(targetId) : null;
            if (!(modal instanceof HTMLElement)) {
                return;
            }

            modal.hidden = false;
            window.setTimeout(() => modal.querySelector('[data-upgrade-action-reason]')?.focus(), 0);
        });
    }

    for (const modal of upgradeActionModals) {
        for (const closer of modal.querySelectorAll('[data-upgrade-action-close]')) {
            closer.addEventListener('click', () => closeUpgradeActionModal(modal));
        }

        modal.addEventListener('click', (event) => {
            if (event.target === modal) {
                closeUpgradeActionModal(modal);
            }
        });
    }

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') {
            return;
        }

        for (const modal of upgradeActionModals) {
            closeUpgradeActionModal(modal);
        }
    });
}

const addressNumberInput = document.querySelector('[data-address-number-input]');

if (addressNumberInput instanceof HTMLInputElement) {
    addressNumberInput.addEventListener('focus', () => {
        if (addressNumberInput.value.trim().toUpperCase() === 'SN') {
            addressNumberInput.value = '';
        }
    });

    addressNumberInput.addEventListener('blur', () => {
        if (addressNumberInput.value.trim() === '') {
            addressNumberInput.value = 'SN';
        } else {
            addressNumberInput.value = addressNumberInput.value.trim().toUpperCase();
        }
    });
}

function normalizeCep(value) {
    return (value || '').replace(/\D+/g, '').slice(0, 8);
}

function setCepHelp(text, tone = 'neutral') {
    if (!cepHelp) {
        return;
    }

    cepHelp.textContent = text;
    cepHelp.dataset.tone = tone;
}

function setupSignaturePad() {
    if (!signaturePad || !signatureCanvas || !signatureInput) {
        return;
    }

        signatureContext = signatureCanvas.getContext('2d');

    if (!signatureContext) {
        return;
    }

    const drawBlankCanvas = (width, height) => {
        signatureContext.clearRect(0, 0, width, height);
        signatureContext.fillStyle = '#ffffff';
        signatureContext.fillRect(0, 0, width, height);
    };

    const resizeCanvas = (preserveSignature = true) => {
        const ratio = Math.max(window.devicePixelRatio || 1, 1);
        const rect = signatureCanvas.getBoundingClientRect();
        const width = Math.max(Math.floor(rect.width), 300);
        const height = Math.max(Math.floor(rect.height), 200);
        const snapshot = preserveSignature
            ? (signatureInput && signatureInput.value ? signatureInput.value : signaturePad.dataset.signatureSnapshot || '')
            : '';

        signatureCanvas.width = Math.floor(width * ratio);
        signatureCanvas.height = Math.floor(height * ratio);
        signatureContext.setTransform(ratio, 0, 0, ratio, 0, 0);
        signatureContext.imageSmoothingEnabled = true;
        signatureContext.imageSmoothingQuality = 'high';
        signatureContext.lineWidth = 2.5;
        signatureContext.lineCap = 'round';
        signatureContext.lineJoin = 'round';
        signatureContext.strokeStyle = '#17324d';
        signatureContext.fillStyle = '#ffffff';
        drawBlankCanvas(width, height);

        if (snapshot) {
            renderFromSignatureValue(snapshot);
        }
    };

    const getPoint = (event) => {
        const rect = signatureCanvas.getBoundingClientRect();
        return {
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
        };
    };

    const saveSignature = () => {
        if (!signatureInput) {
            return;
        }

        if (!hasSignatureStroke) {
            return;
        }

        const dataUrl = signatureCanvas.toDataURL('image/png');
        signatureInput.value = dataUrl;
        signaturePad.dataset.signatureSnapshot = dataUrl;
        const form = signatureInput.closest('form');
        if (form) {
            scheduleDraftSave(form);
        }
    };

    const renderFromSignatureValue = (value) => {
        if (!signatureContext || !value || !String(value).startsWith('data:image/')) {
            return;
        }

        const image = new Image();
        image.onload = () => {
            const rect = signatureCanvas.getBoundingClientRect();
            drawBlankCanvas(rect.width, rect.height);
            signatureContext.drawImage(image, 0, 0, rect.width, rect.height);
            if (signatureInput) {
                signaturePad.dataset.signatureSnapshot = String(value);
            }
        };
        image.src = String(value);
    };

    const drawLine = (from, to) => {
        if (!signatureContext || !from || !to) {
            return;
        }

        signatureContext.beginPath();
        signatureContext.moveTo(from.x, from.y);
        signatureContext.lineTo(to.x, to.y);
        signatureContext.stroke();
    };

    const startDrawing = (event) => {
        event.preventDefault();
        activePointerId = event.pointerId ?? null;
        if (signatureCanvas.setPointerCapture) {
            try {
                signatureCanvas.setPointerCapture(event.pointerId);
            } catch (error) {
                // Alguns navegadores nao permitem captura em cenarios especificos.
            }
        }
        isDrawing = true;
        hasSignatureStroke = false;
        lastPoint = getPoint(event);
    };

    const moveDrawing = (event) => {
        if (!isDrawing || !lastPoint) {
            return;
        }

        event.preventDefault();
        const currentPoint = getPoint(event);
        const deltaX = currentPoint.x - lastPoint.x;
        const deltaY = currentPoint.y - lastPoint.y;
        if (!hasSignatureStroke && Math.hypot(deltaX, deltaY) < 2) {
            return;
        }

        hasSignatureStroke = true;
        drawLine(lastPoint, currentPoint);
        lastPoint = currentPoint;
        saveSignature();
    };

    const stopDrawing = () => {
        if (!isDrawing) {
            return;
        }

        isDrawing = false;
        lastPoint = null;
        if (signatureCanvas.releasePointerCapture) {
            try {
                if (activePointerId !== null) {
                    signatureCanvas.releasePointerCapture(activePointerId);
                }
            } catch (error) {
                // Ignorado por seguranca.
            }
        }
        activePointerId = null;
        saveSignature();
    };

    resizeCanvas(false);
    window.addEventListener('resize', () => resizeCanvas(true));
    window.addEventListener('orientationchange', () => {
        window.setTimeout(() => resizeCanvas(true), 180);
    });

    signatureCanvas.addEventListener('pointerdown', startDrawing);
    signatureCanvas.addEventListener('pointermove', moveDrawing);
    signatureCanvas.addEventListener('pointerup', stopDrawing);
    signatureCanvas.addEventListener('pointercancel', stopDrawing);

    if (signatureClearButton) {
        signatureClearButton.addEventListener('click', () => {
            hasSignatureStroke = false;
            resizeCanvas(false);
            if (signatureInput) {
                signatureInput.value = '';
            }
            delete signaturePad.dataset.signatureSnapshot;
            const form = signatureInput ? signatureInput.closest('form') : null;
            if (form) {
                scheduleDraftSave(form);
            }
        });
    }

    if (signatureInput && signatureInput.value) {
        renderFromSignatureValue(signatureInput.value);
    }
}

function updateAcceptanceVisibility() {
    if (!signaturePad || !acceptanceSelect) {
        return;
    }

    const accepted = Boolean(acceptanceSelect.checked);
    const remoteSignatureEnabled = Boolean(remoteSignatureSelect && remoteSignatureSelect.checked);
    const signatureRequired = accepted && !remoteSignatureEnabled;
    signaturePad.classList.toggle('is-required', signatureRequired);

    if (remoteSignatureReason instanceof HTMLTextAreaElement) {
        remoteSignatureReason.required = remoteSignatureEnabled;
    }

    if (signatureHelp) {
        if (remoteSignatureEnabled) {
            signatureHelp.textContent = 'Assinatura local dispensada. O aceite será concluído no link público.';
        } else {
            signatureHelp.textContent = accepted
                ? 'Assinatura obrigatória: conclua o desenho para liberar o envio.'
                : 'Quando o aceite for Sim, a assinatura se torna obrigatória.';
        }
    }
}

function syncChoiceCards() {
    document.querySelectorAll('[data-choice-card]').forEach((card) => {
        const input = card.querySelector('input[type="checkbox"], input[type="radio"]');
        if (!input) {
            return;
        }

        card.classList.toggle('is-selected', Boolean(input.checked));
        card.setAttribute('aria-checked', input.checked ? 'true' : 'false');
    });
}

function setCityOption(cityName, uf, ibge) {
    if (!citySelect) {
        return;
    }

    const normalizedCity = (cityName || '').trim();

    if (normalizedCity === '') {
        return;
    }

    const existingOption = Array.from(citySelect.options).find((option) => {
        return option.value.toLowerCase() === normalizedCity.toLowerCase();
    });

    if (existingOption) {
        citySelect.value = existingOption.value;
        syncCityMetadata();
        return;
    }

    const createdOption = document.createElement('option');
    createdOption.value = normalizedCity;
    createdOption.textContent = normalizedCity;
    createdOption.dataset.uf = uf || '';
    createdOption.dataset.ibge = ibge || '';

    citySelect.appendChild(createdOption);
    citySelect.value = normalizedCity;
    syncCityMetadata();
}

async function lookupCep() {
    if (!cepInput) {
        return;
    }

    const cep = normalizeCep(cepInput.value);

    if (cep.length !== 8) {
        setCepHelp('Informe um CEP com 8 digitos para tentar preencher cidade, estado e IBGE.');
        return;
    }

    if (cepLookupInFlight) {
        return;
    }

    cepLookupInFlight = true;
    setCepHelp('Buscando endereco pelo CEP...', 'loading');

    try {
        const response = await fetch(`${buildAppUrl('/api/cep/lookup')}?cep=${encodeURIComponent(cep)}`, {
            headers: {
                'Accept': 'application/json',
            },
        });

        const payload = await response.json();

        if (!response.ok || payload.status !== 'success') {
            setCepHelp('CEP nao localizado automaticamente. Voce ainda pode preencher manualmente.', 'warning');
            return;
        }

        setCityOption(payload.cidade, payload.estado, payload.ibge);

        if (stateInput) {
            stateInput.value = payload.estado || '';
        }

        if (ibgeInput) {
            ibgeInput.value = payload.ibge || '';
        }

        if (payload.logradouro && !document.querySelector('[name="endereco"]').value) {
            document.querySelector('[name="endereco"]').value = payload.logradouro;
        }

        if (payload.bairro && !document.querySelector('[name="bairro"]').value) {
            document.querySelector('[name="bairro"]').value = payload.bairro;
        }

        setCepHelp(`Endereco localizado para ${payload.cidade}/${payload.estado}.`, 'success');
    } catch (error) {
        // Sem internet ou CEP indisponivel: o usuario ainda pode preencher manualmente.
        setCepHelp('Nao foi possivel consultar o CEP agora. Preencha os campos manualmente.', 'warning');
    } finally {
        cepLookupInFlight = false;
    }
}

if (cepInput) {
    cepInput.addEventListener('blur', lookupCep);
    cepInput.addEventListener('change', lookupCep);
    cepInput.addEventListener('input', () => {
        const normalized = normalizeCep(cepInput.value);

        if (normalized !== cepInput.value.replace(/\D+/g, '')) {
            cepInput.value = normalized;
        }

        if (normalized.length === 8) {
            lookupCep();
        }
    });
}

function setGeoHelp(message, tone = 'neutral') {
    if (!geoHelp) {
        return;
    }

    geoHelp.textContent = message;
    geoHelp.dataset.tone = tone;
}

function parseCoordinates(value) {
    const match = String(value || '').trim().replace(';', ',').match(/^(-?\d+(?:[\.,]\d+)?)\s*,\s*(-?\d+(?:[\.,]\d+)?)$/);

    if (!match) {
        return null;
    }

    const latitude = Number(match[1].replace(',', '.'));
    const longitude = Number(match[2].replace(',', '.'));

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        return null;
    }

    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
        return null;
    }

    return { latitude, longitude };
}

function updateGeoMapButton() {
    if (!geoMapButton) {
        return;
    }

    geoMapButton.disabled = false;
}

function writeCoordinateValues(latitude, longitude, accuracy = null, message = '') {
    if (!geoCoordinateInput) {
        return;
    }

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        setGeoHelp('Nao foi possivel ler a coordenada informada.', 'error');
        return;
    }

    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
        setGeoHelp('Coordenada fora do intervalo valido de latitude e longitude.', 'error');
        return;
    }

    geoCoordinateInput.value = `${latitude.toFixed(6)},${longitude.toFixed(6)}`;

    if (geoAccuracyInput) {
        geoAccuracyInput.value = Number.isFinite(Number(accuracy)) ? String(Math.round(Number(accuracy))) : '';
    }

    if (geoCapturedAtInput) {
        geoCapturedAtInput.value = new Date().toISOString();
    }

    updateGeoMapButton();

    const precisionText = Number.isFinite(Number(accuracy)) && Number(accuracy) > 0
        ? ` Precisao aproximada: ${Math.round(Number(accuracy))}m.`
        : '';
    setGeoHelp(message || `Coordenada capturada com sucesso.${precisionText}`, Number(accuracy) > 50 ? 'warning' : 'success');

    if (geoCoordinateInput.form) {
        scheduleDraftSave(geoCoordinateInput.form);
    }
}

function writeCoordinates(position) {
    if (!position || !position.coords || !geoCoordinateInput) {
        return;
    }

    writeCoordinateValues(
        Number(position.coords.latitude),
        Number(position.coords.longitude),
        Number(position.coords.accuracy || 0)
    );
}

function captureGeolocation(options = {}) {
    if (!geoButton || !geoCoordinateInput) {
        return;
    }

    if (!navigator.geolocation) {
        setGeoHelp('Este navegador nao oferece GPS. Use um celular com localizacao ativa.', 'error');
        return;
    }

    if (window.isSecureContext === false) {
        setGeoHelp('Tentando capturar GPS. Em pagina HTTP alguns navegadores bloqueiam localizacao; se isso acontecer, use o ajuste manual ou acesse por HTTPS.', 'warning');
    } else {
        setGeoHelp(options.automatic ? 'Tentando capturar automaticamente a coordenada do celular...' : 'Solicitando coordenada do celular...', 'loading');
    }

    geoButton.disabled = true;
    geoButton.textContent = 'Capturando GPS...';

    let bestPosition = null;
    let watchId = null;
    let finished = false;

    const finish = (position = null, message = '') => {
        if (finished) {
            return;
        }

        finished = true;

        if (watchId !== null) {
            navigator.geolocation.clearWatch(watchId);
        }

        geoButton.disabled = false;
        geoButton.textContent = 'Capturar coordenada do celular';

        if (position) {
            writeCoordinates(position);
            return;
        }

        setGeoHelp(message || 'Nao foi possivel capturar a coordenada. Verifique permissao de localizacao e tente novamente.', 'error');
    };

    const onSuccess = (position) => {
        if (!bestPosition || Number(position.coords.accuracy || 99999) < Number(bestPosition.coords.accuracy || 99999)) {
            bestPosition = position;
            writeCoordinates(position);
        }

        if (Number(position.coords.accuracy || 99999) <= 25) {
            finish(position);
        }
    };

    const onError = (error) => {
        const message = error && error.code === 1
            ? 'Permissao de localizacao negada. Libere o GPS do navegador e tente novamente.'
            : 'Nao foi possivel capturar a coordenada agora. Tente novamente em area aberta ou com GPS ativo.';

        finish(bestPosition, bestPosition ? '' : message);
    };

    watchId = navigator.geolocation.watchPosition(onSuccess, onError, {
        enableHighAccuracy: true,
        timeout: 20000,
        maximumAge: 0,
    });

    window.setTimeout(() => finish(bestPosition, 'Tempo de GPS esgotado. Tente novamente em area aberta.'), 18000);
}

function maybeAutoCaptureGeolocation() {
    if (!geoCoordinateInput || !geoButton || autoGeoRequested) {
        return;
    }

    if (geoCoordinateInput.value.trim() !== '') {
        updateGeoMapButton();
        return;
    }

    autoGeoRequested = true;
    window.setTimeout(() => captureGeolocation({ automatic: true }), 700);
}

function setMapStatus(message, tone = 'neutral') {
    if (!mapStatus) {
        return;
    }

    mapStatus.textContent = message;
    mapStatus.dataset.tone = tone;
}

function loadLeaflet() {
    if (window.L) {
        return Promise.resolve(window.L);
    }

    return new Promise((resolve, reject) => {
        if (!document.querySelector('link[data-leaflet-css]')) {
            const stylesheet = document.createElement('link');
            stylesheet.rel = 'stylesheet';
            stylesheet.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
            stylesheet.dataset.leafletCss = 'true';
            document.head.appendChild(stylesheet);
        }

        const existingScript = document.querySelector('script[data-leaflet-js]');
        if (existingScript) {
            existingScript.addEventListener('load', () => resolve(window.L), { once: true });
            existingScript.addEventListener('error', reject, { once: true });
            return;
        }

        const script = document.createElement('script');
        script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
        script.defer = true;
        script.dataset.leafletJs = 'true';
        script.addEventListener('load', () => resolve(window.L), { once: true });
        script.addEventListener('error', reject, { once: true });
        document.head.appendChild(script);
    });
}

function setPendingMapCoordinate(latitude, longitude, updateView = true) {
    pendingMapCoordinate = { latitude, longitude };

    if (mapMarker && mapInstance) {
        mapMarker.setLatLng([latitude, longitude]);
    } else if (window.L && mapInstance) {
        mapMarker = window.L.marker([latitude, longitude]).addTo(mapInstance);
    }

    if (mapInstance && updateView) {
        mapInstance.setView([latitude, longitude], 18);
    }

    setMapStatus(`Ponto marcado: ${latitude.toFixed(6)},${longitude.toFixed(6)}.`, 'success');
}

async function openMapModal() {
    if (!mapModal || !mapCanvas) {
        return;
    }

    mapModal.hidden = false;
    document.body.classList.add('modal-open');
    setMapStatus('Carregando mapa...', 'loading');

    let leaflet = null;
    try {
        leaflet = await loadLeaflet();
    } catch (error) {
        setMapStatus('Nao foi possivel carregar o mapa. O campo de coordenadas continua editável para preenchimento manual.', 'error');
        return;
    }

    const parsed = parseCoordinates(geoCoordinateInput ? geoCoordinateInput.value : '');
    const center = parsed || { latitude: -20.850552, longitude: -42.803886 };

    if (!mapInstance) {
        mapInstance = leaflet.map(mapCanvas).setView([center.latitude, center.longitude], parsed ? 18 : 13);
        leaflet.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
            maxZoom: 20,
            attribution: 'Tiles &copy; Esri',
        }).addTo(mapInstance);

        mapInstance.on('click', (event) => {
            setPendingMapCoordinate(event.latlng.lat, event.latlng.lng, false);
        });
    } else {
        mapInstance.setView([center.latitude, center.longitude], parsed ? 18 : 13);
    }

    if (parsed) {
        setPendingMapCoordinate(parsed.latitude, parsed.longitude, true);
    } else {
        setMapStatus('Clique no mapa para marcar a casa do cliente.', 'neutral');
    }

    window.setTimeout(() => {
        if (mapInstance) {
            mapInstance.invalidateSize();
        }
    }, 120);
}

function closeMapModal() {
    if (!mapModal) {
        return;
    }

    mapModal.hidden = true;
    document.body.classList.remove('modal-open');
}

if (geoMapButton) {
    geoMapButton.addEventListener('click', openMapModal);
}

if (mapCloseButton) {
    mapCloseButton.addEventListener('click', closeMapModal);
}

if (mapModal) {
    mapModal.addEventListener('click', (event) => {
        if (event.target === mapModal) {
            closeMapModal();
        }
    });
}

if (mapConfirmButton) {
    mapConfirmButton.addEventListener('click', () => {
        if (!pendingMapCoordinate) {
            setMapStatus('Clique no mapa para escolher um ponto antes de confirmar.', 'warning');
            return;
        }

        writeCoordinateValues(
            pendingMapCoordinate.latitude,
            pendingMapCoordinate.longitude,
            null,
            'Coordenada definida pelo mapa. Confira o ponto antes de prosseguir.'
        );
        closeMapModal();
    });
}

if (mapUseGpsButton) {
    mapUseGpsButton.addEventListener('click', () => {
        if (!navigator.geolocation) {
            setMapStatus('Este navegador nao oferece GPS.', 'error');
            return;
        }

        setMapStatus('Solicitando GPS para centralizar o mapa...', 'loading');
        navigator.geolocation.getCurrentPosition((position) => {
            setPendingMapCoordinate(
                Number(position.coords.latitude),
                Number(position.coords.longitude),
                true
            );
        }, () => {
            setMapStatus('Nao foi possivel obter GPS agora. Clique no mapa ou edite a coordenada manualmente.', 'warning');
        }, {
            enableHighAccuracy: true,
            timeout: 15000,
            maximumAge: 0,
        });
    });
}

if (geoButton) {
    geoButton.addEventListener('click', captureGeolocation);

    if (geoCoordinateInput && geoCoordinateInput.value.trim() !== '') {
        setGeoHelp('Coordenada restaurada do rascunho. Capture novamente se nao estiver no local da instalacao.', 'warning');
    }
}

if (geoCoordinateInput) {
    geoCoordinateInput.addEventListener('input', () => {
        const parsed = parseCoordinates(geoCoordinateInput.value);

        if (parsed) {
            setGeoHelp('Coordenada informada manualmente. Confira no mapa se necessário.', 'success');
        } else if (geoCoordinateInput.value.trim() !== '') {
            setGeoHelp('Formato esperado: latitude,longitude. Exemplo: -20.850552,-42.803886', 'warning');
        }

        updateGeoMapButton();
        if (geoCoordinateInput.form) {
            scheduleDraftSave(geoCoordinateInput.form);
        }
    });
}

updateGeoMapButton();

const autosaveForms = document.querySelectorAll('[data-autosave-form]');
const cpfHelp = cpfInput ? cpfInput.closest('.field')?.querySelector('[data-live-feedback="cpf"]') : null;
const loginHelp = loginInput ? loginInput.closest('.field')?.querySelector('[data-live-feedback="login"]') : null;
const systemLoginHelp = systemLoginInput ? systemLoginInput.closest('.field')?.querySelector('[data-live-feedback="system-login"]') : null;

if (loginInput) {
    loginInput.addEventListener('input', () => {
        const normalized = normalizeLoginValue(loginInput.value);

        if (loginInput.value !== normalized) {
            loginInput.value = normalized;
        }
    });
}

applyLiveValidation(cpfInput, validateCpfValue, (value) => String(value || '').replace(/\D+/g, '').slice(0, 14));
applyLiveValidation(document.querySelector('[data-phone-input]'), validatePhoneValue, formatPhoneValue);
applyLiveValidation(document.querySelector('[data-email-input]'), validateEmailValue);
applyLiveValidation(loginInput, (value) => {
    const normalized = normalizeLoginValue(value);

    if (!normalized) {
        return { valid: true, message: '' };
    }

    return /^[a-z0-9_.-]+$/.test(normalized)
        ? { valid: true, message: '' }
        : { valid: false, message: 'Login invalido. Use letras minusculas, numeros, ponto, hifen ou underscore.' };
}, normalizeLoginValue);
applyLiveValidation(systemLoginInput, (value) => {
    const normalized = String(value || '').trim().toLowerCase();

    if (!normalized) {
        return { valid: true, message: '' };
    }

    return /^[a-z0-9_.@-]+$/.test(normalized)
        ? { valid: true, message: '' }
        : { valid: false, message: 'Informe um usuario ou e-mail valido.' };
}, (value) => String(value || '').trim().toLowerCase());

if (cpfInput) {
    cpfInput.addEventListener('input', () => {
        scheduleRemoteClientValidation('cpf_cnpj', cpfInput, cpfHelp, (value) => String(value || '').replace(/\D+/g, '').slice(0, 14), 11);
    });

    cpfInput.addEventListener('blur', () => {
        scheduleRemoteClientValidation('cpf_cnpj', cpfInput, cpfHelp, (value) => String(value || '').replace(/\D+/g, '').slice(0, 14), 11, 0);
    });
}

if (loginInput) {
    loginInput.addEventListener('input', () => {
        scheduleRemoteClientValidation('login', loginInput, loginHelp, normalizeLoginValue, 3);
    });

    loginInput.addEventListener('blur', () => {
        scheduleRemoteClientValidation('login', loginInput, loginHelp, normalizeLoginValue, 3, 0);
    });
}

if (systemLoginInput) {
    systemLoginInput.addEventListener('input', () => {
        const normalized = String(systemLoginInput.value || '').trim().toLowerCase();

        if (systemLoginInput.value !== normalized) {
            systemLoginInput.value = normalized;
        }

        scheduleRemoteClientValidation('login', systemLoginInput, systemLoginHelp, (value) => String(value || '').trim().toLowerCase(), 3, 450, '/api/usuario/validar', true);
    });

    systemLoginInput.addEventListener('blur', () => {
        scheduleRemoteClientValidation('login', systemLoginInput, systemLoginHelp, (value) => String(value || '').trim().toLowerCase(), 3, 0, '/api/usuario/validar', true);
    });
}

if (acceptanceSelect) {
    acceptanceSelect.addEventListener('change', updateAcceptanceVisibility);
    if (remoteSignatureSelect) {
        remoteSignatureSelect.addEventListener('change', updateAcceptanceVisibility);
    }
    updateAcceptanceVisibility();
}

setupSignaturePad();
updatePlanOptions();
refreshPhotoQueue();
wirePhotoPicker(photoPickButton, photoInput, true);
wirePhotoPicker(photoCameraButton, photoCameraInput, false);

autosaveForms.forEach((form) => {
    wireAutosave(form);
});

if (acceptanceForm) {
    const acceptanceDocumentRequired = acceptanceForm.dataset.documentValidationRequired === '1';
    const acceptanceDocumentDigits = Math.max(1, Number.parseInt(acceptanceForm.dataset.documentValidationDigits || '3', 10) || 3);
    const publicSignatureRequired = acceptanceForm.dataset.signatureRequired === '1';

    if (acceptanceDocumentInput) {
        acceptanceDocumentInput.addEventListener('input', () => {
            const sanitized = String(acceptanceDocumentInput.value || '').replace(/\D+/g, '').slice(0, acceptanceDocumentDigits);
            if (acceptanceDocumentInput.value !== sanitized) {
                acceptanceDocumentInput.value = sanitized;
            }

            if (acceptanceDocumentHelp) {
                acceptanceDocumentHelp.textContent = sanitized.length > 0
                    ? `${sanitized.length}/${acceptanceDocumentDigits} dígitos informados.`
                    : 'Digite apenas os primeiros dígitos para confirmar a identidade documentada.';
                acceptanceDocumentHelp.dataset.tone = sanitized.length === acceptanceDocumentDigits ? 'success' : 'neutral';
            }
        });
    }

    acceptanceForm.addEventListener('submit', (event) => {
        if (!acceptanceSelect || !acceptanceSelect.checked) {
            event.preventDefault();
            if (acceptanceDocumentHelp) {
                acceptanceDocumentHelp.textContent = 'Confirme o aceite para concluir.';
                acceptanceDocumentHelp.dataset.tone = 'warning';
            }
            const acceptanceChoice = acceptanceSelect?.closest('[data-acceptance-choice]');
            if (acceptanceChoice instanceof HTMLElement) {
                acceptanceChoice.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
            if (typeof acceptanceSelect.focus === 'function') {
                acceptanceSelect.focus({ preventScroll: true });
            }
            return;
        }

        const remoteSignatureEnabled = Boolean(remoteSignatureSelect && remoteSignatureSelect.checked);
        if (remoteSignatureEnabled && remoteSignatureReason && String(remoteSignatureReason.value || '').trim() === '') {
            event.preventDefault();
            remoteSignatureReason.focus({ preventScroll: true });
            remoteSignatureReason.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }

        if (acceptanceDocumentRequired && acceptanceDocumentInput) {
            const sanitized = String(acceptanceDocumentInput.value || '').replace(/\D+/g, '').slice(0, acceptanceDocumentDigits);

            if (sanitized.length !== acceptanceDocumentDigits) {
                event.preventDefault();
                if (acceptanceDocumentHelp) {
                    acceptanceDocumentHelp.textContent = `Informe os primeiros ${acceptanceDocumentDigits} dígitos do CPF/CNPJ para continuar.`;
                    acceptanceDocumentHelp.dataset.tone = 'warning';
                }
                acceptanceDocumentInput.focus({ preventScroll: true });
                acceptanceDocumentInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }

            acceptanceDocumentInput.value = sanitized;
        }

        if ((publicSignatureRequired || (signatureInput && signaturePad && !remoteSignatureEnabled)) && signatureInput) {
            const hasSignature = String(signatureInput.value || '').trim() !== '';
            if (!hasSignature) {
                event.preventDefault();
                if (signatureHelp) {
                    signatureHelp.textContent = 'Desenhe a assinatura antes de concluir.';
                    signatureHelp.dataset.tone = 'warning';
                }
                if (signatureCanvas instanceof HTMLElement) {
                    signatureCanvas.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
                return;
            }
        }
    });
}

document.querySelectorAll('[data-close-page]').forEach((button) => {
    button.addEventListener('click', () => {
        if (window.history.length > 1) {
            window.history.back();
            return;
        }

        window.location.href = buildAppUrl('/');
    });
});

document.querySelectorAll('[data-pppoe-secret-toggle]').forEach((button) => {
    const container = button.closest('.pppoe-secret');
    const input = container?.querySelector('[data-pppoe-secret-input]');
    const defaultLabel = button.getAttribute('data-pppoe-secret-label') || 'Mostrar senha';

    if (!(input instanceof HTMLInputElement)) {
        return;
    }

    const showSecret = () => {
        input.type = 'text';
        button.textContent = 'Ocultar senha';
    };

    const hideSecret = () => {
        input.type = 'password';
        button.textContent = defaultLabel;
    };

    button.addEventListener('click', () => {
        if (input.type === 'password') {
            showSecret();
            return;
        }

        hideSecret();
    });

    button.addEventListener('pointerdown', showSecret);
    button.addEventListener('pointerup', hideSecret);
    button.addEventListener('pointerleave', hideSecret);
    button.addEventListener('pointercancel', hideSecret);
});

const permissionEditor = document.querySelector('[data-permission-editor]');

if (permissionEditor instanceof HTMLElement) {
    const rowsContainer = permissionEditor.querySelector('[data-permission-rows]');
    const template = permissionEditor.querySelector('[data-permission-row-template]');
    const addButton = permissionEditor.querySelector('[data-permission-add]');

    const bindPermissionRow = (row) => {
        const removeButton = row.querySelector('[data-permission-remove]');
        if (removeButton instanceof HTMLButtonElement) {
            removeButton.addEventListener('click', () => {
                const rows = rowsContainer?.querySelectorAll('.permissions-row') || [];
                if (rows.length <= 1) {
                    row.querySelectorAll('input').forEach((input) => {
                        if (input.type === 'checkbox') {
                            input.checked = input.name === 'permission_tecnico[]';
                            return;
                        }

                        input.value = '';
                    });
                    return;
                }

                row.remove();
            });
        }
    };

    permissionEditor.querySelectorAll('.permissions-row').forEach((row) => bindPermissionRow(row));

    if (rowsContainer && template instanceof HTMLTemplateElement && addButton instanceof HTMLButtonElement) {
        addButton.addEventListener('click', () => {
            const nextIndex = rowsContainer.querySelectorAll('.permissions-row').length;
            const html = template.innerHTML.replaceAll('__INDEX__', String(nextIndex));
            const wrapper = document.createElement('div');
            wrapper.innerHTML = html.trim();
            const row = wrapper.firstElementChild;
            if (row) {
                bindPermissionRow(row);
                rowsContainer.appendChild(row);
            }
        });
    }
}

async function copyTextToClipboard(text) {
    const normalizedText = String(text || '').trim();

    if (!normalizedText) {
        throw new Error('Texto vazio.');
    }

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(normalizedText);
        return;
    }

    const textarea = document.createElement('textarea');
    textarea.value = normalizedText;
    textarea.setAttribute('readonly', 'readonly');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const successful = document.execCommand('copy');
    document.body.removeChild(textarea);

    if (!successful) {
        throw new Error('Falha ao copiar.');
    }
}

document.querySelectorAll('[data-copy-text]').forEach((button) => {
    button.addEventListener('click', async () => {
        const originalLabel = button.dataset.copyLabel || button.textContent || 'Copiar';
        const copyText = button.getAttribute('data-copy-text') || '';

        try {
            await copyTextToClipboard(copyText);
            button.textContent = 'Copiado';
            button.disabled = true;
            window.setTimeout(() => {
                button.textContent = originalLabel;
                button.disabled = false;
            }, 1600);
        } catch (error) {
            const fallback = window.prompt('Copie o link abaixo:', copyText);
            if (fallback !== null) {
                button.textContent = 'Copiado';
                button.disabled = true;
                window.setTimeout(() => {
                    button.textContent = originalLabel;
                    button.disabled = false;
                }, 1600);
            }
        }
    });
});

document.querySelectorAll('form.integration-send-form').forEach((form) => {
    const submitControls = Array.from(form.querySelectorAll('button[type="submit"], input[type="submit"]'));
    let locked = false;

    const lockSubmitControls = () => {
        if (locked) {
            return;
        }

        locked = true;
        form.dataset.submitting = '1';
        form.setAttribute('aria-busy', 'true');

        submitControls.forEach((control) => {
            const element = control;
            if (!(element instanceof HTMLButtonElement) && !(element instanceof HTMLInputElement)) {
                return;
            }

            if (!element.dataset.originalLabel) {
                element.dataset.originalLabel = element instanceof HTMLInputElement ? (element.value || 'Enviar') : (element.textContent || 'Enviar');
            }

            if (element instanceof HTMLInputElement) {
                element.value = 'Enviando...';
            } else {
                element.textContent = 'Enviando...';
            }

            element.disabled = true;
        });
    };

    form.addEventListener('submit', (event) => {
        if (event.defaultPrevented) {
            return;
        }

        if (locked) {
            event.preventDefault();
            return;
        }

        lockSubmitControls();
    });
});

document.querySelectorAll('[data-channel-choice]').forEach((choiceBlock) => {
    const hasRealEmail = choiceBlock.getAttribute('data-has-real-email') === '1';
    const allowTemporaryEmail = choiceBlock.getAttribute('data-allow-temporary-email') === '1';
    const whatsappCheckbox = choiceBlock.querySelector('[data-channel-whatsapp]');
    const emailCheckbox = choiceBlock.querySelector('[data-channel-email]');
    const form = choiceBlock.closest('form');
    const emailInput = form?.querySelector('[data-send-email-editable]');
    const emailNote = choiceBlock.querySelector('[data-send-email-note]') || form?.querySelector('[data-send-email-note]');

    if (whatsappCheckbox instanceof HTMLInputElement && !hasRealEmail) {
        whatsappCheckbox.checked = true;
        whatsappCheckbox.disabled = true;
    }

    if (emailCheckbox instanceof HTMLInputElement) {
        const syncEmailState = () => {
            const emailSelected = emailCheckbox.checked;
            if (emailInput instanceof HTMLInputElement) {
                emailInput.disabled = hasRealEmail ? !emailSelected : !allowTemporaryEmail;
            }

            if (emailNote instanceof HTMLElement) {
                if (!hasRealEmail) {
                    emailNote.textContent = allowTemporaryEmail
                        ? 'E-mail temporário usado apenas para este envio. Não altera o MkAuth.'
                        : 'Cliente não informou e-mail. Envio por e-mail indisponível.';
                    emailNote.dataset.tone = 'warning';
                } else if (emailSelected) {
                    emailNote.textContent = 'E-mail habilitado para este envio.';
                    emailNote.dataset.tone = 'neutral';
                } else {
                    emailNote.textContent = 'Você pode marcar o e-mail se quiser enviar também por esse canal.';
                    emailNote.dataset.tone = 'neutral';
                }
            }
        };

        syncEmailState();
        emailCheckbox.addEventListener('change', syncEmailState);
    }

    if (form instanceof HTMLFormElement) {
        form.addEventListener('submit', (event) => {
            if (!hasRealEmail) {
                if (allowTemporaryEmail) {
                    const emailSelected = emailCheckbox instanceof HTMLInputElement ? emailCheckbox.checked : false;
                    const emailValue = emailInput instanceof HTMLInputElement ? emailInput.value.trim() : '';

                    if (emailSelected && emailValue === '') {
                        event.preventDefault();
                        if (emailNote instanceof HTMLElement) {
                            emailNote.textContent = 'Informe um e-mail temporário antes de reenviar.';
                            emailNote.dataset.tone = 'warning';
                        }
                        if (emailInput instanceof HTMLInputElement) {
                            emailInput.focus({ preventScroll: true });
                        }
                        return;
                    }
                }

                if (whatsappCheckbox instanceof HTMLInputElement) {
                    whatsappCheckbox.checked = true;
                }
                return;
            }

            const whatsappSelected = whatsappCheckbox instanceof HTMLInputElement ? whatsappCheckbox.checked : false;
            const emailSelected = emailCheckbox instanceof HTMLInputElement ? emailCheckbox.checked : false;

            if (!whatsappSelected && !emailSelected) {
                event.preventDefault();
                if (emailNote instanceof HTMLElement) {
                    emailNote.textContent = 'Selecione WhatsApp, e-mail ou ambos antes de enviar.';
                    emailNote.dataset.tone = 'warning';
                }
                if (whatsappCheckbox instanceof HTMLInputElement) {
                    whatsappCheckbox.focus({ preventScroll: true });
                }
            }
        }, true);
    }
});

document.querySelectorAll('form[data-single-submit-form]').forEach((form) => {
    if (!(form instanceof HTMLFormElement)) {
        return;
    }

    const actionInput = form.querySelector('[data-process-action-input]');
    const continueInput = form.querySelector('[data-process-continue-input]');
    const submitButtons = Array.from(form.querySelectorAll('button[type="submit"]'));
    let submitted = false;

    submitButtons.forEach((button) => {
        button.addEventListener('click', () => {
            if (actionInput instanceof HTMLInputElement) {
                actionInput.value = button.getAttribute('data-process-action') || 'save';
            }
            if (continueInput instanceof HTMLInputElement && button.hasAttribute('data-process-continue')) {
                continueInput.value = button.getAttribute('data-process-continue') || 'migration_workspace';
            }
        });
    });

    form.addEventListener('submit', (event) => {
        if (submitted) {
            event.preventDefault();
            return;
        }

        submitted = true;
        form.setAttribute('aria-busy', 'true');
        submitButtons.forEach((button) => {
            if (!(button instanceof HTMLButtonElement)) {
                return;
            }
            button.disabled = true;
            button.dataset.originalLabel = button.textContent || 'Salvar';
            button.textContent = 'Salvando...';
        });
    });
});

document.querySelectorAll('[data-copy-value]').forEach((button) => {
    button.addEventListener('click', async () => {
        const value = button.getAttribute('data-copy-value') || '';
        const original = button.textContent || 'Copiar';
        try {
            await copyTextToClipboard(value);
            button.textContent = 'Copiado';
            window.setTimeout(() => { button.textContent = original; }, 1400);
        } catch (error) {
            window.prompt('Copie o valor:', value);
        }
    });
});

const migrationCancelDialog = document.querySelector('[data-migration-cancel-dialog]');
if (migrationCancelDialog instanceof HTMLDialogElement) {
    document.querySelectorAll('[data-open-migration-cancel]').forEach((button) => {
        button.addEventListener('click', () => {
            migrationCancelDialog.showModal();
            migrationCancelDialog.querySelector('textarea[name="reason"]')?.focus();
        });
    });
    migrationCancelDialog.querySelector('[data-close-migration-cancel]')?.addEventListener('click', () => migrationCancelDialog.close());
    migrationCancelDialog.addEventListener('click', (event) => {
        if (event.target === migrationCancelDialog) migrationCancelDialog.close();
    });
}

const clientHub = document.querySelector('[data-client-hub]');
if (clientHub instanceof HTMLElement) {
    const modal = clientHub.querySelector('[data-client-modal]');
    const dialog = modal?.querySelector('.client-detail-panel__dialog');
    const modalTitle = modal?.querySelector('[data-client-modal-title]');
    const modalBody = modal?.querySelector('[data-client-modal-body]');
    let activePanelTrigger = null;
    let activeRequestController = null;
    let activeRequestTimeout = null;
    const backgroundState = new Map();
    const requestedTimeout = Number.parseInt(clientHub.dataset.clientDetailTimeoutMs || '10000', 10);
    const detailTimeoutMs = Math.max(8000, Math.min(12000, Number.isFinite(requestedTimeout) ? requestedTimeout : 10000));

    const abortActiveRequest = () => {
        if (activeRequestTimeout !== null) {
            window.clearTimeout(activeRequestTimeout);
            activeRequestTimeout = null;
        }
        if (activeRequestController instanceof AbortController) {
            activeRequestController.abort();
            activeRequestController = null;
        }
    };

    const hideClientHubBackground = () => {
        Array.from(clientHub.children).forEach((element) => {
            if (!(element instanceof HTMLElement) || element === modal || element instanceof HTMLTemplateElement) {
                return;
            }
            backgroundState.set(element, {
                ariaHidden: element.getAttribute('aria-hidden'),
                inert: element.hasAttribute('inert'),
            });
            element.setAttribute('aria-hidden', 'true');
            element.setAttribute('inert', '');
        });
    };

    const restoreClientHubBackground = () => {
        backgroundState.forEach((state, element) => {
            if (state.ariaHidden === null) {
                element.removeAttribute('aria-hidden');
            } else {
                element.setAttribute('aria-hidden', state.ariaHidden);
            }
            if (!state.inert) {
                element.removeAttribute('inert');
            }
        });
        backgroundState.clear();
    };

    const closeClientPanel = (restoreFocus = true) => {
        abortActiveRequest();
        document.removeEventListener('keydown', handleClientModalKeydown);
        if (modal instanceof HTMLElement) {
            modal.hidden = true;
            modal.setAttribute('aria-hidden', 'true');
            modal.setAttribute('inert', '');
        }
        if (modalBody instanceof HTMLElement) modalBody.replaceChildren();
        if (modalTitle instanceof HTMLElement) modalTitle.textContent = '';
        document.body.classList.remove('client-panel-open');
        restoreClientHubBackground();
        const returnFocus = activePanelTrigger;
        activePanelTrigger = null;
        if (returnFocus instanceof HTMLElement) returnFocus.setAttribute('aria-expanded', 'false');
        if (restoreFocus && returnFocus instanceof HTMLElement) returnFocus.focus({ preventScroll: true });
    };

    const addDetail = (list, label, value) => {
        const normalized = value === null || value === undefined ? '' : String(value).trim();
        if (!normalized) {
            return;
        }
        const row = document.createElement('div');
        const term = document.createElement('dt');
        const description = document.createElement('dd');
        term.textContent = label;
        description.textContent = normalized;
        row.append(term, description);
        list.appendChild(row);
    };

    const renderConnection = (target, data) => {
        const list = document.createElement('dl');
        list.className = 'detail-list';
        addDetail(list, 'Sessão', data.online ? 'Online' : 'Offline');
        addDetail(list, 'Login', data.login);
        addDetail(list, 'Plano', data.plan);
        addDetail(list, 'Tecnologia', data.technology?.label);
        addDetail(list, 'IP atual', data.ip);
        addDetail(list, 'MAC / Caller-ID', data.mac);
        addDetail(list, 'NAS', data.nas);
        addDetail(list, 'Início da sessão', data.started_at);
        addDetail(list, 'Tempo conectado', Number.isFinite(Number(data.connected_seconds)) ? formatDuration(Number(data.connected_seconds)) : '');
        addDetail(list, 'Equipamento', data.equipment);
        addDetail(list, 'ONU/ONT', data.onu_ont);
        addDetail(list, 'Interface', data.interface);
        addDetail(list, 'Fonte', data.source);
        target.replaceChildren(list);
    };

    const renderFinancial = (target, data) => {
        const list = document.createElement('dl');
        list.className = 'detail-list';
        addDetail(list, 'Próximo vencimento', data.next_due?.datavenc);
        addDetail(list, 'Títulos em aberto', data.open_count);
        addDetail(list, 'Títulos vencidos', data.overdue_count);
        addDetail(list, 'Modalidade de cobrança', data.billing_type);
        addDetail(list, 'Conta de cobrança', data.billing_account);
        addDetail(list, 'Última atualização', data.last_update);
        addDetail(list, 'Fonte', data.source);
        target.replaceChildren(list);
    };

    const detailError = (message, retryable = true, sessionExpired = false) => {
        const error = new Error(message);
        error.retryable = retryable;
        error.sessionExpired = sessionExpired;
        return error;
    };

    const renderLazyError = (target, error) => {
        const alert = document.createElement('div');
        alert.className = 'alert alert--warning client-detail-load-error';
        const message = document.createElement('p');
        message.textContent = error instanceof Error ? error.message : 'Os detalhes não puderam ser carregados.';
        const actions = document.createElement('div');
        actions.className = 'client-detail-load-actions';
        if (error?.retryable !== false) {
            const retry = document.createElement('button');
            retry.className = 'button button--small';
            retry.type = 'button';
            retry.dataset.retryClientDetail = '1';
            retry.textContent = 'Tentar novamente';
            actions.appendChild(retry);
        }
        if (error?.sessionExpired === true) {
            const login = document.createElement('a');
            login.className = 'button button--small';
            login.href = `${document.body.dataset.basePath || ''}/login`;
            login.textContent = 'Ir para o login';
            actions.appendChild(login);
        }
        const close = document.createElement('button');
        close.className = 'button button--ghost button--small';
        close.type = 'button';
        close.dataset.closeClientPanel = '1';
        close.textContent = 'Fechar';
        actions.appendChild(close);
        alert.append(message, actions);
        target.replaceChildren(alert);
    };

    const loadLazyDetail = async () => {
        if (!(modalBody instanceof HTMLElement) || modal?.hidden) {
            return;
        }
        const target = modalBody.querySelector('[data-lazy-client-detail]');
        if (!(target instanceof HTMLElement)) return;

        abortActiveRequest();
        const controller = new AbortController();
        let timedOut = false;
        activeRequestController = controller;
        target.replaceChildren(Object.assign(document.createElement('p'), {
            className: 'page-description',
            textContent: target.dataset.lazyClientDetail === 'financial'
                ? 'Carregando detalhes financeiros...'
                : 'Carregando detalhes de conexão...',
        }));
        activeRequestTimeout = window.setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, detailTimeoutMs);

        try {
            const response = await fetch(target.dataset.url || '', {
                headers: { Accept: 'application/json' },
                credentials: 'same-origin',
                signal: controller.signal,
            });
            const responseUrl = new URL(response.url || window.location.href, window.location.href);
            if (response.redirected || /\/login\/?$/.test(responseUrl.pathname)) {
                throw detailError('Sua sessão expirou. Entre novamente para consultar os detalhes.', false, true);
            }
            const contentType = (response.headers.get('content-type') || '').toLowerCase();
            if (!contentType.includes('application/json')) {
                throw detailError('Os detalhes não puderam ser carregados porque o servidor retornou uma resposta inesperada.');
            }
            const body = await response.text();
            if (body.trim() === '') {
                throw detailError('Os detalhes não puderam ser carregados porque o servidor retornou uma resposta vazia.');
            }
            let payload;
            try {
                payload = JSON.parse(body);
            } catch (error) {
                throw detailError('Os detalhes não puderam ser carregados porque a resposta recebida é inválida.');
            }
            const successful = payload?.ok === true || payload?.status === 'success';
            if (!response.ok || !successful) {
                throw detailError(payload?.message || 'Os detalhes não puderam ser carregados.', payload?.retryable !== false);
            }
            if (target.dataset.lazyClientDetail === 'connection') {
                renderConnection(target, payload.data || {});
            } else {
                renderFinancial(target, payload.data || {});
            }
        } catch (error) {
            if (controller.signal.aborted && !timedOut) return;
            if (modal?.hidden || controller !== activeRequestController) return;
            if (timedOut) {
                renderLazyError(target, detailError(target.dataset.lazyClientDetail === 'financial'
                    ? 'Não foi possível carregar os dados financeiros no tempo esperado.'
                    : 'Não foi possível carregar os dados de conexão no tempo esperado.'));
            } else {
                const controlledError = error instanceof Error && typeof error.retryable === 'boolean'
                    ? error
                    : detailError(target.dataset.lazyClientDetail === 'financial'
                        ? 'Os detalhes financeiros não puderam ser carregados.'
                        : 'Os detalhes de conexão não puderam ser carregados.');
                renderLazyError(target, controlledError);
            }
        } finally {
            if (controller === activeRequestController) {
                if (activeRequestTimeout !== null) window.clearTimeout(activeRequestTimeout);
                activeRequestTimeout = null;
                activeRequestController = null;
            }
        }
    };

    function handleClientModalKeydown(event) {
        if (!(modal instanceof HTMLElement) || modal.hidden || !(dialog instanceof HTMLElement)) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            closeClientPanel();
            return;
        }
        if (event.key !== 'Tab') return;
        const focusable = Array.from(dialog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
            .filter((item) => item instanceof HTMLElement && !item.hidden);
        if (focusable.length === 0) {
            event.preventDefault();
            dialog.focus();
            return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog)) {
            event.preventDefault();
            first.focus();
        }
    }

    const openClientPanel = (key, trigger) => {
        if (!(modal instanceof HTMLElement) || !(dialog instanceof HTMLElement) || !(modalBody instanceof HTMLElement) || !(modalTitle instanceof HTMLElement)) return;
        const template = clientHub.querySelector(`template[data-client-panel-template="${CSS.escape(key)}"]`);
        if (!(template instanceof HTMLTemplateElement)) return;
        closeClientPanel(false);
        activePanelTrigger = trigger instanceof HTMLElement ? trigger : null;
        if (activePanelTrigger instanceof HTMLElement) activePanelTrigger.setAttribute('aria-expanded', 'true');
        modalTitle.textContent = template.dataset.clientPanelTitle || 'Detalhes';
        modalBody.replaceChildren(template.content.cloneNode(true));
        hideClientHubBackground();
        modal.removeAttribute('inert');
        modal.setAttribute('aria-hidden', 'false');
        modal.hidden = false;
        document.body.classList.add('client-panel-open');
        document.addEventListener('keydown', handleClientModalKeydown);
        dialog.focus();
        loadLazyDetail();
    };

    clientHub.querySelectorAll('[data-open-client-panel]').forEach((trigger) => {
        trigger.addEventListener('click', () => {
            const key = trigger.getAttribute('data-open-client-panel') || '';
            if (key === 'documents') {
                document.querySelector('#documents')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                return;
            }
            openClientPanel(key, trigger);
        });
    });

    modal?.addEventListener('click', async (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('[data-close-client-panel]')) {
            closeClientPanel();
            return;
        }
        if (target.closest('[data-retry-client-detail]')) {
            loadLazyDetail();
            return;
        }
        const copyButton = target.closest('[data-copy-value]');
        if (copyButton instanceof HTMLElement) {
            const value = copyButton.getAttribute('data-copy-value') || '';
            const original = copyButton.textContent || 'Copiar';
            try {
                await copyTextToClipboard(value);
                copyButton.textContent = 'Copiado';
                window.setTimeout(() => { copyButton.textContent = original; }, 1400);
            } catch (error) {
                window.prompt('Copie o valor:', value);
            }
        }
    });
}

const migrationWorkspace = document.querySelector('[data-migration-workspace]');
if (migrationWorkspace instanceof HTMLElement) {
    const checklist = migrationWorkspace.querySelector('[data-process-steps]');
    const backdrop = migrationWorkspace.querySelector('.migration-checklist__backdrop');
    const openButton = migrationWorkspace.querySelector('[data-open-process-steps]');
    let checklistReturnFocus = null;

    const closeChecklist = () => {
        migrationWorkspace.classList.remove('is-checklist-open');
        if (backdrop instanceof HTMLButtonElement) backdrop.hidden = true;
        if (openButton instanceof HTMLButtonElement) openButton.setAttribute('aria-expanded', 'false');
        document.body.classList.remove('process-steps-open');
        if (checklistReturnFocus instanceof HTMLElement) checklistReturnFocus.focus({ preventScroll: true });
    };
    const openChecklist = () => {
        checklistReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        migrationWorkspace.classList.add('is-checklist-open');
        if (backdrop instanceof HTMLButtonElement) backdrop.hidden = false;
        if (openButton instanceof HTMLButtonElement) openButton.setAttribute('aria-expanded', 'true');
        document.body.classList.add('process-steps-open');
        checklist?.querySelector('a')?.focus({ preventScroll: true });
    };

    openButton?.addEventListener('click', openChecklist);
    migrationWorkspace.querySelectorAll('[data-close-process-steps]').forEach((button) => button.addEventListener('click', closeChecklist));
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && migrationWorkspace.classList.contains('is-checklist-open')) closeChecklist();
    });
}

function formatDuration(seconds) {
    const safeSeconds = Math.max(0, Math.floor(Number(seconds) || 0));
    const days = Math.floor(safeSeconds / 86400);
    const hours = Math.floor((safeSeconds % 86400) / 3600);
    const minutes = Math.floor((safeSeconds % 3600) / 60);
    return [days ? `${days}d` : '', hours ? `${hours}h` : '', `${minutes}min`].filter(Boolean).join(' ');
}

const simpleUpgradeForm = document.querySelector('[data-upgrade-simple-form]');
if (simpleUpgradeForm instanceof HTMLFormElement) {
    const planSelect = simpleUpgradeForm.querySelector('[data-simple-plan-select]');
    const operationOutput = simpleUpgradeForm.querySelector('[data-simple-operation]');
    const fidelityToggle = simpleUpgradeForm.querySelector('[data-fidelity-toggle]');
    const fidelityFields = simpleUpgradeForm.querySelector('[data-fidelity-fields]');
    const planSearch = simpleUpgradeForm.querySelector('[data-simple-plan-search]');
    const benefitConditions = simpleUpgradeForm.querySelector('[data-benefit-conditions]');
    const benefitFlags = Array.from(simpleUpgradeForm.querySelectorAll('[data-benefit-flag]'));
    const adhesionCharged = simpleUpgradeForm.querySelector('[data-adhesion-charged]');
    const adhesionBenefit = simpleUpgradeForm.querySelector('[data-adhesion-benefit]');
    const benefitInput = simpleUpgradeForm.querySelector('input[name="valor_beneficio"]');
    const benefitReasonInput = simpleUpgradeForm.querySelector('input[name="benefit_adjustment_reason"]');
    const automaticBenefitInput = simpleUpgradeForm.querySelector('[data-automatic-benefit-value]');
    const otherBenefitFields = simpleUpgradeForm.querySelector('[data-other-benefit-fields]');
    const otherBenefitInput = simpleUpgradeForm.querySelector('input[name="beneficio_outro_text"]');
    const otherBenefitValue = simpleUpgradeForm.querySelector('input[name="beneficio_outro_valor"]');
    const fidelityDescription = simpleUpgradeForm.querySelector('input[name="fidelity_benefit_description"]');
    const fidelityMonths = simpleUpgradeForm.querySelector('input[name="fidelidade_meses"]');
    let automaticFlags = {};
    let automaticValue = 0;
    let automaticFidelity = false;

    const parseSpeed = (raw) => {
        const match = String(raw || '').toLowerCase().match(/([0-9]+(?:[.,][0-9]+)?)\s*([kmg])?/);
        if (!match) return null;
        const value = Number(match[1].replace(',', '.'));
        if (!Number.isFinite(value)) return null;
        if (match[2] === 'g') return value * 1000;
        if (match[2] === 'k') return value / 1000;
        return value;
    };

    const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
    const formatValue = (value) => Math.max(0, Number(value) || 0).toFixed(2).replace('.', ',');
    const flagInput = (key) => benefitFlags.find((input) => input instanceof HTMLInputElement && input.dataset.benefitFlag === key);
    const selectedFlags = () => Object.fromEntries(benefitFlags.map((input) => [input.dataset.benefitFlag || '', Boolean(input.checked)]));
    const benefitDescription = (flags) => {
        const labels = [];
        if (flags.radio_to_fiber) labels.push('migração de tecnologia de rádio para fibra óptica');
        if (flags.adhesion_waiver) labels.push('isenção da taxa de adesão/instalação');
        if (flags.plan_upgrade) labels.push('upgrade de plano');
        if (flags.retention) labels.push('condição comercial especial para retenção');
        if (flags.other_benefit && otherBenefitInput instanceof HTMLInputElement && otherBenefitInput.value.trim()) labels.push(otherBenefitInput.value.trim());
        return labels.join(', ');
    };
    const updateBenefitFields = () => {
        const flags = selectedFlags();
        const otherSelected = Boolean(flags.other_benefit);
        if (otherBenefitFields instanceof HTMLElement) otherBenefitFields.hidden = !otherSelected;
        [otherBenefitInput, otherBenefitValue].forEach((field) => {
            if (field instanceof HTMLInputElement) field.disabled = !otherSelected;
        });
        if (otherBenefitInput instanceof HTMLInputElement) {
            otherBenefitInput.required = otherSelected;
            if (!otherSelected) otherBenefitInput.value = '';
        }
        if (otherBenefitValue instanceof HTMLInputElement && !otherSelected) otherBenefitValue.value = '0,00';

        const fidelitySelected = fidelityToggle instanceof HTMLInputElement && fidelityToggle.checked;
        if (fidelityFields instanceof HTMLElement) fidelityFields.hidden = !fidelitySelected;
        fidelityFields?.querySelectorAll('input, select, textarea').forEach((field) => {
            if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement) field.disabled = !fidelitySelected;
        });
        if (fidelityDescription instanceof HTMLInputElement) {
            fidelityDescription.required = fidelitySelected;
            if (fidelitySelected && !fidelityDescription.value.trim()) fidelityDescription.value = benefitDescription(flags);
        }
        if (fidelityMonths instanceof HTMLInputElement) fidelityMonths.required = fidelitySelected;

        const defaultValue = Number(benefitConditions?.dataset.adhesionDefault || 0);
        const waived = Boolean(flags.adhesion_waiver);
        const finalValue = benefitInput instanceof HTMLInputElement ? parseMoneyFieldValue(benefitInput.value) : 0;
        if (adhesionCharged instanceof HTMLElement) adhesionCharged.textContent = `Valor cobrado: ${money.format(waived ? 0 : defaultValue)}`;
        if (adhesionBenefit instanceof HTMLElement) adhesionBenefit.textContent = `Benefício concedido: ${money.format(finalValue)}`;

        const flagChanged = Object.keys(automaticFlags).some((key) => Boolean(flags[key]) !== Boolean(automaticFlags[key]));
        const valueChanged = Math.abs(finalValue - automaticValue) > 0.009;
        const fidelityChanged = fidelitySelected !== automaticFidelity;
        if (benefitReasonInput instanceof HTMLInputElement) benefitReasonInput.required = flagChanged || valueChanged || fidelityChanged;
    };

    const updateOperation = (resetSelection = false) => {
        if (!(planSelect instanceof HTMLSelectElement) || !(operationOutput instanceof HTMLElement)) return;
        const option = planSelect.selectedOptions[0];
        if (!(option instanceof HTMLOptionElement) || !option.value) {
            operationOutput.textContent = 'Selecione um plano';
            automaticFlags = {};
            automaticValue = 0;
            automaticFidelity = false;
            updateBenefitFields();
            return;
        }
        const currentPlan = simpleUpgradeForm.dataset.currentPlan || '';
        const currentFamily = simpleUpgradeForm.dataset.currentFamily || '';
        const newFamily = option.dataset.planFamily || '';
        const currentSpeed = parseSpeed(simpleUpgradeForm.dataset.currentSpeed);
        const newSpeed = parseSpeed(option.dataset.planSpeed);
        const currentValue = Number(simpleUpgradeForm.dataset.currentValue || 0);
        const newValue = Number(option.dataset.planValue || 0);
        const changed = option.value.toLowerCase() !== currentPlan.toLowerCase();
        const increased = changed && ((currentSpeed !== null && newSpeed !== null && newSpeed > currentSpeed) || newValue > currentValue + 0.009);
        const radioToFiber = currentFamily === 'radio' && newFamily === 'fibra';
        const waiverMode = benefitConditions?.dataset.waiverMode || 'disabled';
        automaticFlags = {
            radio_to_fiber: radioToFiber,
            adhesion_waiver: radioToFiber && waiverMode === 'automatic',
            plan_upgrade: increased,
            retention: false,
            other_benefit: false,
        };
        automaticValue = automaticFlags.adhesion_waiver ? Number(benefitConditions?.dataset.adhesionDefault || 0) : 0;
        automaticFidelity = automaticValue > 0
            && ((radioToFiber && simpleUpgradeForm.dataset.autoFidelityMigration === '1')
                || (increased && simpleUpgradeForm.dataset.autoFidelityUpgrade === '1'));
        let operation = '';
        if (changed) {
            if (currentFamily && newFamily && currentFamily !== newFamily) {
                operation = 'Migração';
            } else if (currentFamily && newFamily) {
                if (currentSpeed !== null && newSpeed !== null && currentSpeed !== newSpeed) {
                    operation = newSpeed > currentSpeed ? 'Upgrade' : 'Downgrade';
                } else if (currentValue !== newValue) {
                    operation = newValue > currentValue ? 'Upgrade' : 'Downgrade';
                }
            }
        }
        operationOutput.textContent = operation || 'Sem mudança efetiva — escolha outro plano';
        if (resetSelection) {
            benefitFlags.forEach((input) => {
                if (input instanceof HTMLInputElement) input.checked = Boolean(automaticFlags[input.dataset.benefitFlag || '']);
            });
            if (benefitInput instanceof HTMLInputElement) benefitInput.value = formatValue(automaticValue);
            if (automaticBenefitInput instanceof HTMLInputElement) automaticBenefitInput.value = formatValue(automaticValue);
            if (fidelityToggle instanceof HTMLInputElement) fidelityToggle.checked = automaticFidelity;
            if (benefitReasonInput instanceof HTMLInputElement) benefitReasonInput.value = '';
            if (otherBenefitInput instanceof HTMLInputElement) otherBenefitInput.value = '';
            if (otherBenefitValue instanceof HTMLInputElement) otherBenefitValue.value = '0,00';
            if (fidelityDescription instanceof HTMLInputElement) fidelityDescription.value = '';
            if (fidelityMonths instanceof HTMLInputElement) fidelityMonths.value = '12';
        }
        if (automaticBenefitInput instanceof HTMLInputElement) automaticBenefitInput.value = formatValue(automaticValue);
        updateBenefitFields();
    };

    const filterPlans = () => {
        if (!(planSearch instanceof HTMLInputElement) || !(planSelect instanceof HTMLSelectElement)) return;
        const query = planSearch.value.trim().toLocaleLowerCase('pt-BR');
        Array.from(planSelect.options).forEach((option, index) => {
            if (index === 0) return;
            option.hidden = query !== '' && !`${option.textContent || ''} ${option.dataset.planName || ''}`.toLocaleLowerCase('pt-BR').includes(query);
        });
    };

    planSelect?.addEventListener('change', () => updateOperation(true));
    fidelityToggle?.addEventListener('change', updateBenefitFields);
    benefitFlags.forEach((input) => input.addEventListener('change', updateBenefitFields));
    benefitInput?.addEventListener('input', updateBenefitFields);
    otherBenefitInput?.addEventListener('input', updateBenefitFields);
    otherBenefitValue?.addEventListener('input', updateBenefitFields);
    planSearch?.addEventListener('input', filterPlans);
    updateOperation();
    updateBenefitFields();
}

document.querySelectorAll('form[data-prevent-double-submit]').forEach((form) => {
    if (!(form instanceof HTMLFormElement)) return;
    let submitted = false;
    form.addEventListener('submit', (event) => {
        if (submitted) {
            event.preventDefault();
            return;
        }
        submitted = true;
        form.setAttribute('aria-busy', 'true');
        if (event.submitter instanceof HTMLButtonElement && event.submitter.name) {
            const submitValue = document.createElement('input');
            submitValue.type = 'hidden';
            submitValue.name = event.submitter.name;
            submitValue.value = event.submitter.value;
            form.appendChild(submitValue);
        }
        form.querySelectorAll('button[type="submit"]').forEach((button) => {
            if (!(button instanceof HTMLButtonElement)) return;
            const isSubmitter = event.submitter === button;
            button.disabled = true;
            if (isSubmitter) button.textContent = button.dataset.submitLabel || 'Enviando...';
        });
    });
});

const migrationActionMenus = Array.from(document.querySelectorAll('details[data-migration-actions-menu]'));
migrationActionMenus.forEach((menu) => {
    if (!(menu instanceof HTMLDetailsElement)) return;
    const summary = menu.querySelector('summary');
    const syncExpandedState = () => summary?.setAttribute('aria-expanded', menu.open ? 'true' : 'false');
    menu.addEventListener('toggle', () => {
        if (menu.open) {
            migrationActionMenus.forEach((candidate) => {
                if (candidate instanceof HTMLDetailsElement && candidate !== menu) candidate.open = false;
            });
        }
        syncExpandedState();
    });
    menu.querySelector('[role="menu"]')?.addEventListener('click', () => {
        menu.open = false;
    });
    syncExpandedState();
});
document.addEventListener('pointerdown', (event) => {
    migrationActionMenus.forEach((menu) => {
        if (menu instanceof HTMLDetailsElement && menu.open && !menu.contains(event.target)) menu.open = false;
    });
});
document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const openMenu = migrationActionMenus.find((menu) => menu instanceof HTMLDetailsElement && menu.open);
    if (!(openMenu instanceof HTMLDetailsElement)) return;
    openMenu.open = false;
    openMenu.querySelector('summary')?.focus();
});

const migrationAcceptanceForm = document.querySelector('[data-migration-acceptance-form]');
if (migrationAcceptanceForm instanceof HTMLFormElement) {
    const absentToggle = migrationAcceptanceForm.querySelector('[data-client-absent]');
    const remoteReason = migrationAcceptanceForm.querySelector('[data-remote-reason]');
    const localSignature = migrationAcceptanceForm.querySelector('[data-local-signature]');
    const updateAcceptanceMode = () => {
        const remote = absentToggle instanceof HTMLInputElement && absentToggle.checked;
        if (remoteReason instanceof HTMLElement) remoteReason.hidden = !remote;
        if (localSignature instanceof HTMLElement) localSignature.hidden = remote;
        const reasonInput = remoteReason?.querySelector('input, select, textarea');
        if (reasonInput instanceof HTMLInputElement || reasonInput instanceof HTMLSelectElement || reasonInput instanceof HTMLTextAreaElement) {
            reasonInput.required = remote;
            if (!remote) reasonInput.value = '';
        }
    };
    absentToggle?.addEventListener('change', updateAcceptanceMode);
    updateAcceptanceMode();
}

const connectionChecker = document.querySelector('[data-connection-checker]');
if (connectionChecker instanceof HTMLElement) {
    const checkButton = document.querySelector('[data-check-connection]');
    const status = connectionChecker.querySelector('[data-connection-status]');
    const ip = connectionChecker.querySelector('[data-connection-ip]');
    const checked = connectionChecker.querySelector('[data-connection-checked]');
    const offlineException = document.querySelector('[data-offline-exception]');
    const checkConnection = async () => {
        const endpoint = connectionChecker.dataset.connectionUrl || '';
        if (!endpoint || !(checkButton instanceof HTMLButtonElement)) return;
        checkButton.disabled = true;
        const originalLabel = checkButton.textContent;
        checkButton.textContent = 'Verificando...';
        try {
            const separator = endpoint.includes('?') ? '&' : '?';
            const response = await fetch(`${endpoint}${separator}_t=${Date.now()}`, {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: { Accept: 'application/json' },
            });
            const payload = await response.json();
            if (!response.ok || payload.status !== 'success') throw new Error(payload.message || 'Consulta indisponível.');
            const online = payload.online === true;
            if (status instanceof HTMLElement) status.textContent = online ? 'PPPoE online' : 'PPPoE offline ou indisponível';
            if (ip instanceof HTMLElement) {
                ip.hidden = !online;
                ip.textContent = `IP: ${payload.connection?.session?.framedipaddress || '-'}`;
            }
            if (checked instanceof HTMLElement) {
                const checkedAt = payload.connection?.checked_at ? new Date(payload.connection.checked_at) : new Date();
                const time = checkedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
                checked.textContent = `${online ? 'Verificado' : 'Última verificação'} às ${time} · origem: Radius MkAuth`;
            }
            if (offlineException instanceof HTMLElement) offlineException.hidden = online;
        } catch (error) {
            if (status instanceof HTMLElement) status.textContent = 'PPPoE offline ou indisponível';
            if (checked instanceof HTMLElement) checked.textContent = error instanceof Error ? error.message : 'Não foi possível consultar agora.';
            if (offlineException instanceof HTMLElement) offlineException.hidden = false;
        } finally {
            checkButton.disabled = false;
            checkButton.textContent = originalLabel || 'Verificar conexão agora';
        }
    };
    checkButton?.addEventListener('click', checkConnection);
}

document.querySelectorAll('[data-migration-evidence-uploader]').forEach((uploader) => {
    if (!(uploader instanceof HTMLElement)) return;
    const inputs = Array.from(uploader.querySelectorAll('[data-migration-evidence-input]'))
        .filter((input) => input instanceof HTMLInputElement);
    const preview = uploader.querySelector('[data-migration-evidence-preview]');
    let previewUrls = [];
    const renderEvidencePreview = () => {
        if (!(preview instanceof HTMLElement)) return;
        previewUrls.forEach((url) => URL.revokeObjectURL(url));
        previewUrls = [];
        preview.replaceChildren();
        inputs.forEach((input, inputIndex) => {
            Array.from(input.files || []).forEach((file, fileIndex) => {
                const card = document.createElement('article');
                card.className = 'migration-evidence-preview__item';
                if (file.type.startsWith('image/')) {
                    const image = document.createElement('img');
                    const url = URL.createObjectURL(file);
                    previewUrls.push(url);
                    image.src = url;
                    image.alt = `Prévia de ${file.name}`;
                    card.append(image);
                } else {
                    const fileType = document.createElement('span');
                    fileType.className = 'migration-evidence-preview__file';
                    fileType.textContent = 'PDF';
                    card.append(fileType);
                }
                const name = document.createElement('small');
                name.textContent = file.name;
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'button button--ghost button--small';
                remove.textContent = 'Remover';
                remove.addEventListener('click', () => {
                    const transfer = new DataTransfer();
                    Array.from(input.files || []).forEach((candidate, candidateIndex) => {
                        if (candidateIndex !== fileIndex) transfer.items.add(candidate);
                    });
                    input.files = transfer.files;
                    renderEvidencePreview();
                });
                card.append(name, remove);
                card.dataset.source = `${inputIndex}:${fileIndex}`;
                preview.append(card);
            });
        });
    };
    inputs.forEach((input) => input.addEventListener('change', renderEvidencePreview));
});

const contractScanner = document.querySelector('[data-contract-scanner]');
if (contractScanner instanceof HTMLFormElement) {
    const input = contractScanner.querySelector('[data-scanner-input]');
    const preview = contractScanner.querySelector('[data-scanner-preview]');
    const orderInput = contractScanner.querySelector('[data-scanner-order]');
    const rotationsInput = contractScanner.querySelector('[data-scanner-rotations]');
    let pages = [];
    const syncScannerState = () => {
        if (orderInput instanceof HTMLInputElement) orderInput.value = JSON.stringify(pages.length ? pages.map((page) => page.index) : [-1]);
        if (rotationsInput instanceof HTMLInputElement) rotationsInput.value = JSON.stringify(Object.fromEntries(pages.map((page) => [page.index, page.rotation])));
    };
    const renderScanner = () => {
        if (!(preview instanceof HTMLElement)) return;
        preview.replaceChildren();
        pages.forEach((page, position) => {
            const card = document.createElement('article');
            card.className = 'scanner-page';
            const visual = page.file.type === 'application/pdf' ? document.createElement('div') : document.createElement('img');
            if (visual instanceof HTMLImageElement) {
                visual.src = page.url;
                visual.alt = `Prévia da página ${position + 1}`;
                visual.style.transform = `rotate(${page.rotation}deg)`;
            } else {
                visual.className = 'scanner-page__pdf';
                visual.textContent = 'PDF';
            }
            const name = document.createElement('strong');
            name.textContent = `${position + 1}. ${page.file.name}`;
            const actions = document.createElement('div');
            [['↑', -1], ['↓', 1]].forEach(([label, delta]) => {
                const button = document.createElement('button');
                button.type = 'button'; button.className = 'button button--ghost button--small'; button.textContent = String(label);
                button.setAttribute('aria-label', delta < 0 ? 'Mover página para cima' : 'Mover página para baixo');
                button.addEventListener('click', () => { const target = position + Number(delta); if (target < 0 || target >= pages.length) return; [pages[position], pages[target]] = [pages[target], pages[position]]; renderScanner(); });
                actions.appendChild(button);
            });
            const rotate = document.createElement('button');
            rotate.type = 'button'; rotate.className = 'button button--ghost button--small'; rotate.textContent = 'Girar';
            rotate.addEventListener('click', () => { page.rotation = (page.rotation + 90) % 360; renderScanner(); });
            const remove = document.createElement('button');
            remove.type = 'button'; remove.className = 'button button--ghost button--small'; remove.textContent = 'Remover';
            remove.addEventListener('click', () => { URL.revokeObjectURL(page.url); pages.splice(position, 1); renderScanner(); });
            actions.append(rotate, remove);
            card.append(visual, name, actions);
            preview.appendChild(card);
        });
        syncScannerState();
    };
    input?.addEventListener('change', () => {
        pages.forEach((page) => URL.revokeObjectURL(page.url));
        pages = Array.from(input.files || []).map((file, index) => ({ file, index, rotation: 0, url: URL.createObjectURL(file) }));
        renderScanner();
    });
}

const focusOnLoad = document.querySelector('[data-focus-field]') || document.querySelector('[data-focus-on-load]');
if (focusOnLoad instanceof HTMLElement) {
    focusOnLoad.focus({ preventScroll: false });
}

// Barra inferior mobile: painel "Mais" com os itens que não cabem nos 4 fixos.
(() => {
    const toggle = document.querySelector('[data-nav-more-toggle]');
    const panel = document.querySelector('[data-nav-more-panel]');
    if (!(toggle instanceof HTMLElement) || !(panel instanceof HTMLElement)) {
        return;
    }
    const setOpen = (open) => {
        panel.hidden = !open;
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    toggle.addEventListener('click', (event) => {
        event.stopPropagation();
        setOpen(panel.hidden);
    });
    document.addEventListener('click', (event) => {
        if (!panel.hidden && event.target instanceof Node && !panel.contains(event.target)) {
            setOpen(false);
        }
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !panel.hidden) {
            setOpen(false);
            toggle.focus();
        }
    });
})();

// Painel do assistente (só interface): abre pelo selo IA (desktop) ou botão flutuante (mobile);
// fecha com Esc, clique fora ou X. Ctrl K foca a busca do painel quando ele está aberto.
const aiPanel = document.querySelector('[data-ai-panel]');
const aiBackdrop = document.querySelector('[data-ai-backdrop]');
const aiOpeners = Array.from(document.querySelectorAll('[data-ai-open]'));
let aiLastOpener = null;
const setAiOpen = (open, opener) => {
    if (!(aiPanel instanceof HTMLElement)) {
        return;
    }
    aiPanel.hidden = !open;
    if (aiBackdrop instanceof HTMLElement) {
        aiBackdrop.hidden = !open;
    }
    if (open) {
        aiLastOpener = opener instanceof HTMLElement ? opener : null;
        const input = aiPanel.querySelector('[data-ai-search]');
        if (input instanceof HTMLElement) {
            input.focus();
        }
    } else if (aiLastOpener instanceof HTMLElement && aiLastOpener.offsetParent !== null) {
        aiLastOpener.focus();
    }
};
aiOpeners.forEach((el) => el.addEventListener('click', () => setAiOpen(true, el)));
document.querySelectorAll('[data-ai-close]').forEach((el) => el.addEventListener('click', () => setAiOpen(false)));
if (aiBackdrop instanceof HTMLElement) {
    aiBackdrop.addEventListener('click', () => setAiOpen(false));
}
document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && aiPanel instanceof HTMLElement && !aiPanel.hidden) {
        setAiOpen(false);
    }
});

// Ctrl K (ou Cmd K) foca a busca global em qualquer página.
document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
        const panelOpen = aiPanel instanceof HTMLElement && !aiPanel.hidden;
        const selector = panelOpen ? '[data-ai-search]' : '[data-global-search] input';
        const input = Array.from(document.querySelectorAll(selector)).find((el) => el.offsetParent !== null);
        if (input instanceof HTMLElement) {
            event.preventDefault();
            input.focus();
            if (input instanceof HTMLInputElement) {
                input.select();
            }
        }
    }
});

// Sugestões locais de rede na busca global. Gestor/admin veem tudo; técnico recebe só destinos de leitura (filtrado no servidor).
document.querySelectorAll('[data-network-search]').forEach((form) => {
    const input = form.querySelector('input[name="q"]');
    if (!input) return;
    const list = document.createElement('div');
    list.className = 'network-search-results'; list.hidden = true; list.setAttribute('aria-live', 'polite');
    form.style.position = 'relative'; form.appendChild(list);
    let timer, generation = 0;
    input.addEventListener('input', () => {
        clearTimeout(timer); const token = ++generation; list.replaceChildren(); list.hidden = true;
        const q = input.value.trim(); if (q.length < 2) return;
        timer = setTimeout(async () => {
            try {
                const response = await fetch(form.dataset.networkSearch + '?q=' + encodeURIComponent(q), {credentials:'same-origin', headers:{Accept:'application/json'}});
                if (!response.ok) return;
                const result = await response.json(); if (generation !== token || !result.ok) return;
                const TIPO = {onu:'ONU', equipamento:'Equipamento', telemetria:'Telemetria', cto:'CTO', pon:'PON', cliente:'Cliente'};
                result.data.forEach((item) => {
                    const a = document.createElement('a'); a.href = item.url;
                    if (item.tipo && TIPO[item.tipo]) { const tag = document.createElement('small'); tag.className = 'network-search-results__tipo'; tag.textContent = TIPO[item.tipo]; a.appendChild(tag); }
                    const title = document.createElement('span'); title.textContent = item.titulo; a.appendChild(title);
                    if (item.detalhe) { const d = document.createElement('small'); d.className = 'network-search-results__detalhe'; d.textContent = item.detalhe; a.appendChild(d); }
                    list.appendChild(a);
                });
                list.hidden = list.childElementCount === 0;
            } catch (_) { list.hidden = true; }
        }, 250);
    });
    input.addEventListener('keydown', (event) => { if (event.key === 'Escape') { generation++; list.hidden = true; } });
    document.addEventListener('click', (event) => { if (!form.contains(event.target)) { generation++; list.hidden = true; } });
});

// Após os demais listeners para respeitar aceite, assinatura e validação de campos.
autosaveForms.forEach((form) => wireDraftSubmit(form));
