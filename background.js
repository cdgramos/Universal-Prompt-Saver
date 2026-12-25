/* background.js — sorted folder context menus + rich-paste + auto-date tokens + keyboard shortcut + Google Drive sync */

importScripts('sync.js');

const ROOT_MENU_ID = 'ups-root';
const DEFAULT_FOLDER = 'Ungrouped';

// ---------- token expansion ----------
function expandTokens(text, selectionText = '') {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const yyyy = now.getFullYear();
  const mm = pad(now.getMonth() + 1);
  const dd = pad(now.getDate());
  const hh = pad(now.getHours());
  const min = pad(now.getMinutes());
  const ss = pad(now.getSeconds());
  const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  const map = {
    '{{date}}': `${yyyy}-${mm}-${dd}`,
    '{{time}}': `${hh}:${min}`,
    '{{seconds}}': `${ss}`,
    '{{datetime}}': `${yyyy}-${mm}-${dd} ${hh}:${min}`,
    '{{iso}}': now.toISOString(),
    '{{weekday}}': weekdays[now.getDay()],
    '{{selection}}': selectionText
  };
  return text.replace(/\{\{(date|time|seconds|datetime|iso|weekday|selection)\}\}/g, (m) => map[m] || m);
}

// ---------- paste logic injection ----------
function injectPasteScript(tabId, promptText) {
  chrome.scripting.executeScript({
    target: { tabId },
    args: [promptText],
    func: async (promptText) => {
      const showNotice = (msg) => {
        const prev = document.getElementById('ups-toast-host');
        if (prev && prev.parentNode) prev.parentNode.removeChild(prev);
        const host = document.createElement('div');
        host.id = 'ups-toast-host';
        host.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483647;pointer-events:none;';
        const shadow = host.attachShadow({ mode: 'closed' });
        const box = document.createElement('div');
        box.textContent = msg;
        box.style.cssText =
          'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:13px;padding:10px 14px;border-radius:8px;background:#991b1b;color:#f8fafc;box-shadow:0 10px 26px rgba(0,0,0,0.28);';
        shadow.appendChild(box);
        document.body.appendChild(host);
        setTimeout(() => {
          if (host.parentNode) host.parentNode.removeChild(host);
        }, 2800);
      };

      if (promptText.includes('{{clipboard}}')) {
        try {
          const clipText = await navigator.clipboard.readText();
          promptText = promptText.replace(/\{\{clipboard\}\}/g, () => clipText);
        } catch {
          promptText = promptText.replace(/\{\{clipboard\}\}/g, '');
        }
      }

      const el = document.activeElement;
      if (!el || !(el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.isContentEditable)) {
        showNotice('No active input or editable field to insert the prompt.');
        return;
      }

      el.focus();

      if (el.isContentEditable) {
        // Identify sites that prefer raw markdown text
        const wantsMarkdownParsing = /atlassian\.net|jira|gemini|google|chatgpt|openai|claude/i.test(location.hostname);

        // Generate HTML for clipboard/fallback (except plain-text mode)
        const generatedHtml = String(promptText)
          .split(/\n{2,}/)
          .map((para) => {
            const trimmed = para.trim();
            if (/^### /.test(trimmed)) return trimmed.replace(/^### (.*)$/gm, '<h3>$1</h3>');
            if (/^## /.test(trimmed)) return trimmed.replace(/^## (.*)$/gm, '<h2>$1</h2>');
            if (/^# /.test(trimmed)) return trimmed.replace(/^# (.*)$/gm, '<h1>$1</h1>');
            return `<p>${trimmed
              .replace(/\*\*(.*?)\*\*/g, '<b>$1</b>')
              .replace(/\*(.*?)\*/g, '<i>$1</i>')
              .replace(/\n/g, '<br>')}</p>`;
          })
          .join('');

        let handled = false;
        try {
          const pasteEvent = new ClipboardEvent('paste', {
            clipboardData: new DataTransfer(),
            bubbles: true,
            cancelable: true
          });

          if (!wantsMarkdownParsing) {
            pasteEvent.clipboardData.setData('text/html', generatedHtml);
          }
          pasteEvent.clipboardData.setData('text/plain', String(promptText));

          if (!el.dispatchEvent(pasteEvent)) {
            handled = true;
          }
        } catch {
          // Ignore error, proceed to fallback
        }

        if (handled) return;

        if (document.execCommand) {
          if (wantsMarkdownParsing) {
            document.execCommand('insertText', false, String(promptText));
          } else {
            document.execCommand('insertHTML', false, generatedHtml);
          }
        } else {
          const sel = window.getSelection();
          if (!sel || !sel.rangeCount) return;
          const range = sel.getRangeAt(0);
          const tpl = document.createElement('template');
          const safe = (s) =>
            s
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;')
              .replace(/"/g, '&quot;')
              .replace(/'/g, '&#39;');
          tpl.innerHTML = safe(String(promptText)).replace(/\r\n|\r|\n/g, '<br>');
          range.deleteContents();
          range.insertNode(tpl.content);
        }
      } else {
        // Inputs / textareas: standard text insertion (preserves \n)
        const start = el.selectionStart ?? el.value.length;
        const end = el.selectionEnd ?? el.value.length;
        const before = el.value.slice(0, start);
        const after = el.value.slice(end);
        el.value = before + promptText + after;
        const pos = start + promptText.length;
        el.selectionStart = el.selectionEnd = pos;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  });
}

// ---------- menus (folders -> sorted prompts) ----------
function createContextMenus(prompts) {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: ROOT_MENU_ID,
      title: 'Universal Prompt Saver',
      contexts: ['editable']
    });

    const list = Array.isArray(prompts) ? prompts : [];
    if (list.length === 0) {
      chrome.contextMenus.create({
        id: 'ups-empty-hint',
        parentId: ROOT_MENU_ID,
        title: 'No prompts saved — open extension to add',
        contexts: ['editable'],
        enabled: false
      });
      return;
    }

    const groups = {};
    list.forEach((p, idx) => {
      const folder = p && p.folder && p.folder.trim() ? p.folder.trim() : DEFAULT_FOLDER;
      if (!groups[folder]) groups[folder] = [];
      groups[folder].push({ ...p, __index: idx });
    });

    Object.keys(groups)
      .sort((a, b) => a.localeCompare(b))
      .forEach((folder, folderIdx) => {
        const folderId = `ups-folder-${folderIdx}`;
        chrome.contextMenus.create({
          id: folderId,
          parentId: ROOT_MENU_ID,
          title: folder,
          contexts: ['editable']
        });

        groups[folder]
          .sort((a, b) => (a.title || '').localeCompare(b.title || ''))
          .forEach((item) => {
            chrome.contextMenus.create({
              id: `ups-prompt-${item.__index}`,
              parentId: folderId,
              title: item.title || '(untitled)',
              contexts: ['editable']
            });
          });
      });
  });
}

// init / live update
function initMenus() {
  chrome.storage.local.get({ prompts: [] }, ({ prompts }) => createContextMenus(prompts));
}

async function initSyncOnWake() {
  if (typeof UPSSync === 'undefined') return;
  const { oauthConfigured, config } = await UPSSync.getSyncState();
  if (oauthConfigured && config.enabled) {
    UPSSync.ensurePeriodicAlarm();
    void UPSSync.syncNow({ interactive: false, onPromptsUpdated: createContextMenus });
  }
}

function initExtension() {
  initMenus();
  void initSyncOnWake();
}

chrome.runtime.onInstalled.addListener(initExtension);
chrome.runtime.onStartup.addListener(initExtension);

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (!alarm || typeof UPSSync === 'undefined') return;
    if (alarm.name === UPSSync.PERIODIC_SYNC_ALARM || alarm.name === UPSSync.DEBOUNCE_SYNC_ALARM) {
      void UPSSync.syncNow({ interactive: false, onPromptsUpdated: createContextMenus });
    }
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;

  if (msg.type === 'updatePrompts') {
    createContextMenus(Array.isArray(msg.prompts) ? msg.prompts : []);
    if (msg.sync !== false && typeof UPSSync !== 'undefined') {
      void UPSSync.scheduleDebouncedSync(createContextMenus);
    }
    sendResponse?.({ ok: true });
    return;
  }

  if (msg.type === 'scheduleSync') {
    if (typeof UPSSync !== 'undefined') {
      void UPSSync.scheduleDebouncedSync(createContextMenus);
    }
    sendResponse?.({ ok: true });
    return;
  }

  if (msg.type === 'syncGetState' && typeof UPSSync !== 'undefined') {
    UPSSync.getSyncState()
      .then((state) => sendResponse({ ok: true, state }))
      .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : 'Failed to load sync state.' }));
    return true;
  }

  if (msg.type === 'syncConnect' && typeof UPSSync !== 'undefined') {
    UPSSync.syncNow({ interactive: true, onPromptsUpdated: createContextMenus })
      .then((result) => sendResponse(result))
      .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : 'Connection failed.' }));
    return true;
  }

  if (msg.type === 'syncNow' && typeof UPSSync !== 'undefined') {
    UPSSync.syncNow({ interactive: Boolean(msg.interactive), onPromptsUpdated: createContextMenus })
      .then((result) => sendResponse(result))
      .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : 'Sync failed.' }));
    return true;
  }

  if (msg.type === 'syncDisconnect' && typeof UPSSync !== 'undefined') {
    UPSSync.disconnect()
      .then((result) => sendResponse(result))
      .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : 'Disconnect failed.' }));
    return true;
  }
});

// ---------- global keyboard shortcut ----------
if (chrome.commands && chrome.commands.onCommand) {
  chrome.commands.onCommand.addListener((command) => {
    if (command !== 'toggle-prompt-picker') return;
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const activeTab = tabs && tabs[0];
      if (!activeTab || typeof activeTab.id !== 'number') return;
      chrome.tabs.sendMessage(activeTab.id, { type: 'togglePromptPicker' }, () => {
        // Ignore pages where content scripts cannot run (e.g., chrome://, Chrome Web Store)
        void chrome.runtime.lastError;
      });
    });
  });
}

// ---------- click handler ----------
chrome.contextMenus.onClicked.addListener((info, tab) => {
  const m = typeof info.menuItemId === 'string' && info.menuItemId.match(/^ups-prompt-(\d+)$/);
  if (!m) return;

  const index = parseInt(m[1], 10);
  chrome.storage.local.get({ prompts: [] }, ({ prompts }) => {
    const item = (Array.isArray(prompts) ? prompts : [])[index];
    if (!item) return;

    const expanded = expandTokens(String(item.prompt || ''), info.selectionText || '');
    injectPasteScript(tab.id, expanded);
  });
});
