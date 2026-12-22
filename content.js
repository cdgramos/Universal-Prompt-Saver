/* content.js — Command Palette Quick Prompt Picker Overlay + Smart Pasting */

let overlayHost = null;
let shadowRoot = null;
let lastActiveElement = null;
let prompts = [];
let filteredPrompts = [];
let selectedIndex = 0;
let currentQuery = '';

const DEFAULT_FOLDER = 'Ungrouped';
const DEFAULT_TRIGGER = ',,';
const STORAGE_KEY_THEME = 'ups_theme';
const STORAGE_KEY_TRIGGER = 'ups_trigger';
const TOKEN_REGEX = /(\{\{(?:date|time|seconds|datetime|iso|weekday|clipboard|selection)\}\})/g;

let activeTrigger = DEFAULT_TRIGGER;

chrome.storage.local.get({ [STORAGE_KEY_TRIGGER]: DEFAULT_TRIGGER }, (data) => {
  if (typeof data[STORAGE_KEY_TRIGGER] === 'string') {
    activeTrigger = data[STORAGE_KEY_TRIGGER];
  }
});

if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[STORAGE_KEY_TRIGGER] && typeof changes[STORAGE_KEY_TRIGGER].newValue === 'string') {
      activeTrigger = changes[STORAGE_KEY_TRIGGER].newValue;
    }
    if (changes[STORAGE_KEY_THEME] && overlayHost && overlayHost.backdrop) {
      const themeClass = resolveThemeClass(changes[STORAGE_KEY_THEME].newValue);
      overlayHost.backdrop.classList.remove('theme-light', 'theme-dark');
      overlayHost.backdrop.classList.add(themeClass);
    }
  });
}

// ---------- Non-blocking Page Toast (replaces intrusive alert()) ----------
function showPageToast(message, isError = false) {
  const existing = document.getElementById('ups-toast-host');
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }

  const host = document.createElement('div');
  host.id = 'ups-toast-host';
  host.style.position = 'fixed';
  host.style.bottom = '20px';
  host.style.right = '20px';
  host.style.zIndex = '2147483647';
  host.style.pointerEvents = 'none';

  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    .ups-toast {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Helvetica, Arial, sans-serif;
      font-size: 13px;
      line-height: 1.4;
      padding: 10px 14px;
      border-radius: 8px;
      background: ${isError ? '#991b1b' : '#1c2936'};
      color: #f8fafc;
      box-shadow: 0 10px 26px rgba(0, 0, 0, 0.28);
      border: 1px solid ${isError ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.12)'};
      animation: upsToastIn 0.16s ease-out;
      max-width: 340px;
    }
    @keyframes upsToastIn {
      from { opacity: 0; transform: translateY(8px); }
      to { opacity: 1; transform: translateY(0); }
    }
  `;

  const box = document.createElement('div');
  box.className = 'ups-toast';
  box.setAttribute('role', 'status');
  box.textContent = message;

  shadow.appendChild(style);
  shadow.appendChild(box);
  document.body.appendChild(host);

  setTimeout(() => {
    if (host.parentNode) host.parentNode.removeChild(host);
  }, 2800);
}

// ---------- Token Expansion ----------
async function expandTokens(text) {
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
    '{{weekday}}': weekdays[now.getDay()]
  };

  // 1. Synchronous tokens
  let expanded = text.replace(/\{\{(date|time|seconds|datetime|iso|weekday)\}\}/g, (m) => map[m] || m);

  // 2. Selection token
  if (expanded.includes('{{selection}}')) {
    let selection = window.getSelection().toString() || '';

    // Fallback for inputs/textareas where window.getSelection() is often empty in Chrome
    if (!selection) {
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
        const start = active.selectionStart;
        const end = active.selectionEnd;
        if (start !== null && end !== null && start !== end) {
          selection = active.value.substring(start, end);
        }
      }
    }

    expanded = expanded.replace(/\{\{selection\}\}/g, () => selection);
  }

  // 3. Clipboard token (async)
  if (expanded.includes('{{clipboard}}')) {
    try {
      const clipText = await navigator.clipboard.readText();
      expanded = expanded.replace(/\{\{clipboard\}\}/g, () => clipText);
    } catch (e) {
      console.warn('[UPS] Failed to read clipboard in content script:', e);
      expanded = expanded.replace(/\{\{clipboard\}\}/g, '');
    }
  }

  return expanded;
}

// ---------- Smart Pasting ----------
function pastePromptToActiveElement(promptText) {
  let target = document.activeElement;

  // Try to restore focus if active element is body or not editable
  if (!target || !(target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable)) {
    if (
      lastActiveElement &&
      (lastActiveElement.tagName === 'TEXTAREA' ||
        lastActiveElement.tagName === 'INPUT' ||
        lastActiveElement.isContentEditable)
    ) {
      lastActiveElement.focus();
      target = document.activeElement;
    }
  }

  if (!target || !(target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable)) {
    showPageToast('No active input or editable field to insert the prompt.', true);
    return;
  }

  if (target.isContentEditable) {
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

      if (!target.dispatchEvent(pasteEvent)) {
        handled = true;
      }
    } catch {
      // Proceed to fallback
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
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? target.value.length;
    const before = target.value.slice(0, start);
    const after = target.value.slice(end);
    target.value = before + promptText + after;
    const pos = start + promptText.length;
    target.selectionStart = target.selectionEnd = pos;
    target.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

// ---------- Safe DOM Highlight Helpers ----------
function appendHighlightedText(container, text, query) {
  const str = String(text || '');
  if (!query) {
    container.textContent = str;
    return;
  }

  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = str.split(regex);

  parts.forEach((part, idx) => {
    if (!part) return;
    if (idx % 2 === 1) {
      const mark = document.createElement('mark');
      mark.className = 'match-highlight';
      mark.textContent = part;
      container.appendChild(mark);
    } else {
      container.appendChild(document.createTextNode(part));
    }
  });
}

function appendPreviewWithTokens(container, text) {
  container.textContent = '';
  const str = String(text || '');
  if (!str.trim()) {
    const empty = document.createElement('span');
    empty.className = 'preview-empty';
    empty.textContent = '(Empty prompt body)';
    container.appendChild(empty);
    return;
  }

  const parts = str.split(TOKEN_REGEX);
  parts.forEach((part, idx) => {
    if (!part) return;
    if (idx % 2 === 1) {
      const pill = document.createElement('span');
      pill.className = 'preview-token';
      pill.textContent = part;
      container.appendChild(pill);
    } else {
      container.appendChild(document.createTextNode(part));
    }
  });
}

function countTokens(text) {
  const m = String(text || '').match(TOKEN_REGEX);
  return m ? new Set(m).size : 0;
}

// ---------- Overlay Creation ----------
function resolveThemeClass(themePref) {
  if (themePref === 'dark') return 'theme-dark';
  if (themePref === 'light') return 'theme-light';
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  return prefersDark ? 'theme-dark' : 'theme-light';
}

function createOverlay() {
  if (overlayHost) return;

  overlayHost = document.createElement('div');
  overlayHost.id = 'ups-prompt-picker-host';
  overlayHost.style.position = 'fixed';
  overlayHost.style.top = '0';
  overlayHost.style.left = '0';
  overlayHost.style.width = '100%';
  overlayHost.style.height = '100%';
  overlayHost.style.zIndex = '2147483647';
  overlayHost.style.pointerEvents = 'none';

  shadowRoot = overlayHost.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = `
    .overlay-backdrop {
      --p-canvas: #f6f8fa;
      --p-surface: #ffffff;
      --p-elevated: #edf2f7;
      --p-border: #dce4ec;
      --p-border-strong: #c2d0de;
      --p-text: #1c2936;
      --p-muted: #5b6d7e;
      --p-subtle: #7c8fa2;
      --p-brand: #3b74a1;
      --p-brand-soft: #e8f1f8;
      --p-brand-ink: #1f4e73;
      --p-mark-bg: #fef08a;
      --p-mark-text: #1c2936;
      --p-shadow: 0 22px 54px rgba(15, 23, 42, 0.24), 0 4px 12px rgba(15, 23, 42, 0.1);

      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.36);
      backdrop-filter: blur(4px);
      -webkit-backdrop-filter: blur(4px);
      display: flex;
      align-items: flex-start;
      justify-content: center;
      padding: 10vh 16px 16px;
      pointer-events: auto;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Helvetica, Arial, sans-serif;
      box-sizing: border-box;
      -webkit-font-smoothing: antialiased;
    }

    .overlay-backdrop.theme-dark {
      --p-canvas: #12181f;
      --p-surface: #1a232d;
      --p-elevated: #23303e;
      --p-border: #2b3948;
      --p-border-strong: #3c4f63;
      --p-text: #edf2f7;
      --p-muted: #98aabd;
      --p-subtle: #6e8296;
      --p-brand: #5d92ba;
      --p-brand-soft: rgba(93, 146, 186, 0.18);
      --p-brand-ink: #a3cbe8;
      --p-mark-bg: rgba(93, 146, 186, 0.38);
      --p-mark-text: #ffffff;
      --p-shadow: 0 26px 64px rgba(0, 0, 0, 0.56), 0 4px 16px rgba(0, 0, 0, 0.36);
      background: rgba(6, 10, 16, 0.54);
    }

    .overlay-backdrop *,
    .overlay-backdrop *::before,
    .overlay-backdrop *::after {
      box-sizing: border-box;
    }

    .picker-container {
      width: 680px;
      max-width: 100%;
      background: var(--p-surface);
      color: var(--p-text);
      border-radius: 12px;
      border: 1px solid var(--p-border-strong);
      box-shadow: var(--p-shadow);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      animation: upsPaletteIn 0.13s ease-out;
    }

    @keyframes upsPaletteIn {
      from { opacity: 0; transform: translateY(-8px) scale(0.985); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }

    .picker-header {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 12px 14px;
      border-bottom: 1px solid var(--p-border);
      background: var(--p-surface);
    }

    .picker-search-icon {
      color: var(--p-brand);
      flex-shrink: 0;
      display: flex;
    }

    .picker-input {
      flex: 1;
      min-width: 0;
      border: none;
      outline: none;
      background: transparent;
      color: var(--p-text);
      font-size: 15px;
      line-height: 1.4;
      padding: 0;
    }

    .picker-input::placeholder {
      color: var(--p-subtle);
    }

    .picker-count {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11.5px;
      color: var(--p-subtle);
      flex-shrink: 0;
    }

    .picker-esc-btn {
      padding: 2px 7px;
      border-radius: 5px;
      border: 1px solid var(--p-border);
      background: var(--p-elevated);
      color: var(--p-muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11px;
      cursor: pointer;
      flex-shrink: 0;
    }

    .picker-esc-btn:hover {
      color: var(--p-text);
      border-color: var(--p-border-strong);
    }

    .picker-body {
      display: grid;
      grid-template-columns: 1.15fr 1fr;
      min-height: 280px;
      max-height: 360px;
    }

    .picker-list {
      margin: 0;
      padding: 6px;
      list-style: none;
      overflow-y: auto;
      background: var(--p-surface);
      border-right: 1px solid var(--p-border);
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .picker-preview-pane {
      padding: 14px;
      background: var(--p-canvas);
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .picker-list::-webkit-scrollbar,
    .picker-preview-pane::-webkit-scrollbar {
      width: 6px;
    }

    .picker-list::-webkit-scrollbar-track,
    .picker-preview-pane::-webkit-scrollbar-track {
      background: transparent;
    }

    .picker-list::-webkit-scrollbar-thumb,
    .picker-preview-pane::-webkit-scrollbar-thumb {
      background: var(--p-border-strong);
      border-radius: 999px;
    }

    .picker-item {
      padding: 9px 10px;
      border-radius: 8px;
      cursor: pointer;
      border-left: 3px solid transparent;
      display: flex;
      flex-direction: column;
      gap: 3px;
      transition: background-color 0.1s ease;
    }

    .picker-item.selected {
      background: var(--p-brand-soft);
      border-left-color: var(--p-brand);
    }

    .item-top-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-width: 0;
    }

    .item-title {
      font-weight: 600;
      font-size: 13.5px;
      color: var(--p-text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .item-folder-pill {
      flex-shrink: 0;
      padding: 1px 7px;
      border-radius: 999px;
      background: var(--p-elevated);
      color: var(--p-muted);
      font-size: 11px;
      font-weight: 500;
      max-width: 110px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .item-preview {
      font-size: 12px;
      color: var(--p-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .match-highlight {
      background: var(--p-mark-bg);
      color: var(--p-mark-text);
      border-radius: 2px;
      padding: 0 1px;
    }

    .picker-empty {
      padding: 40px 18px;
      text-align: center;
      color: var(--p-muted);
      font-size: 13px;
      line-height: 1.5;
    }

    .preview-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .preview-folder {
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--p-brand-soft);
      color: var(--p-brand-ink);
      font-size: 11px;
      font-weight: 600;
    }

    .preview-tokens-info {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11px;
      color: var(--p-subtle);
    }

    .preview-title {
      font-size: 13.5px;
      font-weight: 600;
      color: var(--p-text);
      word-break: break-word;
    }

    .preview-body {
      font-size: 12.5px;
      line-height: 1.55;
      color: var(--p-muted);
      white-space: pre-wrap;
      word-break: break-word;
    }

    .preview-empty {
      font-style: italic;
      color: var(--p-subtle);
    }

    .preview-token {
      display: inline-block;
      padding: 0 5px;
      border-radius: 4px;
      background: var(--p-brand-soft);
      color: var(--p-brand-ink);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11.5px;
    }

    .picker-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 8px 14px;
      background: var(--p-canvas);
      border-top: 1px solid var(--p-border);
      font-size: 11.5px;
      color: var(--p-muted);
    }

    .footer-hints {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
    }

    .hint {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }

    .hint kbd {
      padding: 1px 5px;
      border-radius: 4px;
      background: var(--p-surface);
      border: 1px solid var(--p-border);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11px;
      color: var(--p-text);
    }

    .footer-brand {
      font-weight: 500;
      color: var(--p-subtle);
      flex-shrink: 0;
    }

    @media (max-width: 620px) {
      .picker-body {
        grid-template-columns: 1fr;
      }
      .picker-list {
        border-right: none;
      }
      .picker-preview-pane {
        display: none;
      }
      .footer-brand {
        display: none;
      }
    }
  `;

  shadowRoot.appendChild(style);

  const backdrop = document.createElement('div');
  backdrop.className = 'overlay-backdrop';
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeOverlay();
  });

  const container = document.createElement('div');
  container.className = 'picker-container';
  container.setAttribute('role', 'dialog');
  container.setAttribute('aria-label', 'Quick Prompt Picker');

  // Header
  const header = document.createElement('div');
  header.className = 'picker-header';

  const searchIcon = document.createElement('span');
  searchIcon.className = 'picker-search-icon';
  searchIcon.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

  const input = document.createElement('input');
  input.className = 'picker-input';
  input.type = 'text';
  input.placeholder = 'Search prompts by title, folder, or content...';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', 'ups-picker-listbox');
  input.addEventListener('input', (e) => filterPrompts(e.target.value));
  input.addEventListener('keydown', handleKeydown);

  const count = document.createElement('span');
  count.className = 'picker-count';

  const escBtn = document.createElement('button');
  escBtn.type = 'button';
  escBtn.className = 'picker-esc-btn';
  escBtn.textContent = 'Esc';
  escBtn.title = 'Close picker';
  escBtn.addEventListener('click', closeOverlay);

  header.appendChild(searchIcon);
  header.appendChild(input);
  header.appendChild(count);
  header.appendChild(escBtn);

  // Split Body
  const body = document.createElement('div');
  body.className = 'picker-body';

  const list = document.createElement('ul');
  list.id = 'ups-picker-listbox';
  list.className = 'picker-list';
  list.setAttribute('role', 'listbox');

  const previewPane = document.createElement('div');
  previewPane.className = 'picker-preview-pane';

  const previewMeta = document.createElement('div');
  previewMeta.className = 'preview-meta';
  const previewFolder = document.createElement('span');
  previewFolder.className = 'preview-folder';
  const previewTokensInfo = document.createElement('span');
  previewTokensInfo.className = 'preview-tokens-info';
  previewMeta.appendChild(previewFolder);
  previewMeta.appendChild(previewTokensInfo);

  const previewTitle = document.createElement('div');
  previewTitle.className = 'preview-title';
  const previewBody = document.createElement('div');
  previewBody.className = 'preview-body';

  previewPane.appendChild(previewMeta);
  previewPane.appendChild(previewTitle);
  previewPane.appendChild(previewBody);

  body.appendChild(list);
  body.appendChild(previewPane);

  // Footer
  const footer = document.createElement('div');
  footer.className = 'picker-footer';
  footer.innerHTML = `
    <div class="footer-hints">
      <span class="hint"><kbd>↑↓</kbd> Navigate</span>
      <span class="hint"><kbd>↵</kbd> Insert</span>
      <span class="hint"><kbd>Tab</kbd> Copy</span>
      <span class="hint"><kbd>Esc</kbd> Close</span>
    </div>
    <span class="footer-brand">Universal Prompt Saver</span>
  `;

  container.appendChild(header);
  container.appendChild(body);
  container.appendChild(footer);
  backdrop.appendChild(container);
  shadowRoot.appendChild(backdrop);

  // Expose internal handles
  overlayHost.backdrop = backdrop;
  overlayHost.input = input;
  overlayHost.count = count;
  overlayHost.list = list;
  overlayHost.previewFolder = previewFolder;
  overlayHost.previewTokensInfo = previewTokensInfo;
  overlayHost.previewTitle = previewTitle;
  overlayHost.previewBody = previewBody;

  // Isolate keyboard/input events so host sites cannot hijack them
  ['keydown', 'keyup', 'keypress', 'input'].forEach((evt) => {
    overlayHost.addEventListener(evt, (e) => e.stopPropagation());
  });
}

function handleFocusSteal(e) {
  if (!overlayHost) return;
  const path = e.composedPath();
  const isInside = path.includes(overlayHost) || (shadowRoot && path.includes(shadowRoot));

  if (!isInside) {
    e.stopPropagation();
    e.preventDefault();
    if (overlayHost.input) overlayHost.input.focus();
  }
}

function showOverlay() {
  lastActiveElement = document.activeElement;
  if (lastActiveElement && typeof lastActiveElement.blur === 'function') {
    lastActiveElement.blur();
  }

  createOverlay();
  document.body.appendChild(overlayHost);
  document.addEventListener('focus', handleFocusSteal, true);

  overlayHost.input.value = '';
  currentQuery = '';
  overlayHost.input.focus();

  chrome.storage.local.get({ prompts: [], [STORAGE_KEY_THEME]: 'auto' }, (data) => {
    const themeClass = resolveThemeClass(data[STORAGE_KEY_THEME]);
    overlayHost.backdrop.classList.remove('theme-light', 'theme-dark');
    overlayHost.backdrop.classList.add(themeClass);

    prompts = Array.isArray(data.prompts) ? data.prompts : [];
    filterPrompts('');

    // Reclaim focus on aggressive SPA editors (Jira, Notion, etc.)
    for (let i = 1; i <= 5; i++) {
      setTimeout(() => {
        if (overlayHost && overlayHost.parentNode && overlayHost.input) {
          overlayHost.input.focus();
        }
      }, i * 50);
    }
  });
}

function closeOverlay() {
  document.removeEventListener('focus', handleFocusSteal, true);
  if (overlayHost && overlayHost.parentNode) {
    overlayHost.parentNode.removeChild(overlayHost);
  }
  if (lastActiveElement && typeof lastActiveElement.focus === 'function') {
    lastActiveElement.focus();
  }
}

function filterPrompts(query) {
  currentQuery = (query || '').trim();
  const q = currentQuery.toLowerCase();

  const matches = prompts.filter((p) => {
    const title = (p.title || '').toLowerCase();
    const body = (p.prompt || '').toLowerCase();
    const folder = (p.folder || DEFAULT_FOLDER).toLowerCase();
    return title.includes(q) || body.includes(q) || folder.includes(q);
  });

  // Prioritize title matches first when searching, then alphabetical
  matches.sort((a, b) => {
    if (q) {
      const aTitle = (a.title || '').toLowerCase().includes(q) ? 0 : 1;
      const bTitle = (b.title || '').toLowerCase().includes(q) ? 0 : 1;
      if (aTitle !== bTitle) return aTitle - bTitle;
    }
    return (a.title || '').localeCompare(b.title || '');
  });

  filteredPrompts = matches;
  selectedIndex = 0;
  renderList();
}

function renderPreview() {
  const p = filteredPrompts[selectedIndex];
  if (!p) {
    overlayHost.previewFolder.textContent = '—';
    overlayHost.previewTokensInfo.textContent = '';
    overlayHost.previewTitle.textContent = prompts.length === 0 ? 'No prompts yet' : 'No selection';
    overlayHost.previewBody.textContent =
      prompts.length === 0
        ? 'Open the Universal Prompt Saver extension popup from your toolbar to create your first prompt.'
        : 'Try a different keyword to preview matching prompts.';
    return;
  }

  const folder = (p.folder && p.folder.trim()) ? p.folder.trim() : DEFAULT_FOLDER;
  const numTokens = countTokens(p.prompt);
  overlayHost.previewFolder.textContent = folder;
  overlayHost.previewTokensInfo.textContent =
    numTokens > 0 ? `${numTokens} ${numTokens === 1 ? 'token' : 'tokens'}` : 'Static text';
  overlayHost.previewTitle.textContent = p.title || '(untitled)';
  appendPreviewWithTokens(overlayHost.previewBody, p.prompt || '');
}

function renderList() {
  const list = overlayHost.list;
  list.innerHTML = '';

  const total = filteredPrompts.length;
  overlayHost.count.textContent = `${total} ${total === 1 ? 'prompt' : 'prompts'}`;

  if (total === 0) {
    const empty = document.createElement('li');
    empty.className = 'picker-empty';
    empty.textContent =
      prompts.length === 0
        ? 'No prompts saved yet. Click the extension icon to add your first prompt.'
        : `No prompts matching "${currentQuery}".`;
    list.appendChild(empty);
    overlayHost.input.removeAttribute('aria-activedescendant');
    renderPreview();
    return;
  }

  filteredPrompts.forEach((p, index) => {
    const isSelected = index === selectedIndex;
    const li = document.createElement('li');
    li.id = `ups-picker-opt-${index}`;
    li.className = `picker-item${isSelected ? ' selected' : ''}`;
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(isSelected));
    li.addEventListener('click', () => selectPrompt(index));
    li.addEventListener('mouseenter', () => {
      if (selectedIndex !== index) {
        selectedIndex = index;
        updateSelection();
      }
    });

    const topRow = document.createElement('div');
    topRow.className = 'item-top-row';

    const title = document.createElement('div');
    title.className = 'item-title';
    appendHighlightedText(title, p.title || '(untitled)', currentQuery);

    const folder = document.createElement('span');
    folder.className = 'item-folder-pill';
    folder.textContent = (p.folder && p.folder.trim()) ? p.folder.trim() : DEFAULT_FOLDER;

    topRow.appendChild(title);
    topRow.appendChild(folder);

    const preview = document.createElement('div');
    preview.className = 'item-preview';
    const singleLine = (p.prompt || '').replace(/\s+/g, ' ').trim();
    appendHighlightedText(preview, singleLine || '(empty)', currentQuery);

    li.appendChild(topRow);
    li.appendChild(preview);
    list.appendChild(li);
  });

  overlayHost.input.setAttribute('aria-activedescendant', `ups-picker-opt-${selectedIndex}`);
  const selected = list.children[selectedIndex];
  if (selected) {
    selected.scrollIntoView({ block: 'nearest' });
  }
  renderPreview();
}

function updateSelection() {
  const list = overlayHost.list;
  Array.from(list.children).forEach((li, idx) => {
    const isSelected = idx === selectedIndex;
    li.classList.toggle('selected', isSelected);
    li.setAttribute('aria-selected', String(isSelected));
  });
  if (filteredPrompts[selectedIndex]) {
    overlayHost.input.setAttribute('aria-activedescendant', `ups-picker-opt-${selectedIndex}`);
  }
  renderPreview();
}

function handleKeydown(e) {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (filteredPrompts.length === 0) return;
    selectedIndex = (selectedIndex + 1) % filteredPrompts.length;
    updateSelection();
    const selected = overlayHost.list.children[selectedIndex];
    if (selected) selected.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (filteredPrompts.length === 0) return;
    selectedIndex = (selectedIndex - 1 + filteredPrompts.length) % filteredPrompts.length;
    updateSelection();
    const selected = overlayHost.list.children[selectedIndex];
    if (selected) selected.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    selectPrompt(selectedIndex);
  } else if (e.key === 'Tab') {
    e.preventDefault();
    copyPrompt(selectedIndex);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeOverlay();
  }
}

function selectPrompt(index) {
  const p = filteredPrompts[index];
  if (!p) return;
  closeOverlay();
  setTimeout(async () => {
    const text = await expandTokens(p.prompt || '');
    pastePromptToActiveElement(text);
  }, 50);
}

function copyPrompt(index) {
  const p = filteredPrompts[index];
  if (!p) return;
  closeOverlay();
  setTimeout(async () => {
    try {
      const text = await expandTokens(p.prompt || '');
      await navigator.clipboard.writeText(text);
      showPageToast(`Copied "${p.title || 'prompt'}" to clipboard.`);
    } catch {
      showPageToast('Could not copy prompt to clipboard.', true);
    }
  }, 30);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'togglePromptPicker') {
    if (document.getElementById('ups-prompt-picker-host')) {
      closeOverlay();
      return;
    }
    const active = document.activeElement;
    const activeIsEditable = Boolean(
      active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT' || active.isContentEditable)
    );
    // Avoid opening duplicate overlays across multiple frames on the same tab
    if (window !== window.top && !activeIsEditable) return;
    if (window === window.top && active && active.tagName === 'IFRAME') return;
    showOverlay();
  }
});

// ---------- Text Trigger Listener (default ",, ", customizable) ----------
document.addEventListener(
  'input',
  (e) => {
    if (!activeTrigger) return;
    const el = e.target;
    if (!el) return;

    const triggerSeq = `${activeTrigger} `;
    const seqLen = triggerSeq.length;

    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      const val = el.value;
      const end = el.selectionEnd;
      if (end === null || end < seqLen) return;

      if (val.slice(end - seqLen, end) === triggerSeq) {
        el.value = val.slice(0, end - seqLen) + val.slice(end);
        el.selectionStart = el.selectionEnd = end - seqLen;
        showOverlay();
      }
    } else if (el.isContentEditable) {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      const node = range.endContainer;
      const offset = range.endOffset;

      if (node.nodeType === Node.TEXT_NODE && offset >= seqLen) {
        const text = node.textContent;
        if (text.slice(offset - seqLen, offset) === triggerSeq) {
          node.textContent = text.slice(0, offset - seqLen) + text.slice(offset);

          const newRange = document.createRange();
          newRange.setStart(node, offset - seqLen);
          newRange.setEnd(node, offset - seqLen);
          sel.removeAllRanges();
          sel.addRange(newRange);

          showOverlay();
        }
      }
    }
  },
  true
);
