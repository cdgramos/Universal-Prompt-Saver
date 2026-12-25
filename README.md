## Universal Prompt Saver - Chrome Extension

Chrome extension to save prompts and quickly insert them anywhere with a right-click. Ideal for ChatGPT users, customer support agents, developers, and content creators who frequently reuse text snippets.

## Functionalities

### Save and manage prompts
Save frequently used prompts with custom titles and manage them through a modern, library-first popup UI with instant search (`/`), 1-click copy, collapsible folders, Light & Dark mode, non-blocking undo on delete, and a dedicated editor with clickable token chips.


### Folders & Nested Menus
Organize prompts into folders with filter pills and collapsible sections in the popup UI. Right-click shows an alphabetically sorted nested menu: Folder → Prompt.


### Right-click to paste
Easily insert saved prompts into any input field or editable area directly from the right-click context menu.


### Auto-updating context menu
When prompts are added, edited, or deleted, the context menu updates in real time — no reloads needed.


### Safe Import/Export support
Backup or transfer your saved prompts using JSON files. Importing lets you choose between **Merge with existing** (with deduplication) or **Replace current library** to prevent accidental data loss.


### Google Drive Sync (Optional)
Sync your prompts, folders, Light/Dark theme, and Quick Picker trigger across Chrome browsers using your Google account:
* **Offline-first:** Prompts remain stored in `chrome.storage.local` (unlimited storage, instant loading) and sync in the background.
* **Private by design:** Uses Google Drive's hidden `appDataFolder` (`drive.appdata` non-sensitive scope). The extension cannot view, edit, or access any of your personal Google Drive files.
* **Conflict-safe merging:** Edits and deletions made across multiple computers merge cleanly using per-prompt timestamps and delete tombstones.
* **Auto & manual sync:** Syncs automatically on startup, after edits, on popup open, and every 15 minutes, with a manual **Sync now** button and **Disconnect** option (which keeps local prompts intact).


### Quick Prompt Picker
Type `,, ` (two commas + space — ergonomic default with no Shift/AltGr, customizable in the popup settings with presets `,,`, `/p`, `;;`, `|||`, `Off`, or a custom trigger) or press `Alt+Shift+P` in any text field to open the searchable Command Palette with live preview, match highlighting, `Enter` to insert, and `Tab` to copy.


### Template Tags
Use placeholders inside prompts (or click the token chips in the editor) and they’ll be replaced dynamically when the prompt is used:
* `{{date}}` → YYYY-MM-DD
* `{{time}}` → HH:MM (24h)
* `{{seconds}}` → SS
* `{{datetime}}` → YYYY-MM-DD HH:MM
* `{{iso}}` → ISO timestamp (Date.toISOString(), usually UTC)
* `{{weekday}}` → weekday name (English)
* `{{clipboard}}` → current clipboard contents
* `{{selection}}` → currently highlighted text



## License

This project is licensed under the MIT License.

## Installation

Manual install:

* Clone or download this repository
* Open Chrome and go to: `chrome://extensions/`
* Enable **Developer mode** (top right)
* Click **Load unpacked**
* Select the folder where the extension files are located

### Enabling Google Drive Sync (One-Time Google Cloud OAuth Setup)

Local storage works out of the box with no setup. To enable **Google Drive Sync** on an unpacked or self-hosted build:

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create (or select) a project.
2. Go to **APIs & Services → Library**, search for **Google Drive API**, and click **Enable**.
3. Go to **APIs & Services → OAuth consent screen**:
   * Choose **External** (or **Internal** for Google Workspace orgs), fill in the app name and email, and save.
   * Under **Scopes**, add `https://www.googleapis.com/auth/drive.appdata` (non-sensitive scope).
   * If keeping the app in **Testing** mode for personal use, add your Google account under **Test users**.
4. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   * Application type: **Chrome Extension**.
   * Item ID: copy your extension's ID from `chrome://extensions/`.
5. Copy the generated Client ID (`<id>.apps.googleusercontent.com`) and replace `YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com` in `manifest.json` under `oauth2.client_id`.
6. Reload the extension in `chrome://extensions/`, click the cloud icon in the popup header, and choose **Connect Google Drive**.

> **Tip for multiple machines (unpacked installs):** To keep the same Extension ID across machines without publishing to the Chrome Web Store, generate an RSA key pair and include its public `"key"` field in `manifest.json` (or publish as Unlisted on the Chrome Web Store).

## Change Log
* 18-04-2025 - Release - Initial Public Release
* 09-05-2025 - 1.1: Added the hability to paste rich text - HTML
* 11-05-2025 - 1.2: Support for markdown
* 20-05-2025 - 1.3: Better support for markdown on Jira, text doesn't go into the clipboard anymore
* 22-05-2025 - 1.4: Added edit function, version number at the bottom, confirmation popup for delete actions, and preserved line breaks at the end of prompts
* 25-05-2025 - 1.5: Minor UI improvement
* 18-09-2025 - 1.6: Added Folders & Nested Menus
* 19-09-2025 - 1.7: Breakline bug fixed
* 20-09-2025 - 1.8: Jira/markdown paste bug fixed
* 25-09-2025 - 1.9: Moved from sync storage to local storage (sync has a size limit "kQuotaBytesPerItem", which limits the number and size of the prompts). Removed folder name capitalization from the popup.
* 04-12-2025 - 1.10: Fixed a bug that prevented the prompts from being pasted in Gemini
* 22-01-2026 - 1.11: Added "Quick Prompt Picker" (triggered by typing `||p `).
* 10-12-2025 - 1.12: Changed Quick Prompt Picker trigger from ||p to |||. Fixed focus issue on Jira.
* 14-12-2025 - 1.13: Added {{clipboard}} and {{selection}} tokens.
* 21-12-2026 - 1.14: Full UI/UX redesign (library-first popup, search & folder filters, dedicated editor with clickable token chips, undo toast, merge/replace import, Light/Dark mode), Command Palette Quick Picker with live preview, ergonomic default trigger `,, ` (customizable in popup) + `Alt+Shift+P` shortcut, and alphabetically sorted context menus.
* 25-12-2026 - 1.15: Added optional offline-first Google Drive Sync (`drive.appdata` hidden App Data folder via `chrome.identity`) with conflict-safe timestamp + tombstone merging, syncing prompts, folders, theme, and Quick Picker trigger across Chrome devices.
