'use strict';

// ============================================================
//  Карманный трекер расходов — Telegram Mini App (ЛР 2.7)
//  - 4 вкладки (Обзор, Лимиты, История, Настройки) + свайпы
//  - Расчётные периоды (по billingDay) + переключение месяцев
//  - Отдельные диаграммы расходов и доходов (клик -> фильтр истории)
//  - Редактирование операций, выбор даты, Undo-удаление (5 сек)
//  - Поиск и группировка по дням, быстрые суммы и шаблоны, регулярные траты
//  - Инсайт сравнения с прошлым периодом, Telegram CloudStorage + localStorage
// ============================================================

const STORAGE_KEY = 'tg_expense_tracker_v3';
const CLOUD_META_KEY = 'tg_et_chunks';
const CLOUD_CHUNK_PREFIX = 'tg_et_c_';
const CLOUD_CHUNK_SIZE = 3500;

const DEFAULT_BUDGET = 15000;
const TAB_ORDER = ['overview', 'limits', 'history', 'settings'];
const PALETTES = ['ocean', 'emerald', 'amethyst', 'sunset'];
const CURRENCIES = ['₽', '$', '€', '₸'];

const AUTO_PALETTE = [
  '#f28b9c', '#f6c177', '#5fd1a5', '#6ea8e5', '#b392f0',
  '#56c7d9', '#f49d6e', '#8ce08a', '#e68fd6', '#7fa6f5',
  '#6cd4b8', '#f5a6b8', '#c4a8ff', '#ffd080', '#69b8f0'
];

const QUICK_PRESETS = [
  { label: 'Кофе', amount: 250, category: 'food', type: 'expense' },
  { label: 'Обед', amount: 400, category: 'food', type: 'expense' },
  { label: 'Проезд', amount: 50, category: 'transport', type: 'expense' }
];

const DEFAULT_CATEGORIES = {
  expense: [
    { id: 'food', name: 'Еда', icon: 'utensils', color: '#f28b9c' },
    { id: 'fun', name: 'Развлечения', icon: 'gamepad', color: '#f6c177' },
    { id: 'subs', name: 'Подписки', icon: 'smartphone', color: '#5fd1a5' },
    { id: 'transport', name: 'Транспорт', icon: 'bus', color: '#6ea8e5' }
  ],
  income: [
    { id: 'stipend', name: 'Стипендия', icon: 'cap', color: '#5fd1a5' },
    { id: 'salary', name: 'Подработка', icon: 'briefcase', color: '#6ea8e5' },
    { id: 'gift', name: 'Перевод / подарок', icon: 'gift', color: '#e68fd6' },
    { id: 'other_in', name: 'Другое', icon: 'wallet', color: '#8ce08a' }
  ]
};

const ICON_PATHS = {
  utensils: '<path d="M4 3v7a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2V3"/><path d="M6.5 12v9"/><path d="M16 3c-2 0-3 2-3 5v4h3v9"/>',
  bus: '<rect x="4" y="4" width="16" height="13" rx="3"/><path d="M4 11h16"/><circle cx="8" cy="20" r="1.5"/><circle cx="16" cy="20" r="1.5"/>',
  gamepad: '<rect x="2" y="7" width="20" height="11" rx="4"/><path d="M7 12.5h4M9 10.5v4"/><circle cx="16" cy="11.5" r="0.8"/><circle cx="18" cy="13.5" r="0.8"/>',
  smartphone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M12 18h.01"/>',
  cap: '<path d="M22 10L12 5 2 10l10 5 10-5z"/><path d="M6 12v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  gift: '<rect x="3" y="8" width="18" height="13" rx="2"/><path d="M12 8v13M3 12h18"/><path d="M12 8c-2 0-3.5-1.5-3.5-3S10 3 12 8zm0 0c2 0 3.5-1.5 3.5-3S14 3 12 8z"/>',
  wallet: '<rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M16 12h6"/>',
  tag: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.2"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/>',
  plus: '<path d="M12 5v14M5 12h14"/>'
};

function createIconSvg(name, size = 18) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICON_PATHS[name] || ICON_PATHS.tag;
  return svg;
}

// --- Telegram WebApp API ---
const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
const hasCloudStorage = Boolean(
  tg &&
  tg.CloudStorage &&
  typeof tg.CloudStorage.getItem === 'function' &&
  typeof tg.CloudStorage.setItem === 'function' &&
  tg.initData
);
if (tg) {
  try {
    if (typeof tg.ready === 'function') tg.ready();
    if (typeof tg.expand === 'function') tg.expand();
  } catch (_) {}
}

// --- Состояние ---
const DEFAULT_SETTINGS = {
  palette: 'ocean',
  currency: '₽',
  billingDay: 1,
  earlyWarnEnabled: true,
  earlyWarnThreshold: 80,
  hideBalance: false,
  hapticsEnabled: true
};

let state = loadState();
let currentType = 'expense';
let currentFilter = 'all';
let currentCategoryFilter = null;
let currentSearch = '';
let currentTab = 'overview';
let chartSlideIndex = 0; // 0 = Расходы, 1 = Доходы
let periodOffset = 0; // 0 = текущий период, -1 = прошлый и т.д.
let modalCatType = 'expense';
let pendingAutoColor = null;
let editingTxId = null;
let editTxType = 'expense';
let lastDeleted = null;
let toastTimer = null;

function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const bday = Math.min(28, Math.max(1, Math.round(Number(s.billingDay) || 1)));
  const thresh = Math.min(95, Math.max(50, Math.round(Number(s.earlyWarnThreshold) || 80)));
  return {
    palette: PALETTES.includes(s.palette) ? s.palette : 'ocean',
    currency: CURRENCIES.includes(s.currency) ? s.currency : '₽',
    billingDay: bday,
    earlyWarnEnabled: typeof s.earlyWarnEnabled === 'boolean' ? s.earlyWarnEnabled : true,
    earlyWarnThreshold: thresh,
    hideBalance: Boolean(s.hideBalance),
    hapticsEnabled: typeof s.hapticsEnabled === 'boolean' ? s.hapticsEnabled : true
  };
}

function normalizeStateObject(parsed) {
  return {
    budget: Number(parsed?.budget) > 0 ? Number(parsed.budget) : DEFAULT_BUDGET,
    transactions: Array.isArray(parsed?.transactions)
      ? parsed.transactions.filter(t => t && Number.isFinite(Number(t.amount)) && t.amount > 0)
      : [],
    customCategories: {
      expense: Array.isArray(parsed?.customCategories?.expense) ? parsed.customCategories.expense : [],
      income: Array.isArray(parsed?.customCategories?.income) ? parsed.customCategories.income : []
    },
    archivedCategories: parsed?.archivedCategories && typeof parsed.archivedCategories === 'object' ? parsed.archivedCategories : {},
    categoryLimits: parsed?.categoryLimits && typeof parsed.categoryLimits === 'object' ? parsed.categoryLimits : {},
    recurringExpenses: Array.isArray(parsed?.recurringExpenses)
      ? parsed.recurringExpenses.filter(r => r && r.name && Number(r.amount) > 0)
      : [],
    theme: ['auto', 'light', 'dark'].includes(parsed?.theme) ? parsed.theme : 'auto',
    settings: normalizeSettings(parsed?.settings)
  };
}

function loadState() {
  const fallback = normalizeStateObject({
    categoryLimits: { food: 1000, fun: 0, subs: 0, transport: 0 }
  });
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    return normalizeStateObject(JSON.parse(raw));
  } catch (_) {
    return fallback;
  }
}

// --- Синхронизация с Telegram CloudStorage ---
let cloudSyncTimer = null;

function updateCloudStatus(text) {
  if (cloudSyncStatusEl) cloudSyncStatusEl.textContent = text;
}

function saveToCloudDebounced(jsonStr) {
  if (!hasCloudStorage) return;
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(() => {
    try {
      const chunks = [];
      for (let i = 0; i < jsonStr.length; i += CLOUD_CHUNK_SIZE) {
        chunks.push(jsonStr.slice(i, i + CLOUD_CHUNK_SIZE));
      }
      chunks.forEach((chunk, idx) => {
        tg.CloudStorage.setItem(`${CLOUD_CHUNK_PREFIX}${idx}`, chunk, () => {});
      });
      tg.CloudStorage.setItem(CLOUD_META_KEY, String(chunks.length), err => {
        if (!err) updateCloudStatus('Хранилище: Telegram Cloud ✓');
      });
    } catch (_) {}
  }, 500);
}

function hydrateFromCloud() {
  if (!hasCloudStorage) {
    updateCloudStatus('Хранилище: локальное (localStorage)');
    return;
  }
  updateCloudStatus('Хранилище: проверка Telegram Cloud…');
  try {
    tg.CloudStorage.getItem(CLOUD_META_KEY, (err, countStr) => {
      const count = parseInt(countStr, 10);
      if (err || !Number.isFinite(count) || count <= 0) {
        updateCloudStatus('Хранилище: Telegram Cloud (готово)');
        return;
      }
      const keys = Array.from({ length: count }, (_, i) => `${CLOUD_CHUNK_PREFIX}${i}`);
      tg.CloudStorage.getItems(keys, (err2, values) => {
        if (err2 || !values) return;
        const joined = keys.map(k => values[k] || '').join('');
        try {
          const parsed = JSON.parse(joined);
          if (parsed && Array.isArray(parsed.transactions)) {
            state = normalizeStateObject(parsed);
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
            applyTheme();
            renderCategoryOptions();
            renderAll();
            updateCloudStatus('Хранилище: Telegram Cloud ✓');
          }
        } catch (_) {}
      });
    });
  } catch (_) {}
}

function saveState() {
  try {
    const json = JSON.stringify(state);
    localStorage.setItem(STORAGE_KEY, json);
    saveToCloudDebounced(json);
  } catch (err) {
    console.warn('Не удалось сохранить состояние:', err);
  }
}

function haptic(type = 'light') {
  if (!state.settings.hapticsEnabled) return;
  try {
    if (!tg || !tg.HapticFeedback) return;
    if (type === 'error' || type === 'success' || type === 'warning') {
      tg.HapticFeedback.notificationOccurred(type);
    } else {
      tg.HapticFeedback.impactOccurred(type);
    }
  } catch (_) {}
}

// --- Категории и форматирование ---
function getAllCategories(type) {
  return [...(DEFAULT_CATEGORIES[type] || []), ...(state.customCategories[type] || [])];
}

function pickAutoColor(type) {
  const used = new Set(getAllCategories(type).map(c => c.color.toLowerCase()));
  for (const hex of AUTO_PALETTE) {
    if (!used.has(hex.toLowerCase())) return hex;
  }
  const hue = (getAllCategories(type).length * 47 + 20) % 360;
  return `hsl(${hue}, 62%, 72%)`;
}

function formatMoney(value) {
  const clean = Math.abs(value) < 0.005 ? 0 : value;
  return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(clean)} ${state.settings.currency}`;
}

function formatNumber(value) {
  const clean = Math.abs(value) < 0.005 ? 0 : value;
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(clean);
}

function getCategoryMeta(type, catId) {
  const list = getAllCategories(type);
  const found = list.find(c => c.id === catId);
  if (found) return found;
  if (state.archivedCategories && state.archivedCategories[catId]) {
    return state.archivedCategories[catId];
  }
  return list[0] || { name: 'Категория', icon: 'tag', color: '#94a3b8' };
}

function toDateInputValue(ts = Date.now()) {
  const d = new Date(ts);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fromDateInputValue(str) {
  if (!str) return Date.now();
  const [y, m, d] = str.split('-').map(Number);
  if (!y || !m || !d) return Date.now();
  const now = new Date();
  const sameDay = now.getFullYear() === y && now.getMonth() === m - 1 && now.getDate() === d;
  if (sameDay) return Date.now();
  return new Date(y, m - 1, d, 12, 0, 0).getTime();
}

// --- Расчётные периоды ---
function getPeriodRange(offset = 0) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const bday = state.settings.billingDay || 1;

  let startYear = today.getFullYear();
  let startMonth = today.getMonth();
  if (today.getDate() < bday) {
    startMonth -= 1;
  }

  const start = new Date(startYear, startMonth + offset, bday, 0, 0, 0, 0);
  const end = new Date(startYear, startMonth + offset + 1, bday, 0, 0, 0, 0);
  return { start, end, startTs: start.getTime(), endTs: end.getTime() };
}

function formatPeriodLabel(range) {
  const lastDay = new Date(range.endTs - 86400000);
  const fmtShort = d => d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
  return `${fmtShort(range.start)} – ${fmtShort(lastDay)}`;
}

function getDaysLeftInPeriod(range) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (today.getTime() >= range.endTs) return 0;
  const diffDays = Math.round((range.endTs - today.getTime()) / 86400000);
  return Math.max(1, diffDays);
}

// --- Ссылки на DOM ---
const greetingEl = document.getElementById('greeting');
const prevPeriodBtn = document.getElementById('prevPeriodBtn');
const nextPeriodBtn = document.getElementById('nextPeriodBtn');
const periodLabelEl = document.getElementById('periodLabel');

const balanceValueEl = document.getElementById('balanceValue');
const budgetLabelEl = document.getElementById('budgetLabel');
const dailyLimitLabelEl = document.getElementById('dailyLimitLabel');
const budgetProgressTrack = document.getElementById('budgetProgressTrack');
const budgetProgressBar = document.getElementById('budgetProgressBar');
const budgetStatusEl = document.getElementById('budgetStatus');
const periodInsightOverview = document.getElementById('periodInsightOverview');
const periodInsightLimits = document.getElementById('periodInsightLimits');

const overviewChartEl = document.getElementById('overviewChart');
const overviewLegendEl = document.getElementById('overviewLegend');
const categoryChartEl = document.getElementById('categoryChart');
const chartLegendEl = document.getElementById('chartLegend');
const incomeChartEl = document.getElementById('incomeChart');
const incomeLegendEl = document.getElementById('incomeLegend');
const chartCarousel = document.getElementById('chartCarousel');
const chartCarouselTrack = document.getElementById('chartCarouselTrack');
const carouselChartTitle = document.getElementById('carouselChartTitle');
const chartPrevBtn = document.getElementById('chartPrevBtn');
const chartNextBtn = document.getElementById('chartNextBtn');
const carouselDots = document.querySelectorAll('[data-chart-slide]');

const txForm = document.getElementById('txForm');
const amountCurrencyLabel = document.getElementById('amountCurrencyLabel');
const amountInput = document.getElementById('amountInput');
const categorySelect = document.getElementById('categorySelect');
const dateInput = document.getElementById('dateInput');
const noteInput = document.getElementById('noteInput');
const presetTemplatesBar = document.getElementById('presetTemplatesBar');
const quickAddButtons = document.querySelectorAll('[data-quick-add]');
const typeButtons = document.querySelectorAll('.form-card .type-btn');
const filterButtons = document.querySelectorAll('.filter-btn');

const historySearchInput = document.getElementById('historySearchInput');
const activeCatFilterBar = document.getElementById('activeCatFilterBar');
const activeCatFilterLabel = document.getElementById('activeCatFilterLabel');
const clearCatFilterBtn = document.getElementById('clearCatFilterBtn');
const txGroupsEl = document.getElementById('txGroups');
const emptyStateEl = document.getElementById('emptyState');

const swipeArea = document.getElementById('swipeArea');
const tabButtons = document.querySelectorAll('.tab-btn');
const tabPanels = document.querySelectorAll('.tab-panel');

const sendSummaryBtn = document.getElementById('sendSummaryBtn');
const editBudgetBtn = document.getElementById('editBudgetBtn');
const budgetDialog = document.getElementById('budgetDialog');
const budgetModalTitle = document.getElementById('budgetModalTitle');
const budgetForm = document.getElementById('budgetForm');
const budgetInput = document.getElementById('budgetInput');
const cancelBudgetBtn = document.getElementById('cancelBudgetBtn');

const addCategoryBtn = document.getElementById('addCategoryBtn');
const addCategoryLimitsBtn = document.getElementById('addCategoryLimitsBtn');
const addIncomeCategoryBtn = document.getElementById('addIncomeCategoryBtn');
const addCategorySettingsBtn = document.getElementById('addCategorySettingsBtn');
const categoryDialog = document.getElementById('categoryDialog');
const categoryForm = document.getElementById('categoryForm');
const newCategoryNameInput = document.getElementById('newCategoryName');
const cancelCategoryBtn = document.getElementById('cancelCategoryBtn');

const editTxDialog = document.getElementById('editTxDialog');
const editTxForm = document.getElementById('editTxForm');
const editTypeButtons = document.querySelectorAll('.edit-type-btn');
const editTxAmount = document.getElementById('editTxAmount');
const editTxCategory = document.getElementById('editTxCategory');
const editTxDate = document.getElementById('editTxDate');
const editTxNote = document.getElementById('editTxNote');
const cancelEditTxBtn = document.getElementById('cancelEditTxBtn');

const addRecurringBtn = document.getElementById('addRecurringBtn');
const applyAllRecurringBtn = document.getElementById('applyAllRecurringBtn');
const recurringListEl = document.getElementById('recurringList');
const recurringEmptyEl = document.getElementById('recurringEmpty');
const recurringDialog = document.getElementById('recurringDialog');
const recurringForm = document.getElementById('recurringForm');
const recNameInput = document.getElementById('recNameInput');
const recAmountInput = document.getElementById('recAmountInput');
const recCategorySelect = document.getElementById('recCategorySelect');
const cancelRecurringBtn = document.getElementById('cancelRecurringBtn');

const themeToggleBtn = document.getElementById('themeToggleBtn');
const themeIcon = document.getElementById('themeIcon');
const limitWarningBanner = document.getElementById('limitWarningBanner');
const nearWarningBanner = document.getElementById('nearWarningBanner');
const categoryLimitsList = document.getElementById('categoryLimitsList');

const demoBtn = document.getElementById('demoBtn');
const clearBtn = document.getElementById('clearBtn');

const paletteCards = document.querySelectorAll('[data-palette-pick]');
const resetAutoThemeBtn = document.getElementById('resetAutoThemeBtn');
const currencyChips = document.querySelectorAll('[data-currency]');
const billingDayInput = document.getElementById('billingDayInput');
const bdayChips = document.querySelectorAll('[data-bday]');
const earlyWarnToggle = document.getElementById('earlyWarnToggle');
const earlyWarnSliderWrap = document.getElementById('earlyWarnSliderWrap');
const earlyWarnRange = document.getElementById('earlyWarnRange');
const earlyWarnValueLabel = document.getElementById('earlyWarnValueLabel');
const hideBalanceToggle = document.getElementById('hideBalanceToggle');
const hapticsToggle = document.getElementById('hapticsToggle');
const customCategoriesList = document.getElementById('customCategoriesList');
const customCategoriesEmpty = document.getElementById('customCategoriesEmpty');
const exportJsonBtn = document.getElementById('exportJsonBtn');
const exportCsvBtn = document.getElementById('exportCsvBtn');
const importJsonBtn = document.getElementById('importJsonBtn');
const importJsonInput = document.getElementById('importJsonInput');
const backupStatusMsg = document.getElementById('backupStatusMsg');
const cloudSyncStatusEl = document.getElementById('cloudSyncStatus');
const settingsDemoBtn = document.getElementById('settingsDemoBtn');
const settingsClearBtn = document.getElementById('settingsClearBtn');

const toastEl = document.getElementById('toast');
const toastTextEl = document.getElementById('toastText');
const toastActionBtn = document.getElementById('toastActionBtn');

// --- Тост-уведомления (в т.ч. Undo удаления) ---
function showToast(message, actionLabel = null, onAction = null, duration = 3500) {
  clearTimeout(toastTimer);
  toastTextEl.textContent = message;
  if (actionLabel && typeof onAction === 'function') {
    toastActionBtn.hidden = false;
    toastActionBtn.textContent = actionLabel;
    toastActionBtn.onclick = () => {
      onAction();
      hideToast();
    };
  } else {
    toastActionBtn.hidden = true;
    toastActionBtn.onclick = null;
  }
  toastEl.hidden = false;
  toastTimer = setTimeout(hideToast, duration);
}

function hideToast() {
  clearTimeout(toastTimer);
  toastEl.hidden = true;
}

// --- Вкладки и свайпы ---
function switchTab(tabId) {
  if (!TAB_ORDER.includes(tabId) || tabId === currentTab) return;
  currentTab = tabId;

  tabButtons.forEach(btn => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  tabPanels.forEach(panel => {
    const active = panel.id === `tab-${tabId}`;
    panel.hidden = !active;
    panel.classList.toggle('active', active);
  });

  haptic('light');
}

tabButtons.forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

let touchStartX = 0;
let touchStartY = 0;
let touchIgnored = false;

swipeArea.addEventListener('touchstart', e => {
  const tag = e.target.tagName.toLowerCase();
  touchIgnored =
    ['input', 'select', 'textarea', 'button', 'dialog'].includes(tag) ||
    !!e.target.closest('dialog') ||
    !!e.target.closest('#chartCarousel');
  if (touchIgnored || e.touches.length !== 1) return;
  touchStartX = e.touches[0].clientX;
  touchStartY = e.touches[0].clientY;
}, { passive: true });

swipeArea.addEventListener('touchend', e => {
  if (touchIgnored || e.changedTouches.length !== 1) return;
  const dx = e.changedTouches[0].clientX - touchStartX;
  const dy = e.changedTouches[0].clientY - touchStartY;
  if (Math.abs(dx) < 55 || Math.abs(dx) < Math.abs(dy) * 1.4) return;

  const idx = TAB_ORDER.indexOf(currentTab);
  if (dx < 0 && idx < TAB_ORDER.length - 1) switchTab(TAB_ORDER[idx + 1]);
  else if (dx > 0 && idx > 0) switchTab(TAB_ORDER[idx - 1]);
}, { passive: true });

// --- Тема (яркость + цветовая палитра) ---
function getEffectiveTheme() {
  if (state.theme === 'light' || state.theme === 'dark') return state.theme;
  if (tg && (tg.colorScheme === 'light' || tg.colorScheme === 'dark')) return tg.colorScheme;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyTheme() {
  const effective = getEffectiveTheme();
  const root = document.documentElement;
  root.setAttribute('data-mode', effective);
  root.setAttribute('data-palette', state.settings.palette);

  if (state.theme === 'auto') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', state.theme);

  if (effective === 'dark') {
    themeIcon.innerHTML = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
    themeToggleBtn.title = 'Включить светлую тему';
  } else {
    themeIcon.innerHTML = '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>';
    themeToggleBtn.title = 'Включить тёмную тему';
  }

  resetAutoThemeBtn.textContent = state.theme === 'auto' ? 'Яркость: Авто ✓' : 'Сбросить на Авто';
}

function toggleTheme() {
  state.theme = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
  saveState();
  applyTheme();
  haptic('light');
}

function initGreeting() {
  const user = tg && tg.initDataUnsafe ? tg.initDataUnsafe.user : null;
  if (user && user.first_name) greetingEl.textContent = `Привет, ${user.first_name}!`;
}

// --- Категории в выпадающих списках ---
function renderCategoryOptions(selectedId = null) {
  const prev = selectedId || categorySelect.value;
  categorySelect.innerHTML = '';
  for (const cat of getAllCategories(currentType)) {
    const opt = document.createElement('option');
    opt.value = cat.id;
    opt.textContent = cat.name;
    categorySelect.appendChild(opt);
  }
  if (prev && [...categorySelect.options].some(o => o.value === prev)) {
    categorySelect.value = prev;
  }
}

function renderEditCategoryOptions(type, selectedId = null) {
  editTxCategory.innerHTML = '';
  for (const cat of getAllCategories(type)) {
    const opt = document.createElement('option');
    opt.value = cat.id;
    opt.textContent = cat.name;
    editTxCategory.appendChild(opt);
  }
  if (selectedId && [...editTxCategory.options].some(o => o.value === selectedId)) {
    editTxCategory.value = selectedId;
  }
}

function renderRecurringCategoryOptions() {
  recCategorySelect.innerHTML = '';
  for (const cat of getAllCategories('expense')) {
    const opt = document.createElement('option');
    opt.value = cat.id;
    opt.textContent = cat.name;
    recCategorySelect.appendChild(opt);
  }
}

// --- Пресеты частых трат ---
function renderPresets() {
  presetTemplatesBar.innerHTML = '';
  if (currentType !== 'expense') return;
  for (const preset of QUICK_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-chip';
    btn.innerHTML = `<span>${preset.label}</span><small>${formatNumber(preset.amount)} ${state.settings.currency}</small>`;
    btn.addEventListener('click', () => {
      state.transactions.push({
        id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()),
        type: 'expense',
        amount: preset.amount,
        category: preset.category,
        note: preset.label,
        createdAt: fromDateInputValue(dateInput.value)
      });
      saveState();
      renderAll();
      haptic('success');
      showToast(`Добавлено: ${preset.label} −${formatMoney(preset.amount)}`);
    });
    presetTemplatesBar.appendChild(btn);
  }
}

// --- Расчёты за всё время и за выбранный период ---
function computePeriodTotals(range) {
  let incomeKop = 0;
  let expenseKop = 0;
  const byCategoryKop = {};
  const incomeByCategoryKop = {};

  for (const tx of state.transactions) {
    if (range && (tx.createdAt < range.startTs || tx.createdAt >= range.endTs)) continue;
    const kop = Math.round(Number(tx.amount) * 100);
    if (tx.type === 'income') {
      incomeKop += kop;
      incomeByCategoryKop[tx.category] = (incomeByCategoryKop[tx.category] || 0) + kop;
    } else {
      expenseKop += kop;
      byCategoryKop[tx.category] = (byCategoryKop[tx.category] || 0) + kop;
    }
  }

  const byCategory = {};
  for (const [k, v] of Object.entries(byCategoryKop)) byCategory[k] = v / 100;
  const incomeByCategory = {};
  for (const [k, v] of Object.entries(incomeByCategoryKop)) incomeByCategory[k] = v / 100;

  return {
    income: incomeKop / 100,
    expense: expenseKop / 100,
    balance: (incomeKop - expenseKop) / 100,
    byCategory,
    incomeByCategory
  };
}

function getCategoryWarnings(totals) {
  const exceeded = [];
  const near = [];
  const thresh = state.settings.earlyWarnThreshold || 80;

  for (const [catId, limitVal] of Object.entries(state.categoryLimits)) {
    const limit = Number(limitVal);
    if (!Number.isFinite(limit) || limit <= 0) continue;
    const spent = totals.byCategory[catId] || 0;
    if (spent > limit) {
      exceeded.push({ catId, spent, limit, over: Math.round((spent - limit) * 100) / 100 });
    } else if (state.settings.earlyWarnEnabled && spent > 0 && (spent / limit) * 100 >= thresh) {
      near.push({ catId, spent, limit, pct: Math.round((spent / limit) * 100) });
    }
  }
  return { exceeded, near };
}

function buildPeriodInsight(periodTotals, prevTotals) {
  const parts = [];
  const entries = Object.entries(periodTotals.byCategory).sort((a, b) => b[1] - a[1]);
  if (entries.length > 0 && periodTotals.expense > 0) {
    const [topCat, topSum] = entries[0];
    const pct = Math.round((topSum / periodTotals.expense) * 100);
    parts.push(`Главная статья — ${getCategoryMeta('expense', topCat).name} (${pct}%)`);
  }
  if (prevTotals.expense > 0 && periodTotals.expense > 0) {
    const diffPct = Math.round(((periodTotals.expense - prevTotals.expense) / prevTotals.expense) * 100);
    if (diffPct < 0) parts.push(`на ${Math.abs(diffPct)}% ниже прошлого периода`);
    else if (diffPct > 0) parts.push(`на ${diffPct}% выше прошлого периода`);
    else parts.push('на уровне прошлого периода');
  }
  return parts.join(' · ');
}

// --- Отрисовка сводки и периода ---
function renderSummary(allTotals, periodTotals, prevTotals, range) {
  const cur = state.settings.currency;
  amountCurrencyLabel.textContent = `Сумма (${cur})`;
  budgetModalTitle.textContent = `Месячный бюджет (${cur})`;

  periodLabelEl.textContent = `${formatPeriodLabel(range)}${periodOffset === 0 ? ' (текущий)' : ''}`;
  nextPeriodBtn.disabled = periodOffset >= 0;

  if (state.settings.hideBalance) {
    balanceValueEl.textContent = `••••• ${cur}`;
  } else {
    const sign = allTotals.balance < -0.004 ? '−' : '';
    balanceValueEl.textContent = `${sign}${formatMoney(Math.abs(allTotals.balance))}`;
  }

  const budget = Math.max(1, state.budget);
  const remaining = Math.round((budget - periodTotals.expense) * 100) / 100;
  const pct = Math.min(100, Math.round((periodTotals.expense / budget) * 100));
  const daysLeft = getDaysLeftInPeriod(range);
  const daily = daysLeft > 0 && remaining > 0 ? remaining / daysLeft : 0;
  const warnPct = state.settings.earlyWarnEnabled ? state.settings.earlyWarnThreshold : 85;

  budgetLabelEl.textContent = `Лимит периода: ${formatMoney(budget)}`;
  dailyLimitLabelEl.textContent =
    daysLeft > 0 ? `На день (~${daysLeft} дн.): ${formatMoney(daily)}` : 'Период завершён';
  budgetProgressTrack.setAttribute('aria-valuenow', String(pct));
  budgetProgressBar.style.width = `${pct}%`;
  budgetProgressBar.classList.toggle('is-warning', pct >= warnPct && remaining >= 0);
  budgetProgressBar.classList.toggle('is-over', remaining < 0);

  budgetStatusEl.textContent =
    remaining >= 0
      ? `Осталось ${formatMoney(remaining)} (${pct}% израсходовано)`
      : `Превышение бюджета на ${formatMoney(Math.abs(remaining))}`;

  const insight = buildPeriodInsight(periodTotals, prevTotals);
  periodInsightOverview.hidden = !insight;
  periodInsightOverview.textContent = insight;
  periodInsightLimits.hidden = !insight;
  periodInsightLimits.textContent = insight;
}

// --- Интерактивная кольцевая SVG-диаграмма ---
function jumpToCategoryFilter(type, catId) {
  currentFilter = type;
  currentCategoryFilter = { type, catId };
  filterButtons.forEach(b => b.classList.toggle('active', b.dataset.filter === type));
  switchTab('history');
  renderAll();
}

function renderDonut(svgEl, legendEl, byCategoryObj, totalSum, type, warnings = null) {
  const NS = 'http://www.w3.org/2000/svg';
  svgEl.innerHTML = '';
  legendEl.innerHTML = '';

  const overSet = warnings ? new Set(warnings.exceeded.map(x => x.catId)) : new Set();
  const nearSet = warnings ? new Set(warnings.near.map(x => x.catId)) : new Set();

  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  const entries = Object.entries(byCategoryObj)
    .filter(([, sum]) => sum > 0)
    .sort((a, b) => b[1] - a[1]);

  if (entries.length === 0 || totalSum <= 0) {
    const bg = document.createElementNS(NS, 'circle');
    bg.setAttribute('cx', '90');
    bg.setAttribute('cy', '90');
    bg.setAttribute('r', String(radius));
    bg.setAttribute('fill', 'none');
    bg.setAttribute('stroke', 'rgba(148,163,184,0.22)');
    bg.setAttribute('stroke-width', '20');
    svgEl.appendChild(bg);

    const txt = document.createElementNS(NS, 'text');
    txt.setAttribute('x', '90');
    txt.setAttribute('y', '95');
    txt.setAttribute('text-anchor', 'middle');
    txt.setAttribute('fill', 'currentColor');
    txt.setAttribute('opacity', '0.6');
    txt.setAttribute('font-size', '13');
    txt.textContent = type === 'income' ? 'Нет доходов' : 'Нет расходов';
    svgEl.appendChild(txt);
    return;
  }

  let offset = 0;
  for (const [catId, sum] of entries) {
    const meta = getCategoryMeta(type, catId);
    const share = sum / totalSum;
    const len = share * circumference;

    const circle = document.createElementNS(NS, 'circle');
    circle.setAttribute('cx', '90');
    circle.setAttribute('cy', '90');
    circle.setAttribute('r', String(radius));
    circle.setAttribute('fill', 'none');
    circle.setAttribute('stroke', meta.color);
    circle.setAttribute('stroke-width', '20');
    circle.setAttribute('stroke-dasharray', `${len} ${circumference - len}`);
    circle.setAttribute('stroke-dashoffset', String(-offset));
    circle.setAttribute('transform', 'rotate(-90 90 90)');
    circle.classList.add('chart-slice');
    circle.addEventListener('click', () => jumpToCategoryFilter(type, catId));
    svgEl.appendChild(circle);

    offset += len;

    const li = document.createElement('li');
    li.title = 'Нажми, чтобы открыть операции категории';
    li.addEventListener('click', () => jumpToCategoryFilter(type, catId));

    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.style.background = meta.color;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'legend-name';
    nameSpan.textContent = meta.name;

    li.append(dot, nameSpan);
    if (type === 'expense') {
      if (overSet.has(catId)) {
        li.classList.add('is-over');
        const badge = document.createElement('span');
        badge.className = 'legend-badge';
        badge.textContent = 'Лимит!';
        li.appendChild(badge);
      } else if (nearSet.has(catId)) {
        li.classList.add('is-near');
        const badge = document.createElement('span');
        badge.className = 'legend-badge legend-badge--near';
        badge.textContent = 'Скоро';
        li.appendChild(badge);
      }
    }

    const metaWrap = document.createElement('span');
    metaWrap.className = 'legend-meta';
    const sumSpan = document.createElement('span');
    sumSpan.className = 'legend-sum';
    sumSpan.textContent = state.settings.hideBalance ? '•••' : formatNumber(sum);
    const pctSpan = document.createElement('span');
    pctSpan.className = 'legend-val';
    pctSpan.textContent = `${Math.round(share * 100)}%`;
    metaWrap.append(sumSpan, pctSpan);

    li.appendChild(metaWrap);
    legendEl.appendChild(li);
  }

  const centerText = document.createElementNS(NS, 'text');
  centerText.setAttribute('x', '90');
  centerText.setAttribute('y', '95');
  centerText.setAttribute('text-anchor', 'middle');
  centerText.setAttribute('fill', 'currentColor');
  centerText.setAttribute('font-size', '14.5');
  centerText.setAttribute('font-weight', '700');
  centerText.textContent = state.settings.hideBalance ? `••• ${state.settings.currency}` : formatMoney(totalSum);
  svgEl.appendChild(centerText);
}

// --- Inline-редактирование лимитов (ТОЛЬКО расходные категории) ---
function startInlineLimitEdit(catId, chipEl, currentLimit) {
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '0';
  input.step = '50';
  input.inputMode = 'decimal';
  input.className = 'limit-inline-input';
  input.value = currentLimit > 0 ? String(currentLimit) : '';
  input.placeholder = '0';
  input.setAttribute('aria-label', 'Лимит категории');

  let committed = false;
  const commit = () => {
    if (committed) return;
    committed = true;
    const raw = String(input.value).replace(',', '.').trim();
    const num = raw === '' ? 0 : parseFloat(raw);
    if (Number.isFinite(num) && num >= 0) {
      state.categoryLimits[catId] = Math.round(num * 100) / 100;
      saveState();
      haptic('success');
    }
    renderAll();
  };

  input.addEventListener('blur', commit);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape') {
      committed = true;
      renderAll();
    }
  });

  chipEl.replaceWith(input);
  input.focus();
  input.select();
}

function renderCategoryLimits(totals, warnings) {
  if (warnings.exceeded.length > 0) {
    const names = warnings.exceeded
      .map(item => `${getCategoryMeta('expense', item.catId).name} (+${formatMoney(item.over)})`)
      .join(', ');
    limitWarningBanner.hidden = false;
    limitWarningBanner.textContent = `Превышен лимит по категориям: ${names}`;
  } else {
    limitWarningBanner.hidden = true;
    limitWarningBanner.textContent = '';
  }

  if (warnings.near.length > 0) {
    const names = warnings.near
      .map(item => `${getCategoryMeta('expense', item.catId).name} (${item.pct}%)`)
      .join(', ');
    nearWarningBanner.hidden = false;
    nearWarningBanner.textContent = `Близко к лимиту: ${names}`;
  } else {
    nearWarningBanner.hidden = true;
    nearWarningBanner.textContent = '';
  }

  const nearSet = new Set(warnings.near.map(x => x.catId));
  categoryLimitsList.innerHTML = '';

  for (const cat of getAllCategories('expense')) {
    const limit = Number(state.categoryLimits[cat.id]) || 0;
    const spent = totals.byCategory[cat.id] || 0;
    const isOver = limit > 0 && spent > limit;
    const isNear = !isOver && nearSet.has(cat.id);
    const pct = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0;

    const item = document.createElement('div');
    item.className = `cat-limit-item${isOver ? ' is-over' : isNear ? ' is-near' : ''}`;

    const head = document.createElement('div');
    head.className = 'cat-limit-head';

    const left = document.createElement('span');
    left.className = 'cat-limit-name';
    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.style.background = isOver ? 'var(--expense)' : isNear ? 'var(--warn)' : cat.color;
    left.append(dot, document.createTextNode(cat.name));

    if (isOver) {
      const badge = document.createElement('span');
      badge.className = 'legend-badge';
      badge.textContent = 'Превышен';
      left.appendChild(badge);
    } else if (isNear) {
      const badge = document.createElement('span');
      badge.className = 'legend-badge legend-badge--near';
      badge.textContent = `${pct}%`;
      left.appendChild(badge);
    }

    const right = document.createElement('span');
    right.className = 'cat-limit-val';
    const spentSpan = document.createElement('span');
    spentSpan.textContent = `${formatNumber(spent)} /`;

    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'limit-chip';
    chip.dataset.limitCat = cat.id;
    chip.title = 'Нажми, чтобы изменить лимит';
    chip.textContent = limit > 0 ? formatNumber(limit) : 'Лимит';
    chip.addEventListener('click', () => startInlineLimitEdit(cat.id, chip, limit));

    right.append(spentSpan, chip);
    head.append(left, right);

    const track = document.createElement('div');
    track.className = 'cat-limit-track';
    const fill = document.createElement('div');
    fill.className = 'cat-limit-fill';
    fill.style.width = `${pct}%`;
    fill.style.background = isOver ? 'var(--expense)' : isNear ? 'var(--warn)' : cat.color;
    track.appendChild(fill);

    item.append(head, track);
    categoryLimitsList.appendChild(item);
  }
}

// --- Регулярные траты ---
function renderRecurring() {
  recurringListEl.innerHTML = '';
  const list = state.recurringExpenses;
  recurringEmptyEl.hidden = list.length > 0;
  applyAllRecurringBtn.disabled = list.length === 0;

  for (const rec of list) {
    const meta = getCategoryMeta('expense', rec.category);
    const li = document.createElement('li');
    li.className = 'recurring-item';

    const info = document.createElement('div');
    info.className = 'recurring-info';
    const title = document.createElement('strong');
    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.style.background = meta.color;
    title.append(dot, document.createTextNode(rec.name));
    const sub = document.createElement('small');
    sub.textContent = `${meta.name} · ${formatMoney(rec.amount)}`;
    info.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'recurring-actions';

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn-pill-soft btn-xs';
    applyBtn.textContent = '+ Внести';
    applyBtn.addEventListener('click', () => {
      state.transactions.push({
        id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()),
        type: 'expense',
        amount: Number(rec.amount),
        category: rec.category,
        note: rec.name,
        createdAt: Date.now()
      });
      saveState();
      renderAll();
      haptic('success');
      showToast(`Внесено: ${rec.name}`);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-delete';
    delBtn.title = 'Удалить шаблон';
    delBtn.setAttribute('aria-label', `Удалить ${rec.name}`);
    delBtn.appendChild(createIconSvg('trash', 15));
    delBtn.addEventListener('click', () => {
      state.recurringExpenses = state.recurringExpenses.filter(r => r.id !== rec.id);
      saveState();
      renderRecurring();
      haptic('light');
    });

    actions.append(applyBtn, delBtn);
    li.append(info, actions);
    recurringListEl.appendChild(li);
  }
}

// --- История с группировкой по дням, поиском и фильтром категории ---
function getDayHeading(ts) {
  const d = new Date(ts);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const itemDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((today - itemDay) / 86400000);
  if (diff === 0) return 'Сегодня';
  if (diff === 1) return 'Вчера';
  return d.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  });
}

function renderHistory(warnings) {
  const exceededSet = new Set(warnings.exceeded.map(x => x.catId));
  const query = currentSearch.trim().toLowerCase();

  if (currentCategoryFilter) {
    const meta = getCategoryMeta(currentCategoryFilter.type, currentCategoryFilter.catId);
    activeCatFilterBar.hidden = false;
    activeCatFilterLabel.textContent = `Категория: ${meta.name}`;
  } else {
    activeCatFilterBar.hidden = true;
  }

  const items = state.transactions
    .filter(tx => (currentFilter === 'all' ? true : tx.type === currentFilter))
    .filter(tx => {
      if (!currentCategoryFilter) return true;
      return tx.type === currentCategoryFilter.type && tx.category === currentCategoryFilter.catId;
    })
    .filter(tx => {
      if (!query) return true;
      const meta = getCategoryMeta(tx.type, tx.category);
      return (
        meta.name.toLowerCase().includes(query) ||
        String(tx.note || '').toLowerCase().includes(query) ||
        String(tx.amount).includes(query)
      );
    })
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt);

  txGroupsEl.innerHTML = '';
  emptyStateEl.hidden = items.length > 0;
  if (items.length === 0) {
    emptyStateEl.textContent =
      state.transactions.length > 0
        ? 'По текущему фильтру операций не найдено.'
        : 'Операций пока нет — добавь первую на вкладке «Обзор»!';
    return;
  }

  const groups = new Map();
  for (const tx of items) {
    const key = toDateInputValue(tx.createdAt);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(tx);
  }

  for (const [, dayTxs] of groups) {
    const wrap = document.createElement('div');
    const head = document.createElement('div');
    head.className = 'tx-group-header';
    const dayExpense = dayTxs
      .filter(t => t.type === 'expense')
      .reduce((acc, t) => acc + Number(t.amount), 0);
    const titleSpan = document.createElement('span');
    titleSpan.textContent = getDayHeading(dayTxs[0].createdAt);
    const sumSpan = document.createElement('span');
    sumSpan.textContent = dayExpense > 0 ? `−${formatMoney(dayExpense)}` : '';
    head.append(titleSpan, sumSpan);

    const ul = document.createElement('ul');
    ul.className = 'tx-list';

    for (const tx of dayTxs) {
      const meta = getCategoryMeta(tx.type, tx.category);
      const li = document.createElement('li');
      const isOver = tx.type === 'expense' && exceededSet.has(tx.category);
      li.className = `tx-item ${tx.type}${isOver ? ' is-over-limit' : ''}`;
      li.title = 'Нажми, чтобы изменить операцию';
      li.addEventListener('click', () => openEditTxDialog(tx));

      const iconWrap = document.createElement('div');
      iconWrap.className = 'tx-icon';
      iconWrap.style.background = `${meta.color}22`;
      iconWrap.style.color = meta.color;
      iconWrap.appendChild(createIconSvg(meta.icon, 18));

      const info = document.createElement('div');
      info.className = 'tx-info';
      const title = document.createElement('strong');
      title.textContent = meta.name;
      const sub = document.createElement('small');
      sub.textContent = tx.note || (tx.type === 'income' ? 'Доход' : 'Расход');
      info.append(title, sub);

      const right = document.createElement('div');
      right.className = 'tx-right';
      const amountSpan = document.createElement('span');
      amountSpan.className = 'tx-amount';
      amountSpan.textContent = `${tx.type === 'income' ? '+' : '−'}${formatMoney(tx.amount)}`;

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn-edit';
      editBtn.title = 'Изменить';
      editBtn.setAttribute('aria-label', 'Изменить операцию');
      editBtn.appendChild(createIconSvg('edit', 14));
      editBtn.addEventListener('click', e => {
        e.stopPropagation();
        openEditTxDialog(tx);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-delete';
      delBtn.title = 'Удалить';
      delBtn.setAttribute('aria-label', 'Удалить операцию');
      delBtn.appendChild(createIconSvg('trash', 15));
      delBtn.addEventListener('click', e => {
        e.stopPropagation();
        deleteTransaction(tx.id);
      });

      right.append(amountSpan, editBtn, delBtn);
      li.append(iconWrap, info, right);
      ul.appendChild(li);
    }

    wrap.append(head, ul);
    txGroupsEl.appendChild(wrap);
  }
}

// --- Отрисовка вкладки Настройки ---
function renderSettings() {
  const s = state.settings;

  paletteCards.forEach(card => {
    const active = card.dataset.palettePick === s.palette;
    card.classList.toggle('active', active);
    card.setAttribute('aria-checked', String(active));
  });

  currencyChips.forEach(chip => {
    chip.classList.toggle('active', chip.dataset.currency === s.currency);
  });

  billingDayInput.value = String(s.billingDay);
  bdayChips.forEach(chip => {
    chip.classList.toggle('active', Number(chip.dataset.bday) === s.billingDay);
  });

  earlyWarnToggle.checked = s.earlyWarnEnabled;
  earlyWarnSliderWrap.hidden = !s.earlyWarnEnabled;
  earlyWarnRange.value = String(s.earlyWarnThreshold);
  earlyWarnValueLabel.textContent = `${s.earlyWarnThreshold}%`;

  hideBalanceToggle.checked = s.hideBalance;
  hapticsToggle.checked = s.hapticsEnabled;

  customCategoriesList.innerHTML = '';
  const allCustom = [
    ...state.customCategories.expense.map(c => ({ ...c, catType: 'expense' })),
    ...state.customCategories.income.map(c => ({ ...c, catType: 'income' }))
  ];
  customCategoriesEmpty.hidden = allCustom.length > 0;

  for (const cat of allCustom) {
    const li = document.createElement('li');
    li.className = 'custom-cat-item';

    const left = document.createElement('span');
    left.className = 'custom-cat-left';
    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.style.background = cat.color;
    const nameEl = document.createElement('span');
    nameEl.textContent = cat.name;
    left.append(dot, nameEl);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-delete';
    delBtn.title = 'Удалить категорию';
    delBtn.setAttribute('aria-label', `Удалить категорию ${cat.name}`);
    delBtn.appendChild(createIconSvg('trash', 15));
    delBtn.addEventListener('click', () => deleteCustomCategory(cat.catType, cat.id));

    li.append(left, delBtn);
    customCategoriesList.appendChild(li);
  }
}

function renderAll() {
  const range = getPeriodRange(periodOffset);
  const prevRange = getPeriodRange(periodOffset - 1);
  const allTotals = computePeriodTotals(null);
  const periodTotals = computePeriodTotals(range);
  const prevTotals = computePeriodTotals(prevRange);
  const warnings = getCategoryWarnings(periodTotals);

  renderSummary(allTotals, periodTotals, prevTotals, range);
  renderPresets();
  renderDonut(overviewChartEl, overviewLegendEl, periodTotals.byCategory, periodTotals.expense, 'expense', warnings);
  renderDonut(categoryChartEl, chartLegendEl, periodTotals.byCategory, periodTotals.expense, 'expense', warnings);
  renderDonut(incomeChartEl, incomeLegendEl, periodTotals.incomeByCategory, periodTotals.income, 'income', null);
  renderCategoryLimits(periodTotals, warnings);
  renderRecurring();
  renderHistory(warnings);
  renderSettings();
}

// --- Действия с операциями ---
function addTransaction(e) {
  e.preventDefault();
  const amount = parseFloat(String(amountInput.value).replace(',', '.'));
  if (!Number.isFinite(amount) || amount <= 0) {
    haptic('error');
    amountInput.focus();
    return;
  }

  state.transactions.push({
    id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()),
    type: currentType,
    amount: Math.round(amount * 100) / 100,
    category: categorySelect.value,
    note: noteInput.value.trim(),
    createdAt: fromDateInputValue(dateInput.value)
  });

  saveState();
  renderAll();
  const warnings = getCategoryWarnings(computePeriodTotals(getPeriodRange(periodOffset)));
  haptic(warnings.exceeded.length > 0 ? 'warning' : 'success');

  amountInput.value = '';
  noteInput.value = '';
  dateInput.value = toDateInputValue();
  amountInput.focus();
}

function deleteTransaction(id) {
  const idx = state.transactions.findIndex(tx => tx.id === id);
  if (idx === -1) return;
  const [removed] = state.transactions.splice(idx, 1);
  lastDeleted = { item: removed, index: idx };
  saveState();
  renderAll();
  haptic('light');
  showToast('Операция удалена', 'Отменить', () => {
    if (!lastDeleted) return;
    const insertAt = Math.min(lastDeleted.index, state.transactions.length);
    state.transactions.splice(insertAt, 0, lastDeleted.item);
    lastDeleted = null;
    saveState();
    renderAll();
    haptic('success');
  }, 5000);
}

function openEditTxDialog(tx) {
  editingTxId = tx.id;
  editTxType = tx.type;
  editTypeButtons.forEach(b => b.classList.toggle('active', b.dataset.editType === tx.type));
  editTxAmount.value = String(tx.amount);
  renderEditCategoryOptions(tx.type, tx.category);
  editTxDate.value = toDateInputValue(tx.createdAt);
  editTxNote.value = tx.note || '';
  if (typeof editTxDialog.showModal === 'function') editTxDialog.showModal();
}

function saveEditedTransaction() {
  const tx = state.transactions.find(t => t.id === editingTxId);
  if (!tx) return;
  const amount = parseFloat(String(editTxAmount.value).replace(',', '.'));
  if (!Number.isFinite(amount) || amount <= 0) return;

  tx.type = editTxType;
  tx.amount = Math.round(amount * 100) / 100;
  tx.category = editTxCategory.value;
  tx.createdAt = fromDateInputValue(editTxDate.value);
  tx.note = editTxNote.value.trim();

  saveState();
  renderAll();
  haptic('success');
  showToast('Операция обновлена');
}

// --- Пользовательские категории ---
function openAddCategoryDialog(targetType = 'expense') {
  modalCatType = targetType === 'income' ? 'income' : 'expense';
  pendingAutoColor = pickAutoColor(modalCatType);
  newCategoryNameInput.value = '';
  newCategoryNameInput.style.borderColor = pendingAutoColor;
  newCategoryNameInput.style.boxShadow = `0 0 0 3px color-mix(in srgb, ${pendingAutoColor} 22%, transparent)`;
  if (typeof categoryDialog.showModal === 'function') categoryDialog.showModal();
}

function createCustomCategory(rawName) {
  const name = rawName.trim();
  if (!name) return;
  const id = `custom_${Date.now().toString(36)}`;
  const color = pendingAutoColor || pickAutoColor(modalCatType);
  state.customCategories[modalCatType].push({ id, name, icon: 'tag', color });
  if (modalCatType === 'expense') state.categoryLimits[id] = 0;
  saveState();
  renderCategoryOptions(modalCatType === currentType ? id : null);
  renderAll();
  haptic('success');
}

function deleteCustomCategory(catType, catId) {
  const list = state.customCategories[catType] || [];
  const target = list.find(c => c.id === catId);
  if (!target) return;
  state.archivedCategories[catId] = { name: target.name, icon: target.icon, color: target.color };
  state.customCategories[catType] = list.filter(c => c.id !== catId);
  delete state.categoryLimits[catId];
  saveState();
  renderCategoryOptions();
  renderAll();
  haptic('light');
}

// --- Экспорт / импорт ---
function showBackupMessage(msg) {
  backupStatusMsg.hidden = false;
  backupStatusMsg.textContent = msg;
}

function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportJson() {
  const dateTag = new Date().toISOString().slice(0, 10);
  downloadBlob(JSON.stringify(state, null, 2), `tracker-backup-${dateTag}.json`, 'application/json;charset=utf-8');
  showBackupMessage('Резервная копия JSON сохранена.');
  haptic('success');
}

function exportCsv() {
  const dateTag = new Date().toISOString().slice(0, 10);
  const rows = [['Дата', 'Тип', 'Категория', 'Сумма', 'Валюта', 'Комментарий']];
  const sorted = state.transactions.slice().sort((a, b) => b.createdAt - a.createdAt);
  for (const tx of sorted) {
    const meta = getCategoryMeta(tx.type, tx.category);
    const dt = new Date(tx.createdAt).toLocaleString('ru-RU');
    const typeStr = tx.type === 'income' ? 'Доход' : 'Расход';
    const safeNote = `"${String(tx.note || '').replace(/"/g, '""')}"`;
    const safeCat = `"${String(meta.name).replace(/"/g, '""')}"`;
    rows.push([dt, typeStr, safeCat, String(tx.amount).replace('.', ','), state.settings.currency, safeNote]);
  }
  const csv = '\uFEFF' + rows.map(r => r.join(';')).join('\r\n');
  downloadBlob(csv, `tracker-export-${dateTag}.csv`, 'text/csv;charset=utf-8');
  showBackupMessage('Таблица CSV для Excel выгружена.');
  haptic('success');
}

function importJsonFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.transactions)) {
        throw new Error('Неверный формат файла');
      }
      state = normalizeStateObject(parsed);
      saveState();
      applyTheme();
      renderCategoryOptions();
      renderAll();
      showBackupMessage(`Импортировано операций: ${state.transactions.length}.`);
      haptic('success');
    } catch (_) {
      showBackupMessage('Ошибка импорта: выберите корректный JSON-файл бэкапа.');
      haptic('error');
    } finally {
      importJsonInput.value = '';
    }
  };
  reader.readAsText(file, 'utf-8');
}

function loadDemoData() {
  const now = Date.now();
  const prevRange = getPeriodRange(-1);
  const prevSampleTs = prevRange.startTs + 86400000 * 3;
  state.transactions = [
    { id: 'd1', type: 'income', amount: 12000, category: 'stipend', note: 'Стипендия ЮГУ', createdAt: now - 86400000 * 4 },
    { id: 'd2', type: 'income', amount: 6500, category: 'salary', note: 'Фриланс-заказ', createdAt: now - 86400000 * 2 },
    { id: 'd3', type: 'expense', amount: 1850, category: 'food', note: 'Продукты на неделю', createdAt: now - 86400000 * 3 },
    { id: 'd4', type: 'expense', amount: 1200, category: 'fun', note: 'Кино и кофе', createdAt: now - 3600000 * 5 },
    { id: 'd5', type: 'expense', amount: 299, category: 'subs', note: 'Музыкальная подписка', createdAt: now - 3600000 * 2 },
    { id: 'd6', type: 'expense', amount: 420, category: 'transport', note: 'Автобус и такси', createdAt: now - 86400000 * 1 },
    { id: 'p1', type: 'expense', amount: 4600, category: 'food', note: 'Продукты (прошлый период)', createdAt: prevSampleTs }
  ];
  state.recurringExpenses = [
    { id: 'rec_music', name: 'Музыка', amount: 299, category: 'subs' },
    { id: 'rec_net', name: 'Интернет', amount: 550, category: 'subs' }
  ];
  saveState();
  renderAll();
  haptic('success');
  showToast('Демо-данные загружены');
}

function clearAllData() {
  if (!confirm('Удалить все операции?')) return;
  state.transactions = [];
  saveState();
  renderAll();
  haptic('warning');
}

// --- Умная сводка (tg.sendData + буфер обмена) ---
async function copyTextSafe(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (_) {
    return false;
  }
}

async function sendSummaryToBot() {
  const range = getPeriodRange(periodOffset);
  const allTotals = computePeriodTotals(null);
  const periodTotals = computePeriodTotals(range);

  const payload = {
    action: 'expense_summary',
    period: formatPeriodLabel(range),
    currency: state.settings.currency,
    balance: allTotals.balance,
    income: periodTotals.income,
    expense: periodTotals.expense,
    budget: state.budget,
    count: state.transactions.length,
    byCategory: periodTotals.byCategory
  };

  const textSummary = [
    `Сводка (${formatPeriodLabel(range)})`,
    `Баланс: ${formatMoney(allTotals.balance)}`,
    `Доходы за период: +${formatMoney(periodTotals.income)}`,
    `Расходы за период: −${formatMoney(periodTotals.expense)}`,
    `Лимит периода: ${formatMoney(state.budget)}`
  ].join('\n');

  haptic('medium');
  let sentToBot = false;
  if (tg && typeof tg.sendData === 'function' && tg.initData) {
    try {
      tg.sendData(JSON.stringify(payload));
      sentToBot = true;
    } catch (_) {}
  }

  const copied = await copyTextSafe(textSummary);
  if (sentToBot && copied) showToast('Сводка отправлена в бота и скопирована');
  else if (sentToBot) showToast('Сводка отправлена в бота');
  else if (copied) showToast('Сводка скопирована в буфер обмена');
  else showToast(textSummary, null, null, 5000);
}

// --- Карусель диаграмм (Расходы / Доходы по категориям) ---
function setChartSlide(idx) {
  chartSlideIndex = idx === 1 ? 1 : 0;
  chartCarouselTrack.style.transform = `translateX(-${chartSlideIndex * 50}%)`;
  carouselChartTitle.textContent =
    chartSlideIndex === 0 ? 'Расходы по категориям' : 'Доходы по категориям';
  addIncomeCategoryBtn.hidden = chartSlideIndex !== 1;
  carouselDots.forEach(dot => {
    dot.classList.toggle('active', Number(dot.dataset.chartSlide) === chartSlideIndex);
  });
  haptic('light');
}

chartPrevBtn.addEventListener('click', () => setChartSlide(chartSlideIndex === 0 ? 1 : 0));
chartNextBtn.addEventListener('click', () => setChartSlide(chartSlideIndex === 1 ? 0 : 1));
carouselDots.forEach(dot => {
  dot.addEventListener('click', () => setChartSlide(Number(dot.dataset.chartSlide)));
});

let carTouchX = 0;
let carTouchY = 0;
let carTouchActive = false;

chartCarousel.addEventListener('touchstart', e => {
  if (e.touches.length !== 1 || e.target.closest('button')) {
    carTouchActive = false;
    return;
  }
  carTouchActive = true;
  carTouchX = e.touches[0].clientX;
  carTouchY = e.touches[0].clientY;
}, { passive: true });

chartCarousel.addEventListener('touchend', e => {
  if (!carTouchActive || e.changedTouches.length !== 1) return;
  carTouchActive = false;
  const dx = e.changedTouches[0].clientX - carTouchX;
  const dy = e.changedTouches[0].clientY - carTouchY;
  if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
  setChartSlide(dx < 0 ? 1 : 0);
}, { passive: true });

// --- Обработчики событий ---
prevPeriodBtn.addEventListener('click', () => {
  periodOffset -= 1;
  renderAll();
  haptic('light');
});

nextPeriodBtn.addEventListener('click', () => {
  if (periodOffset >= 0) return;
  periodOffset += 1;
  renderAll();
  haptic('light');
});

typeButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    currentType = btn.dataset.type;
    typeButtons.forEach(b => b.classList.toggle('active', b === btn));
    renderCategoryOptions();
    renderPresets();
    haptic('light');
  });
});

quickAddButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    const add = Number(btn.dataset.quickAdd) || 0;
    const cur = parseFloat(String(amountInput.value).replace(',', '.')) || 0;
    amountInput.value = String(Math.round((cur + add) * 100) / 100);
    haptic('light');
  });
});

editTypeButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    editTxType = btn.dataset.editType;
    editTypeButtons.forEach(b => b.classList.toggle('active', b === btn));
    renderEditCategoryOptions(editTxType);
    haptic('light');
  });
});

filterButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    currentFilter = btn.dataset.filter;
    if (currentCategoryFilter && currentFilter !== 'all' && currentCategoryFilter.type !== currentFilter) {
      currentCategoryFilter = null;
    }
    filterButtons.forEach(b => b.classList.toggle('active', b === btn));
    renderHistory(getCategoryWarnings(computePeriodTotals(getPeriodRange(periodOffset))));
    haptic('light');
  });
});

historySearchInput.addEventListener('input', () => {
  currentSearch = historySearchInput.value;
  renderHistory(getCategoryWarnings(computePeriodTotals(getPeriodRange(periodOffset))));
});

clearCatFilterBtn.addEventListener('click', () => {
  currentCategoryFilter = null;
  renderHistory(getCategoryWarnings(computePeriodTotals(getPeriodRange(periodOffset))));
  haptic('light');
});

txForm.addEventListener('submit', addTransaction);
demoBtn.addEventListener('click', loadDemoData);
clearBtn.addEventListener('click', clearAllData);
settingsDemoBtn.addEventListener('click', loadDemoData);
settingsClearBtn.addEventListener('click', clearAllData);
sendSummaryBtn.addEventListener('click', sendSummaryToBot);
themeToggleBtn.addEventListener('click', toggleTheme);

balanceValueEl.addEventListener('click', () => {
  state.settings.hideBalance = !state.settings.hideBalance;
  saveState();
  renderAll();
  haptic('light');
});

addCategoryBtn.addEventListener('click', () => openAddCategoryDialog(currentType));
addCategoryLimitsBtn.addEventListener('click', () => openAddCategoryDialog('expense'));
addIncomeCategoryBtn.addEventListener('click', () => openAddCategoryDialog('income'));
addCategorySettingsBtn.addEventListener('click', () => openAddCategoryDialog('expense'));
cancelCategoryBtn.addEventListener('click', () => categoryDialog.close());
categoryForm.addEventListener('submit', () => createCustomCategory(newCategoryNameInput.value));

cancelEditTxBtn.addEventListener('click', () => editTxDialog.close());
editTxForm.addEventListener('submit', () => saveEditedTransaction());

addRecurringBtn.addEventListener('click', () => {
  renderRecurringCategoryOptions();
  recNameInput.value = '';
  recAmountInput.value = '';
  if (typeof recurringDialog.showModal === 'function') recurringDialog.showModal();
});
cancelRecurringBtn.addEventListener('click', () => recurringDialog.close());
recurringForm.addEventListener('submit', () => {
  const name = recNameInput.value.trim();
  const amount = parseFloat(String(recAmountInput.value).replace(',', '.'));
  if (!name || !Number.isFinite(amount) || amount <= 0) return;
  state.recurringExpenses.push({
    id: `rec_${Date.now().toString(36)}`,
    name,
    amount: Math.round(amount * 100) / 100,
    category: recCategorySelect.value
  });
  saveState();
  renderRecurring();
  haptic('success');
});

applyAllRecurringBtn.addEventListener('click', () => {
  if (state.recurringExpenses.length === 0) return;
  for (const rec of state.recurringExpenses) {
    state.transactions.push({
      id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()),
      type: 'expense',
      amount: Number(rec.amount),
      category: rec.category,
      note: rec.name,
      createdAt: Date.now()
    });
  }
  saveState();
  renderAll();
  haptic('success');
  showToast(`Внесено регулярных трат: ${state.recurringExpenses.length}`);
});

editBudgetBtn.addEventListener('click', () => {
  budgetInput.value = String(state.budget);
  if (typeof budgetDialog.showModal === 'function') budgetDialog.showModal();
});
cancelBudgetBtn.addEventListener('click', () => budgetDialog.close());
budgetForm.addEventListener('submit', () => {
  const num = parseFloat(String(budgetInput.value).replace(',', '.'));
  if (Number.isFinite(num) && num > 0) {
    state.budget = Math.round(num * 100) / 100;
    saveState();
    renderAll();
    haptic('success');
  }
});

// Обработчики Настроек
paletteCards.forEach(card => {
  card.addEventListener('click', () => {
    const pick = card.dataset.palettePick;
    if (!PALETTES.includes(pick)) return;
    state.settings.palette = pick;
    saveState();
    applyTheme();
    renderSettings();
    haptic('light');
  });
});

resetAutoThemeBtn.addEventListener('click', () => {
  state.theme = 'auto';
  saveState();
  applyTheme();
  haptic('light');
});

currencyChips.forEach(chip => {
  chip.addEventListener('click', () => {
    const cur = chip.dataset.currency;
    if (!CURRENCIES.includes(cur)) return;
    state.settings.currency = cur;
    saveState();
    renderAll();
    haptic('light');
  });
});

function setBillingDay(val) {
  const num = Math.min(28, Math.max(1, Math.round(Number(val) || 1)));
  state.settings.billingDay = num;
  saveState();
  renderAll();
  haptic('light');
}

billingDayInput.addEventListener('change', () => setBillingDay(billingDayInput.value));
bdayChips.forEach(chip => {
  chip.addEventListener('click', () => setBillingDay(chip.dataset.bday));
});

earlyWarnToggle.addEventListener('change', () => {
  state.settings.earlyWarnEnabled = earlyWarnToggle.checked;
  saveState();
  renderAll();
  haptic('light');
});

earlyWarnRange.addEventListener('input', () => {
  earlyWarnValueLabel.textContent = `${earlyWarnRange.value}%`;
});
earlyWarnRange.addEventListener('change', () => {
  state.settings.earlyWarnThreshold = Number(earlyWarnRange.value) || 80;
  saveState();
  renderAll();
  haptic('light');
});

hideBalanceToggle.addEventListener('change', () => {
  state.settings.hideBalance = hideBalanceToggle.checked;
  saveState();
  renderAll();
  haptic('light');
});

hapticsToggle.addEventListener('change', () => {
  state.settings.hapticsEnabled = hapticsToggle.checked;
  saveState();
  haptic('light');
});

exportJsonBtn.addEventListener('click', exportJson);
exportCsvBtn.addEventListener('click', exportCsv);
importJsonBtn.addEventListener('click', () => importJsonInput.click());
importJsonInput.addEventListener('change', () => importJsonFile(importJsonInput.files[0]));

// --- Старт ---
dateInput.value = toDateInputValue();
applyTheme();
if (window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if (state.theme === 'auto') applyTheme();
  });
}
if (tg && typeof tg.onEvent === 'function') {
  tg.onEvent('themeChanged', () => {
    if (state.theme === 'auto') applyTheme();
  });
}
initGreeting();
renderCategoryOptions();
renderAll();
// Поддержка deep-link ?tab=overview|limits|history|settings (для кнопок бота)
try {
  const startTab = new URLSearchParams(window.location.search).get('tab');
  if (startTab && TAB_ORDER.includes(startTab)) switchTab(startTab);
} catch (_) {}
hydrateFromCloud();
