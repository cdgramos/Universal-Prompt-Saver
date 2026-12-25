# Agent Guidelines for Universal Prompt Saver

Welcome! This document provides context, architectural details, and guidelines for AI agents and human developers working on the Universal Prompt Saver Chrome extension.

## 1. Project Overview

**Universal Prompt Saver** is a Manifest V3 Chrome extension that allows users to save frequently used text prompts and insert them into any editable field via the context menu or a global Command Palette.

**Key Features:**
*   **Storage:** Saves prompts with a stable `id`, title, body, folder category, and `updatedAt` timestamp using `chrome.storage.local` (`unlimitedStorage`), along with user UI preferences (theme, trigger, collapsed folders) and sync metadata.
*   **Google Drive Sync (Optional):** Offline-first bi-directional sync via `chrome.identity.getAuthToken()` and Google Drive API v3 (`drive.appdata` hidden App Data folder), syncing prompts, folders, theme, and Quick Picker trigger with timestamp + tombstone conflict resolution.
*   **Library-First Popup UI:** Instant search (`/`), folder filter pills, collapsible folder groups, 1-click copy, dedicated Create/Edit view with clickable token chips, non-blocking Undo toast on delete, Light/Dark mode toggle, Google Drive Sync status/modal, and safe JSON Import (Merge vs. Replace).
*   **Context Menu:** Dynamically updates an alphabetically sorted nested right-click menu (Folder -> Prompt) based on saved data.
*   **Smart Pasting:** Inserts text into inputs, textareas, and `contentEditable` elements.
*   **Rich Text & Markdown:** Handles HTML insertion but detects "Markdown-aware" sites (like Jira, ChatGPT, Gemini, Claude) to prioritize plain text/Markdown to avoid formatting issues.
*   **Token Expansion:** Supports dynamic tokens: `{{date}}`, `{{time}}`, `{{seconds}}`, `{{datetime}}`, `{{iso}}`, `{{weekday}}`, `{{clipboard}}`, and `{{selection}}`.
*   **Quick Prompt Picker:** A global searchable Shadow DOM Command Palette with live preview, triggered by a customizable text sequence (default `,, `) or the `Alt+Shift+P` keyboard shortcut.

## 2. Architecture & Key Files

| File | Purpose |
| :--- | :--- |
| `manifest.json` | Manifest V3 definition (v1.15). Permissions: `contextMenus`, `storage`, `scripting`, `activeTab`, `unlimitedStorage`, `identity`, `alarms`. Host permissions: `https://www.googleapis.com/*`. Defines `oauth2` (`drive.appdata`), `commands` (`toggle-prompt-picker`), and `content_scripts`. |
| `background.js` | **Service Worker.** Loads `sync.js`, handles sorted context menus, global shortcuts (`chrome.commands`), periodic/debounced sync alarms, sync message routing, and injected pasting logic (via `scripting.executeScript`). |
| `sync.js` | **Google Drive Sync Engine.** Pure timestamp + tombstone merge logic (`mergeSyncData`), OAuth token management (`chrome.identity.getAuthToken` with 401 refresh retry), and Drive API v3 `appDataFolder` CRUD (`universal-prompt-saver-sync.json`). |
| `popup.html` / `styles.css` / `popup.js` | **UI Action.** Library-first popup with dedicated editor view, token chips, Light/Dark design system, Google Drive Sync status indicator & modal, trigger settings modal, Undo delete toast, live `storage.onChanged` updates, and safe Merge/Replace JSON import/export. |
| `content.js` | **Content Script.** Injected into all pages (`all_frames: true`). Handles the Command Palette Quick Prompt Picker Shadow DOM overlay, customizable text trigger, live storage sync, and smart pasting. |

## 3. Core Logic Explanation

### 3.1. Data Model
Prompts are stored in `chrome.storage.local` under the key `prompts` as an array of objects (`id` is generated automatically via `crypto.randomUUID()` on load for legacy records without one; `updatedAt` tracks last-modified epoch ms for cloud sync):
```json
[
  {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "title": "My Prompt",
    "prompt": "Hello world {{date}}",
    "folder": "Work",
    "updatedAt": 1766656547000
  }
]
```

Additional UI preference & sync keys in `chrome.storage.local`:
*   `ups_theme`: `'auto' | 'light' | 'dark'` (defaults to `'auto'`, synced between popup, Quick Picker, and Google Drive).
*   `ups_trigger`: `string` (defaults to `',,'`; empty string `''` disables the text trigger while keeping `Alt+Shift+P` active; synced to Google Drive).
*   `ups_collapsedFolders`: `string[]` (folder names collapsed in the popup library; kept local per device).
*   `ups_deletedPrompts`: `{ [id: string]: number }` (deletion tombstones pruned after 90 days so deletes propagate cleanly across synced devices).
*   `ups_settingsMeta`: `{ themeUpdatedAt: number, triggerUpdatedAt: number }` (LWW timestamps for synced settings).
*   `ups_syncConfig`: `{ enabled: boolean, accountEmail: string, accountName: string, fileId: string | null }`.
*   `ups_syncStatus`: `{ state: 'disconnected' | 'idle' | 'syncing' | 'error', lastSyncedAt: number | null, lastError: string | null }`.

### 3.2. Context Menu (`background.js`)
*   Menus are rebuilt whenever the extension installs, starts up, or receives an `updatePrompts` message.
*   The `ROOT_MENU_ID` is `ups-root`. Submenus are created alphabetically for each unique folder, with prompts sorted alphabetically inside each folder.
*   When no prompts are saved, a disabled hint item is rendered under the root menu.

### 3.3. The Pasting Strategy (`background.js` & `content.js`)
The extension uses a robust fallback mechanism to ensure text is inserted correctly across different websites:

1.  **ClipboardEvent:** Tries to dispatch a synthetic `paste` event.
    *   For "Markdown-aware" sites (see regex in `background.js` and `content.js`), it sends `text/plain` to prevent unwanted HTML parsing.
    *   For others, it sends both `text/html` (with formatting preserved) and `text/plain`.
2.  **`document.execCommand`:** If the event is unhandled, falls back to `insertText` (for markdown-aware) or `insertHTML`.
3.  **Range API:** As a last resort for `contentEditable` elements, it manually inserts safe HTML nodes at the cursor position.
4.  **Value Property:** For standard `<input>` and `<textarea>` elements, it manipulates the `.value` property directly and dispatches an `input` event.

**Markdown-Aware Sites:**
The code explicitly checks `location.hostname` against `/atlassian\.net|jira|gemini|google|chatgpt|openai|claude/i` to adjust pasting behavior. This prevents these apps from misinterpreting HTML clipboard data.

### 3.4. Quick Prompt Picker (`content.js`)
*   **Triggers:**
    *   Customizable text sequence followed by space (default `,, `, configurable via popup Trigger Settings modal and live-synced via `chrome.storage.onChanged`).
    *   Global keyboard shortcut `Alt+Shift+P` (`toggle-prompt-picker` command in `manifest.json` -> `background.js` -> `togglePromptPicker` message).
*   **Overlay UI:**
    *   Removes the trigger sequence (when invoked via text trigger) and renders a closed Shadow DOM Command Palette with Light/Dark theme sync, search match highlighting, split live preview pane with highlighted tokens, ARIA combobox/listbox roles, and focus-steal mitigation (e.g., for Jira).
    *   Multi-frame guard prevents duplicate overlays from opening across iframes on `togglePromptPicker`.
    *   `Enter` expands tokens and pastes into the active field; `Tab` expands tokens and copies to clipboard with a non-blocking Shadow DOM toast; `Esc` closes and restores focus.

### 3.5. Google Drive Sync (`sync.js` & `background.js`)
*   **Storage Backend:** Stores `universal-prompt-saver-sync.json` inside Google Drive's hidden `appDataFolder` via Drive REST API v3 using the non-sensitive `https://www.googleapis.com/auth/drive.appdata` OAuth scope.
*   **OAuth:** Uses `chrome.identity.getAuthToken()` with automatic 401 cache eviction + silent retry. Placeholder `oauth2.client_id` values in `manifest.json` are detected safely without throwing OAuth errors.
*   **Conflict Resolution (`mergeSyncData`):**
    *   Merges prompts per-ID using `updatedAt` timestamps and `deletedPrompts` tombstones (so edits, deletes, and Undo-delete restores propagate reliably).
    *   Deduplicates exact `(title, folder, prompt)` collisions between local-only and remote-only items so devices that previously synced via manual JSON import/export converge without duplicates.
    *   Syncs `ups_theme` and `ups_trigger` via per-setting LWW timestamps (`ups_settingsMeta`).
*   **Triggers:** Interactive connect, manual **Sync now**, debounced push after local edits (2s timer + 1-minute MV3 backup alarm `ups-sync-debounce`), startup/install pull, popup-open auto-pull (if stale > 60s), and periodic `chrome.alarms` sync every 15 minutes (`ups-periodic-sync`).

## 4. Development Guidelines

### 4.1. Manifest V3 Constraints
*   **No background pages:** `background.js` is a service worker. It terminates when idle. Do not rely on persistent global variables in `background.js` for state. Always fetch from `storage` or rebuild state (like menus) on startup.
*   **CSP:** Inline scripts and inline event handlers are not allowed in HTML files. All logic must live in external JS files (`popup.js`).
*   **XSS Hygiene:** Never interpolate user-supplied prompt titles, bodies, or folder names into `innerHTML`; build DOM nodes with `textContent`.

### 4.2. Testing
*   **Current State:** Syntax, manifest JSON, DOM ID bindings, and MV3 CSP checks via CLI; functional testing is manual in Chrome (`chrome://extensions/`).
*   **Recommended Future State:** Implement unit tests using `jest` and `jest-chrome` to mock the Chrome API (exporting pure logic conditionally).

### 4.3. Code Style
*   Use `const`/`let` over `var`.
*   Ensure async Chrome APIs (like `storage.get`) are handled correctly (callbacks or promises) and check `chrome.runtime.lastError` where messaging can target restricted tabs.
*   Keep `popup.js` logic separated from `background.js` logic where possible.

## 5. Common Tasks

*   **Adding a new Token:** Update `expandTokens` in both `background.js` and `content.js`, `TOKEN_REGEX` in `content.js`, and `AVAILABLE_TOKENS` + `extractTokens` in `popup.js`.
*   **Adding a Markdown-aware site:** Update the `wantsMarkdownParsing` regex in both `background.js` and `content.js`.
*   **Changing Storage:** Preserve backward compatibility with legacy `[{ title, prompt, folder }]` JSON exports and existing `chrome.storage.local` data, as `unlimitedStorage` allows large prompt libraries.

## 6. General Rules

*   **Documentation:** Always check if code changes impact the `README.md` and `AGENTS.md`. If they do, update the Readme and Agents to reflect new features, setup steps, or any other useful common information. If the update is purely internal (refactoring), do not touch the Readme.
*   **Unused Code:** Always remove unused imports, variables, functions.
*   **Testing:** Thoroughly test all code changes before submitting to ensure existing functionality remains intact.
*   **Atomic Commits:** Keep commits clear, focused, and atomic. Do not bundle unrelated changes together.
