// ==UserScript==
// @name         suno - styles+lyrics export+import
// @namespace    http://tampermonkey.net/
// @version      2026.12.09.0506
// @description  Export and import styles and lyrics in Suno via right-click context menu (handles lazy loading).
// @author       hg42
// @downloadURL  https://github.com/hg42/suno-userscripts/raw/refs/heads/main/suno%20-%20styles%2Blyrics%20export%2Bimport.user.js
// @namespace    https://github.com/hg42/suno-userscripts
// @icon         https://www.google.com/s2/favicons?sz=64&domain=suno.com
// @match        https://suno.com/*
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    const MENU_ID = 'suno-custom-context-menu';
    const FILE_INPUT_ID = 'suno-prompt-import-input';
    const DIALOG_SELECTOR = '[role="dialog"][aria-label], [role="dialog"][aria-labelledby]';

    let promptDialogTrigger = null;
    let importMode = 'styles';
    let capturedHeaders = null;

    const nativeFetch = window.fetch.bind(window);

    window.fetch = function(input, init) {
        try {
            const url = typeof input === 'string' ? input : input?.url || '';
            if (url.includes('/a/api/') || url.includes('/api/')) {
                const headers = new Headers(input instanceof Request ? input.headers : undefined);
                if (init?.headers) {
                    new Headers(init.headers).forEach((value, key) => headers.set(key, value));
                }
                if (headers.get('Authorization')) {
                    capturedHeaders = new Headers();
                    for (const name of ['Authorization', 'Browser-Token', 'Device-Id', 'Accept-Language']) {
                        const value = headers.get(name);
                        if (value) capturedHeaders.set(name, value);
                    }
                }
            }
        } catch (err) {
            console.debug('Header capture failed', err);
        }
        return nativeFetch(input, init);
    };

    function injectStyles() {
        if (document.getElementById('suno-userscript-styles')) return;
        const style = document.createElement('style');
        style.id = 'suno-userscript-styles';
        style.textContent = `
            #${MENU_ID} {
                position: absolute;
                z-index: 999999;
                background: #222;
                border: 1px solid #444;
                border-radius: 6px;
                padding: 4px 0;
                min-width: 150px;
                box-shadow: 0 4px 12px rgba(0,0,0,0.5);
                color: #fff;
                font-family: sans-serif;
                font-size: 14px;
            }
            #${MENU_ID} div {
                padding: 8px 16px;
                cursor: pointer;
            }
            #${MENU_ID} div:hover {
                background: #333;
            }
        `;
        document.head.appendChild(style);
    }

    function createContextMenu() {
        let menu = document.getElementById(MENU_ID);
        if (!menu) {
            menu = document.createElement('div');
            menu.id = MENU_ID;
            menu.style.display = 'none';
            document.body.appendChild(menu);
        }
        return menu;
    }

    function buildMenu(menu, mode) {
        menu.innerHTML = '';

        const addItem = (label, handler) => {
            const item = document.createElement('div');
            item.innerText = label;
            item.onclick = () => {
                closeMenu();
                handler();
            };
            menu.appendChild(item);
        };

        addItem('Export as JSON', () => handleExport('json', mode));
        addItem('Export as Text', () => handleExport('text', mode));
        addItem(mode === 'styles' ? 'Import Styles' : 'Import Lyrics', () => handleImportClick(mode));
    }

    function createFileInput() {
        let input = document.getElementById(FILE_INPUT_ID);
        if (!input) {
            input = document.createElement('input');
            input.type = 'file';
            input.id = FILE_INPUT_ID;
            input.accept = '.json';
            input.style.display = 'none';
            input.onchange = handleImportFile;
            document.body.appendChild(input);
        }
        return input;
    }

    function getPanelMode(element) {
        if (!element?.querySelector) return null;
        const search = element.querySelector('input[placeholder]');
        if (!search || !element.querySelector('.group')) return null;
        if (/search styles/i.test(search.placeholder)) return 'styles';
        if (/search lyrics/i.test(search.placeholder)) return 'lyrics';
        return null;
    }

    function findPromptPanel(mode) {
        return Array.from(document.querySelectorAll(DIALOG_SELECTOR))
            .find(element => {
                const panelMode = getPanelMode(element);
                return panelMode && (!mode || panelMode === mode);
            }) || null;
    }

    function findScrollContainer(panel) {
        const firstGroup = panel.querySelector('.group');
        let element = firstGroup?.parentElement;

        while (element && element !== panel) {
            const style = window.getComputedStyle(element);
            if ((style.overflowY === 'auto' || style.overflowY === 'scroll') &&
                element.scrollHeight > element.clientHeight) {
                return element;
            }
            element = element.parentElement;
        }

        return panel.querySelector('.overflow-y-auto') || panel;
    }

    function showMenu(x, y, mode) {
        const menu = createContextMenu();
        buildMenu(menu, mode);
        menu.style.left = `${x}px`;
        menu.style.top = `${y}px`;
        menu.style.display = 'block';
    }

    function closeMenu() {
        const menu = document.getElementById(MENU_ID);
        if (menu) menu.style.display = 'none';
    }

    document.addEventListener('click', (e) => {
        if (e.target.closest(`#${MENU_ID}`)) return;
        closeMenu();
    });

    document.addEventListener('contextmenu', (e) => {
        let mode = null;
        promptDialogTrigger = null;

        const trigger = e.target.closest('button[aria-label]');
        const label = trigger?.getAttribute('aria-label') || '';

        if (/saved lyric|lyric prompt/i.test(label)) {
            mode = 'lyrics';
            promptDialogTrigger = trigger;
        } else if (/saved style|style prompt/i.test(label)) {
            mode = 'styles';
            promptDialogTrigger = trigger;
        }

        const panel = findPromptPanel();
        const panelMode = panel ? getPanelMode(panel) : null;
        if (!mode && panel && panelMode && (e.target === panel || panel.contains(e.target))) {
            const isInput = e.target.closest('input, textarea');
            if (!isInput) mode = panelMode;
        }

        if (mode) {
            e.preventDefault();
            e.stopPropagation();
            showMenu(e.pageX, e.pageY, mode);
        }
    }, true);

    async function handleExport(format = 'json', mode = 'styles') {
        let panel = findPromptPanel(mode);

        if (!panel && promptDialogTrigger?.isConnected) {
            promptDialogTrigger.click();
            await new Promise(resolve => setTimeout(resolve, 500));
            panel = findPromptPanel(mode);
        }

        if (!panel) {
            alert(`Please open the saved ${mode} dialog first.`);
            return;
        }

        const scrollTarget = findScrollContainer(panel);
        const extracted = new Map();
        let previousScrollTop = -1;

        scrollTarget.scrollTop = 0;
        await new Promise(resolve => setTimeout(resolve, 300));

        console.log(`Starting auto-scroll export (${mode}, ${format})...`);

        while (true) {
            const groupRows = Array.from(scrollTarget.querySelectorAll('.group'))
                .filter(group => group.querySelector('button[aria-label]'));

            groupRows.forEach(group => {
                const titleEl = group.querySelector('span.line-clamp-1') || group.querySelector('span.text-sm');
                const promptEl = group.querySelector('span.text-xs');
                const buttonTitle = group.querySelector('button[aria-label]')?.getAttribute('aria-label');

                const title = (titleEl ? titleEl.innerText.trim() : '') || (buttonTitle ? buttonTitle.trim() : '');
                const prompt = promptEl ? promptEl.innerText.trim() : '';

                if (title || prompt) {
                    const uniqueKey = `${title}|${prompt}`;
                    const entry = mode === 'styles' ? { title, prompt } : { title, lyrics: prompt };
                    extracted.set(uniqueKey, entry);
                }
            });

            const scrollAmount = Math.max(scrollTarget.clientHeight * 0.75, 200);
            scrollTarget.scrollBy({ top: scrollAmount, behavior: 'instant' });

            await new Promise(resolve => setTimeout(resolve, 300));

            if (Math.abs(scrollTarget.scrollTop - previousScrollTop) < 1) break;
            previousScrollTop = scrollTarget.scrollTop;
        }

        const data = Array.from(extracted.values());

        if (data.length === 0) {
            alert(`No ${mode} found to export.`);
            return;
        }

        const dateStr = new Date().toISOString().split('T')[0];
        let dataStr = '';
        let filename = '';

        if (format === 'json') {
            dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(data, null, 2));
            filename = `suno_${mode}_${dateStr}.json`;
        } else {
            const textContent = data.map(item => {
                const text = mode === 'styles' ? item.prompt : item.lyrics;
                return `== ${item.title}\n${text}`;
            }).join('\n\n') + '\n';
            dataStr = 'data:text/plain;charset=utf-8,' + encodeURIComponent(textContent);
            filename = `suno_${mode}_${dateStr}.txt`;
        }

        const downloadAnchorNode = document.createElement('a');
        downloadAnchorNode.setAttribute('href', dataStr);
        downloadAnchorNode.setAttribute('download', filename);
        document.body.appendChild(downloadAnchorNode);
        downloadAnchorNode.click();
        downloadAnchorNode.remove();

        scrollTarget.scrollTop = 0;
        console.log(`Exported ${data.length} ${mode}.`);
    }

    function handleImportClick(mode) {
        importMode = mode;
        const input = createFileInput();
        input.value = '';
        input.click();
    }

    async function apiRequest(path, { method = 'GET', body } = {}) {
        const headers = new Headers(capturedHeaders || {});
        if (!headers.get('Authorization')) {
            throw new Error('No Suno auth token captured. Reload the page, wait a moment, and try again.');
        }
        if (body !== undefined) headers.set('Content-Type', 'application/json');

        const response = await nativeFetch(`/a${path}`, {
            method,
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined,
            credentials: 'same-origin'
        });

        const text = await response.text();
        if (!response.ok) {
            throw new Error(`${response.status} ${response.statusText}: ${text.slice(0, 200)}`);
        }
        return text ? JSON.parse(text) : null;
    }

    async function importStyle(item) {
        await apiRequest('/api/prompts/v2', {
            method: 'POST',
            body: {
                tags: item.prompt,
                id: null,
                title: item.title.slice(0, 200)
            }
        });
    }

    async function importLyrics(item) {
        const created = await apiRequest('/api/lyrics-projects', {
            method: 'POST',
            body: { title: item.title.slice(0, 200) }
        });

        const id = created?.id || created?.project?.id;
        if (!id) throw new Error('No lyrics project id returned.');

        await apiRequest(`/api/lyrics-projects/${encodeURIComponent(id)}/flush`, {
            method: 'POST',
            body: { lyrics: item.prompt }
        });
    }

    function handleImportFile(event) {
        const file = event.target.files[0];
        if (!file) return;

        const mode = importMode;
        const reader = new FileReader();

        reader.onload = async function(e) {
            try {
                const parsed = JSON.parse(e.target.result);
                const source = Array.isArray(parsed)
                    ? parsed
                    : parsed[mode] || parsed.styles || parsed.lyrics || parsed.prompts;

                if (!Array.isArray(source)) {
                    alert('Invalid format: expected a JSON array.');
                    return;
                }

                const items = source.filter(item => item && typeof item === 'object').map(item => ({
                    title: String(item.title ?? '').trim() || 'Untitled',
                    prompt: String(item.prompt ?? item.lyrics ?? item.text ?? item.tags ?? '').trim()
                })).filter(item => item.title || item.prompt);

                if (items.length === 0) {
                    alert('No valid entries found.');
                    return;
                }

                if (!confirm(`Import ${items.length} ${mode}?`)) return;

                let imported = 0;
                const failures = [];

                for (const item of items) {
                    try {
                        if (mode === 'styles') {
                            await importStyle(item);
                        } else {
                            await importLyrics(item);
                        }
                        imported++;
                    } catch (err) {
                        failures.push({ item, error: err.message });
                        console.error(`Failed to import ${mode} item`, item, err);
                    }
                }

                let message = `Imported ${imported} ${mode}.`;
                if (failures.length) {
                    message += `\n${failures.length} failed: ${failures[0].error}`;
                }
                message += '\nClose and reopen the dialog to refresh the list.';
                alert(message);

            } catch (err) {
                alert('Failed to parse JSON file.');
                console.error(err);
            }
        };

        reader.readAsText(file);
        event.target.value = '';
    }

    injectStyles();
})();
