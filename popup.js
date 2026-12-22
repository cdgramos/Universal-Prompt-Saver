/* popup.js — Library-first UI, dedicated editor, token chips, undo toast, safe import, theme sync */

const DEFAULT_FOLDER = 'Ungrouped';
const DEFAULT_TRIGGER = ',,';
const STORAGE_KEY_PROMPTS = 'prompts';
const STORAGE_KEY_THEME = 'ups_theme';
const STORAGE_KEY_COLLAPSED = 'ups_collapsedFolders';
const STORAGE_KEY_TRIGGER = 'ups_trigger';

const AVAILABLE_TOKENS = [
  { token: '{{date}}', description: 'Current date (YYYY-MM-DD)' },
  { token: '{{time}}', description: 'Current time (HH:MM)' },
  { token: '{{datetime}}', description: 'Date & time (YYYY-MM-DD HH:MM)' },
  { token: '{{weekday}}', description: 'Day of the week' },
  { token: '{{clipboard}}', description: 'Current clipboard text' },
  { token: '{{selection}}', description: 'Currently highlighted text' },
  { token: '{{iso}}', description: 'ISO 8601 timestamp (UTC)' },
  { token: '{{seconds}}', description: 'Current seconds (SS)' }
];

const SVG_ICONS = {
  chevron:
    '<svg class="folder-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  copy:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  check:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
  edit:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  trash:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>',
  emptyDoc:
    '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>',
  emptySearch:
    '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>'
};

// ---------- DOM Elements ----------
const viewLibrary = document.getElementById('viewLibrary');
const viewEditor = document.getElementById('viewEditor');

const promptCount = document.getElementById('promptCount');
const btnNewPrompt = document.getElementById('btnNewPrompt');
const btnThemeToggle = document.getElementById('btnThemeToggle');
const btnMoreMenu = document.getElementById('btnMoreMenu');
const moreMenu = document.getElementById('moreMenu');
const btnTriggerSettings = document.getElementById('btnTriggerSettings');
const exportPromptsBtn = document.getElementById('exportPrompts');
const importPromptsBtn = document.getElementById('importPrompts');
const importFileInput = document.getElementById('importFile');

const searchBarSection = document.getElementById('searchBarSection');
const searchInput = document.getElementById('searchInput');
const clearSearchBtn = document.getElementById('clearSearchBtn');
const searchShortcutHint = document.getElementById('searchShortcutHint');
const folderPills = document.getElementById('folderPills');
const groupedList = document.getElementById('groupedList');
const footerTriggerBtn = document.getElementById('footerTriggerBtn');
const footerTriggerDisplay = document.getElementById('footerTriggerDisplay');
const footerTriggerKbd = document.getElementById('footerTriggerKbd');
const appVersion = document.getElementById('appVersion');

const btnEditorBack = document.getElementById('btnEditorBack');
const editorHeading = document.getElementById('editorHeading');
const btnEditorDelete = document.getElementById('btnEditorDelete');
const editorHeaderSpacer = document.getElementById('editorHeaderSpacer');
const promptForm = document.getElementById('promptForm');
const newTitle = document.getElementById('newTitle');
const titleError = document.getElementById('titleError');
const newFolder = document.getElementById('newFolder');
const folderSuggestions = document.getElementById('folderSuggestions');
const newPrompt = document.getElementById('newPrompt');
const charCount = document.getElementById('charCount');
const tokenChips = document.getElementById('tokenChips');
const btnCancelEdit = document.getElementById('btnCancelEdit');
const savePromptLabel = document.getElementById('savePromptLabel');

const importModal = document.getElementById('importModal');
const importModalDesc = document.getElementById('importModalDesc');
const btnCloseImportModal = document.getElementById('btnCloseImportModal');
const btnImportMerge = document.getElementById('btnImportMerge');
const btnImportReplace = document.getElementById('btnImportReplace');

const triggerModal = document.getElementById('triggerModal');
const btnCloseTriggerModal = document.getElementById('btnCloseTriggerModal');
const triggerForm = document.getElementById('triggerForm');
const customTriggerInput = document.getElementById('customTriggerInput');
const triggerError = document.getElementById('triggerError');
const triggerPresetButtons = Array.from(document.querySelectorAll('.trigger-preset-btn'));

const toast = document.getElementById('toast');
const toastMessage = document.getElementById('toastMessage');
const toastUndo = document.getElementById('toastUndo');

// ---------- State ----------
let prompts = [];
let activeFolderFilter = 'ALL';
let collapsedFolders = new Set();
let activeTrigger = DEFAULT_TRIGGER;
let editingId = null;
let pendingImportList = null;
let lastDeleted = null;
let toastTimer = null;

// ---------- Helpers ----------
function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `ups_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function normalizeFolder(folder) {
  const value = (folder || '').trim();
  if (!value || value.toLowerCase() === 'ungrouped') return DEFAULT_FOLDER;
  return value;
}

function normalizePrompt(p) {
  return {
    id: (p && typeof p.id === 'string' && p.id.trim()) ? p.id.trim() : generateId(),
    title: (p && typeof p.title === 'string') ? p.title.trim() : '',
    prompt: (p && typeof p.prompt === 'string') ? p.prompt : '',
    folder: normalizeFolder(p && p.folder)
  };
}

function extractTokens(text) {
  const matches = String(text || '').match(/\{\{(date|time|seconds|datetime|iso|weekday|clipboard|selection)\}\}/g);
  return matches ? Array.from(new Set(matches)) : [];
}

function groupByFolder(list) {
  const groups = {};
  list.forEach((p) => {
    const folder = normalizeFolder(p.folder);
    if (!groups[folder]) groups[folder] = [];
    groups[folder].push(p);
  });
  Object.keys(groups).forEach((k) => {
    groups[k].sort((a, b) => a.title.localeCompare(b.title));
  });
  return groups;
}

// ---------- Theme Management ----------
function getSystemTheme() {
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(preference) {
  const root = document.documentElement;
  if (preference === 'light' || preference === 'dark') {
    root.setAttribute('data-theme', preference);
    root.setAttribute('data-resolved-theme', preference);
  } else {
    root.removeAttribute('data-theme');
    root.setAttribute('data-resolved-theme', getSystemTheme());
  }
}

function initTheme() {
  applyTheme('auto');
  chrome.storage.local.get({ [STORAGE_KEY_THEME]: 'auto' }, (data) => {
    applyTheme(data[STORAGE_KEY_THEME]);
  });

  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (!document.documentElement.hasAttribute('data-theme')) {
        applyTheme('auto');
      }
    });
  }
}

function toggleTheme() {
  const currentResolved = document.documentElement.getAttribute('data-resolved-theme') || getSystemTheme();
  const next = currentResolved === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  chrome.storage.local.set({ [STORAGE_KEY_THEME]: next });
}

// ---------- Toast ----------
function showToast(message, options = {}) {
  clearTimeout(toastTimer);
  toastMessage.textContent = message;
  const allowUndo = Boolean(options.undo);
  toastUndo.classList.toggle('hidden', !allowUndo);
  toast.classList.remove('hidden');

  toastTimer = setTimeout(() => {
    toast.classList.add('hidden');
    if (allowUndo) lastDeleted = null;
  }, allowUndo ? 5000 : 2800);
}

// ---------- Storage Persistence ----------
function persistPrompts(nextList, options = {}) {
  const normalized = nextList.map(normalizePrompt);
  prompts = normalized;
  chrome.storage.local.set({ [STORAGE_KEY_PROMPTS]: normalized }, () => {
    renderLibrary();
    chrome.runtime.sendMessage({ type: 'updatePrompts', prompts: normalized }, () => {
      // Ignore error if service worker is waking up
      void chrome.runtime.lastError;
    });
    if (options.toast) {
      showToast(options.toast, { undo: options.undo });
    }
  });
}

function persistCollapsedFolders() {
  chrome.storage.local.set({ [STORAGE_KEY_COLLAPSED]: Array.from(collapsedFolders) });
}

function loadInitialData() {
  chrome.storage.local.get(
    { [STORAGE_KEY_PROMPTS]: [], [STORAGE_KEY_COLLAPSED]: [], [STORAGE_KEY_TRIGGER]: DEFAULT_TRIGGER },
    (data) => {
      const raw = Array.isArray(data[STORAGE_KEY_PROMPTS]) ? data[STORAGE_KEY_PROMPTS] : [];
      const needsIdMigration = raw.some((item) => !item || typeof item.id !== 'string' || !item.id.trim());
      prompts = raw.map(normalizePrompt);

      if (Array.isArray(data[STORAGE_KEY_COLLAPSED])) {
        collapsedFolders = new Set(data[STORAGE_KEY_COLLAPSED]);
      }

      activeTrigger = typeof data[STORAGE_KEY_TRIGGER] === 'string' ? data[STORAGE_KEY_TRIGGER] : DEFAULT_TRIGGER;
      updateFooterTrigger();

      if (needsIdMigration && prompts.length > 0) {
        chrome.storage.local.set({ [STORAGE_KEY_PROMPTS]: prompts });
      }

      renderLibrary();
    }
  );
}

// ---------- Folder Suggestions & Pills ----------
function refreshFolderSuggestions() {
  const set = new Set(prompts.map((p) => normalizeFolder(p.folder)));
  set.add(DEFAULT_FOLDER);
  folderSuggestions.innerHTML = '';
  Array.from(set)
    .sort((a, b) => a.localeCompare(b))
    .forEach((folder) => {
      const opt = document.createElement('option');
      opt.value = folder;
      folderSuggestions.appendChild(opt);
    });
}

function renderFolderPills() {
  const counts = {};
  prompts.forEach((p) => {
    const f = normalizeFolder(p.folder);
    counts[f] = (counts[f] || 0) + 1;
  });

  const sortedFolders = Object.keys(counts).sort((a, b) => a.localeCompare(b));
  if (activeFolderFilter !== 'ALL' && !counts[activeFolderFilter]) {
    activeFolderFilter = 'ALL';
  }

  folderPills.innerHTML = '';

  const createPill = (label, key, count) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `folder-pill${activeFolderFilter === key ? ' active' : ''}`;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(activeFolderFilter === key));

    const nameSpan = document.createElement('span');
    nameSpan.textContent = label;
    const countSpan = document.createElement('span');
    countSpan.className = 'folder-pill-count';
    countSpan.textContent = String(count);

    btn.appendChild(nameSpan);
    btn.appendChild(countSpan);

    btn.addEventListener('click', () => {
      activeFolderFilter = key;
      renderLibrary();
    });
    folderPills.appendChild(btn);
  };

  createPill('All', 'ALL', prompts.length);
  sortedFolders.forEach((folder) => createPill(folder, folder, counts[folder]));
}

// ---------- Library Rendering ----------
function renderEmptyLibrary() {
  groupedList.innerHTML = '';
  const container = document.createElement('div');
  container.className = 'empty-state';

  const icon = document.createElement('div');
  icon.className = 'empty-icon';
  icon.innerHTML = SVG_ICONS.emptyDoc;

  const title = document.createElement('h2');
  title.className = 'empty-title';
  title.textContent = 'No prompts saved yet';

  const desc = document.createElement('p');
  desc.className = 'empty-desc';
  desc.textContent = activeTrigger
    ? `Save reusable prompts with dynamic tokens and insert them anywhere via right-click, "${activeTrigger} ", or Alt+Shift+P.`
    : 'Save reusable prompts with dynamic tokens and insert them anywhere via right-click or Alt+Shift+P.';

  const cta = document.createElement('button');
  cta.type = 'button';
  cta.className = 'btn btn-primary';
  cta.textContent = 'Create your first prompt';
  cta.addEventListener('click', () => openEditor(null));

  container.appendChild(icon);
  container.appendChild(title);
  container.appendChild(desc);
  container.appendChild(cta);
  groupedList.appendChild(container);
}

function renderEmptySearch(query) {
  groupedList.innerHTML = '';
  const container = document.createElement('div');
  container.className = 'empty-state';

  const icon = document.createElement('div');
  icon.className = 'empty-icon';
  icon.innerHTML = SVG_ICONS.emptySearch;

  const title = document.createElement('h2');
  title.className = 'empty-title';
  title.textContent = 'No matching prompts';

  const desc = document.createElement('p');
  desc.className = 'empty-desc';
  desc.textContent = query
    ? `Nothing matched "${query}". Try a different keyword or switch folders.`
    : 'No prompts in this folder.';

  const cta = document.createElement('button');
  cta.type = 'button';
  cta.className = 'btn btn-secondary btn-sm';
  cta.textContent = 'Reset filters';
  cta.addEventListener('click', () => {
    searchInput.value = '';
    activeFolderFilter = 'ALL';
    renderLibrary();
    searchInput.focus();
  });

  container.appendChild(icon);
  container.appendChild(title);
  container.appendChild(desc);
  container.appendChild(cta);
  groupedList.appendChild(container);
}

function createPromptCard(p) {
  const li = document.createElement('li');
  li.className = 'prompt-card';

  const main = document.createElement('div');
  main.className = 'prompt-card-main';

  const header = document.createElement('div');
  header.className = 'prompt-card-header';

  const title = document.createElement('span');
  title.className = 'prompt-title';
  title.textContent = p.title || '(untitled)';
  header.appendChild(title);

  const tokens = extractTokens(p.prompt);
  if (tokens.length > 0) {
    const badge = document.createElement('span');
    badge.className = 'token-badge';
    badge.title = `Tokens: ${tokens.join(', ')}`;
    badge.textContent = `${tokens.length} ${tokens.length === 1 ? 'token' : 'tokens'}`;
    header.appendChild(badge);
  }

  const preview = document.createElement('p');
  if (p.prompt && p.prompt.trim()) {
    preview.className = 'prompt-preview';
    preview.textContent = p.prompt.trim();
  } else {
    preview.className = 'prompt-preview prompt-preview-empty';
    preview.textContent = 'Empty prompt body';
  }

  main.appendChild(header);
  main.appendChild(preview);

  const actions = document.createElement('div');
  actions.className = 'row-actions';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'icon-btn icon-btn-sm';
  copyBtn.title = 'Copy prompt';
  copyBtn.setAttribute('aria-label', `Copy ${p.title || 'prompt'}`);
  copyBtn.innerHTML = SVG_ICONS.copy;
  copyBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(p.prompt || '');
      copyBtn.innerHTML = SVG_ICONS.check;
      copyBtn.classList.add('icon-btn-success');
      showToast(`Copied "${p.title || 'prompt'}" to clipboard.`);
      setTimeout(() => {
        copyBtn.innerHTML = SVG_ICONS.copy;
        copyBtn.classList.remove('icon-btn-success');
      }, 1400);
    } catch {
      showToast('Could not access clipboard.');
    }
  });

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'icon-btn icon-btn-sm';
  editBtn.title = 'Edit prompt';
  editBtn.setAttribute('aria-label', `Edit ${p.title || 'prompt'}`);
  editBtn.innerHTML = SVG_ICONS.edit;
  editBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openEditor(p);
  });

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'icon-btn icon-btn-sm icon-btn-danger';
  delBtn.title = 'Delete prompt';
  delBtn.setAttribute('aria-label', `Delete ${p.title || 'prompt'}`);
  delBtn.innerHTML = SVG_ICONS.trash;
  delBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    deletePromptById(p.id);
  });

  actions.appendChild(copyBtn);
  actions.appendChild(editBtn);
  actions.appendChild(delBtn);

  li.appendChild(main);
  li.appendChild(actions);

  // Clicking the card opens the editor for fast inspection/editing
  li.addEventListener('click', () => openEditor(p));

  return li;
}

function renderLibrary() {
  const count = prompts.length;
  promptCount.textContent = `${count} ${count === 1 ? 'prompt' : 'prompts'}`;
  refreshFolderSuggestions();

  if (count === 0) {
    searchBarSection.classList.add('hidden');
    renderEmptyLibrary();
    return;
  }

  searchBarSection.classList.remove('hidden');
  renderFolderPills();

  const query = searchInput.value.trim().toLowerCase();
  clearSearchBtn.classList.toggle('hidden', !query);
  searchShortcutHint.classList.toggle('hidden', Boolean(query));

  const filtered = prompts.filter((p) => {
    const folder = normalizeFolder(p.folder);
    if (activeFolderFilter !== 'ALL' && folder !== activeFolderFilter) return false;
    if (!query) return true;
    return (
      p.title.toLowerCase().includes(query) ||
      p.prompt.toLowerCase().includes(query) ||
      folder.toLowerCase().includes(query)
    );
  });

  if (filtered.length === 0) {
    renderEmptySearch(searchInput.value.trim());
    return;
  }

  const groups = groupByFolder(filtered);
  const sortedFolders = Object.keys(groups).sort((a, b) => a.localeCompare(b));

  groupedList.innerHTML = '';

  sortedFolders.forEach((folder) => {
    const items = groups[folder];
    const isCollapsed = !query && collapsedFolders.has(folder);

    const section = document.createElement('section');
    section.className = `folder-section${isCollapsed ? ' collapsed' : ''}`;

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'folder-toggle';
    toggle.setAttribute('aria-expanded', String(!isCollapsed));

    const left = document.createElement('span');
    left.className = 'folder-toggle-left';
    left.innerHTML = SVG_ICONS.chevron;

    const folderLabel = document.createElement('span');
    folderLabel.className = 'folder-name';
    folderLabel.textContent = folder;
    left.appendChild(folderLabel);

    const countBadge = document.createElement('span');
    countBadge.className = 'folder-count-badge';
    countBadge.textContent = String(items.length);

    toggle.appendChild(left);
    toggle.appendChild(countBadge);
    toggle.addEventListener('click', () => {
      if (collapsedFolders.has(folder)) {
        collapsedFolders.delete(folder);
      } else {
        collapsedFolders.add(folder);
      }
      persistCollapsedFolders();
      renderLibrary();
    });

    section.appendChild(toggle);

    if (!isCollapsed) {
      const ul = document.createElement('ul');
      ul.className = 'prompt-list';
      items.forEach((p) => ul.appendChild(createPromptCard(p)));
      section.appendChild(ul);
    }

    groupedList.appendChild(section);
  });
}

// ---------- Editor View ----------
function renderTokenChips() {
  tokenChips.innerHTML = '';
  AVAILABLE_TOKENS.forEach(({ token, description }) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'token-chip';
    chip.textContent = token;
    chip.title = description;
    chip.addEventListener('click', () => insertTokenAtCursor(token));
    tokenChips.appendChild(chip);
  });
}

function insertTokenAtCursor(token) {
  const start = newPrompt.selectionStart ?? newPrompt.value.length;
  const end = newPrompt.selectionEnd ?? newPrompt.value.length;
  newPrompt.value = newPrompt.value.slice(0, start) + token + newPrompt.value.slice(end);
  newPrompt.focus();
  const nextPos = start + token.length;
  newPrompt.selectionStart = newPrompt.selectionEnd = nextPos;
  updateCharCount();
}

function updateCharCount() {
  const len = newPrompt.value.length;
  charCount.textContent = `${len} ${len === 1 ? 'char' : 'chars'}`;
}

function clearTitleValidation() {
  titleError.classList.add('hidden');
  newTitle.classList.remove('is-invalid');
}

function openEditor(promptObj) {
  editingId = promptObj ? promptObj.id : null;
  editorHeading.textContent = promptObj ? 'Edit Prompt' : 'New Prompt';
  savePromptLabel.textContent = promptObj ? 'Update Prompt' : 'Save Prompt';

  newTitle.value = promptObj ? promptObj.title : '';
  const initialFolder = promptObj
    ? (normalizeFolder(promptObj.folder) === DEFAULT_FOLDER ? '' : promptObj.folder)
    : (activeFolderFilter !== 'ALL' && activeFolderFilter !== DEFAULT_FOLDER ? activeFolderFilter : '');
  newFolder.value = initialFolder;
  newPrompt.value = promptObj ? promptObj.prompt : '';

  clearTitleValidation();
  updateCharCount();
  refreshFolderSuggestions();

  btnEditorDelete.classList.toggle('hidden', !promptObj);
  editorHeaderSpacer.classList.toggle('hidden', Boolean(promptObj));

  viewLibrary.classList.add('hidden');
  viewEditor.classList.remove('hidden');
  viewEditor.setAttribute('aria-hidden', 'false');
  newTitle.focus();
}

function closeEditor() {
  editingId = null;
  viewEditor.classList.add('hidden');
  viewEditor.setAttribute('aria-hidden', 'true');
  viewLibrary.classList.remove('hidden');
}

function handleFormSubmit(e) {
  e.preventDefault();
  const title = newTitle.value.trim();
  const folder = normalizeFolder(newFolder.value);
  const body = newPrompt.value;

  if (!title) {
    titleError.classList.remove('hidden');
    newTitle.classList.add('is-invalid');
    newTitle.focus();
    return;
  }

  const nextList = [...prompts];
  let message = 'Prompt saved.';

  if (editingId) {
    const idx = nextList.findIndex((item) => item.id === editingId);
    if (idx >= 0) {
      nextList[idx] = { id: editingId, title, prompt: body, folder };
      message = 'Prompt updated.';
    } else {
      nextList.push({ id: generateId(), title, prompt: body, folder });
    }
  } else {
    nextList.push({ id: generateId(), title, prompt: body, folder });
  }

  closeEditor();
  persistPrompts(nextList, { toast: message });
}

function deletePromptById(id) {
  const idx = prompts.findIndex((item) => item.id === id);
  if (idx < 0) return;

  const nextList = [...prompts];
  const [removed] = nextList.splice(idx, 1);
  lastDeleted = { item: removed, index: idx };

  persistPrompts(nextList, {
    toast: `Deleted "${removed.title || 'prompt'}".`,
    undo: true
  });
}

function undoLastDelete() {
  if (!lastDeleted) return;
  const { item, index } = lastDeleted;
  lastDeleted = null;

  const nextList = [...prompts];
  const insertAt = Math.min(index, nextList.length);
  nextList.splice(insertAt, 0, item);

  toast.classList.add('hidden');
  persistPrompts(nextList, { toast: 'Prompt restored.' });
}

// ---------- Export & Safe Import ----------
function handleExport() {
  closeMoreMenu();
  const payload = prompts.map(({ title, prompt, folder }) => ({
    title,
    prompt,
    folder: normalizeFolder(folder)
  }));
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'prompts.json';
  a.click();
  URL.revokeObjectURL(url);
  showToast(`Exported ${payload.length} ${payload.length === 1 ? 'prompt' : 'prompts'}.`);
}

function openImportModal(parsedList, fileName) {
  pendingImportList = parsedList;
  const count = parsedList.length;
  importModalDesc.textContent = `Found ${count} ${count === 1 ? 'prompt' : 'prompts'} in ${fileName}. Choose how to import:`;
  importModal.classList.remove('hidden');
  btnImportMerge.focus();
}

function closeImportModal() {
  pendingImportList = null;
  importModal.classList.add('hidden');
}

function applyImport(mode) {
  if (!pendingImportList) return;
  const incoming = pendingImportList.map(normalizePrompt);
  closeImportModal();

  if (mode === 'replace') {
    persistPrompts(incoming, {
      toast: `Replaced library with ${incoming.length} ${incoming.length === 1 ? 'prompt' : 'prompts'}.`
    });
    return;
  }

  // Merge: deduplicate identical (title, folder, prompt) entries
  const existingKeys = new Set(
    prompts.map((p) => `${p.title}\u0000${normalizeFolder(p.folder)}\u0000${p.prompt}`)
  );
  let added = 0;
  const merged = [...prompts];
  incoming.forEach((item) => {
    const key = `${item.title}\u0000${normalizeFolder(item.folder)}\u0000${item.prompt}`;
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      merged.push(item);
      added++;
    }
  });

  persistPrompts(merged, {
    toast: added > 0
      ? `Merged ${added} new ${added === 1 ? 'prompt' : 'prompts'}.`
      : 'All prompts in the file already exist.'
  });
}

function handleImportFileChange() {
  const file = importFileInput.files && importFileInput.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    try {
      const json = JSON.parse(String(reader.result || ''));
      if (!Array.isArray(json)) {
        throw new Error('Expected a JSON array of prompts.');
      }
      const valid = json.filter((item) => item && typeof item === 'object');
      if (valid.length === 0) {
        showToast('No valid prompts found in file.');
        return;
      }

      // If library is currently empty, import directly without prompting Merge vs Replace
      if (prompts.length === 0) {
        persistPrompts(valid, {
          toast: `Imported ${valid.length} ${valid.length === 1 ? 'prompt' : 'prompts'}.`
        });
      } else {
        openImportModal(valid, file.name);
      }
    } catch {
      showToast('Invalid JSON file. Expected an array of prompts.');
    } finally {
      importFileInput.value = '';
    }
  };
  reader.readAsText(file);
}

// ---------- Quick Picker Trigger Settings ----------
function updateFooterTrigger() {
  if (activeTrigger) {
    footerTriggerKbd.textContent = activeTrigger;
    footerTriggerDisplay.classList.remove('hidden');
  } else {
    footerTriggerDisplay.classList.add('hidden');
  }
}

function syncTriggerModalUI(value) {
  customTriggerInput.value = value;
  triggerError.classList.add('hidden');
  customTriggerInput.classList.remove('is-invalid');
  triggerPresetButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.trigger === value);
  });
}

function openTriggerModal() {
  closeMoreMenu();
  syncTriggerModalUI(activeTrigger);
  triggerModal.classList.remove('hidden');
  customTriggerInput.focus();
}

function closeTriggerModal() {
  triggerModal.classList.add('hidden');
}

function saveTrigger(rawValue) {
  const cleaned = String(rawValue || '').trim();
  if (cleaned.length > 0 && (cleaned.length < 2 || cleaned.length > 10 || /\s/.test(cleaned))) {
    triggerError.textContent = 'Use 2–10 characters without spaces, or leave blank to disable.';
    triggerError.classList.remove('hidden');
    customTriggerInput.classList.add('is-invalid');
    customTriggerInput.focus();
    return;
  }

  activeTrigger = cleaned;
  chrome.storage.local.set({ [STORAGE_KEY_TRIGGER]: cleaned }, () => {
    updateFooterTrigger();
    if (prompts.length === 0) renderLibrary();
    closeTriggerModal();
    showToast(
      cleaned
        ? `Quick picker trigger set to "${cleaned} ".`
        : 'Text trigger disabled (Alt+Shift+P stays active).'
    );
  });
}

// ---------- Overflow Menu ----------
function closeMoreMenu() {
  moreMenu.classList.add('hidden');
  btnMoreMenu.setAttribute('aria-expanded', 'false');
}

function toggleMoreMenu(e) {
  e.stopPropagation();
  const willOpen = moreMenu.classList.contains('hidden');
  moreMenu.classList.toggle('hidden', !willOpen);
  btnMoreMenu.setAttribute('aria-expanded', String(willOpen));
}

// ---------- Event Listeners ----------
btnNewPrompt.addEventListener('click', () => openEditor(null));
btnThemeToggle.addEventListener('click', toggleTheme);
btnMoreMenu.addEventListener('click', toggleMoreMenu);
btnTriggerSettings.addEventListener('click', openTriggerModal);
footerTriggerBtn.addEventListener('click', openTriggerModal);
exportPromptsBtn.addEventListener('click', handleExport);
importPromptsBtn.addEventListener('click', () => {
  closeMoreMenu();
  importFileInput.click();
});
importFileInput.addEventListener('change', handleImportFileChange);

searchInput.addEventListener('input', renderLibrary);
clearSearchBtn.addEventListener('click', () => {
  searchInput.value = '';
  renderLibrary();
  searchInput.focus();
});

btnEditorBack.addEventListener('click', closeEditor);
btnCancelEdit.addEventListener('click', closeEditor);
promptForm.addEventListener('submit', handleFormSubmit);
btnEditorDelete.addEventListener('click', () => {
  if (!editingId) return;
  const targetId = editingId;
  closeEditor();
  deletePromptById(targetId);
});

newTitle.addEventListener('input', () => {
  if (newTitle.value.trim()) clearTitleValidation();
});
newPrompt.addEventListener('input', updateCharCount);
newPrompt.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    promptForm.requestSubmit();
  }
});

btnCloseImportModal.addEventListener('click', closeImportModal);
btnImportMerge.addEventListener('click', () => applyImport('merge'));
btnImportReplace.addEventListener('click', () => applyImport('replace'));
importModal.addEventListener('click', (e) => {
  if (e.target === importModal) closeImportModal();
});

btnCloseTriggerModal.addEventListener('click', closeTriggerModal);
triggerModal.addEventListener('click', (e) => {
  if (e.target === triggerModal) closeTriggerModal();
});
triggerPresetButtons.forEach((btn) => {
  btn.addEventListener('click', () => saveTrigger(btn.dataset.trigger || ''));
});
triggerForm.addEventListener('submit', (e) => {
  e.preventDefault();
  saveTrigger(customTriggerInput.value);
});
customTriggerInput.addEventListener('input', () => {
  triggerError.classList.add('hidden');
  customTriggerInput.classList.remove('is-invalid');
  const val = customTriggerInput.value.trim();
  triggerPresetButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.trigger === val);
  });
});

toastUndo.addEventListener('click', undoLastDelete);

document.addEventListener('click', (e) => {
  if (!moreMenu.contains(e.target) && e.target !== btnMoreMenu) {
    closeMoreMenu();
  }
});

document.addEventListener('keydown', (e) => {
  if (!triggerModal.classList.contains('hidden')) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeTriggerModal();
    }
    return;
  }

  if (!importModal.classList.contains('hidden')) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeImportModal();
    }
    return;
  }

  if (!viewEditor.classList.contains('hidden')) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeEditor();
    }
    return;
  }

  if (e.key === '/' && document.activeElement !== searchInput && prompts.length > 0) {
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
  } else if (e.key === 'Escape') {
    if (!moreMenu.classList.contains('hidden')) {
      closeMoreMenu();
    } else if (searchInput.value) {
      searchInput.value = '';
      renderLibrary();
    }
  }
});

document.addEventListener('DOMContentLoaded', () => {
  const manifestData = chrome.runtime.getManifest();
  appVersion.textContent = `v${manifestData.version}`;
  initTheme();
  renderTokenChips();
  loadInitialData();
});
