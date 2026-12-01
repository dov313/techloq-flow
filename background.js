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

const WARN_LEAD_MS = 5 * 60 * 1000;

async function getActiveTimers() {
  const { tempTimers = [] } = await chrome.storage.local.get('tempTimers');
  const now = Date.now();
  const active = tempTimers.filter((t) => t.expiresAt > now);
  if (active.length !== tempTimers.length) {
    await chrome.storage.local.set({ tempTimers: active });
  }
  return active;
}

async function scheduleTimerAlarms(timer) {
  const now = Date.now();
  const warnAt = timer.expiresAt - WARN_LEAD_MS;
  if (warnAt > now) {
    await chrome.alarms.create(`warn:${timer.id}`, { when: warnAt });
  }
  if (timer.expiresAt > now) {
    await chrome.alarms.create(`expire:${timer.id}`, { when: timer.expiresAt });
  }
}

async function clearTimerAlarms(id) {
  await chrome.alarms.clear(`warn:${id}`);
  await chrome.alarms.clear(`expire:${id}`);
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get('settings');
  if (!existing.settings) {
    await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
  } else if (existing.settings.expiryAlerts === undefined) {
    await chrome.storage.local.set({
      settings: { ...DEFAULT_SETTINGS, ...existing.settings }
    });
  }

  // Re-sync alarms for any active timers
  const active = await getActiveTimers();
  for (const timer of active) {
    await scheduleTimerAlarms(timer);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'START_TEMP_TIMER') {
    (async () => {
      const durationMinutes = Math.max(1, Number(message.durationMinutes) || 60);
      const now = Date.now();
      const id = `${now}-${Math.random().toString(36).slice(2, 7)}`;
      const timer = {
        id,
        url: message.url || '',
        host: message.host || 'Blocked site',
        scope: message.scope || 'Website',
        durationLabel: message.durationLabel || `${durationMinutes}m`,
        startedAt: now,
        expiresAt: now + durationMinutes * 60 * 1000
      };

      const active = await getActiveTimers();
      // Replace any existing timer for the same host + scope
      const replaced = active.filter(
        (t) => !(t.host === timer.host && t.scope === timer.scope)
      );
      for (const old of active) {
        if (old.host === timer.host && old.scope === timer.scope) {
          await clearTimerAlarms(old.id);
        }
      }

      replaced.unshift(timer);
      await chrome.storage.local.set({ tempTimers: replaced.slice(0, 15) });
      await scheduleTimerAlarms(timer);
      sendResponse({ ok: true, timer });
    })();
    return true;
  }

  if (message?.type === 'CANCEL_TEMP_TIMER') {
    (async () => {
      const active = await getActiveTimers();
      const remaining = active.filter((t) => t.id !== message.id);
      await clearTimerAlarms(message.id);
      await chrome.storage.local.set({ tempTimers: remaining });
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (!alarm?.name) return;

  if (alarm.name.startsWith('warn:')) {
    const id = alarm.name.slice(5);
    const { settings = DEFAULT_SETTINGS } = await chrome.storage.local.get('settings');
    if (settings.expiryAlerts === false) return;

    const active = await getActiveTimers();
    const timer = active.find((t) => t.id === id);
    if (!timer) return;

    chrome.notifications.create(`expiring:${id}`, {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: 'Techloq access expiring soon',
      message: `${timer.host} (${timer.scope}) expires in about 5 minutes.`
    });
    return;
  }

  if (alarm.name.startsWith('expire:')) {
    const id = alarm.name.slice(7);
    const { tempTimers = [] } = await chrome.storage.local.get('tempTimers');
    const remaining = tempTimers.filter((t) => t.id !== id && t.expiresAt > Date.now());
    await chrome.storage.local.set({ tempTimers: remaining });
  }
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
  if (!notificationId.startsWith('expiring:')) return;
  const id = notificationId.slice(9);
  const active = await getActiveTimers();
  const timer = active.find((t) => t.id === id);
  chrome.notifications.clear(notificationId);
  if (timer?.url && /^https?:\/\//i.test(timer.url)) {
    chrome.tabs.create({ url: timer.url });
  }
});
