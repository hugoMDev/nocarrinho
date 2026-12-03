(() => {
  'use strict';

  const STORAGE_KEY = 'nocarrinho_state_v1';

  // Estado da aplicação
  let state = {
    budget: 0,
    items: []
  };

  // Estado de UI temporário
  let modalMode = 'manual'; // 'ocr' | 'manual' | 'edit'
  let editingItemId = null;
  let currentQty = 1;
  let mediaStream = null;
  let videoTrack = null;
  let torchEnabled = false;
  let isScanningOcr = false;
  let ocrWorker = null;
  let toastTimeout = null;

  // Formatador BRL
  const brlFormatter = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });

  // Elementos do DOM
  const els = {
    budgetInput: document.getElementById('budget-input'),
    headerItemCount: document.getElementById('header-item-count'),
    totalValue: document.getElementById('total-value'),
    remainingLabel: document.getElementById('remaining-label'),
    remainingValue: document.getElementById('remaining-value'),
    progressBar: document.getElementById('budget-progressbar'),
    progressFill: document.getElementById('progress-fill'),
    progressStatusText: document.getElementById('progress-status-text'),
    progressPercent: document.getElementById('progress-percent'),

    btnClearCart: document.getElementById('btn-clear-cart'),
    emptyState: document.getElementById('empty-state'),
    cartList: document.getElementById('cart-list'),

    btnManual: document.getElementById('btn-manual'),
    btnScan: document.getElementById('btn-scan'),

    // Scanner
    scannerOverlay: document.getElementById('scanner-overlay'),
    cameraVideo: document.getElementById('camera-video'),
    scannerReticle: document.getElementById('scanner-reticle'),
    btnCloseScanner: document.getElementById('btn-close-scanner'),
    btnTorch: document.getElementById('btn-torch'),
    btnCapture: document.getElementById('btn-capture'),
    captureLabel: document.getElementById('capture-label'),
    ocrStatus: document.getElementById('ocr-status'),
    ocrStatusText: document.getElementById('ocr-status-text'),
    ocrMiniFill: document.getElementById('ocr-mini-fill'),
    ocrCanvas: document.getElementById('ocr-canvas'),

    // Modal de Item
    itemModal: document.getElementById('item-modal'),
    itemModalTitle: document.getElementById('item-modal-title'),
    btnCloseItemModal: document.getElementById('btn-close-item-modal'),
    ocrPreviewCard: document.getElementById('ocr-preview-card'),
    ocrPreviewImg: document.getElementById('ocr-preview-img'),
    ocrRawText: document.getElementById('ocr-raw-text'),
    itemForm: document.getElementById('item-form'),
    inputName: document.getElementById('input-name'),
    inputPrice: document.getElementById('input-price'),
    btnQtyMinus: document.getElementById('btn-qty-minus'),
    btnQtyPlus: document.getElementById('btn-qty-plus'),
    qtyValue: document.getElementById('qty-value'),
    modalSubtotal: document.getElementById('modal-subtotal'),
    btnRescan: document.getElementById('btn-rescan'),
    btnSaveItem: document.getElementById('btn-save-item'),

    // Modal de Confirmação
    confirmModal: document.getElementById('confirm-modal'),
    confirmModalDesc: document.getElementById('confirm-modal-desc'),
    btnCancelClear: document.getElementById('btn-cancel-clear'),
    btnConfirmClear: document.getElementById('btn-confirm-clear'),

    // Toast
    toast: document.getElementById('toast')
  };

  /* ========================================================================
     Utilitários de Moeda, Validação e Persistência
     ======================================================================== */

  function formatBRL(value) {
    const num = Number.isFinite(value) ? value : 0;
    return brlFormatter.format(num);
  }

  function formatInputDecimal(value) {
    if (!Number.isFinite(value) || value <= 0) return '';
    return value.toFixed(2).replace('.', ',');
  }

  function parseCurrency(raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
    if (!raw || typeof raw !== 'string') return 0;

    let cleaned = raw.replace(/[^\d.,]/g, '').trim();
    if (!cleaned) return 0;

    // Se tem vírgula e ponto, assume ponto como milhar e vírgula como decimal (ex: 1.250,90)
    if (cleaned.includes(',') && cleaned.includes('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else if (cleaned.includes(',')) {
      cleaned = cleaned.replace(',', '.');
    }

    const parsed = parseFloat(cleaned);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) / 100 : 0;
  }

  function generateId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function loadState() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object') {
        state.budget = typeof parsed.budget === 'number' && parsed.budget >= 0 ? parsed.budget : 0;
        state.items = Array.isArray(parsed.items)
          ? parsed.items.filter(
              (it) =>
                it &&
                typeof it.name === 'string' &&
                typeof it.price === 'number' &&
                typeof it.qty === 'number' &&
                it.qty > 0
            )
          : [];
      }
    } catch (err) {
      console.warn('Falha ao ler localStorage:', err);
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn('Falha ao salvar no localStorage:', err);
    }
  }

  function showToast(message, isError = false) {
    if (toastTimeout) clearTimeout(toastTimeout);
    els.toast.textContent = message;
    els.toast.classList.toggle('toast-error', isError);
    els.toast.hidden = false;

    toastTimeout = setTimeout(() => {
      els.toast.hidden = true;
    }, 3200);
  }

  /* ========================================================================
     Renderização do Cabeçalho, Orçamento e Lista do Carrinho
     ======================================================================== */

  function calculateTotals() {
    const total = state.items.reduce((acc, item) => acc + item.price * item.qty, 0);
    const totalUnits = state.items.reduce((acc, item) => acc + item.qty, 0);
    return {
      total: Math.round(total * 100) / 100,
      totalUnits
    };
  }

  function renderHeader() {
    const { total, totalUnits } = calculateTotals();
    const budget = state.budget;

    els.totalValue.textContent = formatBRL(total);
    els.headerItemCount.textContent =
      totalUnits === 1 ? '1 item no carrinho' : `${totalUnits} itens no carrinho`;

    // Limpa classes de estado
    els.remainingValue.classList.remove('is-safe', 'is-warning', 'is-danger');
    els.progressFill.classList.remove('status-safe', 'status-warning', 'status-danger');

    if (budget <= 0) {
      els.remainingLabel.textContent = 'Saldo Restante';
      els.remainingValue.textContent = '—';
      els.progressFill.style.width = '0%';
      els.progressFill.classList.add('status-safe');
      els.progressBar.setAttribute('aria-valuenow', '0');
      els.progressPercent.textContent = '0%';
      els.progressStatusText.textContent = 'Defina seu orçamento acima';
      return;
    }

    const remaining = Math.round((budget - total) * 100) / 100;
    const rawPercent = (total / budget) * 100;
    const clampedWidth = Math.min(rawPercent, 100);
    const displayPercent = Math.round(rawPercent);

    els.progressFill.style.width = `${clampedWidth.toFixed(1)}%`;
    els.progressBar.setAttribute('aria-valuenow', String(Math.min(displayPercent, 100)));
    els.progressPercent.textContent = `${displayPercent}%`;

    if (rawPercent > 95 || remaining < 0) {
      els.progressFill.classList.add('status-danger');
      els.remainingValue.classList.add('is-danger');
      if (remaining < 0) {
        els.remainingLabel.textContent = 'Orçamento Excedido';
        els.remainingValue.textContent = `-${formatBRL(Math.abs(remaining))}`;
        els.progressStatusText.textContent = 'Atenção: orçamento estourado!';
      } else {
        els.remainingLabel.textContent = 'Saldo Restante';
        els.remainingValue.textContent = formatBRL(remaining);
        els.progressStatusText.textContent = 'Quase no limite do orçamento!';
      }
    } else if (rawPercent > 75) {
      els.progressFill.classList.add('status-warning');
      els.remainingValue.classList.add('is-warning');
      els.remainingLabel.textContent = 'Saldo Restante';
      els.remainingValue.textContent = formatBRL(remaining);
      els.progressStatusText.textContent = 'Atenção: mais de 75% utilizado';
    } else {
      els.progressFill.classList.add('status-safe');
      els.remainingValue.classList.add('is-safe');
      els.remainingLabel.textContent = 'Saldo Restante';
      els.remainingValue.textContent = formatBRL(remaining);
      els.progressStatusText.textContent = 'Dentro do orçamento';
    }
  }

  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderCart() {
    const hasItems = state.items.length > 0;
    els.emptyState.hidden = hasItems;
    els.btnClearCart.hidden = !hasItems;

    if (!hasItems) {
      els.cartList.innerHTML = '';
      renderHeader();
      return;
    }

    const fragment = document.createDocumentFragment();

    state.items.forEach((item) => {
      const subtotal = item.price * item.qty;
      const li = document.createElement('li');
      li.className = 'cart-item';
      li.dataset.id = item.id;

      li.innerHTML = `
        <div class="cart-item-top">
          <div class="cart-item-info">
            <h3 class="cart-item-name">${escapeHtml(item.name)}</h3>
            <div class="cart-item-meta">
              <span class="qty-badge">${item.qty}x</span>
              <span>${formatBRL(item.price)} un.</span>
            </div>
          </div>
          <strong class="cart-item-subtotal">${formatBRL(subtotal)}</strong>
        </div>
        <div class="cart-item-actions">
          <div class="inline-qty-controls" role="group" aria-label="Alterar quantidade de ${escapeHtml(item.name)}">
            <button type="button" class="inline-qty-btn" data-action="dec" aria-label="Diminuir quantidade">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                <path d="M5 12h14"></path>
              </svg>
            </button>
            <button type="button" class="inline-qty-btn" data-action="inc" aria-label="Aumentar quantidade">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                <path d="M12 5v14M5 12h14"></path>
              </svg>
            </button>
          </div>
          <div class="item-btn-group">
            <button type="button" class="btn-item-action" data-action="edit" aria-label="Editar ${escapeHtml(item.name)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M12 20h9"></path>
                <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
              </svg>
              <span>Editar</span>
            </button>
            <button type="button" class="btn-item-action btn-item-remove" data-action="remove" aria-label="Remover ${escapeHtml(item.name)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                <path d="M10 11v6M14 11v6"></path>
              </svg>
              <span>Remover</span>
            </button>
          </div>
        </div>
      `;

      fragment.appendChild(li);
    });

    els.cartList.innerHTML = '';
    els.cartList.appendChild(fragment);
    renderHeader();
  }

  /* ========================================================================
     Extração Inteligente via Regex (Preço e Nome do Produto)
     ======================================================================== */

  function parseShelfLabel(rawText) {
    if (!rawText || typeof rawText !== 'string') {
      return { name: '', price: 0 };
    }

    const normalized = rawText
      .replace(/\r/g, '\n')
      .replace(/[|]/g, ' ')
      .trim();

    let matchedRaw = '';
    let priceValue = 0;

    // 1. Prioridade: padrões com símbolo monetário (R$ 12,90 | RS 12,90 | $ 12.90)
    const currencyRegex = /(?:R\s*\$|R\s*S|R5|\$)\s*(\d{1,4}(?:\.\d{3})*\s*[,.]\s*\d{2})/gi;
    const currencyMatches = [...normalized.matchAll(currencyRegex)];

    if (currencyMatches.length > 0) {
      // Escolhe o primeiro valor monetário válido encontrado
      const best = currencyMatches[0];
      matchedRaw = best[0];
      priceValue = parseCurrency(best[1].replace(/\s+/g, ''));
    } else {
      // 2. Fallback: padrão numérico de preço (ex: 12,90 ou 12.90), evitando medidas como 1,50kg / 2,00L
      const genericPriceRegex = /(\d{1,4}\s*[,.]\s*\d{2})(?!\s*(?:kg|g|mg|ml|l|cm|mm|m)\b)/gi;
      const genericMatches = [...normalized.matchAll(genericPriceRegex)];

      if (genericMatches.length > 0) {
        // Prioriza o valor mais provável (geralmente o maior preço unitário ou o último destaque da etiqueta)
        const candidates = genericMatches
          .map((m) => ({
            raw: m[0],
            value: parseCurrency(m[1].replace(/\s+/g, ''))
          }))
          .filter((c) => c.value > 0 && c.value < 10000);

        if (candidates.length > 0) {
          matchedRaw = candidates[0].raw;
          priceValue = candidates[0].value;
        }
      }
    }

    // Remove o preço extraído e ruídos comuns de etiquetas de supermercado para isolar o nome
    let nameCandidate = normalized;
    if (matchedRaw) {
      nameCandidate = nameCandidate.replace(matchedRaw, ' ');
    }

    nameCandidate = nameCandidate
      // Remove outros preços secundários (ex: preço por kg)
      .replace(/(?:R\s*\$|R\s*S|\$)?\s*\d{1,4}\s*[,.]\s*\d{2}\s*(?:\/\s*(?:kg|un|l|g))?/gi, ' ')
      // Remove códigos de barras / EAN longos (7+ dígitos)
      .replace(/\b\d{7,}\b/g, ' ')
      // Remove datas (dd/mm/aa ou dd/mm/aaaa)
      .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
      // Remove termos comuns de etiqueta que não são o produto
      .replace(/\b(?:R\$|RS|PRE[CÇ]O|OFERTA|POR|APENAS|CADA|UNID(?:ADE)?|COD(?:IGO)?|EAN|VALIDADE|KG\/L)\b/gi, ' ')
      // Mantém letras (incluindo acentos PT-BR), números e espaços
      .replace(/[^A-Za-zÀ-ÖØ-öø-ÿ0-9\s%.-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Formata capitalização de forma legível se veio tudo em caixa alta
    if (nameCandidate.length > 0) {
      nameCandidate = nameCandidate
        .split(' ')
        .filter((word) => word.length > 0 && word !== '-' && word !== '.')
        .map((word, idx) => {
          // Mantém unidades de medida como 500g, 1L, 2kg
          if (/^\d+(?:g|kg|ml|l|un|cm|mm|%)$/i.test(word)) {
            return word.toLowerCase();
          }
          const lower = word.toLowerCase();
          if (idx > 0 && ['de', 'da', 'do', 'das', 'dos', 'com', 'sem', 'e', 'em', 'para'].includes(lower)) {
            return lower;
          }
          return lower.charAt(0).toUpperCase() + lower.slice(1);
        })
        .join(' ')
        .slice(0, 65)
        .trim();
    }

    return {
      name: nameCandidate,
      price: priceValue
    };
  }

  /* ========================================================================
     Câmera, Recorte pela Mira, Pré-processamento no Canvas e Tesseract.js
     ======================================================================== */

  async function openScanner() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('Câmera indisponível neste navegador. Use "Adicionar Manual".', true);
      return;
    }

    els.scannerOverlay.hidden = false;
    document.body.classList.add('no-scroll');
    setOcrLoading(false);

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: false
      });

      els.cameraVideo.srcObject = mediaStream;
      await els.cameraVideo.play();

      videoTrack = mediaStream.getVideoTracks()[0] || null;
      setupTorchButton();
    } catch (err) {
      console.error('Erro ao abrir câmera:', err);
      closeScanner();
      const msg =
        err.name === 'NotAllowedError'
          ? 'Permissão da câmera negada. Libere o acesso nas configurações.'
          : 'Não foi possível acessar a câmera traseira (requer HTTPS ou localhost).';
      showToast(msg, true);
    }
  }

  function setupTorchButton() {
    torchEnabled = false;
    els.btnTorch.hidden = true;
    els.btnTorch.setAttribute('aria-pressed', 'false');

    if (!videoTrack || typeof videoTrack.getCapabilities !== 'function') return;
    try {
      const capabilities = videoTrack.getCapabilities();
      if (capabilities && capabilities.torch) {
        els.btnTorch.hidden = false;
      }
    } catch {
      // Dispositivo não suporta leitura de capabilities
    }
  }

  async function toggleTorch() {
    if (!videoTrack) return;
    try {
      torchEnabled = !torchEnabled;
      await videoTrack.applyConstraints({ advanced: [{ torch: torchEnabled }] });
      els.btnTorch.setAttribute('aria-pressed', String(torchEnabled));
    } catch {
      torchEnabled = false;
      els.btnTorch.setAttribute('aria-pressed', 'false');
      showToast('Lanterna indisponível neste dispositivo.', true);
    }
  }

  function stopCameraStream() {
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
      mediaStream = null;
      videoTrack = null;
    }
    els.cameraVideo.srcObject = null;
    torchEnabled = false;
  }

  function closeScanner() {
    stopCameraStream();
    els.scannerOverlay.hidden = true;
    document.body.classList.remove('no-scroll');
    setOcrLoading(false);
  }

  function setOcrLoading(active, statusText = 'Lendo etiqueta...', percent = 15) {
    isScanningOcr = active;
    els.ocrStatus.hidden = !active;
    els.btnCapture.disabled = active;
    els.captureLabel.textContent = active ? 'Processando imagem...' : 'Toque para ler a etiqueta';

    if (active) {
      els.ocrStatusText.textContent = statusText;
      els.ocrMiniFill.style.width = `${Math.max(8, Math.min(100, percent))}%`;
    }
  }

  /**
   * Recorta exatamente a área dentro da mira retangular levando em conta
   * object-fit: cover do <video>, e aplica escala de cinza + alto contraste.
   */
  function captureAndPreprocessReticle() {
    const video = els.cameraVideo;
    const reticle = els.scannerReticle;
    const canvas = els.ocrCanvas;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) {
      throw new Error('Vídeo ainda não carregado.');
    }

    const videoRect = video.getBoundingClientRect();
    const reticleRect = reticle.getBoundingClientRect();

    const videoAspect = vw / vh;
    const containerAspect = videoRect.width / videoRect.height;

    let scale;
    let offsetX = 0;
    let offsetY = 0;

    if (videoAspect > containerAspect) {
      // Vídeo mais largo que o container: ajustado pela altura, cortado nas laterais
      scale = videoRect.height / vh;
      offsetX = (vw * scale - videoRect.width) / 2;
    } else {
      // Vídeo mais alto que o container: ajustado pela largura, cortado em cima/baixo
      scale = videoRect.width / vw;
      offsetY = (vh * scale - videoRect.height) / 2;
    }

    const relLeft = reticleRect.left - videoRect.left;
    const relTop = reticleRect.top - videoRect.top;

    const sx = Math.max(0, Math.round((relLeft + offsetX) / scale));
    const sy = Math.max(0, Math.round((relTop + offsetY) / scale));
    const sw = Math.min(vw - sx, Math.round(reticleRect.width / scale));
    const sh = Math.min(vh - sy, Math.round(reticleRect.height / scale));

    // Garante resolução ideal para OCR (entre 700px e 1100px de largura)
    const targetWidth = Math.min(1100, Math.max(700, sw));
    const targetHeight = Math.round((sh / sw) * targetWidth);

    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);

    // Pré-processamento: Escala de Cinza + Auto-levels + Alto Contraste
    const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);
    const data = imageData.data;

    let minLuma = 255;
    let maxLuma = 0;
    const lumaBuffer = new Uint8Array(data.length / 4);

    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      const luma = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      lumaBuffer[p] = luma;
      if (luma < minLuma) minLuma = luma;
      if (luma > maxLuma) maxLuma = luma;
    }

    const range = Math.max(1, maxLuma - minLuma);
    const contrastFactor = 1.9; // Alto contraste para destacar letras e preços

    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      // Normaliza para 0..255 e aplica ganho de contraste ao redor de 128
      const normalized = ((lumaBuffer[p] - minLuma) / range) * 255;
      let contrasted = (normalized - 128) * contrastFactor + 128;
      contrasted = Math.max(0, Math.min(255, Math.round(contrasted)));

      data[i] = contrasted;
      data[i + 1] = contrasted;
      data[i + 2] = contrasted;
      data[i + 3] = 255;
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas.toDataURL('image/png');
  }

  async function runOcrOnCanvas() {
    if (typeof window.Tesseract === 'undefined') {
      throw new Error('Biblioteca Tesseract.js não carregada. Verifique sua conexão.');
    }

    const onProgress = (m) => {
      if (!m || !m.status) return;
      const pct = typeof m.progress === 'number' ? Math.round(m.progress * 100) : 20;
      const statusMap = {
        'loading tesseract core': 'Carregando motor OCR...',
        'initializing tesseract': 'Inicializando OCR...',
        'loading language traineddata': 'Baixando idioma Português...',
        'initializing api': 'Preparando leitura...',
        'recognizing text': `Lendo etiqueta... ${pct}%`
      };
      const label = statusMap[m.status] || 'Analisando etiqueta...';
      setOcrLoading(true, label, Math.max(15, pct));
    };

    if (!ocrWorker) {
      setOcrLoading(true, 'Inicializando OCR em português...', 15);
      ocrWorker = await window.Tesseract.createWorker('por', 1, {
        logger: onProgress
      });
    }

    setOcrLoading(true, 'Lendo etiqueta...', 45);
    const { data } = await ocrWorker.recognize(els.ocrCanvas);
    return data && data.text ? data.text.trim() : '';
  }

  async function handleCaptureClick() {
    if (isScanningOcr) return;

    try {
      setOcrLoading(true, 'Recortando e tratando imagem...', 12);
      const previewDataUrl = captureAndPreprocessReticle();

      // Pausa o vídeo durante o OCR para economizar bateria e dar feedback de captura
      els.cameraVideo.pause();

      const rawText = await runOcrOnCanvas();
      const extracted = parseShelfLabel(rawText);

      closeScanner();
      openItemModal({
        mode: 'ocr',
        name: extracted.name,
        price: extracted.price,
        qty: 1,
        previewUrl: previewDataUrl,
        rawText
      });

      if (!extracted.price && !extracted.name) {
        showToast('Não foi possível ler claramente. Ajuste os campos ou leia de novo.', true);
      }
    } catch (err) {
      console.error('Erro no OCR:', err);
      setOcrLoading(false);
      if (els.cameraVideo.srcObject) {
        els.cameraVideo.play().catch(() => {});
      }
      showToast(err.message || 'Erro ao ler etiqueta. Tente novamente.', true);
    }
  }

  /* ========================================================================
     Modal de Confirmação Rápida / Manual / Edição
     ======================================================================== */

  function updateModalSubtotal() {
    const unitPrice = parseCurrency(els.inputPrice.value);
    const subtotal = unitPrice * currentQty;
    els.modalSubtotal.textContent = formatBRL(subtotal);
  }

  function openItemModal({
    mode = 'manual',
    id = null,
    name = '',
    price = 0,
    qty = 1,
    previewUrl = '',
    rawText = ''
  } = {}) {
    modalMode = mode;
    editingItemId = id;
    currentQty = Math.max(1, qty);

    els.inputName.value = name;
    els.inputPrice.value = price > 0 ? formatInputDecimal(price) : '';
    els.qtyValue.textContent = String(currentQty);
    updateModalSubtotal();

    if (mode === 'ocr') {
      els.itemModalTitle.textContent = 'Confirmar Etiqueta';
      els.btnSaveItem.textContent = 'Adicionar ao Carrinho';
      els.btnRescan.hidden = false;
      els.ocrPreviewCard.hidden = false;
      els.ocrPreviewImg.src = previewUrl;
      els.ocrRawText.textContent = rawText || 'Nenhum texto reconhecido.';
    } else if (mode === 'edit') {
      els.itemModalTitle.textContent = 'Editar Item';
      els.btnSaveItem.textContent = 'Salvar Alterações';
      els.btnRescan.hidden = true;
      els.ocrPreviewCard.hidden = true;
    } else {
      els.itemModalTitle.textContent = 'Adicionar Manual';
      els.btnSaveItem.textContent = 'Adicionar ao Carrinho';
      els.btnRescan.hidden = true;
      els.ocrPreviewCard.hidden = true;
    }

    els.itemModal.hidden = false;
    document.body.classList.add('no-scroll');

    // Foco inteligente no campo que estiver faltando
    setTimeout(() => {
      if (!els.inputName.value.trim()) {
        els.inputName.focus();
      } else if (!els.inputPrice.value.trim()) {
        els.inputPrice.focus();
      }
    }, 80);
  }

  function closeItemModal() {
    els.itemModal.hidden = true;
    document.body.classList.remove('no-scroll');
    editingItemId = null;
  }

  function handleSaveItem(event) {
    event.preventDefault();

    const name = els.inputName.value.trim();
    const price = parseCurrency(els.inputPrice.value);

    if (!name) {
      showToast('Informe o nome do produto.', true);
      els.inputName.focus();
      return;
    }

    if (price <= 0) {
      showToast('Informe um preço unitário maior que zero.', true);
      els.inputPrice.focus();
      return;
    }

    if (modalMode === 'edit' && editingItemId) {
      const idx = state.items.findIndex((it) => it.id === editingItemId);
      if (idx !== -1) {
        state.items[idx] = {
          ...state.items[idx],
          name,
          price,
          qty: currentQty
        };
      }
      showToast('Item atualizado!');
    } else {
      state.items.unshift({
        id: generateId(),
        name,
        price,
        qty: currentQty
      });
      showToast('Adicionado ao carrinho!');
    }

    saveState();
    renderCart();
    closeItemModal();
  }

  /* ========================================================================
     Ações na Lista e Limpeza do Carrinho
     ======================================================================== */

  function handleCartListClick(event) {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;

    const itemEl = btn.closest('.cart-item');
    if (!itemEl) return;

    const id = itemEl.dataset.id;
    const item = state.items.find((it) => it.id === id);
    if (!item) return;

    const action = btn.dataset.action;

    if (action === 'inc') {
      item.qty += 1;
      saveState();
      renderCart();
    } else if (action === 'dec') {
      if (item.qty > 1) {
        item.qty -= 1;
        saveState();
        renderCart();
      } else {
        state.items = state.items.filter((it) => it.id !== id);
        saveState();
        renderCart();
        showToast('Item removido do carrinho.');
      }
    } else if (action === 'edit') {
      openItemModal({
        mode: 'edit',
        id: item.id,
        name: item.name,
        price: item.price,
        qty: item.qty
      });
    } else if (action === 'remove') {
      state.items = state.items.filter((it) => it.id !== id);
      saveState();
      renderCart();
      showToast('Item removido do carrinho.');
    }
  }

  function openConfirmClearModal() {
    const { total, totalUnits } = calculateTotals();
    const labelItens = totalUnits === 1 ? '1 item' : `${totalUnits} itens`;
    els.confirmModalDesc.textContent = `Você tem ${labelItens} totalizando ${formatBRL(total)}. Deseja finalizar e limpar o carrinho atual?`;
    els.confirmModal.hidden = false;
    document.body.classList.add('no-scroll');
  }

  function closeConfirmClearModal() {
    els.confirmModal.hidden = true;
    document.body.classList.remove('no-scroll');
  }

  function confirmClearCart() {
    state.items = [];
    saveState();
    renderCart();
    closeConfirmClearModal();
    showToast('Compra finalizada e carrinho limpo!');
  }

  /* ========================================================================
     Eventos e Inicialização
     ======================================================================== */

  function bindEvents() {
    // Orçamento máximo em tempo real
    els.budgetInput.addEventListener('input', () => {
      state.budget = parseCurrency(els.budgetInput.value);
      saveState();
      renderHeader();
    });

    els.budgetInput.addEventListener('blur', () => {
      if (state.budget > 0) {
        els.budgetInput.value = formatInputDecimal(state.budget);
      } else {
        els.budgetInput.value = '';
      }
    });

    // Botões principais da barra inferior
    els.btnScan.addEventListener('click', openScanner);
    els.btnManual.addEventListener('click', () => openItemModal({ mode: 'manual' }));

    // Scanner
    els.btnCloseScanner.addEventListener('click', closeScanner);
    els.btnTorch.addEventListener('click', toggleTorch);
    els.btnCapture.addEventListener('click', handleCaptureClick);

    // Modal de item
    els.btnCloseItemModal.addEventListener('click', closeItemModal);
    els.itemModal.addEventListener('click', (e) => {
      if (e.target === els.itemModal) closeItemModal();
    });
    els.btnRescan.addEventListener('click', () => {
      closeItemModal();
      openScanner();
    });
    els.btnQtyMinus.addEventListener('click', () => {
      if (currentQty > 1) {
        currentQty -= 1;
        els.qtyValue.textContent = String(currentQty);
        updateModalSubtotal();
      }
    });
    els.btnQtyPlus.addEventListener('click', () => {
      currentQty += 1;
      els.qtyValue.textContent = String(currentQty);
      updateModalSubtotal();
    });
    els.inputPrice.addEventListener('input', updateModalSubtotal);
    els.itemForm.addEventListener('submit', handleSaveItem);

    // Lista do carrinho
    els.cartList.addEventListener('click', handleCartListClick);

    // Finalizar / Limpar Compra
    els.btnClearCart.addEventListener('click', openConfirmClearModal);
    els.btnCancelClear.addEventListener('click', closeConfirmClearModal);
    els.btnConfirmClear.addEventListener('click', confirmClearCart);
    els.confirmModal.addEventListener('click', (e) => {
      if (e.target === els.confirmModal) closeConfirmClearModal();
    });

    // Tecla Escape para fechar modais/scanner
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!els.scannerOverlay.hidden) closeScanner();
      else if (!els.itemModal.hidden) closeItemModal();
      else if (!els.confirmModal.hidden) closeConfirmClearModal();
    });
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
          console.warn('Service Worker não registrado:', err);
        });
      });
    }
  }

  function init() {
    loadState();
    if (state.budget > 0) {
      els.budgetInput.value = formatInputDecimal(state.budget);
    }
    bindEvents();
    renderCart();
    registerServiceWorker();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
