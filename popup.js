const DEFAULT_SETTINGS = {
  authCode: '',
  accessTarget: 'Website',
  comment: '',
  imagesFilter: 'off',
  accessType: 'temporary',
  duration: '1 Hour',
  customValue: 1,
  customUnit: 'Hours',
  autoSubmit: true,
  returnToBlockPage: true,
  expiryAlerts: true
};

let settings = { ...DEFAULT_SETTINGS };
let saveBadgeTimer = null;
let countdownInterval = null;

const els = {
  homeView: document.getElementById('homeView'),
  defaultsView: document.getElementById('defaultsView'),
  openDefaultsBtn: document.getElementById('openDefaultsBtn'),
  backHomeBtn: document.getElementById('backHomeBtn'),
  defaultsSummary: document.getElementById('defaultsSummary'),
  timersSection: document.getElementById('timersSection'),
  timersList: document.getElementById('timersList'),
  idleCard: document.getElementById('idleCard'),
  blockedUrlText: document.getElementById('blockedUrlText'),
  quickRequestBtn: document.getElementById('quickRequestBtn'),
  actionStatus: document.getElementById('actionStatus'),
  saveBadge: document.getElementById('saveBadge'),
  authCode: document.getElementById('authCode'),
  toggleCodeBtn: document.getElementById('toggleCodeBtn'),
  customDurationRow: document.getElementById('customDurationRow'),
  customValue: document.getElementById('customValue'),
  comment: document.getElementById('comment'),
  autoSubmit: document.getElementById('autoSubmit'),
  returnToBlockPage: document.getElementById('returnToBlockPage'),
  expiryAlerts: document.getElementById('expiryAlerts')
};

function showView(name) {
  closeAllDropdowns();
  const isDefaults = name === 'defaults';
  els.homeView.classList.toggle('hidden', isDefaults);
  els.defaultsView.classList.toggle('hidden', !isDefaults);
}

function formatSummary(s) {
  const scope = s.accessTarget === 'Page' ? 'Page' : 'Website';
  const img = s.imagesFilter === 'on' ? 'Images on' : 'Images off';
  let dur = 'Permanent';
  if (s.accessType !== 'permanent') {
    dur = s.duration === 'Custom'
      ? `${s.customValue} ${s.customUnit}`
      : s.duration;
  }
  return `${scope} · ${img} · ${dur}`;
}

function closeAllDropdowns(except = null) {
  document.querySelectorAll('.dd.open').forEach((dd) => {
    if (dd !== except) {
      dd.classList.remove('open');
      dd.querySelector('.dd-trigger')?.setAttribute('aria-expanded', 'false');
    }
  });
}

function showSavedBadge() {
  els.saveBadge.classList.add('visible');
  if (saveBadgeTimer) clearTimeout(saveBadgeTimer);
  saveBadgeTimer = setTimeout(() => {
    els.saveBadge.classList.remove('visible');
  }, 1400);
}

async function saveSettings() {
  await chrome.storage.local.set({ settings });
  els.defaultsSummary.textContent = formatSummary(settings);
  showSavedBadge();
}

function syncDropdown(dd, value, disabled = false) {
  if (!dd) return;
  const trigger = dd.querySelector('.dd-trigger');
  const valEl = dd.querySelector('.dd-val');
  if (valEl) valEl.textContent = value;
  if (trigger) {
    trigger.disabled = disabled;
    if (disabled) {
      dd.classList.remove('open');
      trigger.setAttribute('aria-expanded', 'false');
    }
  }
  dd.querySelectorAll('.dd-opt').forEach((opt) => {
    opt.classList.toggle('active', opt.dataset.value === value);
  });
}

function updateConditionalUI() {
  const isTemp = settings.accessType !== 'permanent';
  syncDropdown(document.querySelector('.dd[data-field="duration"]'), settings.duration || '1 Hour', !isTemp);
  syncDropdown(document.querySelector('.dd[data-field="customUnit"]'), settings.customUnit || 'Hours', false);
  els.customDurationRow.classList.toggle('hidden', !isTemp || settings.duration !== 'Custom');

  document.querySelectorAll('.seg').forEach((group) => {
    const field = group.dataset.field;
    const val = settings[field];
    group.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.value === val);
    });
  });

  els.defaultsSummary.textContent = formatSummary(settings);
}

function renderSettings() {
  els.authCode.value = settings.authCode || '';
  els.customValue.value = settings.customValue || 1;
  if (settings.accessTarget !== 'Page' && settings.accessTarget !== 'Website') {
    settings.accessTarget = 'Website';
  }
  els.comment.value = settings.comment || '';
  els.autoSubmit.checked = settings.autoSubmit !== false;
  els.returnToBlockPage.checked = settings.returnToBlockPage !== false;
  els.expiryAlerts.checked = settings.expiryAlerts !== false;
  updateConditionalUI();
}

function formatRemaining(ms) {
  if (ms <= 60000) return '<1m';
  const totalMins = Math.ceil(ms / 60000);
  if (totalMins < 60) return `${totalMins}m`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours < 24) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

const CLOCK_ICON_SVG = `
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="10"></circle>
    <polyline points="12 6 12 12 16 14"></polyline>
  </svg>
`;

async function renderTimers() {
  const { tempTimers = [] } = await chrome.storage.local.get('tempTimers');
  const now = Date.now();
  const active = tempTimers.filter((t) => t.expiresAt > now);

  if (active.length === 0) {
    els.timersSection.classList.add('hidden');
    els.timersList.innerHTML = '';
    return;
  }

  els.timersSection.classList.remove('hidden');
  els.timersList.innerHTML = '';

  for (const timer of active) {
    const remainingMs = timer.expiresAt - now;
    const row = document.createElement('div');
    row.className = 'timer-item';

    const link = document.createElement('a');
    link.className = 'timer-link';
    if (timer.url && /^https?:\/\//i.test(timer.url)) {
      link.href = timer.url;
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.title = timer.url;
    }

    const icon = document.createElement('span');
    icon.className = 'menu-icon';
    icon.innerHTML = CLOCK_ICON_SVG;

    const info = document.createElement('span');
    info.className = 'timer-info';

    const hostSpan = document.createElement('span');
    hostSpan.className = 'timer-host';
    hostSpan.textContent = timer.host;

    const scopeSpan = document.createElement('span');
    scopeSpan.className = 'timer-scope';
    scopeSpan.textContent = timer.scope;

    info.appendChild(hostSpan);
    info.appendChild(scopeSpan);
    link.appendChild(icon);
    link.appendChild(info);

    const right = document.createElement('div');
    right.className = 'timer-right';

    const rem = document.createElement('span');
    rem.className = `timer-rem${remainingMs <= 5 * 60 * 1000 ? ' soon' : ''}`;
    rem.textContent = formatRemaining(remainingMs);

    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'timer-dismiss';
    dismiss.title = 'Dismiss timer';
    dismiss.setAttribute('aria-label', `Dismiss timer for ${timer.host}`);
    dismiss.textContent = '×';
    dismiss.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'CANCEL_TEMP_TIMER', id: timer.id }, () => {
        renderTimers();
      });
    });

    right.appendChild(rem);
    right.appendChild(dismiss);
    row.appendChild(link);
    row.appendChild(right);
    els.timersList.appendChild(row);
  }
}

function bindEvents() {
  els.openDefaultsBtn.addEventListener('click', () => showView('defaults'));
  els.backHomeBtn.addEventListener('click', () => showView('home'));

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.dd')) {
      closeAllDropdowns();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllDropdowns();
    }
  });

  els.toggleCodeBtn.addEventListener('click', () => {
    const isHidden = els.authCode.type === 'password';
    els.authCode.type = isHidden ? 'text' : 'password';
    els.toggleCodeBtn.textContent = isHidden ? 'Hide' : 'Show';
  });

  els.authCode.addEventListener('input', () => {
    settings.authCode = els.authCode.value;
    saveSettings();
  });

  document.querySelectorAll('.seg').forEach((group) => {
    const field = group.dataset.field;
    group.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeAllDropdowns();
        settings[field] = btn.dataset.value;
        updateConditionalUI();
        saveSettings();
      });
    });
  });

  document.querySelectorAll('.dd').forEach((dd) => {
    const field = dd.dataset.field;
    const trigger = dd.querySelector('.dd-trigger');

    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      if (trigger.disabled) return;
      const willOpen = !dd.classList.contains('open');
      closeAllDropdowns(dd);
      dd.classList.toggle('open', willOpen);
      trigger.setAttribute('aria-expanded', String(willOpen));
    });

    dd.querySelectorAll('.dd-opt').forEach((opt) => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        settings[field] = opt.dataset.value;
        dd.classList.remove('open');
        trigger.setAttribute('aria-expanded', 'false');
        updateConditionalUI();
        saveSettings();
      });
    });
  });

  els.customValue.addEventListener('input', () => {
    const parsed = parseInt(els.customValue.value, 10);
    if (!Number.isNaN(parsed)) {
      settings.customValue = Math.min(99, Math.max(1, parsed));
      saveSettings();
    }
  });

  els.comment.addEventListener('input', () => {
    settings.comment = els.comment.value;
    saveSettings();
  });

  els.autoSubmit.addEventListener('change', () => {
    settings.autoSubmit = els.autoSubmit.checked;
    saveSettings();
  });

  els.returnToBlockPage.addEventListener('change', () => {
    settings.returnToBlockPage = els.returnToBlockPage.checked;
    saveSettings();
  });

  els.expiryAlerts.addEventListener('change', () => {
    settings.expiryAlerts = els.expiryAlerts.checked;
    saveSettings();
  });
}

function formatCleanUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '');
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
    const q =
      u.searchParams.get('q') ||
      u.searchParams.get('query') ||
      u.searchParams.get('search_query') ||
      u.searchParams.get('p') ||
      '';
    if (q) {
      const trimmedQ = q.length > 36 ? `${q.slice(0, 36)}…` : q;
      return `${host}${path || '/search'} · "${trimmedQ}"`;
    }
    return path ? `${host}${path}` : host;
  } catch {
    return rawUrl.replace(/^https?:\/\//, '');
  }
}

async function checkActiveTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url?.startsWith('https://filter.techloq.com/')) {
      return;
    }

    const status = await chrome.tabs.sendMessage(tab.id, { type: 'GET_PAGE_STATUS' });
    if (status?.onBlockPage) {
      els.idleCard.classList.add('hidden');
      els.quickRequestBtn.classList.remove('hidden');
      const urlText = status.blockedUrl || 'Techloq Block Page';
      els.blockedUrlText.textContent = formatCleanUrl(urlText);
      els.blockedUrlText.title = urlText;
      els.quickRequestBtn.disabled = Boolean(status.isRunning);

      els.quickRequestBtn.addEventListener('click', async () => {
        els.quickRequestBtn.disabled = true;
        els.actionStatus.classList.remove('hidden', 'error');
        els.actionStatus.textContent = 'Running quick request...';
        try {
          const res = await chrome.tabs.sendMessage(tab.id, { type: 'TRIGGER_QUICK_REQUEST' });
          if (res?.ok) {
            els.actionStatus.textContent = settings.autoSubmit
              ? 'Request submitted.'
              : 'Filled — review & submit on the page.';
          } else {
            els.actionStatus.classList.add('error');
            els.actionStatus.textContent = res?.error || 'Could not complete request.';
          }
        } catch {
          els.actionStatus.classList.add('error');
          els.actionStatus.textContent = 'Could not communicate with page.';
        } finally {
          els.quickRequestBtn.disabled = false;
        }
      });
    }
  } catch {
    // Active tab is not a Techloq block page or content script not ready
  }
}

async function init() {
  const data = await chrome.storage.local.get('settings');
  settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  renderSettings();
  bindEvents();
  checkActiveTab();
  renderTimers();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.tempTimers) {
      renderTimers();
    }
  });

  countdownInterval = setInterval(renderTimers, 15000);
}

init();
