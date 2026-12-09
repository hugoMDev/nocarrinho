(() => {
  'use strict';

  const STORAGE_KEY = 'nocarrinho_state_v1';
  const HISTORY_STORAGE_KEY = 'nocarrinho_historico';

  // Estado da aplicação
  let state = {
    budget: 0,
    market: '',
    items: []
  };

  // Histórico de compras anteriores
  let purchaseHistory = [];

  // Estado de UI temporário
  let modalMode = 'manual'; // 'ocr' | 'manual' | 'edit'
  let editingItemId = null;
  let currentQty = 1;
  let activeHistoryTab = 'purchases';
  const expandedPurchaseIds = new Set();
  let mediaStream = null;
  let videoTrack = null;
  let torchEnabled = false;
  let isScanningOcr = false;
  let ocrWorker = null;
  let toastTimeout = null;
  let deferredInstallPrompt = null;

  // Formatadores BRL
  const brlFormatter = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });

  const brlMaskFormatter = new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  // Elementos do DOM
  const els = {
    budgetInput: document.getElementById('budget-input'),
    marketInput: document.getElementById('market-input'),
    marketSuggestions: document.getElementById('market-suggestions'),
    btnInstallApp: document.getElementById('btn-install-app'),
    btnOpenHistory: document.getElementById('btn-open-history'),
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
    detectedPricesBox: document.getElementById('detected-prices-box'),
    detectedPricesList: document.getElementById('detected-prices-list'),
    priceHistoryAlert: document.getElementById('price-history-alert'),
    priceHistoryAlertIcon: document.getElementById('price-history-alert-icon'),
    priceHistoryAlertTitle: document.getElementById('price-history-alert-title'),
    priceHistoryAlertSub: document.getElementById('price-history-alert-sub'),
    btnQtyMinus: document.getElementById('btn-qty-minus'),
    btnQtyPlus: document.getElementById('btn-qty-plus'),
    qtyValue: document.getElementById('qty-value'),
    modalSubtotal: document.getElementById('modal-subtotal'),
    btnRescan: document.getElementById('btn-rescan'),
    btnSaveItem: document.getElementById('btn-save-item'),

    // Modal de Confirmação
    confirmModal: document.getElementById('confirm-modal'),
    confirmModalDesc: document.getElementById('confirm-modal-desc'),
    confirmMarketInput: document.getElementById('confirm-market-input'),
    btnSaveAndClear: document.getElementById('btn-save-and-clear'),
    btnCancelClear: document.getElementById('btn-cancel-clear'),
    btnConfirmClear: document.getElementById('btn-confirm-clear'),

    // Modal de Histórico e Comparador
    historyModal: document.getElementById('history-modal'),
    btnCloseHistoryModal: document.getElementById('btn-close-history-modal'),
    tabBtnPurchases: document.getElementById('tab-btn-purchases'),
    tabBtnCompare: document.getElementById('tab-btn-compare'),
    tabPanelPurchases: document.getElementById('tab-panel-purchases'),
    tabPanelCompare: document.getElementById('tab-panel-compare'),
    purchasesEmpty: document.getElementById('purchases-empty'),
    purchasesList: document.getElementById('purchases-list'),
    compareSearchInput: document.getElementById('compare-search-input'),
    compareSuggestions: document.getElementById('compare-suggestions'),
    compareEmpty: document.getElementById('compare-empty'),
    compareEmptyTitle: document.getElementById('compare-empty-title'),
    compareEmptyDesc: document.getElementById('compare-empty-desc'),
    compareResultsList: document.getElementById('compare-results-list'),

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

  function formatMaskedCurrency(value) {
    if (!Number.isFinite(value) || value <= 0) return '';
    return brlMaskFormatter.format(Math.round(value * 100) / 100);
  }

  /**
   * Máscara de moeda estilo banco (centavos da direita para a esquerda).
   * Ex.: digitar 1, 2, 9, 8 -> "12,98"; digitar 1, 2, 9, 8, 0, 0 -> "1.298,00".
   */
  function applyBankCurrencyMask(inputEl) {
    const digits = inputEl.value.replace(/\D/g, '').slice(0, 10);
    const cents = parseInt(digits, 10) || 0;

    if (cents === 0) {
      inputEl.value = '';
      return 0;
    }

    const numericValue = cents / 100;
    const formatted = brlMaskFormatter.format(numericValue);
    inputEl.value = formatted;

    // Mantém o cursor ao final para entrada contínua da direita para a esquerda
    if (document.activeElement === inputEl && typeof inputEl.setSelectionRange === 'function') {
      const len = formatted.length;
      inputEl.setSelectionRange(len, len);
    }

    return numericValue;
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
        state.market = typeof parsed.market === 'string' ? parsed.market : '';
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

  function loadHistory() {
    try {
      const saved = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (!saved) {
        purchaseHistory = [];
        return;
      }
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        purchaseHistory = parsed.filter(
          (entry) =>
            entry &&
            typeof entry.id === 'string' &&
            typeof entry.date === 'string' &&
            typeof entry.market === 'string' &&
            typeof entry.total === 'number' &&
            Array.isArray(entry.items)
        );
      } else {
        purchaseHistory = [];
      }
    } catch (err) {
      console.warn('Falha ao ler histórico:', err);
      purchaseHistory = [];
    }
  }

  function saveHistory() {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(purchaseHistory));
    } catch (err) {
      console.warn('Falha ao salvar histórico:', err);
    }
  }

  function normalizeSearchText(str) {
    if (!str || typeof str !== 'string') return '';
    return str
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const SEARCH_STOP_WORDS = new Set([
    'de', 'da', 'do', 'das', 'dos', 'com', 'sem', 'em', 'para', 'por', 'e', 'a', 'o', 'un', 'ml', 'kg', 'gr'
  ]);

  function isSimilarProductName(query, target) {
    const q = normalizeSearchText(query);
    const t = normalizeSearchText(target);
    if (q.length < 3 || !t) return false;
    if (q === t) return true;
    if (q.length >= 4 && t.includes(q)) return true;
    if (t.length >= 4 && q.includes(t)) return true;

    const qTokens = q.split(' ').filter((w) => w.length >= 2 && !SEARCH_STOP_WORDS.has(w));
    const tTokens = t.split(' ').filter((w) => w.length >= 2 && !SEARCH_STOP_WORDS.has(w));
    if (qTokens.length === 0 || tTokens.length === 0) return false;

    const matched = qTokens.filter((qt) =>
      tTokens.some((tt) => tt === qt || (qt.length >= 4 && tt.startsWith(qt)) || (tt.length >= 4 && qt.startsWith(tt)))
    ).length;

    if (qTokens.length === 1) {
      return qTokens[0].length >= 4 && matched === 1;
    }

    return matched >= 2 && matched / qTokens.length >= 0.6;
  }

  function formatShortDate(isoDate) {
    const d = new Date(isoDate);
    if (Number.isNaN(d.getTime())) return '';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mm}`;
  }

  function formatFullDate(isoDate) {
    const d = new Date(isoDate);
    if (Number.isNaN(d.getTime())) return '';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }

  function formatDateTime(isoDate) {
    const d = new Date(isoDate);
    if (Number.isNaN(d.getTime())) return '';
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${formatFullDate(isoDate)} às ${hh}:${min}`;
  }

  function renderMarketSuggestions() {
    if (!els.marketSuggestions) return;
    const seen = new Set();
    const markets = [];

    purchaseHistory.forEach((entry) => {
      const name = (entry.market || '').trim();
      if (!name || name === 'Mercado não informado') return;
      const key = normalizeSearchText(name);
      if (key && !seen.has(key)) {
        seen.add(key);
        markets.push(name);
      }
    });

    els.marketSuggestions.innerHTML = '';
    const fragment = document.createDocumentFragment();
    markets.forEach((marketName) => {
      const opt = document.createElement('option');
      opt.value = marketName;
      fragment.appendChild(opt);
    });
    els.marketSuggestions.appendChild(fragment);
  }

  function findHistoricalPricesForProduct(productName) {
    const matches = [];
    if (!productName || normalizeSearchText(productName).length < 3) return matches;

    purchaseHistory.forEach((purchase) => {
      const purchaseTime = new Date(purchase.date).getTime() || 0;
      const marketLabel = (purchase.market || '').trim() || 'Mercado não informado';
      (purchase.items || []).forEach((item) => {
        if (!item || typeof item.name !== 'string' || typeof item.price !== 'number') return;
        if (isSimilarProductName(productName, item.name)) {
          matches.push({
            name: item.name,
            price: item.price,
            market: marketLabel,
            date: purchase.date,
            timestamp: purchaseTime
          });
        }
      });
    });

    return matches;
  }

  function updatePriceHistoryAlert() {
    const alertEl = els.priceHistoryAlert;
    if (!alertEl) return;

    const name = els.inputName.value.trim();
    const matches = findHistoricalPricesForProduct(name);

    if (matches.length === 0) {
      alertEl.hidden = true;
      return;
    }

    // Último preço pago (data mais recente)
    const sortedByDate = [...matches].sort((a, b) => b.timestamp - a.timestamp);
    const last = sortedByDate[0];

    // Menor preço histórico (em caso de empate, o mais recente)
    const sortedByPrice = [...matches].sort((a, b) =>
      a.price !== b.price ? a.price - b.price : b.timestamp - a.timestamp
    );
    const lowest = sortedByPrice[0];

    const currentPrice = parseCurrency(els.inputPrice.value);
    const lowestDate = formatShortDate(lowest.date);
    const lastDate = formatShortDate(last.date);
    const sameRecord =
      Math.abs(lowest.price - last.price) < 0.001 &&
      lowest.market === last.market &&
      lowestDate === lastDate;

    alertEl.classList.remove('price-alert-good', 'price-alert-warn', 'price-alert-high', 'price-alert-info');

    if (currentPrice > 0) {
      const diffVsLowest = Math.round((currentPrice - lowest.price) * 100) / 100;

      if (diffVsLowest <= 0) {
        alertEl.classList.add('price-alert-good');
        els.priceHistoryAlertIcon.textContent = '✓';
        if (diffVsLowest < 0) {
          els.priceHistoryAlertTitle.textContent = `Abaixo do menor histórico! (${formatBRL(Math.abs(diffVsLowest))} mais barato)`;
          els.priceHistoryAlertSub.textContent = sameRecord
            ? `Menor e último preço: ${formatBRL(lowest.price)} no ${lowest.market} em ${lowestDate}`
            : `Menor preço: ${formatBRL(lowest.price)} no ${lowest.market} em ${lowestDate} • Último: ${formatBRL(last.price)} (${last.market})`;
        } else {
          els.priceHistoryAlertTitle.textContent = `Menor preço: ${formatBRL(lowest.price)} no ${lowest.market} em ${lowestDate}`;
          els.priceHistoryAlertSub.textContent = sameRecord
            ? 'Igual ao melhor preço já registrado no seu histórico.'
            : `Último pago: ${formatBRL(last.price)} no ${last.market} em ${lastDate}`;
        }
      } else {
        const pctHigher = lowest.price > 0 ? (diffVsLowest / lowest.price) * 100 : 100;
        alertEl.classList.add(pctHigher > 10 ? 'price-alert-high' : 'price-alert-warn');
        els.priceHistoryAlertIcon.textContent = '▲';
        els.priceHistoryAlertTitle.textContent = `Subiu ${formatBRL(diffVsLowest)} vs ${lowest.market} (${lowestDate})`;
        els.priceHistoryAlertSub.textContent = sameRecord
          ? `Menor e último preço: ${formatBRL(lowest.price)} no ${lowest.market} em ${lowestDate}`
          : `Menor preço: ${formatBRL(lowest.price)} (${lowest.market}) • Último pago: ${formatBRL(last.price)} (${last.market} em ${lastDate})`;
      }
    } else {
      alertEl.classList.add('price-alert-info');
      els.priceHistoryAlertIcon.textContent = 'i';
      els.priceHistoryAlertTitle.textContent = `Menor preço: ${formatBRL(lowest.price)} no ${lowest.market} em ${lowestDate}`;
      els.priceHistoryAlertSub.textContent = sameRecord
        ? `Baseado em "${lowest.name}" no seu histórico.`
        : `Último pago: ${formatBRL(last.price)} no ${last.market} em ${lastDate}`;
    }

    alertEl.hidden = false;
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
     Extração Inteligente via Regex + Filtro de Confiança do Tesseract.js
     ======================================================================== */

  const MIN_OCR_CONFIDENCE = 65;

  // Ignora linhas com preço por medida, fardo ou emissão de etiqueta
  const NOISE_PRICE_LINE_REGEX =
    /(?:\bpor\s*(?:1\s*)?(?:l|lt|litro|kg|quilo|100\s*g|100\s*ml|g|ml)\b|\/\s*(?:1\s*)?(?:l|lt|kg|100\s*g|100\s*ml)\b|\b100\s*(?:g|gr|ml)\b|\b(?:fd|fdo|fardo|fardos)\b|\bemiss[aã]o\b)/i;

  const PRICE_VALUE_REGEX =
    /(?:^|[^\d\/.,])(?:(?:R\s*\$|R\s*S|R5|\$)\s*)?(\d{1,4}(?:\.\d{3})*\s*[,.]\s*\d{2})(?!\d|[\/.,]\d|\s*(?:kg|g|gr|mg|ml|l|lt|cm|mm|m)\b)/gi;

  function isNoisePriceLine(line) {
    if (!line || typeof line !== 'string') return false;
    return NOISE_PRICE_LINE_REGEX.test(line);
  }

  function extractPricesFromText(text) {
    if (!text || typeof text !== 'string') {
      return { prices: [], defaultPrice: 0, matchedRaws: [] };
    }

    const lines = text
      .replace(/\r/g, '\n')
      .replace(/[|]/g, ' ')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const uniqueByCents = new Map();
    const matchedRaws = [];

    lines.forEach((line) => {
      if (isNoisePriceLine(line)) return;

      const matches = [...line.matchAll(PRICE_VALUE_REGEX)];
      matches.forEach((m) => {
        const numericStr = (m[1] || '').replace(/\s+/g, '');
        const value = parseCurrency(numericStr);
        if (value > 0 && value < 10000) {
          const cents = Math.round(value * 100);
          if (!uniqueByCents.has(cents)) {
            uniqueByCents.set(cents, cents / 100);
          }
          if (m[0]) {
            matchedRaws.push(m[0].trim());
          }
        }
      });
    });

    const prices = Array.from(uniqueByCents.values()).sort((a, b) => a - b);
    const defaultPrice = prices.length > 0 ? prices[prices.length - 1] : 0;

    return { prices, defaultPrice, matchedRaws };
  }

  function lineHasPriceValue(line) {
    if (!line || typeof line !== 'string') return false;
    const normalized = line.replace(/[|]/g, ' ');
    const matches = [...normalized.matchAll(PRICE_VALUE_REGEX)];
    return matches.some((m) => {
      const value = parseCurrency((m[1] || '').replace(/\s+/g, ''));
      return value > 0 && value < 10000;
    });
  }

  function cleanProductNameLine(rawLine, matchedRaws = []) {
    if (!rawLine || typeof rawLine !== 'string') return '';

    let text = rawLine;
    const rawList = Array.isArray(matchedRaws) ? matchedRaws : matchedRaws ? [matchedRaws] : [];
    rawList.forEach((rawPrice) => {
      if (rawPrice) {
        text = text.split(rawPrice).join(' ');
      }
    });

    text = text
      // Remove preços (ex: R$ 9,89 ou 9,59/kg)
      .replace(/(?:R\s*\$|R\s*S|R5|\$)?\s*\d{1,4}(?:\.\d{3})*\s*[,.]\s*\d{2}\s*(?:\/\s*(?:kg|un|l|g))?/gi, ' ')
      // Remove símbolo R$ isolado
      .replace(/R\s*\$/gi, ' ')
      // Remove códigos de barras / EAN longos (7+ dígitos)
      .replace(/\b\d{7,}\b/g, ' ')
      // Remove datas (dd/mm/aa ou dd/mm/aaaa)
      .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
      // Remove expressões comuns de etiqueta de atacarejo/supermercado
      .replace(/\bA\s+UNIDADE\b/gi, ' ')
      .replace(/\bA\s+PARTIR\s+DE\b/gi, ' ')
      .replace(/\bCART[AÃ]O\s+(?:DA\s+)?LOJA\b/gi, ' ')
      .replace(/\bPRE[CÇ]O\s+(?:DE\s+)?(?:ATACADO|VAREJO|UNIT[AÁ]RIO)\b/gi, ' ')
      // Remove termos isolados de etiqueta que não são o nome do produto
      .replace(
        /\b(?:RS|ATACADO|VAREJO|PRE[CÇ]O|OFERTA|POR|APENAS|CADA|UNID(?:ADE)?S?|COD(?:IGO)?|EAN|VALIDADE|EMISS[AÃ]O|FARDO|FARDOS|FD|FDO|KG\/L)\b/gi,
        ' '
      )
      // Remove símbolos isolados e ruídos gráficos (|, —, –, _, ~, •, etc.)
      .replace(/[|—–_~*•·°ºª@#$^=+<>[\]{}()\\\/"'`:;!?]+/g, ' ')
      // Mantém apenas letras PT-BR, dígitos, espaços, %, ponto decimal interno e hífen interno
      .replace(/[^A-Za-zÀ-ÖØ-öø-ÿ0-9\s%.-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Remove pontuação solta e tokens de 1 caractere avulsos nas pontas (ex: "|", "—", "a", "I", "-")
    let tokens = text
      .split(' ')
      .map((t) => t.replace(/^[-.,]+|[-.,]+$/g, ''))
      .filter((t) => t.length > 0);

    // Remove caracteres avulsos de 1 letra/símbolo no início
    while (tokens.length > 0 && tokens[0].length === 1 && !/^\d$/.test(tokens[0])) {
      tokens.shift();
    }
    // Remove caracteres avulsos de 1 letra/símbolo no fim
    while (tokens.length > 0 && tokens[tokens.length - 1].length === 1 && !/^\d$/.test(tokens[tokens.length - 1])) {
      tokens.pop();
    }

    // Remove letras avulsas de 1 caractere soltas no meio (mantendo apenas "e" ou dígitos como "Tipo 1")
    tokens = tokens.filter((t, idx) => {
      if (t.length > 1) return true;
      if (/^\d$/.test(t)) return idx > 0; // mantém dígitos após uma palavra (ex: "Arroz Tipo 1")
      return t.toLowerCase() === 'e';
    });

    if (tokens.length === 0) return '';

    return tokens
      .map((word, idx) => {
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

  function findFirstValidProductName(lines, matchedRaws) {
    for (let i = 0; i < lines.length; i += 1) {
      const lineText = typeof lines[i] === 'string' ? lines[i] : lines[i].text;
      if (!lineText || isNoisePriceLine(lineText)) continue;

      const cleaned = cleanProductNameLine(lineText, matchedRaws);
      const validLetters = (cleaned.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) || []).length;
      if (cleaned.length >= 2 && validLetters >= 2) {
        return cleaned;
      }
    }
    return '';
  }

  function parseShelfLabel(ocrData) {
    const rawText =
      typeof ocrData === 'string'
        ? ocrData
        : ocrData && typeof ocrData.text === 'string'
          ? ocrData.text
          : '';

    // 1. Filtra linhas e palavras com confidence >= 65 preservando ordem vertical (topo -> base)
    const confidentLines = [];

    if (ocrData && Array.isArray(ocrData.lines) && ocrData.lines.length > 0) {
      ocrData.lines.forEach((line, idx) => {
        if (!line) return;
        const y0 = line.bbox && typeof line.bbox.y0 === 'number' ? line.bbox.y0 : idx;

        if (Array.isArray(line.words) && line.words.length > 0) {
          const goodWords = line.words.filter(
            (w) => w && typeof w.text === 'string' && w.text.trim().length > 0 && (w.confidence || 0) >= MIN_OCR_CONFIDENCE
          );
          if (goodWords.length === 0) return;

          const avgConfidence =
            goodWords.reduce((sum, w) => sum + (w.confidence || 0), 0) / goodWords.length;
          confidentLines.push({
            text: goodWords.map((w) => w.text.trim()).join(' '),
            confidence: avgConfidence,
            y0,
            idx
          });
        } else if (typeof line.text === 'string' && (line.confidence || 0) >= MIN_OCR_CONFIDENCE) {
          confidentLines.push({
            text: line.text.trim(),
            confidence: line.confidence || 0,
            y0,
            idx
          });
        }
      });
    } else if (ocrData && Array.isArray(ocrData.words) && ocrData.words.length > 0) {
      const goodWords = ocrData.words.filter(
        (w) => w && typeof w.text === 'string' && w.text.trim().length > 0 && (w.confidence || 0) >= MIN_OCR_CONFIDENCE
      );
      if (goodWords.length > 0) {
        const avgConfidence =
          goodWords.reduce((sum, w) => sum + (w.confidence || 0), 0) / goodWords.length;
        confidentLines.push({
          text: goodWords.map((w) => w.text.trim()).join(' '),
          confidence: avgConfidence,
          y0: 0,
          idx: 0
        });
      }
    }

    // Ordena do topo para a base da imagem capturada
    confidentLines.sort((a, b) => (a.y0 !== b.y0 ? a.y0 - b.y0 : a.idx - b.idx));

    const filteredText = confidentLines.map((l) => l.text).join('\n').trim();

    // 2. Extrai todos os preços únicos válidos (ignorando linhas de medida/fardo/emissão)
    let { prices, defaultPrice, matchedRaws } = extractPricesFromText(filteredText);
    if (prices.length === 0 && rawText) {
      ({ prices, defaultPrice, matchedRaws } = extractPricesFromText(rawText));
    }

    // 3. Nome do Produto: prioriza a primeira linha válida no topo (acima dos valores numéricos)
    const firstPriceLineIdx = confidentLines.findIndex((line) => lineHasPriceValue(line.text));
    const topLinesBeforePrice =
      firstPriceLineIdx > 0 ? confidentLines.slice(0, firstPriceLineIdx) : [];

    let bestName = findFirstValidProductName(topLinesBeforePrice, matchedRaws);

    // Fallback: primeira linha válida do topo para baixo entre todas as linhas confiáveis
    if (!bestName) {
      bestName = findFirstValidProductName(confidentLines, matchedRaws);
    }

    // Fallback adicional: texto bruto linha a linha (acima dos preços primeiro)
    if (!bestName && rawText) {
      const rawLines = rawText
        .replace(/\r/g, '\n')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const rawFirstPriceIdx = rawLines.findIndex((line) => lineHasPriceValue(line));
      const rawTopLines = rawFirstPriceIdx > 0 ? rawLines.slice(0, rawFirstPriceIdx) : [];

      bestName =
        findFirstValidProductName(rawTopLines, matchedRaws) ||
        findFirstValidProductName(rawLines, matchedRaws);
    }

    return {
      name: bestName,
      price: defaultPrice,
      prices,
      filteredText: filteredText || rawText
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
    return data || { text: '', lines: [], words: [] };
  }

  async function handleCaptureClick() {
    if (isScanningOcr) return;

    try {
      setOcrLoading(true, 'Recortando e tratando imagem...', 12);
      const previewDataUrl = captureAndPreprocessReticle();

      // Pausa o vídeo durante o OCR para economizar bateria e dar feedback de captura
      els.cameraVideo.pause();

      const ocrData = await runOcrOnCanvas();
      const extracted = parseShelfLabel(ocrData);

      closeScanner();
      openItemModal({
        mode: 'ocr',
        name: extracted.name,
        price: extracted.price,
        detectedPrices: extracted.prices,
        qty: 1,
        previewUrl: previewDataUrl,
        rawText: extracted.filteredText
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

  function syncActivePriceChip() {
    const currentPrice = parseCurrency(els.inputPrice.value);
    const chips = els.detectedPricesList.querySelectorAll('.price-chip');
    chips.forEach((chip) => {
      const chipPrice = parseFloat(chip.dataset.price);
      const isSelected = Number.isFinite(chipPrice) && Math.abs(chipPrice - currentPrice) < 0.001;
      chip.classList.toggle('is-active', isSelected);
      chip.setAttribute('aria-pressed', String(isSelected));
    });
  }

  function renderDetectedPriceChips(prices = [], selectedPrice = 0) {
    els.detectedPricesList.innerHTML = '';

    if (!Array.isArray(prices) || prices.length === 0) {
      els.detectedPricesBox.hidden = true;
      return;
    }

    const fragment = document.createDocumentFragment();
    prices.forEach((priceVal) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'price-chip';
      btn.dataset.price = String(priceVal);
      btn.textContent = formatBRL(priceVal);

      const isSelected = Math.abs(priceVal - selectedPrice) < 0.001;
      btn.classList.toggle('is-active', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));

      fragment.appendChild(btn);
    });

    els.detectedPricesList.appendChild(fragment);
    els.detectedPricesBox.hidden = false;
  }

  function openItemModal({
    mode = 'manual',
    id = null,
    name = '',
    price = 0,
    detectedPrices = [],
    qty = 1,
    previewUrl = '',
    rawText = ''
  } = {}) {
    modalMode = mode;
    editingItemId = id;
    currentQty = Math.max(1, qty);

    els.inputName.value = name;
    els.inputPrice.value = price > 0 ? formatMaskedCurrency(price) : '';
    els.qtyValue.textContent = String(currentQty);
    updateModalSubtotal();

    if (mode === 'ocr') {
      els.itemModalTitle.textContent = 'Confirmar Etiqueta';
      els.btnSaveItem.textContent = 'Adicionar ao Carrinho';
      els.btnRescan.hidden = false;
      els.ocrPreviewCard.hidden = false;
      els.ocrPreviewImg.src = previewUrl;
      els.ocrRawText.textContent = rawText || 'Nenhum texto reconhecido.';
      renderDetectedPriceChips(detectedPrices, price);
    } else if (mode === 'edit') {
      els.itemModalTitle.textContent = 'Editar Item';
      els.btnSaveItem.textContent = 'Salvar Alterações';
      els.btnRescan.hidden = true;
      els.ocrPreviewCard.hidden = true;
      renderDetectedPriceChips([]);
    } else {
      els.itemModalTitle.textContent = 'Adicionar Manual';
      els.btnSaveItem.textContent = 'Adicionar ao Carrinho';
      els.btnRescan.hidden = true;
      els.ocrPreviewCard.hidden = true;
      renderDetectedPriceChips([]);
    }

    updatePriceHistoryAlert();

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
    els.confirmModalDesc.textContent = `Você tem ${labelItens} totalizando ${formatBRL(total)}. Salve no histórico para comparar preços depois ou apenas limpe o carrinho.`;
    els.confirmMarketInput.value = state.market || '';
    els.confirmModal.hidden = false;
    document.body.classList.add('no-scroll');
  }

  function closeConfirmClearModal() {
    els.confirmModal.hidden = true;
    document.body.classList.remove('no-scroll');
  }

  function saveHistoryAndClearCart() {
    if (state.items.length === 0) {
      closeConfirmClearModal();
      return;
    }

    const { total } = calculateTotals();
    const marketName =
      els.confirmMarketInput.value.trim() ||
      state.market.trim() ||
      'Mercado não informado';

    const record = {
      id: generateId(),
      date: new Date().toISOString(),
      market: marketName,
      total,
      items: state.items.map((it) => ({
        name: it.name,
        price: it.price,
        qty: it.qty
      }))
    };

    purchaseHistory.unshift(record);
    saveHistory();
    renderMarketSuggestions();

    state.items = [];
    state.market = '';
    els.marketInput.value = '';
    saveState();
    renderCart();
    closeConfirmClearModal();
    showToast('Compra salva no histórico! Pronto para nova compra.');
  }

  function confirmClearCart() {
    state.items = [];
    saveState();
    renderCart();
    closeConfirmClearModal();
    showToast('Carrinho limpo (compra descartada).');
  }

  /* ========================================================================
     Modal de Histórico de Compras e Comparador de Preços
     ======================================================================== */

  function openHistoryModal(initialTab = 'purchases') {
    activeHistoryTab = initialTab;
    switchHistoryTab(activeHistoryTab);
    els.historyModal.hidden = false;
    document.body.classList.add('no-scroll');
  }

  function closeHistoryModal() {
    els.historyModal.hidden = true;
    document.body.classList.remove('no-scroll');
  }

  function switchHistoryTab(tab) {
    activeHistoryTab = tab === 'compare' ? 'compare' : 'purchases';
    const isPurchases = activeHistoryTab === 'purchases';

    els.tabBtnPurchases.classList.toggle('is-active', isPurchases);
    els.tabBtnPurchases.setAttribute('aria-selected', String(isPurchases));
    els.tabPanelPurchases.hidden = !isPurchases;

    els.tabBtnCompare.classList.toggle('is-active', !isPurchases);
    els.tabBtnCompare.setAttribute('aria-selected', String(!isPurchases));
    els.tabPanelCompare.hidden = isPurchases;

    if (isPurchases) {
      renderPurchasesTab();
    } else {
      renderCompareSuggestions();
      renderCompareTab();
    }
  }

  function buildPurchaseSummaryText(purchase) {
    const lines = [
      `NoCarrinho — Resumo da Compra`,
      `Mercado: ${purchase.market}`,
      `Data: ${formatDateTime(purchase.date)}`,
      '',
      'Itens:'
    ];

    (purchase.items || []).forEach((it) => {
      const sub = Math.round(it.price * it.qty * 100) / 100;
      lines.push(`- ${it.qty}x ${it.name} (${formatBRL(it.price)} un.) = ${formatBRL(sub)}`);
    });

    lines.push('', `Total: ${formatBRL(purchase.total)}`);
    return lines.join('\n');
  }

  async function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // fallback abaixo
      }
    }

    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }

  function renderPurchasesTab() {
    const hasHistory = purchaseHistory.length > 0;
    els.purchasesEmpty.hidden = hasHistory;

    if (!hasHistory) {
      els.purchasesList.innerHTML = '';
      return;
    }

    const fragment = document.createDocumentFragment();

    purchaseHistory.forEach((purchase) => {
      const isExpanded = expandedPurchaseIds.has(purchase.id);
      const totalUnits = (purchase.items || []).reduce((acc, it) => acc + (it.qty || 0), 0);
      const itemCountLabel =
        totalUnits === 1 ? '1 item' : `${totalUnits} itens`;

      const li = document.createElement('li');
      li.className = 'purchase-card';
      li.dataset.purchaseId = purchase.id;

      const itemsHtml = (purchase.items || [])
        .map((it) => {
          const sub = it.price * it.qty;
          return `
            <div class="purchase-item-row">
              <span class="purchase-item-name">${it.qty}x ${escapeHtml(it.name)}</span>
              <span class="purchase-item-price">${formatBRL(it.price)} un. • ${formatBRL(sub)}</span>
            </div>
          `;
        })
        .join('');

      li.innerHTML = `
        <div class="purchase-card-head">
          <div class="purchase-card-meta">
            <h3 class="purchase-market">${escapeHtml(purchase.market)}</h3>
            <div class="purchase-sub">
              <span>${escapeHtml(formatDateTime(purchase.date))}</span>
              <span>•</span>
              <span>${itemCountLabel}</span>
            </div>
          </div>
          <strong class="purchase-total">${formatBRL(purchase.total)}</strong>
        </div>

        <div class="purchase-card-actions">
          <button type="button" class="btn-purchase-action" data-history-action="toggle" aria-expanded="${isExpanded}">
            ${isExpanded ? 'Ocultar itens' : 'Ver itens'}
          </button>
          <button type="button" class="btn-purchase-action btn-purchase-copy" data-history-action="copy">
            Copiar Resumo
          </button>
          <button type="button" class="btn-purchase-action btn-purchase-delete" data-history-action="delete" aria-label="Excluir compra de ${escapeHtml(purchase.market)}">
            Excluir
          </button>
        </div>

        <div class="purchase-items-wrap" ${isExpanded ? '' : 'hidden'}>
          ${itemsHtml}
        </div>
      `;

      fragment.appendChild(li);
    });

    els.purchasesList.innerHTML = '';
    els.purchasesList.appendChild(fragment);
  }

  async function handlePurchasesListClick(event) {
    const btn = event.target.closest('button[data-history-action]');
    if (!btn) return;

    const card = btn.closest('.purchase-card');
    if (!card) return;

    const id = card.dataset.purchaseId;
    const purchase = purchaseHistory.find((p) => p.id === id);
    if (!purchase) return;

    const action = btn.dataset.historyAction;

    if (action === 'toggle') {
      if (expandedPurchaseIds.has(id)) {
        expandedPurchaseIds.delete(id);
      } else {
        expandedPurchaseIds.add(id);
      }
      renderPurchasesTab();
    } else if (action === 'copy') {
      const summary = buildPurchaseSummaryText(purchase);
      const copied = await copyTextToClipboard(summary);
      showToast(copied ? 'Resumo copiado para a área de transferência!' : 'Não foi possível copiar o resumo.', !copied);
    } else if (action === 'delete') {
      purchaseHistory = purchaseHistory.filter((p) => p.id !== id);
      expandedPurchaseIds.delete(id);
      saveHistory();
      renderMarketSuggestions();
      renderPurchasesTab();
      showToast('Registro excluído do histórico.');
    }
  }

  function renderCompareSuggestions() {
    if (!els.compareSuggestions) return;

    const freq = new Map();
    purchaseHistory.forEach((purchase) => {
      (purchase.items || []).forEach((it) => {
        if (!it || typeof it.name !== 'string') return;
        const norm = normalizeSearchText(it.name);
        if (norm.length < 3) return;
        const existing = freq.get(norm);
        if (existing) {
          existing.count += 1;
        } else {
          freq.set(norm, { label: it.name, count: 1 });
        }
      });
    });

    const topProducts = Array.from(freq.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    if (topProducts.length === 0) {
      els.compareSuggestions.hidden = true;
      els.compareSuggestions.innerHTML = '';
      return;
    }

    const fragment = document.createDocumentFragment();
    topProducts.forEach((prod) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'compare-suggestion-chip';
      chip.dataset.query = prod.label;
      chip.textContent = prod.label;
      fragment.appendChild(chip);
    });

    els.compareSuggestions.innerHTML = '';
    els.compareSuggestions.appendChild(fragment);
    els.compareSuggestions.hidden = false;
  }

  function renderCompareTab() {
    const queryRaw = els.compareSearchInput.value.trim();
    const queryNorm = normalizeSearchText(queryRaw);

    if (purchaseHistory.length === 0) {
      els.compareResultsList.innerHTML = '';
      els.compareEmptyTitle.textContent = 'Sem histórico para comparar';
      els.compareEmptyDesc.textContent = 'Salve suas compras no histórico para comparar os preços entre mercados.';
      els.compareEmpty.hidden = false;
      return;
    }

    if (queryNorm.length < 2) {
      els.compareResultsList.innerHTML = '';
      els.compareEmptyTitle.textContent = 'Digite o nome de um produto';
      els.compareEmptyDesc.textContent = 'Compare o preço unitário pago em cada mercado e descubra onde saiu mais barato.';
      els.compareEmpty.hidden = false;
      return;
    }

    const matches = [];
    purchaseHistory.forEach((purchase) => {
      const purchaseTime = new Date(purchase.date).getTime() || 0;
      const marketLabel = (purchase.market || '').trim() || 'Mercado não informado';
      (purchase.items || []).forEach((item) => {
        if (!item || typeof item.name !== 'string' || typeof item.price !== 'number') return;
        const itemNorm = normalizeSearchText(item.name);
        if (itemNorm.includes(queryNorm) || isSimilarProductName(queryRaw, item.name)) {
          matches.push({
            name: item.name,
            price: item.price,
            market: marketLabel,
            date: purchase.date,
            timestamp: purchaseTime
          });
        }
      });
    });

    if (matches.length === 0) {
      els.compareResultsList.innerHTML = '';
      els.compareEmptyTitle.textContent = `Nenhum resultado para "${queryRaw}"`;
      els.compareEmptyDesc.textContent = 'Tente buscar por uma palavra mais curta (ex: arroz, leite, café).';
      els.compareEmpty.hidden = false;
      return;
    }

    matches.sort((a, b) => (a.price !== b.price ? a.price - b.price : b.timestamp - a.timestamp));
    const minPrice = matches[0].price;

    els.compareEmpty.hidden = true;
    const fragment = document.createDocumentFragment();

    matches.forEach((entry) => {
      const isCheapest = Math.abs(entry.price - minPrice) < 0.001;
      const row = document.createElement('div');
      row.className = `compare-row${isCheapest ? ' is-cheapest' : ''}`;

      row.innerHTML = `
        <div class="compare-row-info">
          <span class="compare-row-name">${escapeHtml(entry.name)}</span>
          <div class="compare-row-meta">
            <span>${escapeHtml(entry.market)}</span>
            <span>•</span>
            <span>${escapeHtml(formatFullDate(entry.date))}</span>
          </div>
        </div>
        <div class="compare-row-right">
          <strong class="compare-row-price">${formatBRL(entry.price)}</strong>
          ${isCheapest ? '<span class="cheapest-badge">Mais Barato</span>' : ''}
        </div>
      `;

      fragment.appendChild(row);
    });

    els.compareResultsList.innerHTML = '';
    els.compareResultsList.appendChild(fragment);
  }

  /* ========================================================================
     Eventos e Inicialização
     ======================================================================== */

  function bindEvents() {
    // Orçamento máximo em tempo real com máscara bancária (centavos da direita para a esquerda)
    els.budgetInput.addEventListener('input', () => {
      state.budget = applyBankCurrencyMask(els.budgetInput);
      saveState();
      renderHeader();
    });

    els.budgetInput.addEventListener('focus', () => {
      const len = els.budgetInput.value.length;
      if (len > 0 && typeof els.budgetInput.setSelectionRange === 'function') {
        requestAnimationFrame(() => els.budgetInput.setSelectionRange(len, len));
      }
    });

    // Mercado atual no cabeçalho
    els.marketInput.addEventListener('input', () => {
      state.market = els.marketInput.value;
      saveState();
    });

    // Botão Instalar App (PWA)
    if (els.btnInstallApp) {
      els.btnInstallApp.addEventListener('click', handleInstallAppClick);
    }

    // Botão Histórico no topo
    els.btnOpenHistory.addEventListener('click', () => openHistoryModal('purchases'));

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
    els.inputName.addEventListener('input', () => {
      updatePriceHistoryAlert();
    });
    els.inputPrice.addEventListener('input', () => {
      applyBankCurrencyMask(els.inputPrice);
      updateModalSubtotal();
      syncActivePriceChip();
      updatePriceHistoryAlert();
    });
    els.detectedPricesList.addEventListener('click', (e) => {
      const chip = e.target.closest('.price-chip');
      if (!chip) return;
      const chosenPrice = parseFloat(chip.dataset.price);
      if (!Number.isFinite(chosenPrice) || chosenPrice <= 0) return;

      els.inputPrice.value = formatMaskedCurrency(chosenPrice);
      updateModalSubtotal();
      syncActivePriceChip();
      updatePriceHistoryAlert();
    });
    els.inputPrice.addEventListener('focus', () => {
      const len = els.inputPrice.value.length;
      if (len > 0 && typeof els.inputPrice.setSelectionRange === 'function') {
        requestAnimationFrame(() => els.inputPrice.setSelectionRange(len, len));
      }
    });
    els.itemForm.addEventListener('submit', handleSaveItem);

    // Lista do carrinho
    els.cartList.addEventListener('click', handleCartListClick);

    // Finalizar / Limpar Compra
    els.btnClearCart.addEventListener('click', openConfirmClearModal);
    els.btnSaveAndClear.addEventListener('click', saveHistoryAndClearCart);
    els.btnCancelClear.addEventListener('click', closeConfirmClearModal);
    els.btnConfirmClear.addEventListener('click', confirmClearCart);
    els.confirmModal.addEventListener('click', (e) => {
      if (e.target === els.confirmModal) closeConfirmClearModal();
    });

    // Histórico e Comparador de Preços
    els.btnCloseHistoryModal.addEventListener('click', closeHistoryModal);
    els.historyModal.addEventListener('click', (e) => {
      if (e.target === els.historyModal) closeHistoryModal();
    });
    els.tabBtnPurchases.addEventListener('click', () => switchHistoryTab('purchases'));
    els.tabBtnCompare.addEventListener('click', () => switchHistoryTab('compare'));
    els.purchasesList.addEventListener('click', handlePurchasesListClick);
    els.compareSearchInput.addEventListener('input', renderCompareTab);
    els.compareSuggestions.addEventListener('click', (e) => {
      const chip = e.target.closest('.compare-suggestion-chip');
      if (!chip) return;
      els.compareSearchInput.value = chip.dataset.query || '';
      renderCompareTab();
    });

    // Tecla Escape para fechar modais/scanner
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!els.scannerOverlay.hidden) closeScanner();
      else if (!els.itemModal.hidden) closeItemModal();
      else if (!els.confirmModal.hidden) closeConfirmClearModal();
      else if (!els.historyModal.hidden) closeHistoryModal();
    });
  }

  async function handleInstallAppClick() {
    if (!deferredInstallPrompt) return;
    try {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      if (outcome === 'accepted') {
        els.btnInstallApp.hidden = true;
      }
    } catch (err) {
      console.warn('Falha ao exibir prompt de instalação:', err);
    } finally {
      deferredInstallPrompt = null;
      els.btnInstallApp.hidden = true;
    }
  }

  function setupInstallPrompt() {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;

    if (isStandalone && els.btnInstallApp) {
      els.btnInstallApp.hidden = true;
      return;
    }

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      if (els.btnInstallApp) {
        els.btnInstallApp.hidden = false;
      }
    });

    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      if (els.btnInstallApp) {
        els.btnInstallApp.hidden = true;
      }
      showToast('NoCarrinho instalado com sucesso!');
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
    loadHistory();
    if (state.budget > 0) {
      els.budgetInput.value = formatMaskedCurrency(state.budget);
    }
    if (state.market) {
      els.marketInput.value = state.market;
    }
    renderMarketSuggestions();
    bindEvents();
    renderCart();
    setupInstallPrompt();
    registerServiceWorker();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
