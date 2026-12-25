/* sync.js — Google Drive App Data Folder (drive.appdata) offline-first sync engine */

(function (root) {
  const SYNC_FILE_NAME = 'universal-prompt-saver-sync.json';
  const SYNC_SCHEMA_VERSION = 1;
  const DEFAULT_FOLDER = 'Ungrouped';
  const DEFAULT_TRIGGER = ',,';
  const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
  const PERIODIC_SYNC_ALARM = 'ups-periodic-sync';
  const DEBOUNCE_SYNC_ALARM = 'ups-sync-debounce';
  const PERIODIC_SYNC_MINUTES = 15;
  const VALID_THEMES = new Set(['auto', 'light', 'dark']);

  const STORAGE_KEYS = {
    PROMPTS: 'prompts',
    THEME: 'ups_theme',
    TRIGGER: 'ups_trigger',
    DELETED_PROMPTS: 'ups_deletedPrompts',
    SETTINGS_META: 'ups_settingsMeta',
    SYNC_CONFIG: 'ups_syncConfig',
    SYNC_STATUS: 'ups_syncStatus'
  };

  const DEFAULT_SYNC_CONFIG = {
    enabled: false,
    accountEmail: '',
    accountName: '',
    fileId: null
  };

  const DEFAULT_SYNC_STATUS = {
    state: 'disconnected',
    lastSyncedAt: null,
    lastError: null
  };

  let inFlightSync = null;
  let queuedSync = false;
  let debounceTimer = null;

  // ---------- Pure Helpers & Merge Logic ----------

  function normalizeFolder(folder) {
    const value = typeof folder === 'string' ? folder.trim() : '';
    if (!value || value.toLowerCase() === 'ungrouped') return DEFAULT_FOLDER;
    return value;
  }

  function generateId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `ups_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  function normalizePrompt(p, fallbackUpdatedAt = 0) {
    const rawTs = p && typeof p.updatedAt === 'number' && Number.isFinite(p.updatedAt) ? p.updatedAt : fallbackUpdatedAt;
    return {
      id: p && typeof p.id === 'string' && p.id.trim() ? p.id.trim() : generateId(),
      title: p && typeof p.title === 'string' ? p.title.trim() : '',
      prompt: p && typeof p.prompt === 'string' ? p.prompt : '',
      folder: normalizeFolder(p && p.folder),
      updatedAt: rawTs
    };
  }

  function contentKey(p) {
    return `${p.title}\u0000${normalizeFolder(p.folder)}\u0000${p.prompt}`;
  }

  function isValidTheme(value) {
    return typeof value === 'string' && VALID_THEMES.has(value);
  }

  function isValidTrigger(value) {
    if (typeof value !== 'string') return false;
    if (value === '') return true;
    return value.length >= 2 && value.length <= 10 && !/\s/.test(value);
  }

  function pruneTombstones(deletedMap, now = Date.now()) {
    const cleaned = {};
    if (!deletedMap || typeof deletedMap !== 'object') return cleaned;
    const cutoff = now - TOMBSTONE_TTL_MS;
    Object.keys(deletedMap).forEach((id) => {
      const ts = deletedMap[id];
      if (typeof id === 'string' && id.trim() && typeof ts === 'number' && Number.isFinite(ts) && ts >= cutoff) {
        cleaned[id.trim()] = ts;
      }
    });
    return cleaned;
  }

  function canonicalSnapshot(promptsList, deletedMap, theme, themeUpdatedAt, trigger, triggerUpdatedAt) {
    const sortedPrompts = [...promptsList]
      .map((p) => ({
        id: p.id,
        title: p.title,
        prompt: p.prompt,
        folder: normalizeFolder(p.folder),
        updatedAt: p.updatedAt || 0
      }))
      .sort((a, b) => a.id.localeCompare(b.id));

    const sortedDeleted = {};
    Object.keys(deletedMap)
      .sort()
      .forEach((k) => {
        sortedDeleted[k] = deletedMap[k];
      });

    return JSON.stringify({
      prompts: sortedPrompts,
      deletedPrompts: sortedDeleted,
      theme,
      themeUpdatedAt: themeUpdatedAt || 0,
      trigger,
      triggerUpdatedAt: triggerUpdatedAt || 0
    });
  }

  function mergeSyncData(localState, remotePayload, now = Date.now()) {
    const localPromptsRaw = Array.isArray(localState && localState.prompts) ? localState.prompts : [];
    const localDeleted = pruneTombstones(localState && localState.deletedPrompts, now);
    const localTheme = isValidTheme(localState && localState.theme) ? localState.theme : 'auto';
    const localTrigger = isValidTrigger(localState && localState.trigger) ? localState.trigger : DEFAULT_TRIGGER;
    const localMeta = (localState && localState.settingsMeta) || {};
    const localThemeTs = typeof localMeta.themeUpdatedAt === 'number' && Number.isFinite(localMeta.themeUpdatedAt)
      ? localMeta.themeUpdatedAt
      : 0;
    const localTriggerTs = typeof localMeta.triggerUpdatedAt === 'number' && Number.isFinite(localMeta.triggerUpdatedAt)
      ? localMeta.triggerUpdatedAt
      : 0;

    // First-time sync when no remote file exists yet: stamp missing timestamps so fresh devices adopt them
    if (!remotePayload || typeof remotePayload !== 'object') {
      const initializedPrompts = localPromptsRaw.map((p) => {
        const normalized = normalizePrompt(p, now);
        return normalized.updatedAt > 0 ? normalized : { ...normalized, updatedAt: now };
      });
      const nextThemeTs = localThemeTs > 0 ? localThemeTs : now;
      const nextTriggerTs = localTriggerTs > 0 ? localTriggerTs : now;
      const localBeforeSnap = canonicalSnapshot(
        localPromptsRaw.map((p) => normalizePrompt(p, 0)),
        localDeleted,
        localTheme,
        localThemeTs,
        localTrigger,
        localTriggerTs
      );
      const localAfterSnap = canonicalSnapshot(
        initializedPrompts,
        localDeleted,
        localTheme,
        nextThemeTs,
        localTrigger,
        nextTriggerTs
      );

      return {
        prompts: initializedPrompts,
        deletedPrompts: localDeleted,
        theme: localTheme,
        trigger: localTrigger,
        settingsMeta: {
          themeUpdatedAt: nextThemeTs,
          triggerUpdatedAt: nextTriggerTs
        },
        changedLocal: localBeforeSnap !== localAfterSnap,
        changedRemote: true
      };
    }

    const localPrompts = localPromptsRaw.map((p) => normalizePrompt(p, 0));
    const remotePrompts = (Array.isArray(remotePayload.prompts) ? remotePayload.prompts : []).map((p) =>
      normalizePrompt(p, 0)
    );
    const remoteDeleted = pruneTombstones(remotePayload.deletedPrompts, now);

    const localMap = new Map();
    const localOrder = [];
    localPrompts.forEach((p) => {
      localMap.set(p.id, p);
      localOrder.push(p.id);
    });

    const remoteMap = new Map();
    const remoteOrder = [];
    remotePrompts.forEach((p) => {
      remoteMap.set(p.id, p);
      remoteOrder.push(p.id);
    });

    // Collect all known prompt IDs in deterministic order (local order first, then remote-only)
    const allIds = [];
    const seenIds = new Set();
    const addId = (id) => {
      if (!seenIds.has(id)) {
        seenIds.add(id);
        allIds.push(id);
      }
    };
    localOrder.forEach(addId);
    remoteOrder.forEach(addId);
    Object.keys(localDeleted).forEach(addId);
    Object.keys(remoteDeleted).forEach(addId);

    const mergedById = new Map();
    const mergedDeleted = {};
    const localOnlyIds = new Set();
    const remoteOnlyIds = new Set();

    allIds.forEach((id) => {
      const lPrompt = localMap.get(id);
      const rPrompt = remoteMap.get(id);
      const lDel = localDeleted[id] || 0;
      const rDel = remoteDeleted[id] || 0;
      const maxDel = Math.max(lDel, rDel);
      const lUpd = lPrompt ? lPrompt.updatedAt || 0 : -1;
      const rUpd = rPrompt ? rPrompt.updatedAt || 0 : -1;
      const maxUpd = Math.max(lUpd, rUpd);

      if (maxDel > 0 && maxDel >= maxUpd) {
        mergedDeleted[id] = maxDel;
        return;
      }

      if (lPrompt && rPrompt) {
        mergedById.set(id, rUpd > lUpd ? rPrompt : lPrompt);
      } else if (lPrompt) {
        mergedById.set(id, lPrompt);
        localOnlyIds.add(id);
      } else if (rPrompt) {
        mergedById.set(id, rPrompt);
        remoteOnlyIds.add(id);
      }
    });

    // Deduplicate identical (title, folder, prompt) entries across local-only vs remote-only
    // (prevents duplicate libraries when two devices previously synced via manual JSON export/import)
    if (localOnlyIds.size > 0 && remoteOnlyIds.size > 0) {
      const remoteOnlyByContent = new Map();
      remoteOnlyIds.forEach((id) => {
        const item = mergedById.get(id);
        if (!item) return;
        const key = contentKey(item);
        if (!remoteOnlyByContent.has(key)) {
          remoteOnlyByContent.set(key, item);
        }
      });

      localOnlyIds.forEach((localId) => {
        const localItem = mergedById.get(localId);
        if (!localItem) return;
        const match = remoteOnlyByContent.get(contentKey(localItem));
        if (match) {
          const winnerTs = Math.max(localItem.updatedAt || 0, match.updatedAt || 0);
          mergedById.set(match.id, { ...match, updatedAt: winnerTs });
          mergedById.delete(localId);
          remoteOnlyByContent.delete(contentKey(localItem));
        }
      });
    }

    const mergedPrompts = [];
    allIds.forEach((id) => {
      if (mergedById.has(id)) {
        mergedPrompts.push(mergedById.get(id));
      }
    });

    const remoteSettings = (remotePayload.settings && typeof remotePayload.settings === 'object')
      ? remotePayload.settings
      : {};
    const remoteTheme = isValidTheme(remoteSettings.theme) ? remoteSettings.theme : 'auto';
    const remoteThemeTs = typeof remoteSettings.themeUpdatedAt === 'number' && Number.isFinite(remoteSettings.themeUpdatedAt)
      ? remoteSettings.themeUpdatedAt
      : 0;
    const remoteTrigger = isValidTrigger(remoteSettings.trigger) ? remoteSettings.trigger : DEFAULT_TRIGGER;
    const remoteTriggerTs = typeof remoteSettings.triggerUpdatedAt === 'number' && Number.isFinite(remoteSettings.triggerUpdatedAt)
      ? remoteSettings.triggerUpdatedAt
      : 0;

    const useRemoteTheme = remoteThemeTs > localThemeTs && isValidTheme(remoteSettings.theme);
    const mergedTheme = useRemoteTheme ? remoteTheme : localTheme;
    const mergedThemeTs = useRemoteTheme ? remoteThemeTs : localThemeTs;

    const useRemoteTrigger = remoteTriggerTs > localTriggerTs && isValidTrigger(remoteSettings.trigger);
    const mergedTrigger = useRemoteTrigger ? remoteTrigger : localTrigger;
    const mergedTriggerTs = useRemoteTrigger ? remoteTriggerTs : localTriggerTs;

    const prunedDeleted = pruneTombstones(mergedDeleted, now);

    const localSnap = canonicalSnapshot(
      localPrompts,
      localDeleted,
      localTheme,
      localThemeTs,
      localTrigger,
      localTriggerTs
    );
    const remoteSnap = canonicalSnapshot(
      remotePrompts,
      remoteDeleted,
      remoteTheme,
      remoteThemeTs,
      remoteTrigger,
      remoteTriggerTs
    );
    const mergedSnap = canonicalSnapshot(
      mergedPrompts,
      prunedDeleted,
      mergedTheme,
      mergedThemeTs,
      mergedTrigger,
      mergedTriggerTs
    );

    return {
      prompts: mergedPrompts,
      deletedPrompts: prunedDeleted,
      theme: mergedTheme,
      trigger: mergedTrigger,
      settingsMeta: {
        themeUpdatedAt: mergedThemeTs,
        triggerUpdatedAt: mergedTriggerTs
      },
      changedLocal: mergedSnap !== localSnap,
      changedRemote: mergedSnap !== remoteSnap
    };
  }

  function buildRemotePayload(merged, now = Date.now()) {
    return {
      schemaVersion: SYNC_SCHEMA_VERSION,
      updatedAt: now,
      prompts: merged.prompts,
      deletedPrompts: merged.deletedPrompts,
      settings: {
        theme: merged.theme,
        themeUpdatedAt: merged.settingsMeta.themeUpdatedAt || 0,
        trigger: merged.trigger,
        triggerUpdatedAt: merged.settingsMeta.triggerUpdatedAt || 0
      }
    };
  }

  // ---------- Chrome API Wrappers ----------

  function isOAuthConfigured() {
    if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.getManifest !== 'function') {
      return false;
    }
    const manifest = chrome.runtime.getManifest();
    const clientId = manifest && manifest.oauth2 && typeof manifest.oauth2.client_id === 'string'
      ? manifest.oauth2.client_id.trim()
      : '';
    if (!clientId) return false;
    if (/YOUR_|REPLACE_|PLACEHOLDER/i.test(clientId)) return false;
    return clientId.endsWith('.apps.googleusercontent.com');
  }

  function storageGet(defaults) {
    return new Promise((resolve) => {
      chrome.storage.local.get(defaults, (data) => resolve(data || defaults));
    });
  }

  function storageSet(obj) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.set(obj, () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve();
        }
      });
    });
  }

  function getAuthToken(interactive) {
    return new Promise((resolve, reject) => {
      if (!chrome.identity || typeof chrome.identity.getAuthToken !== 'function') {
        reject(new Error('Chrome identity API is unavailable in this browser.'));
        return;
      }
      chrome.identity.getAuthToken({ interactive: Boolean(interactive) }, (tokenResult) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        const token = typeof tokenResult === 'string' ? tokenResult : tokenResult && tokenResult.token;
        if (!token) {
          reject(new Error('Could not obtain Google OAuth token.'));
          return;
        }
        resolve(token);
      });
    });
  }

  function removeCachedAuthToken(token) {
    return new Promise((resolve) => {
      if (!token || !chrome.identity || typeof chrome.identity.removeCachedAuthToken !== 'function') {
        resolve();
        return;
      }
      chrome.identity.removeCachedAuthToken({ token }, () => {
        void chrome.runtime.lastError;
        resolve();
      });
    });
  }

  async function authorizedFetch(url, options = {}, interactive = false, allowRetry = true) {
    const token = await getAuthToken(interactive);
    const headers = new Headers(options.headers || {});
    headers.set('Authorization', `Bearer ${token}`);

    const response = await fetch(url, { ...options, headers });
    if (response.status === 401 && allowRetry) {
      await removeCachedAuthToken(token);
      return authorizedFetch(url, options, interactive, false);
    }
    return response;
  }

  // ---------- Google Drive REST API v3 (appDataFolder) ----------

  async function fetchDriveAccountInfo(interactive = false) {
    try {
      const res = await authorizedFetch(
        'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)',
        { method: 'GET' },
        interactive
      );
      if (!res.ok) return { accountEmail: '', accountName: '' };
      const data = await res.json();
      return {
        accountEmail: (data && data.user && data.user.emailAddress) || '',
        accountName: (data && data.user && data.user.displayName) || ''
      };
    } catch {
      return { accountEmail: '', accountName: '' };
    }
  }

  async function findRemoteFileId(interactive = false) {
    const q = encodeURIComponent(`name='${SYNC_FILE_NAME}' and trashed=false`);
    const url =
      `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}` +
      '&fields=files(id,name,modifiedTime)&orderBy=modifiedTime+desc&pageSize=10';
    const res = await authorizedFetch(url, { method: 'GET' }, interactive);
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Drive search failed (${res.status}): ${errText.slice(0, 140)}`);
    }
    const data = await res.json();
    const files = Array.isArray(data && data.files) ? data.files : [];
    return files.length > 0 ? files[0].id : null;
  }

  async function downloadRemoteFile(fileId, interactive = false) {
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
    const res = await authorizedFetch(url, { method: 'GET' }, interactive);
    if (res.status === 404) {
      return { notFound: true, data: null };
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Drive download failed (${res.status}): ${errText.slice(0, 140)}`);
    }
    const text = await res.text();
    if (!text.trim()) {
      return { notFound: false, data: null };
    }
    try {
      return { notFound: false, data: JSON.parse(text) };
    } catch {
      // Corrupt remote file: treat as empty so local state can overwrite safely
      return { notFound: false, data: null };
    }
  }

  async function createRemoteFile(payload, interactive = false) {
    const boundary = `ups_boundary_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const metadata = JSON.stringify({
      name: SYNC_FILE_NAME,
      parents: ['appDataFolder'],
      mimeType: 'application/json'
    });
    const body =
      `--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      `${metadata}\r\n` +
      `--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      `${JSON.stringify(payload)}\r\n` +
      `--${boundary}--`;

    const res = await authorizedFetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime',
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body
      },
      interactive
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Drive upload failed (${res.status}): ${errText.slice(0, 140)}`);
    }
    const created = await res.json();
    return created && created.id ? created.id : null;
  }

  async function updateRemoteFile(fileId, payload, interactive = false) {
    const url = `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,modifiedTime`;
    const res = await authorizedFetch(
      url,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify(payload)
      },
      interactive
    );
    if (res.status === 404) {
      return { notFound: true };
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Drive update failed (${res.status}): ${errText.slice(0, 140)}`);
    }
    return { notFound: false };
  }

  // ---------- Alarms & State Helpers ----------

  function ensurePeriodicAlarm() {
    if (typeof chrome === 'undefined' || !chrome.alarms) return;
    chrome.alarms.create(PERIODIC_SYNC_ALARM, { periodInMinutes: PERIODIC_SYNC_MINUTES });
  }

  function clearSyncAlarms() {
    if (typeof chrome === 'undefined' || !chrome.alarms) return;
    chrome.alarms.clear(PERIODIC_SYNC_ALARM);
    chrome.alarms.clear(DEBOUNCE_SYNC_ALARM);
  }

  async function getSyncState() {
    const data = await storageGet({
      [STORAGE_KEYS.SYNC_CONFIG]: DEFAULT_SYNC_CONFIG,
      [STORAGE_KEYS.SYNC_STATUS]: DEFAULT_SYNC_STATUS
    });
    const config = { ...DEFAULT_SYNC_CONFIG, ...(data[STORAGE_KEYS.SYNC_CONFIG] || {}) };
    const status = { ...DEFAULT_SYNC_STATUS, ...(data[STORAGE_KEYS.SYNC_STATUS] || {}) };
    return {
      oauthConfigured: isOAuthConfigured(),
      config,
      status
    };
  }

  async function setSyncStatus(patch) {
    const data = await storageGet({ [STORAGE_KEYS.SYNC_STATUS]: DEFAULT_SYNC_STATUS });
    const next = { ...DEFAULT_SYNC_STATUS, ...(data[STORAGE_KEYS.SYNC_STATUS] || {}), ...patch };
    await storageSet({ [STORAGE_KEYS.SYNC_STATUS]: next });
    return next;
  }

  function formatSyncError(err) {
    const msg = err && err.message ? String(err.message) : 'Sync failed.';
    if (/cancel|did not approve|user closed|access_denied/i.test(msg)) {
      return 'Sign-in was cancelled.';
    }
    if (/OAuth2 not granted|not signed in|Authorization page could not be loaded/i.test(msg)) {
      return 'Google sign-in expired. Open Google Drive Sync to reconnect.';
    }
    if (/Failed to fetch|NetworkError|offline/i.test(msg)) {
      return 'Network unavailable — changes stay saved locally and will sync later.';
    }
    if (/bad client id|invalid_client|OAuth2 request failed/i.test(msg)) {
      return 'Google OAuth Client ID is invalid or does not match this extension ID.';
    }
    return msg;
  }

  // ---------- Core Sync Orchestration ----------

  async function performSync({ interactive = false, onPromptsUpdated = null } = {}) {
    if (!isOAuthConfigured()) {
      return {
        ok: false,
        code: 'OAUTH_NOT_CONFIGURED',
        error: 'Google Cloud OAuth Client ID is not configured in manifest.json.'
      };
    }

    const stored = await storageGet({
      [STORAGE_KEYS.PROMPTS]: [],
      [STORAGE_KEYS.THEME]: 'auto',
      [STORAGE_KEYS.TRIGGER]: DEFAULT_TRIGGER,
      [STORAGE_KEYS.DELETED_PROMPTS]: {},
      [STORAGE_KEYS.SETTINGS_META]: { themeUpdatedAt: 0, triggerUpdatedAt: 0 },
      [STORAGE_KEYS.SYNC_CONFIG]: DEFAULT_SYNC_CONFIG,
      [STORAGE_KEYS.SYNC_STATUS]: DEFAULT_SYNC_STATUS
    });

    const config = { ...DEFAULT_SYNC_CONFIG, ...(stored[STORAGE_KEYS.SYNC_CONFIG] || {}) };
    if (!config.enabled && !interactive) {
      return { ok: false, skipped: true };
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const error = 'Offline — changes stay saved locally and will sync when back online.';
      await setSyncStatus({ state: 'error', lastError: error });
      return { ok: false, error };
    }

    await setSyncStatus({ state: 'syncing', lastError: null });

    try {
      // Ensure valid token upfront (prompts user only when interactive === true)
      await getAuthToken(interactive);

      // Fetch user account info if not yet stored
      let accountEmail = config.accountEmail;
      let accountName = config.accountName;
      if (!accountEmail) {
        const info = await fetchDriveAccountInfo(false);
        accountEmail = info.accountEmail;
        accountName = info.accountName;
      }

      // Locate or download remote sync file
      let fileId = config.fileId || null;
      let remotePayload = null;

      if (fileId) {
        const downloaded = await downloadRemoteFile(fileId, false);
        if (downloaded.notFound) {
          fileId = null;
        } else {
          remotePayload = downloaded.data;
        }
      }

      if (!fileId) {
        fileId = await findRemoteFileId(false);
        if (fileId) {
          const downloaded = await downloadRemoteFile(fileId, false);
          if (downloaded.notFound) {
            fileId = null;
          } else {
            remotePayload = downloaded.data;
          }
        }
      }

      // Re-read latest local state right before merging to avoid overwriting edits made mid-fetch
      const latestLocal = await storageGet({
        [STORAGE_KEYS.PROMPTS]: [],
        [STORAGE_KEYS.THEME]: 'auto',
        [STORAGE_KEYS.TRIGGER]: DEFAULT_TRIGGER,
        [STORAGE_KEYS.DELETED_PROMPTS]: {},
        [STORAGE_KEYS.SETTINGS_META]: { themeUpdatedAt: 0, triggerUpdatedAt: 0 }
      });

      const now = Date.now();
      const merged = mergeSyncData(
        {
          prompts: latestLocal[STORAGE_KEYS.PROMPTS],
          deletedPrompts: latestLocal[STORAGE_KEYS.DELETED_PROMPTS],
          theme: latestLocal[STORAGE_KEYS.THEME],
          trigger: latestLocal[STORAGE_KEYS.TRIGGER],
          settingsMeta: latestLocal[STORAGE_KEYS.SETTINGS_META]
        },
        remotePayload,
        now
      );

      // Push to Google Drive if remote file does not exist or merged state differs from remote
      if (!fileId) {
        const payload = buildRemotePayload(merged, now);
        fileId = await createRemoteFile(payload, false);
      } else if (merged.changedRemote) {
        const payload = buildRemotePayload(merged, now);
        const updated = await updateRemoteFile(fileId, payload, false);
        if (updated.notFound) {
          fileId = await createRemoteFile(payload, false);
        }
      }

      // Persist updated config, status, and (if changed) merged local data
      const toSave = {
        [STORAGE_KEYS.SYNC_CONFIG]: {
          enabled: true,
          accountEmail,
          accountName,
          fileId
        },
        [STORAGE_KEYS.SYNC_STATUS]: {
          state: 'idle',
          lastSyncedAt: now,
          lastError: null
        }
      };

      if (merged.changedLocal) {
        toSave[STORAGE_KEYS.PROMPTS] = merged.prompts;
        toSave[STORAGE_KEYS.DELETED_PROMPTS] = merged.deletedPrompts;
        toSave[STORAGE_KEYS.THEME] = merged.theme;
        toSave[STORAGE_KEYS.TRIGGER] = merged.trigger;
        toSave[STORAGE_KEYS.SETTINGS_META] = merged.settingsMeta;
      }

      await storageSet(toSave);
      ensurePeriodicAlarm();

      if (typeof chrome !== 'undefined' && chrome.alarms) {
        chrome.alarms.clear(DEBOUNCE_SYNC_ALARM);
      }

      if (merged.changedLocal && typeof onPromptsUpdated === 'function') {
        onPromptsUpdated(merged.prompts);
      }

      return {
        ok: true,
        changedLocal: merged.changedLocal,
        changedRemote: merged.changedRemote,
        promptCount: merged.prompts.length,
        state: await getSyncState()
      };
    } catch (err) {
      const rawMsg = err && err.message ? String(err.message) : '';
      const cancelled = /cancel|did not approve|user closed|access_denied/i.test(rawMsg);
      const friendlyError = formatSyncError(err);

      if (!config.enabled && interactive) {
        await setSyncStatus({
          state: 'disconnected',
          lastSyncedAt: null,
          lastError: cancelled ? null : friendlyError
        });
      } else {
        await setSyncStatus({
          state: 'error',
          lastError: friendlyError
        });
      }

      return {
        ok: false,
        cancelled,
        error: friendlyError,
        state: await getSyncState()
      };
    }
  }

  function syncNow(options = {}) {
    if (inFlightSync) {
      queuedSync = true;
      return inFlightSync;
    }

    const run = async () => {
      try {
        return await performSync(options);
      } finally {
        inFlightSync = null;
        if (queuedSync) {
          queuedSync = false;
          // Follow-up non-interactive sync for edits that arrived during the previous sync
          void syncNow({ interactive: false, onPromptsUpdated: options.onPromptsUpdated });
        }
      }
    };

    inFlightSync = run();
    return inFlightSync;
  }

  async function scheduleDebouncedSync(onPromptsUpdated = null) {
    const { config } = await getSyncState();
    if (!config.enabled || !isOAuthConfigured()) return;

    if (debounceTimer) clearTimeout(debounceTimer);
    // MV3 backup alarm in case service worker suspends before setTimeout fires
    if (typeof chrome !== 'undefined' && chrome.alarms) {
      chrome.alarms.create(DEBOUNCE_SYNC_ALARM, { delayInMinutes: 1 });
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void syncNow({ interactive: false, onPromptsUpdated });
    }, 2000);
  }

  async function disconnect() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    clearSyncAlarms();

    try {
      const token = await getAuthToken(false);
      if (token) {
        // Best-effort token revocation + cache removal
        try {
          await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
            method: 'POST'
          });
        } catch {
          // Ignore network errors while revoking
        }
        await removeCachedAuthToken(token);
      }
    } catch {
      // No cached token to revoke
    }

    await storageSet({
      [STORAGE_KEYS.SYNC_CONFIG]: { ...DEFAULT_SYNC_CONFIG },
      [STORAGE_KEYS.SYNC_STATUS]: { ...DEFAULT_SYNC_STATUS }
    });

    return {
      ok: true,
      state: await getSyncState()
    };
  }

  const UPSSync = {
    SYNC_FILE_NAME,
    SYNC_SCHEMA_VERSION,
    PERIODIC_SYNC_ALARM,
    DEBOUNCE_SYNC_ALARM,
    STORAGE_KEYS,
    DEFAULT_SYNC_CONFIG,
    DEFAULT_SYNC_STATUS,
    isOAuthConfigured,
    normalizePrompt,
    pruneTombstones,
    mergeSyncData,
    buildRemotePayload,
    getSyncState,
    ensurePeriodicAlarm,
    syncNow,
    scheduleDebouncedSync,
    disconnect
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UPSSync;
  } else {
    root.UPSSync = UPSSync;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
