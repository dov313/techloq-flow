(() => {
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
    returnToBlockPage: true
  };

  let isRunning = false;
  let aborted = false;
  let savedDefaults = { ...DEFAULT_SETTINGS };
  let inlineDraft = { ...DEFAULT_SETTINGS };
  let inlineDirty = false;
  let saveOnRequest = false;
  let toastEl = null;
  let toastTimer = null;

  function isSafeHttpUrl(rawUrl) {
    if (!rawUrl) return false;
    try {
      const { protocol } = new URL(rawUrl);
      return protocol === 'http:' || protocol === 'https:';
    } catch {
      return false;
    }
  }

  function getBlockedRawUrl() {
    const a = document.querySelector('.block-url a');
    const candidate = a?.href || a?.textContent?.trim() || '';
    return isSafeHttpUrl(candidate) ? candidate : '';
  }

  function formatRequestSummary(s) {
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

  function getTempDurationInfo(s) {
    if (s.accessType === 'permanent') return null;
    const dur = s.duration || '1 Hour';
    if (dur === '1 Hour') return { minutes: 60, label: '1 Hour' };
    if (dur === '3 Hours') return { minutes: 180, label: '3 Hours' };
    if (dur === '1 Day') return { minutes: 1440, label: '1 Day' };
    if (dur === 'Custom') {
      const val = Math.min(99, Math.max(1, parseInt(s.customValue, 10) || 1));
      const isDays = s.customUnit === 'Days';
      return {
        minutes: isDays ? val * 1440 : val * 60,
        label: `${val} ${isDays ? 'Days' : 'Hours'}`
      };
    }
    return { minutes: 60, label: dur };
  }

  function startTempTimerIfNeeded(rawUrl, settings) {
    const info = getTempDurationInfo(settings);
    if (!info || !rawUrl) return;
    let host = rawUrl;
    try {
      host = new URL(rawUrl).hostname.replace(/^www\./, '');
    } catch {
      // Keep raw fallback
    }
    chrome.runtime.sendMessage({
      type: 'START_TEMP_TIMER',
      url: rawUrl,
      host,
      scope: settings.accessTarget === 'Page' ? 'Page' : 'Website',
      durationLabel: info.label,
      durationMinutes: info.minutes
    });
  }

  function getSubmittedKey(rawUrl) {
    return `tqr_submitted:${rawUrl}`;
  }

  function markSubmitted(rawUrl, settings) {
    if (!rawUrl) return;
    try {
      sessionStorage.setItem(
        getSubmittedKey(rawUrl),
        JSON.stringify({
          summary: formatRequestSummary(settings),
          at: Date.now()
        })
      );
    } catch {
      // Ignore storage errors
    }
  }

  function getSubmittedRecord(rawUrl) {
    if (!rawUrl) return null;
    try {
      const raw = sessionStorage.getItem(getSubmittedKey(rawUrl));
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function clearSubmittedRecord(rawUrl) {
    if (!rawUrl) return;
    try {
      sessionStorage.removeItem(getSubmittedKey(rawUrl));
    } catch {
      // Ignore storage errors
    }
  }

  async function loadSettings() {
    const data = await chrome.storage.local.get('settings');
    savedDefaults = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
    if (savedDefaults.accessTarget !== 'Page' && savedDefaults.accessTarget !== 'Website') {
      savedDefaults.accessTarget = 'Website';
    }
    if (!inlineDirty) {
      inlineDraft = { ...savedDefaults };
    }
    return savedDefaults;
  }

  function updateInlineDraft(patch) {
    inlineDirty = true;
    inlineDraft = { ...inlineDraft, ...patch };
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function waitFor(fn, { timeout = 12000, interval = 80, label = 'element' } = {}) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (aborted) throw new Error('ABORTED');
      const result = fn();
      if (result) return result;
      await sleep(interval);
    }
    throw new Error(`Timed out waiting for ${label}`);
  }

  function setAngularInputValue(input, value) {
    input.focus();
    const proto = input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) {
      setter.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));

    if (input.id === 'pseudo-password') {
      const formatted = document.querySelector('app-pseudo-password-input .formatted-password');
      if (formatted && !formatted.textContent.trim() && value.length > 0) {
        input.focus();
        input.select();
        document.execCommand('insertText', false, value);
      }
    }
  }

  function getSettledOtherModal() {
    const modal = document.querySelector('.app-overlay-container app-dialog-container .modal-content');
    if (!modal) return null;
    if (modal.querySelector('#pseudo-password') || modal.querySelector('.spinner')) {
      return null;
    }
    const title = modal.querySelector('h2, .modal-title')?.textContent?.trim() || '';
    const body = modal.querySelector('.modal-body p, .modal-body')?.textContent?.trim() || '';
    const hasButton = Boolean(modal.querySelector('button'));
    if ((title || body) && hasButton) {
      return { title: title || 'Techloq Notice', body };
    }
    return null;
  }

  function findByText(elements, targetText) {
    const norm = targetText.trim().toLowerCase();
    return Array.from(elements).find(
      (el) => el.textContent.trim().toLowerCase() === norm
    );
  }

  function getVisibleToast() {
    if (toastEl && document.body.contains(toastEl)) return toastEl;
    toastEl = document.createElement('div');
    toastEl.className = 'tqr-toast';
    toastEl.innerHTML = `
      <div class="tqr-toast-body">
        <span class="tqr-toast-dot"></span>
        <span class="tqr-toast-msg"></span>
      </div>
      <button type="button" class="tqr-toast-stop">Stop</button>
    `;
    toastEl.querySelector('.tqr-toast-stop').addEventListener('click', () => {
      if (isRunning) {
        aborted = true;
        showToast('Quick request cancelled.', 'info', 2500);
      } else {
        hideToast();
      }
    });
    document.body.appendChild(toastEl);
    return toastEl;
  }

  function hideToast() {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (toastEl) {
      toastEl.classList.remove('tqr-toast-visible');
    }
  }

  function showToast(message, type = 'progress', autoHideMs = 0) {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    const el = getVisibleToast();
    el.dataset.type = type;
    el.querySelector('.tqr-toast-msg').textContent = message;
    const stopBtn = el.querySelector('.tqr-toast-stop');
    stopBtn.textContent = type === 'progress' ? 'Stop' : 'Dismiss';
    el.classList.add('tqr-toast-visible');

    if (autoHideMs > 0) {
      toastTimer = setTimeout(() => hideToast(), autoHideMs);
    }
  }

  function isButtonEnabled(hostOrBtn) {
    if (!hostOrBtn) return false;
    const host = hostOrBtn.closest('app-primary-button') || hostOrBtn;
    if (host.classList.contains('disabled')) return false;
    const btn = host.tagName === 'BUTTON' ? host : host.querySelector('button');
    if (!btn) return false;
    return !btn.disabled && !btn.hasAttribute('disabled');
  }

  async function handleAuthModal(settings) {
    const input = document.querySelector('app-pseudo-password-input input#pseudo-password');
    if (!input) return;

    if (settings.authCode && settings.authCode.trim().length > 0) {
      showToast('Entering authentication code...', 'progress');
      setAngularInputValue(input, settings.authCode.trim());
      await sleep(120);

      const proceedBtn = await waitFor(() => {
        const btn = document.querySelector(
          '.app-overlay-container .modal-footer app-primary-button.button button[type="button"]'
        );
        return btn && !btn.disabled ? btn : null;
      }, { timeout: 5000, label: 'auth Proceed button' });

      proceedBtn.click();

      const outcome = await waitFor(() => {
        if (document.querySelector('app-provider-request-details')) {
          return { stage: 'step1' };
        }
        const errorEl = document.querySelector(
          '.app-overlay-container .invalid-feedback, .app-overlay-container .error-message, .app-overlay-container .text-danger, .app-overlay-container app-error-message, .app-overlay-container .form-note-mes-cell'
        );
        if (errorEl && errorEl.textContent.trim()) {
          return { stage: 'auth_error', message: errorEl.textContent.trim() };
        }
        const other = getSettledOtherModal();
        if (other) {
          return { stage: 'other_modal', title: other.title, body: other.body };
        }
        return null;
      }, { timeout: 15000, label: 'authentication result' });

      if (outcome.stage === 'auth_error') {
        throw new Error(`Authentication failed: ${outcome.message}`);
      }
      if (outcome.stage === 'other_modal') {
        throw new Error(`${outcome.title}${outcome.body ? ': ' + outcome.body : ''}`);
      }
    } else {
      input.focus();
      showToast('Enter your auth code & click Proceed to continue...', 'progress');
      await waitFor(
        () => document.querySelector('app-provider-request-details'),
        { timeout: 60000, label: 'manual authentication' }
      );
    }
  }

  async function handleStep1(settings) {
    const step1 = await waitFor(
      () => document.querySelector('app-provider-request-details'),
      { timeout: 12000, label: 'Step 1 (What to access?)' }
    );
    showToast('Step 1/3: Selecting scope...', 'progress');

    const radioInners = await waitFor(() => {
      const list = step1.querySelectorAll('label.radio-button span.radio-button-inner');
      return list.length > 0 ? list : null;
    }, { timeout: 5000, label: 'access target radio options' });

    const preferred = settings.accessTarget
      ? findByText(radioInners, settings.accessTarget)
      : null;
    const chosen = preferred || radioInners[0];
    chosen.click();
    await sleep(120);

    if (settings.comment && settings.comment.trim().length > 0) {
      const toggleHeader = step1.querySelector('app-details header.title');
      if (toggleHeader && !toggleHeader.classList.contains('is-open')) {
        toggleHeader.click();
      }
      const textarea = await waitFor(
        () => step1.querySelector('textarea.comments'),
        { timeout: 4000, label: 'comments textarea' }
      );
      setAngularInputValue(textarea, settings.comment.trim().slice(0, 500));
      await sleep(100);
    }

    const proceedBtn = await waitFor(() => {
      const host = step1.querySelector('app-primary-button.btn-proceed');
      return isButtonEnabled(host) ? host.querySelector('button[type="submit"]') : null;
    }, { timeout: 6000, label: 'Step 1 Proceed button' });

    proceedBtn.click();
  }

  async function handleStep2(settings) {
    const step2 = await waitFor(
      () => document.querySelector('app-content-filtering-form'),
      { timeout: 12000, label: 'Step 2 (Content Filters)' }
    );
    showToast('Step 2/3: Setting content filters...', 'progress');

    const desired = settings.imagesFilter === 'on' ? 'On' : 'Off';
    const switchers = step2.querySelectorAll('app-switcher-button');
    for (const switcher of switchers) {
      const btns = switcher.querySelectorAll('button.switcher-btn');
      const targetBtn = findByText(btns, desired);
      if (targetBtn) {
        targetBtn.click();
        await sleep(80);
      }
    }

    const proceedBtn = await waitFor(() => {
      const host = step2.querySelector('app-primary-button.btn-proceed');
      return isButtonEnabled(host) ? host.querySelector('button[type="submit"]') : null;
    }, { timeout: 6000, label: 'Step 2 Proceed button' });

    proceedBtn.click();
  }

  async function selectDropdownOption(toggleEl, optionText) {
    // Prevent default navigation on Techloq's <a href="javascript:void(0)"> dropdown triggers
    // so Chrome's MV3 CSP doesn't log a javascript: URL violation while Angular still opens the menu.
    const preventJsHref = (e) => e.preventDefault();
    toggleEl.addEventListener('click', preventJsHref, { once: true });
    toggleEl.click();
    const targetItem = await waitFor(() => {
      const items = document.querySelectorAll(
        '.app-overlay-container app-dropdown-menu-window li.dropdown-item div.select-item'
      );
      return findByText(items, optionText);
    }, { timeout: 5000, label: `dropdown option "${optionText}"` });

    targetItem.click();
    await sleep(120);
  }

  async function returnToBlockPage() {
    await sleep(450);

    // Primary: click Techloq's in-wizard close button to return cleanly to the block page
    const closeBtn =
      document.querySelector('.pending-block > ng-component > button.close') ||
      document.querySelector('.pending-block button.close');

    if (closeBtn) {
      closeBtn.click();
    } else {
      const buttons = Array.from(document.querySelectorAll('.pending-block button'));
      const backBtn = buttons.find((b) =>
        /^(close|done|back|back to block page)$/i.test(b.textContent.trim())
      );
      if (backBtn) {
        backBtn.click();
      }
    }

    // Wait briefly to see if the block page returned; otherwise fall back to history/reload
    const returned = await waitFor(
      () => document.querySelector('app-primary-outline-button.request-access-btn'),
      { timeout: 3000, interval: 100, label: 'block page' }
    ).catch(() => null);

    if (!returned) {
      window.location.reload();
    }
  }

  async function handleStep3(settings) {
    const step3 = await waitFor(
      () => document.querySelector('app-choose-access-type-component'),
      { timeout: 12000, label: 'Step 3 (Duration)' }
    );
    showToast('Step 3/3: Choosing access duration...', 'progress');

    const accessLabel = settings.accessType === 'permanent' ? 'Permanent' : 'Temporary';
    const radioInners = await waitFor(() => {
      const list = step3.querySelectorAll('label.radio-button span.radio-button-inner');
      return list.length > 0 ? list : null;
    }, { timeout: 5000, label: 'access type radio options' });

    const accessChoice = findByText(radioInners, accessLabel);
    if (!accessChoice) {
      throw new Error(`Could not find "${accessLabel}" access option`);
    }
    accessChoice.click();
    await sleep(150);

    if (settings.accessType !== 'permanent') {
      const toggle = await waitFor(() => {
        const toggles = Array.from(
          step3.querySelectorAll('app-temporary-access-time-picker a[appdropdowntoggle].dropdown-toggle')
        );
        const visible = toggles.find(
          (el) => el.offsetParent !== null && !el.classList.contains('disabled')
        );
        if (visible) return visible;
        const desktop = step3.querySelector(
          'app-temporary-access-time-picker app-select.dropdown-desktop a[appdropdowntoggle].dropdown-toggle'
        );
        return desktop && !desktop.classList.contains('disabled') ? desktop : null;
      }, { timeout: 6000, label: 'duration dropdown' });

      const currentLabel = toggle.querySelector('.select-header')?.textContent?.trim() ||
        step3.querySelector('app-temporary-access-time-picker .select-header')?.textContent?.trim() || '';

      const desiredDuration = settings.duration || '1 Hour';
      if (
        desiredDuration.toLowerCase() === 'custom' ||
        currentLabel.toLowerCase() !== desiredDuration.toLowerCase()
      ) {
        await selectDropdownOption(toggle, desiredDuration);
      }

      if (desiredDuration.toLowerCase() === 'custom') {
        const popup = await waitFor(
          () => document.querySelector('.app-overlay-container app-temporary-access-time-picker-popup'),
          { timeout: 5000, label: 'Custom duration popup' }
        );

        const valueInput = popup.querySelector('input[appadvancedformcontrolname="value"]');
        if (valueInput) {
          const val = String(Math.min(99, Math.max(1, parseInt(settings.customValue, 10) || 1)));
          setAngularInputValue(valueInput, val);
          await sleep(100);
        }

        const unitHeader = popup.querySelector('app-select[formcontrolname="type"] .select-header');
        const currentUnit = unitHeader?.textContent?.trim() || '';
        const desiredUnit = settings.customUnit === 'Days' ? 'Days' : 'Hours';

        if (currentUnit.toLowerCase() !== desiredUnit.toLowerCase()) {
          const unitToggle = popup.querySelector(
            'app-select[formcontrolname="type"] a[appdropdowntoggle].dropdown-toggle'
          );
          if (unitToggle) {
            await selectDropdownOption(unitToggle, desiredUnit);
          }
        }

        const allowBtn = await waitFor(() => {
          const host = popup.querySelector('app-primary-button.button');
          return isButtonEnabled(host) ? host.querySelector('button[type="submit"]') : null;
        }, { timeout: 5000, label: 'Custom duration Allow button' });

        allowBtn.click();

        await waitFor(
          () => !document.querySelector('.app-overlay-container app-temporary-access-time-picker-popup'),
          { timeout: 5000, label: 'Custom duration popup close' }
        );
        await sleep(120);
      }
    }

    const submitBtn = await waitFor(() => {
      const host = step3.querySelector('app-primary-button.btn-proceed');
      return isButtonEnabled(host) ? host.querySelector('button[type="submit"]') : null;
    }, { timeout: 6000, label: 'Request change button' });

    if (settings.autoSubmit) {
      showToast('Submitting request...', 'progress');
      submitBtn.click();

      await waitFor(() => {
        if (!document.querySelector('app-choose-access-type-component')) return true;
        const activeWizard = document.querySelector('.wizard-item.active');
        return activeWizard && activeWizard.textContent.toLowerCase().includes('request sent');
      }, { timeout: 15000, label: 'submission confirmation' });

      const submittedUrl = settings._rawUrl || getBlockedRawUrl();
      markSubmitted(submittedUrl, settings);
      startTempTimerIfNeeded(submittedUrl, settings);

      if (settings.returnToBlockPage !== false) {
        showToast('Request submitted — returning to block page...', 'success', 3500);
        await returnToBlockPage();
      } else {
        showToast('Site request submitted.', 'success', 4500);
      }
    } else {
      submitBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
      submitBtn.classList.add('tqr-highlight-submit');
      showToast('Ready — review and click "Request change".', 'info', 6000);
    }
  }

  async function runQuickRequest(overrideSettings = null) {
    if (isRunning) return { ok: false, error: 'Already running' };
    isRunning = true;
    aborted = false;

    try {
      const rawUrl = getBlockedRawUrl();
      const defaults = await loadSettings();
      const settings = overrideSettings
        ? { ...defaults, ...overrideSettings, _rawUrl: rawUrl }
        : { ...defaults, _rawUrl: rawUrl };
      showToast('Starting quick request...', 'progress');

      if (document.querySelector('app-choose-access-type-component')) {
        await handleStep3(settings);
        return { ok: true };
      }
      if (document.querySelector('app-content-filtering-form')) {
        await handleStep2(settings);
        await handleStep3(settings);
        return { ok: true };
      }
      if (document.querySelector('app-provider-request-details')) {
        await handleStep1(settings);
        await handleStep2(settings);
        await handleStep3(settings);
        return { ok: true };
      }

      if (!document.querySelector('app-pseudo-password-input input#pseudo-password')) {
        const requestAccessBtn = await waitFor(
          () => document.querySelector('app-primary-outline-button.request-access-btn button[type="button"]'),
          { timeout: 6000, label: '"Request access" button' }
        );
        requestAccessBtn.click();
      }

      const nextStage = await waitFor(() => {
        if (document.querySelector('app-pseudo-password-input input#pseudo-password')) {
          return { stage: 'auth' };
        }
        if (document.querySelector('app-provider-request-details')) {
          return { stage: 'step1' };
        }
        const other = getSettledOtherModal();
        if (other) {
          return { stage: 'other_modal', ...other };
        }
        return null;
      }, { timeout: 12000, label: 'auth modal or request wizard' });

      if (nextStage.stage === 'other_modal') {
        throw new Error(`${nextStage.title}${nextStage.body ? ': ' + nextStage.body : ''}`);
      }

      if (nextStage.stage === 'auth') {
        await handleAuthModal(settings);
      }

      await handleStep1(settings);
      await handleStep2(settings);
      await handleStep3(settings);
      return { ok: true };
    } catch (err) {
      if (err.message !== 'ABORTED') {
        showToast(err.message || 'Quick request failed.', 'error', 6500);
      }
      return { ok: false, error: err.message };
    } finally {
      isRunning = false;
    }
  }

  function closeAllDropdowns(except = null) {
    document.querySelectorAll('.tqr-dd.open').forEach((dd) => {
      if (dd !== except) {
        dd.classList.remove('open');
        dd.querySelector('.tqr-dd-trigger')?.setAttribute('aria-expanded', 'false');
      }
    });
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.tqr-dd')) {
      closeAllDropdowns();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllDropdowns();
    }
  });

  function syncDropdown(dd, value, disabled = false) {
    if (!dd) return;
    const trigger = dd.querySelector('.tqr-dd-trigger');
    const valEl = dd.querySelector('.tqr-dd-val');
    if (valEl) valEl.textContent = value;
    if (trigger) {
      trigger.disabled = disabled;
      if (disabled) {
        dd.classList.remove('open');
        trigger.setAttribute('aria-expanded', 'false');
      }
    }
    dd.querySelectorAll('.tqr-dd-opt').forEach((opt) => {
      opt.classList.toggle('active', opt.dataset.value === value);
    });
  }

  function syncInlinePanel(panel) {
    if (!panel) return;
    const s = inlineDraft;

    panel.querySelectorAll('.tqr-seg').forEach((group) => {
      const field = group.dataset.field;
      const val = s[field];
      group.querySelectorAll('.tqr-seg-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.value === val);
      });
    });

    const isTemp = s.accessType !== 'permanent';
    syncDropdown(panel.querySelector('.tqr-dd[data-field="duration"]'), s.duration || '1 Hour', !isTemp);
    syncDropdown(panel.querySelector('.tqr-dd[data-field="customUnit"]'), s.customUnit || 'Hours', false);

    const customWrap = panel.querySelector('.tqr-custom-wrap');
    if (customWrap) {
      customWrap.classList.toggle('tqr-hidden', !isTemp || s.duration !== 'Custom');
    }

    const customVal = panel.querySelector('[data-input="customValue"]');
    if (customVal && document.activeElement !== customVal) {
      customVal.value = s.customValue || 1;
    }

    const authInput = panel.querySelector('[data-input="authCode"]');
    if (authInput && document.activeElement !== authInput) {
      authInput.value = s.authCode || '';
    }

    const commentInput = panel.querySelector('[data-input="comment"]');
    if (commentInput && document.activeElement !== commentInput) {
      commentInput.value = s.comment || '';
    }

    const saveSeg = panel.querySelector('.tqr-save-seg');
    if (saveSeg) {
      saveSeg.querySelectorAll('.tqr-seg-btn').forEach((btn) => {
        btn.classList.toggle('active', (btn.dataset.value === 'on') === saveOnRequest);
      });
    }

    const autoSubmitEl = panel.querySelector('[data-input="autoSubmit"]');
    if (autoSubmitEl) {
      autoSubmitEl.checked = s.autoSubmit !== false;
    }

    const returnEl = panel.querySelector('[data-input="returnToBlockPage"]');
    if (returnEl) {
      returnEl.checked = s.returnToBlockPage !== false;
    }
  }

  function buildCustomDropdown(field, options, ariaLabel) {
    const itemsHtml = options
      .map(
        (opt) => `
          <button type="button" class="tqr-dd-opt" data-value="${opt}">
            <span>${opt}</span>
            <svg class="tqr-dd-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
          </button>
        `
      )
      .join('');

    return `
      <div class="tqr-dd" data-field="${field}">
        <button type="button" class="tqr-dd-trigger" aria-haspopup="listbox" aria-expanded="false" aria-label="${ariaLabel}">
          <span class="tqr-dd-val">${options[0]}</span>
          <svg class="tqr-dd-chev" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </button>
        <div class="tqr-dd-menu" role="listbox">
          ${itemsHtml}
        </div>
      </div>
    `;
  }

  function buildInlineFormBody() {
    const panel = document.createElement('div');
    panel.className = 'tqr-card-body tqr-form-body';
    panel.innerHTML = `
      <div class="tqr-grid">
        <div class="tqr-ctrl">
          <span class="tqr-lbl">Scope</span>
          <div class="tqr-seg" data-field="accessTarget">
            <button type="button" class="tqr-seg-btn" data-value="Website">Website</button>
            <button type="button" class="tqr-seg-btn" data-value="Page">Page</button>
          </div>
        </div>

        <div class="tqr-ctrl">
          <span class="tqr-lbl">Images</span>
          <div class="tqr-seg" data-field="imagesFilter">
            <button type="button" class="tqr-seg-btn" data-value="off">Off</button>
            <button type="button" class="tqr-seg-btn" data-value="on">On</button>
          </div>
        </div>

        <div class="tqr-ctrl">
          <span class="tqr-lbl">Access</span>
          <div class="tqr-seg" data-field="accessType">
            <button type="button" class="tqr-seg-btn" data-value="temporary">Temporary</button>
            <button type="button" class="tqr-seg-btn" data-value="permanent">Permanent</button>
          </div>
        </div>

        <div class="tqr-ctrl">
          <span class="tqr-lbl">Duration</span>
          ${buildCustomDropdown('duration', ['1 Hour', '3 Hours', '1 Day', 'Custom'], 'Temporary duration')}
        </div>
      </div>

      <div class="tqr-custom-wrap tqr-hidden">
        <span class="tqr-lbl">Custom duration</span>
        <div class="tqr-custom-fields">
          <input class="tqr-num" type="number" min="1" max="99" value="1" data-input="customValue" aria-label="Custom duration value" />
          ${buildCustomDropdown('customUnit', ['Hours', 'Days'], 'Custom duration unit')}
        </div>
      </div>

      <div class="tqr-stack">
        <div class="tqr-ctrl">
          <span class="tqr-lbl">Auth code</span>
          <div class="tqr-auth-wrap">
            <input class="tqr-input tqr-auth-input" type="password" maxlength="100" autocomplete="off" placeholder="Optional" data-input="authCode" aria-label="Authentication code" />
            <button type="button" class="tqr-text-btn" data-action="toggleAuth">Show</button>
          </div>
        </div>

        <div class="tqr-comment-row">
          <div class="tqr-ctrl">
            <span class="tqr-lbl">Comment</span>
            <input class="tqr-input tqr-comment-input" type="text" maxlength="500" placeholder="Optional reason" data-input="comment" aria-label="Comment" />
          </div>

          <div class="tqr-ctrl tqr-save-ctrl">
            <span class="tqr-lbl tqr-lbl-info">
              <span>Save default</span>
              <span class="tqr-info" tabindex="0" aria-label="Save these settings as your default for the next time you request">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="10"></circle>
                  <line x1="12" y1="16" x2="12" y2="12"></line>
                  <line x1="12" y1="8" x2="12.01" y2="8"></line>
                </svg>
                <span class="tqr-tip" role="tooltip">Save these settings as your default for the next time you request.</span>
              </span>
            </span>
            <div class="tqr-seg tqr-save-seg" role="group" aria-label="Save these settings as default for next time">
              <button type="button" class="tqr-seg-btn" data-value="off">Off</button>
              <button type="button" class="tqr-seg-btn" data-value="on">On</button>
            </div>
          </div>
        </div>
      </div>

      <div class="tqr-checks">
        <label class="tqr-check">
          <input type="checkbox" data-input="autoSubmit" />
          <span>Auto-submit</span>
        </label>

        <label class="tqr-check">
          <input type="checkbox" data-input="returnToBlockPage" />
          <span>Go back after</span>
        </label>
      </div>

      <button type="button" class="tqr-quick-btn">Quick request</button>
    `;

    panel.querySelector('.tqr-quick-btn').addEventListener('click', async () => {
      closeAllDropdowns();
      if (saveOnRequest) {
        savedDefaults = { ...savedDefaults, ...inlineDraft };
        inlineDirty = false;
        await chrome.storage.local.set({ settings: savedDefaults });
      }
      runQuickRequest(inlineDraft);
    });

    panel.querySelectorAll('.tqr-seg[data-field]').forEach((group) => {
      const field = group.dataset.field;
      group.querySelectorAll('.tqr-seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          closeAllDropdowns();
          updateInlineDraft({ [field]: btn.dataset.value });
          syncInlinePanel(panel);
        });
      });
    });

    panel.querySelectorAll('.tqr-save-seg .tqr-seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeAllDropdowns();
        saveOnRequest = btn.dataset.value === 'on';
        syncInlinePanel(panel);
      });
    });

    panel.querySelectorAll('.tqr-dd').forEach((dd) => {
      const field = dd.dataset.field;
      const trigger = dd.querySelector('.tqr-dd-trigger');

      trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        if (trigger.disabled) return;
        const willOpen = !dd.classList.contains('open');
        closeAllDropdowns(dd);
        dd.classList.toggle('open', willOpen);
        trigger.setAttribute('aria-expanded', String(willOpen));
      });

      dd.querySelectorAll('.tqr-dd-opt').forEach((opt) => {
        opt.addEventListener('click', (e) => {
          e.stopPropagation();
          updateInlineDraft({ [field]: opt.dataset.value });
          dd.classList.remove('open');
          trigger.setAttribute('aria-expanded', 'false');
          syncInlinePanel(panel);
        });
      });
    });

    panel.querySelector('[data-input="customValue"]').addEventListener('input', (e) => {
      const parsed = parseInt(e.target.value, 10);
      if (!Number.isNaN(parsed)) {
        updateInlineDraft({ customValue: Math.min(99, Math.max(1, parsed)) });
      }
    });

    const authInput = panel.querySelector('[data-input="authCode"]');
    authInput.addEventListener('input', (e) => {
      updateInlineDraft({ authCode: e.target.value });
    });

    const toggleAuthBtn = panel.querySelector('[data-action="toggleAuth"]');
    toggleAuthBtn.addEventListener('click', () => {
      const isHidden = authInput.type === 'password';
      authInput.type = isHidden ? 'text' : 'password';
      toggleAuthBtn.textContent = isHidden ? 'Hide' : 'Show';
    });

    panel.querySelector('[data-input="comment"]').addEventListener('input', (e) => {
      updateInlineDraft({ comment: e.target.value });
    });

    panel.querySelector('[data-input="autoSubmit"]').addEventListener('change', (e) => {
      updateInlineDraft({ autoSubmit: e.target.checked });
    });

    panel.querySelector('[data-input="returnToBlockPage"]').addEventListener('change', (e) => {
      updateInlineDraft({ returnToBlockPage: e.target.checked });
    });

    syncInlinePanel(panel);
    return panel;
  }

  function formatCleanUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const host = u.hostname.replace(/^www\./, '');
      const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
      const searchQuery =
        u.searchParams.get('q') ||
        u.searchParams.get('query') ||
        u.searchParams.get('search_query') ||
        u.searchParams.get('p') ||
        '';

      let detail = '';
      if (searchQuery) {
        const trimmedQ = searchQuery.length > 42 ? `${searchQuery.slice(0, 42)}…` : searchQuery;
        detail = `${path || '/search'} · "${trimmedQ}"`;
      } else if (path) {
        detail = path.length > 44 ? `${path.slice(0, 44)}…` : path;
      }

      const shortened = rawUrl.length > (host.length + detail.length + 12) || Boolean(u.search);
      return { host, detail, shortened };
    } catch {
      return { host: rawUrl, detail: '', shortened: false };
    }
  }

  const COPY_ICON_SVG = `
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
    </svg>
  `;

  const CHECK_ICON_SVG = `
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12"></polyline>
    </svg>
  `;

  const CHEV_ICON_SVG = `
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polyline points="6 9 12 15 18 9"></polyline>
    </svg>
  `;

  function getLocalFaviconUrl(rawUrl) {
    try {
      const url = new URL(chrome.runtime.getURL('/_favicon/'));
      url.searchParams.set('pageUrl', rawUrl);
      url.searchParams.set('size', '32');
      return url.toString();
    } catch {
      return '';
    }
  }

  function buildCleanUrlHeader(rawUrl) {
    const { host, detail, shortened } = formatCleanUrl(rawUrl);
    const header = document.createElement('div');
    header.className = 'tqr-card-header';
    header.innerHTML = `
      <div class="tqr-url-main">
        <img class="tqr-favicon" width="16" height="16" alt="" />
        <span class="tqr-url-dot tqr-hidden" aria-hidden="true"></span>
        <a class="tqr-url-link" rel="noreferrer" target="_self">
          <span class="tqr-url-host"></span><span class="tqr-url-detail"></span>
        </a>
        <div class="tqr-url-actions">
          <button type="button" class="tqr-url-icon-btn" data-action="copy" title="Copy full URL" aria-label="Copy full URL">${COPY_ICON_SVG}</button>
          ${shortened ? `<button type="button" class="tqr-url-icon-btn tqr-url-expand-btn" data-action="expand" title="Show full URL" aria-label="Show full URL" aria-expanded="false">${CHEV_ICON_SVG}</button>` : ''}
        </div>
      </div>
      <div class="tqr-url-raw tqr-hidden"></div>
    `;

    const favImg = header.querySelector('.tqr-favicon');
    const dotFallback = header.querySelector('.tqr-url-dot');
    const favUrl = getLocalFaviconUrl(rawUrl);
    if (favUrl) {
      favImg.src = favUrl;
      favImg.addEventListener('error', () => {
        favImg.classList.add('tqr-hidden');
        dotFallback.classList.remove('tqr-hidden');
      });
    } else {
      favImg.classList.add('tqr-hidden');
      dotFallback.classList.remove('tqr-hidden');
    }

    const link = header.querySelector('.tqr-url-link');
    if (isSafeHttpUrl(rawUrl)) {
      link.href = rawUrl;
    }
    link.title = rawUrl;
    header.querySelector('.tqr-url-host').textContent = host;
    header.querySelector('.tqr-url-detail').textContent = detail;

    const rawBox = header.querySelector('.tqr-url-raw');
    rawBox.textContent = rawUrl;

    const copyBtn = header.querySelector('[data-action="copy"]');
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(rawUrl);
        copyBtn.innerHTML = CHECK_ICON_SVG;
        copyBtn.classList.add('copied');
        copyBtn.title = 'Copied';
        setTimeout(() => {
          copyBtn.innerHTML = COPY_ICON_SVG;
          copyBtn.classList.remove('copied');
          copyBtn.title = 'Copy full URL';
        }, 1400);
      } catch {
        // Ignore clipboard failure
      }
    });

    const expandBtn = header.querySelector('[data-action="expand"]');
    if (expandBtn) {
      expandBtn.addEventListener('click', () => {
        const willShow = rawBox.classList.contains('tqr-hidden');
        rawBox.classList.toggle('tqr-hidden', !willShow);
        expandBtn.classList.toggle('expanded', willShow);
        expandBtn.setAttribute('aria-expanded', String(willShow));
        expandBtn.title = willShow ? 'Hide full URL' : 'Show full URL';
      });
    }

    return header;
  }

  function buildSubmittedBody(rawUrl, record) {
    const body = document.createElement('div');
    body.className = 'tqr-card-body tqr-submitted';
    body.innerHTML = `
      <div class="tqr-sub-head">
        <span class="tqr-sub-icon" aria-hidden="true">${CHECK_ICON_SVG}</span>
        <div class="tqr-sub-text">
          <div class="tqr-sub-title">Request submitted</div>
          <div class="tqr-sub-meta"></div>
        </div>
      </div>
      <div class="tqr-sub-actions">
        <button type="button" class="tqr-quick-btn tqr-open-btn">Open site</button>
        <button type="button" class="tqr-secondary-btn tqr-again-btn">Request again</button>
      </div>
    `;

    body.querySelector('.tqr-sub-meta').textContent = record.summary || 'Sent to Techloq';

    body.querySelector('.tqr-open-btn').addEventListener('click', () => {
      if (isSafeHttpUrl(rawUrl)) {
        window.location.href = rawUrl;
      }
    });

    body.querySelector('.tqr-again-btn').addEventListener('click', () => {
      clearSubmittedRecord(rawUrl);
      const freshForm = buildInlineFormBody();
      body.replaceWith(freshForm);
    });

    return body;
  }

  function injectInlineUI() {
    const nativeBtnHost = document.querySelector('app-primary-outline-button.request-access-btn');
    const existingCard = document.querySelector('.tqr-card');
    const urlBlock = document.querySelector('.block-url');

    if (!nativeBtnHost) {
      if (existingCard) existingCard.remove();
      if (urlBlock) urlBlock.classList.remove('tqr-raw-url-hidden');
      return;
    }

    if (existingCard) return;

    const rawUrl = getBlockedRawUrl();
    const submittedRecord = getSubmittedRecord(rawUrl);

    const card = document.createElement('div');
    card.className = 'tqr-card';

    if (urlBlock && rawUrl) {
      urlBlock.classList.add('tqr-raw-url-hidden');
      card.appendChild(buildCleanUrlHeader(rawUrl));
    }

    const body = submittedRecord
      ? buildSubmittedBody(rawUrl, submittedRecord)
      : buildInlineFormBody();
    card.appendChild(body);

    if (urlBlock) {
      urlBlock.insertAdjacentElement('afterend', card);
    } else {
      nativeBtnHost.insertAdjacentElement('afterend', card);
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'GET_PAGE_STATUS') {
      const blockedUrl = document.querySelector('.block-url a')?.textContent?.trim() || '';
      const hasRequestBtn = Boolean(
        document.querySelector('app-primary-outline-button.request-access-btn') ||
        document.querySelector('app-provider-request-details') ||
        document.querySelector('app-content-filtering-form') ||
        document.querySelector('app-choose-access-type-component') ||
        document.querySelector('app-pseudo-password-input input#pseudo-password')
      );
      sendResponse({
        onBlockPage: hasRequestBtn,
        blockedUrl,
        isRunning
      });
      return false;
    }

    if (message?.type === 'TRIGGER_QUICK_REQUEST') {
      runQuickRequest().then((res) => sendResponse(res));
      return true;
    }

    return false;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings?.newValue) {
      savedDefaults = { ...DEFAULT_SETTINGS, ...changes.settings.newValue };
      if (!inlineDirty) {
        inlineDraft = { ...savedDefaults };
        syncInlinePanel(document.querySelector('.tqr-form-body'));
      }
    }
  });

  loadSettings().then(() => {
    injectInlineUI();
    const observer = new MutationObserver(() => {
      injectInlineUI();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
})();
