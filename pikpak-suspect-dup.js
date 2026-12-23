// ==UserScript==
// @name         PikPak 可疑重复文件扫描器（文件名+大小）
// @name:en      PikPak Suspect Duplicate Scanner GUI
// @namespace    https://github.com/local/pikpak-suspect-dup
// @version      0.2.0
// @description  支持扫描当前或指定文件夹，按“文件名 + 文件大小”查找疑似重复文件，附带可隐藏的悬浮 GUI 面板与底部进度条
// @match        *://mypikpak.com/*
// @match        *://*.mypikpak.com/*
// @match        *://mypikpak.net/*
// @match        *://*.mypikpak.net/*
// @match        *://pikpak.me/*
// @match        *://*.pikpak.me/*
// @grant        unsafeWindow
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';
    if (window.top !== window.self) return;

    const page = unsafeWindow;
    const PANEL_ID = 'tm-pp-dup-panel';
    const FAB_ID = 'tm-pp-dup-fab';
    const PROGRESS_ID = 'tm-pp-dup-progress';
    const STYLE_ID = 'tm-pp-dup-style';

    let scanning = false;
    let cancelRequested = false;
    let panelVisible = false;
    let latestDups = [];

    const formatSize = bytes => {
        if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
        return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
    };

    const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));

    const ensureStyle = () => {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            #${FAB_ID}{
                position:fixed;right:18px;bottom:52px;z-index:99997;
                height:36px;padding:0 12px;border-radius:18px;
                background:#232b3b;color:#eef3ff;
                border:1px solid rgba(255,255,255,.18);
                box-shadow:0 6px 20px rgba(0,0,0,.35);
                font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
                font-size:12px;font-weight:600;
                display:inline-flex;align-items:center;gap:6px;
                cursor:pointer;user-select:none;
                transition:transform .15s ease,background .15s ease,opacity .15s ease;
            }
            #${FAB_ID}:hover{background:#2d384d;transform:translateY(-1px);}
            #${FAB_ID} .dot{width:7px;height:7px;border-radius:50%;background:#54cfad;}
            #${FAB_ID}.scanning .dot{background:#ffd166;box-shadow:0 0 8px #ffd166;}

            #${PROGRESS_ID}{
                position:fixed;left:0;right:0;bottom:0;z-index:99999;
                background:rgba(18,22,30,.95);color:#f3f6fb;
                border-top:1px solid rgba(255,255,255,.14);
                font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
                pointer-events:none;
            }
            #${PROGRESS_ID} .row{
                display:flex;justify-content:space-between;align-items:center;
                gap:12px;padding:6px 14px;font-size:12px;
            }
            #${PROGRESS_ID} .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#dce6ff;}
            #${PROGRESS_ID} .stat{flex-shrink:0;color:#9fb2d9;}
            #${PROGRESS_ID} .track{height:4px;background:rgba(255,255,255,.12);}
            #${PROGRESS_ID} .bar{height:100%;width:0%;background:linear-gradient(90deg,#ff8a3d,#ffd166);transition:width .15s;}

            #${PANEL_ID}{
                position:fixed;right:18px;bottom:98px;z-index:99998;
                width:560px;max-width:calc(100vw - 36px);max-height:70vh;
                display:none;flex-direction:column;
                background:#161b26;color:#eef2f8;
                border:1px solid rgba(255,255,255,.15);border-radius:12px;
                box-shadow:0 14px 36px rgba(0,0,0,.5);
                font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
                font-size:12px;
            }
            #${PANEL_ID}.open{display:flex;}
            #${PANEL_ID} .hdr{
                display:flex;justify-content:space-between;align-items:center;gap:8px;
                padding:10px 14px;border-bottom:1px solid rgba(255,255,255,.1);
                background:rgba(255,255,255,.02);border-radius:12px 12px 0 0;
            }
            #${PANEL_ID} .hdr-title{font-weight:600;font-size:13px;}
            #${PANEL_ID} .hdr-sub{color:#8fa1c2;font-size:11px;margin-left:6px;}
            #${PANEL_ID} .hdr-actions{display:flex;gap:6px;}
            #${PANEL_ID} .hdr button{
                background:rgba(255,255,255,.08);color:#e2e8f0;border:0;border-radius:6px;
                padding:4px 9px;cursor:pointer;font-size:12px;
            }
            #${PANEL_ID} .hdr button:hover{background:rgba(255,255,255,.16);}

            #${PANEL_ID} .body{padding:12px 14px;overflow:auto;display:flex;flex-direction:column;gap:10px;}
            #${PANEL_ID} .ctrl{display:flex;flex-wrap:wrap;gap:8px;align-items:center;}
            #${PANEL_ID} input[type="text"], #${PANEL_ID} input[type="number"]{
                background:#0f131c;color:#fff;border:1px solid rgba(255,255,255,.16);
                border-radius:6px;padding:6px 8px;font-size:12px;
            }
            #${PANEL_ID} input[type="text"]{flex:1;min-width:190px;}
            #${PANEL_ID} input[type="number"]{width:84px;}
            #${PANEL_ID} label{display:inline-flex;align-items:center;gap:5px;cursor:pointer;color:#cbd5e1;user-select:none;}
            #${PANEL_ID} .btn{
                background:#306eff;color:#fff;border:0;border-radius:6px;
                padding:6px 12px;cursor:pointer;font-size:12px;font-weight:500;
            }
            #${PANEL_ID} .btn:hover{filter:brightness(1.08);}
            #${PANEL_ID} .btn.sec{background:rgba(255,255,255,.11);color:#e2e8f0;}
            #${PANEL_ID} .btn.warn{background:#c94a4a;}
            #${PANEL_ID} .btn:disabled{opacity:.45;cursor:not-allowed;filter:none;}

            #${PANEL_ID} .summary{
                padding:7px 10px;border-radius:8px;
                background:rgba(48,110,255,.08);border:1px solid rgba(48,110,255,.2);
                color:#cfe0ff;font-size:12px;
            }
            #${PANEL_ID} .list{display:flex;flex-direction:column;gap:8px;}
            #${PANEL_ID} .grp{
                background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);
                border-radius:8px;padding:8px 10px;
            }
            #${PANEL_ID} .grp-title{font-weight:600;color:#ffd166;margin-bottom:4px;word-break:break-all;}
            #${PANEL_ID} .item{color:#cbd5e1;padding:2px 0;word-break:break-all;}
            #${PANEL_ID} .muted{color:#94a3b8;}
        `;
        (document.head || document.documentElement).append(style);
    };

    const getAuth = () => {
        let token = '', captcha = '';
        const storage = page.localStorage;
        for (let i = 0; i < storage.length; i++) {
            const k = storage.key(i);
            if (!k) continue;
            try {
                const v = JSON.parse(storage.getItem(k));
                if (k.startsWith('credentials') && v?.access_token) token = `${v.token_type || 'Bearer'} ${v.access_token}`;
                if (k.startsWith('captcha') && v?.captcha_token) captcha = v.captcha_token;
            } catch {}
        }
        let device = storage.getItem('deviceid') || '';
        if (device.includes('.')) device = device.split('.')[1]?.substring(0, 32) || device;
        return { Authorization: token, 'x-device-id': device, 'x-captcha-token': captcha };
    };

    const getCurrentFolderId = () => {
        if (!location.pathname.startsWith('/drive/')) return '';
        const parts = location.pathname.replace(/^\/drive\/?/, '').split('/').filter(Boolean);
        if (!parts.length || parts[0] === 'all') return parts.length > 1 ? parts.at(-1) : '';
        return parts.at(-1) || '';
    };

    const parseFolderInput = raw => {
        const s = (raw || '').trim();
        if (!s) return '';
        const m = s.match(/\/drive\/[^/?#]+\/([^/?#]+)/) || s.match(/\/drive\/([^/?#]+)/);
        return m ? m[1] : s;
    };

    const syncFabState = () => {
        const fab = document.getElementById(FAB_ID);
        if (!fab) return;
        fab.classList.toggle('scanning', scanning);
        const dupCountText = latestDups.length ? ` · ${latestDups.length}组` : '';
        fab.querySelector('.label').textContent = panelVisible ? `隐藏去重面板${dupCountText}` : `可疑去重${dupCountText}`;
    };

    const togglePanel = forceState => {
        ensureStyle();
        const panel = ensurePanel();
        panelVisible = typeof forceState === 'boolean' ? forceState : !panelVisible;
        panel.classList.toggle('open', panelVisible);
        syncFabState();
    };

    const setProgress = (currentName, percent, stat, hideAfter = false) => {
        ensureStyle();
        let box = document.getElementById(PROGRESS_ID);
        if (!box) {
            box = document.createElement('div');
            box.id = PROGRESS_ID;
            box.innerHTML = `<div class="row"><span class="name"></span><span class="stat"></span></div><div class="track"><div class="bar"></div></div>`;
            (document.body || document.documentElement).append(box);
        }
        box.style.display = '';
        box.querySelector('.name').textContent = currentName;
        box.querySelector('.stat').textContent = stat;
        box.querySelector('.bar').style.width = `${Math.max(0, Math.min(100, percent))}%`;
        if (hideAfter) {
            setTimeout(() => {
                if (!scanning && box.isConnected) box.style.display = 'none';
            }, 1500);
        }
    };

    const fetchChildren = async (parentId, headers) => {
        let all = [], pageToken = '';
        do {
            const qs = new URLSearchParams({
                limit: '500',
                with_audit: 'true',
                filters: JSON.stringify({ phase: { eq: 'PHASE_TYPE_COMPLETE' }, trashed: { eq: false } })
            });
            if (parentId) qs.set('parent_id', parentId);
            if (pageToken) qs.set('page_token', pageToken);
            const resp = await fetch(`https://api-drive.mypikpak.com/drive/v1/files?${qs}`, { headers });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            if (!Array.isArray(data.files)) break;
            all = all.concat(data.files);
            pageToken = data.next_page_token || '';
        } while (pageToken);
        return all;
    };

    const buildDuplicateList = fileGroups => {
        const list = [];
        for (const [key, items] of fileGroups.entries()) {
            if (items.length >= 2) {
                const wastedBytes = items[0].size * (items.length - 1);
                list.push({
                    key,
                    name: items[0].name,
                    size: items[0].size,
                    count: items.length,
                    wastedBytes,
                    items
                });
            }
        }
        return list.sort((a, b) => b.wastedBytes - a.wastedBytes);
    };

    const scanTargets = async ({ targetIds, recursive, minBytes, onDupFound }) => {
        const headers = getAuth();
        if (!headers.Authorization) throw new Error('未检测到 PikPak 登录状态');

        const fileGroups = new Map();
        const queue = targetIds.map(id => ({ id, path: id || '根目录' }));
        let visitedDirs = 0;
        let totalFiles = 0;

        while (queue.length > 0) {
            if (cancelRequested) break;
            const current = queue.shift();
            visitedDirs++;
            setProgress(
                `正在扫描：${current.path}（已扫 ${visitedDirs} 目录 / ${totalFiles} 文件）`,
                Math.min(95, (visitedDirs / Math.max(visitedDirs + queue.length, 1)) * 100),
                `队列剩 ${queue.length}`
            );

            const items = await fetchChildren(current.id, headers);
            for (const item of items) {
                if (cancelRequested) break;
                if (item.kind === 'drive#folder') {
                    if (recursive) {
                        queue.push({ id: item.id, path: `${current.path}/${item.name}` });
                    }
                } else {
                    const size = Number(item.size || 0);
                    if (!Number.isFinite(size) || size < minBytes) continue;
                    totalFiles++;
                    const normName = String(item.name || '').trim().toLowerCase();
                    const key = `${normName}::${size}`;
                    if (!fileGroups.has(key)) fileGroups.set(key, []);
                    fileGroups.get(key).push({
                        id: item.id,
                        name: item.name || '',
                        size,
                        parentId: current.id,
                        path: current.path
                    });
                }
            }
            onDupFound?.(buildDuplicateList(fileGroups), visitedDirs, totalFiles);
        }

        const dups = buildDuplicateList(fileGroups);
        setProgress(
            cancelRequested
                ? `已中止扫描（发现 ${dups.length} 组疑似重复）`
                : `扫描完成（共 ${totalFiles} 个文件，${dups.length} 组疑似重复）`,
            100,
            '100%',
            true
        );
        return { dups, visitedDirs, totalFiles, cancelled: cancelRequested };
    };

    const renderGroups = (summaryEl, listEl, dups, summaryText) => {
        summaryEl.textContent = summaryText;
        if (!dups.length) {
            listEl.innerHTML = `<div class="muted">暂未发现“文件名 + 大小”完全一致的疑似重复文件。</div>`;
            return;
        }
        const totalSavable = dups.reduce((acc, g) => acc + g.wastedBytes, 0);
        summaryEl.textContent = `${summaryText} · 潜在可释放空间约 ${formatSize(totalSavable)}`;
        listEl.innerHTML = dups.slice(0, 200).map(g => `
            <div class="grp">
                <div class="grp-title">${escapeHtml(g.name)} · ${formatSize(g.size)} × ${g.count} 份（可省约 ${formatSize(g.wastedBytes)}）</div>
                ${g.items.map((it, idx) => `
                    <div class="item">• [${idx === 0 ? '基准/第1份' : `重复/第${idx + 1}份`}] 目录: ${escapeHtml(it.path)} <span class="muted">(${escapeHtml(it.id)})</span></div>
                `).join('')}
            </div>
        `).join('') + (dups.length > 200 ? `<div class="muted">仅展示前 200 组，完整结果可复制 JSON 查看。</div>` : '');
    };

    const ensureFab = () => {
        ensureStyle();
        let fab = document.getElementById(FAB_ID);
        if (!fab) {
            fab = document.createElement('button');
            fab.id = FAB_ID;
            fab.type = 'button';
            fab.title = '显示/隐藏可疑重复文件扫描面板（快捷键 Alt + D）';
            fab.innerHTML = `<span class="dot"></span><span class="label">可疑去重</span>`;
            fab.addEventListener('click', () => togglePanel());
            (document.body || document.documentElement).append(fab);
        }
        syncFabState();
        return fab;
    };

    const ensurePanel = () => {
        ensureStyle();
        let panel = document.getElementById(PANEL_ID);
        if (panel) return panel;

        panel = document.createElement('div');
        panel.id = PANEL_ID;
        panel.innerHTML = `
            <div class="hdr">
                <div>
                    <span class="hdr-title">可疑重复文件扫描</span>
                    <span class="hdr-sub">文件名 + 字节大小 · Alt+D 显隐</span>
                </div>
                <div class="hdr-actions">
                    <button id="pp-dup-use-cur" type="button">填入当前目录</button>
                    <button id="pp-dup-hide" type="button">隐藏</button>
                </div>
            </div>
            <div class="body">
                <div class="ctrl">
                    <input id="pp-dup-ids" type="text" placeholder="留空=当前目录；可填多个文件夹ID或链接，逗号分隔" />
                    <input id="pp-dup-minmb" type="number" min="0" step="1" value="10" title="最小文件大小(MB)" />
                    <span>MB起</span>
                </div>
                <div class="ctrl">
                    <label><input id="pp-dup-rec" type="checkbox" checked /> 包含子文件夹</label>
                    <button id="pp-dup-start" type="button" class="btn">开始扫描</button>
                    <button id="pp-dup-stop" type="button" class="btn warn" disabled>停止</button>
                    <button id="pp-dup-copy" type="button" class="btn sec" disabled>复制JSON</button>
                    <button id="pp-dup-clear" type="button" class="btn sec">清空结果</button>
                </div>
                <div id="pp-dup-summary" class="summary">就绪：支持扫描当前目录或指定可疑文件夹，按“文件名 + 大小”筛查。</div>
                <div id="pp-dup-result" class="list">
                    <div class="muted">点击“开始扫描”后，结果会按“潜在可释放空间”从大到小排列。</div>
                </div>
            </div>
        `;
        (document.body || document.documentElement).append(panel);

        const idsInput = panel.querySelector('#pp-dup-ids');
        const minMbInput = panel.querySelector('#pp-dup-minmb');
        const recCheckbox = panel.querySelector('#pp-dup-rec');
        const startBtn = panel.querySelector('#pp-dup-start');
        const stopBtn = panel.querySelector('#pp-dup-stop');
        const copyBtn = panel.querySelector('#pp-dup-copy');
        const clearBtn = panel.querySelector('#pp-dup-clear');
        const summaryEl = panel.querySelector('#pp-dup-summary');
        const resultEl = panel.querySelector('#pp-dup-result');

        panel.querySelector('#pp-dup-hide').addEventListener('click', () => togglePanel(false));

        panel.querySelector('#pp-dup-use-cur').addEventListener('click', () => {
            idsInput.value = getCurrentFolderId();
        });

        stopBtn.addEventListener('click', () => {
            cancelRequested = true;
        });

        clearBtn.addEventListener('click', () => {
            if (scanning) return;
            latestDups = [];
            copyBtn.disabled = true;
            summaryEl.textContent = '已清空当前扫描结果。';
            resultEl.innerHTML = `<div class="muted">可重新输入文件夹 ID/链接或点击“开始扫描”。</div>`;
            syncFabState();
        });

        copyBtn.addEventListener('click', () => {
            const payload = JSON.stringify({ exportedAt: new Date().toISOString(), groups: latestDups }, null, 2);
            if (typeof GM_setClipboard === 'function') {
                GM_setClipboard(payload, 'text');
                alert(`已复制 ${latestDups.length} 组疑似重复结果 JSON`);
            } else {
                console.log(payload);
                alert('已输出到控制台');
            }
        });

        startBtn.addEventListener('click', async () => {
            if (scanning) return;
            scanning = true;
            cancelRequested = false;
            startBtn.disabled = true;
            stopBtn.disabled = false;
            copyBtn.disabled = true;
            syncFabState();

            try {
                const rawList = idsInput.value.split(/[,，\s]+/).map(parseFolderInput).filter(Boolean);
                const targetIds = rawList.length ? [...new Set(rawList)] : [getCurrentFolderId()];
                const minBytes = Math.max(0, Number(minMbInput.value || 0)) * 1024 * 1024;
                const recursive = !!recCheckbox.checked;

                const { dups, visitedDirs, totalFiles, cancelled } = await scanTargets({
                    targetIds,
                    recursive,
                    minBytes,
                    onDupFound: (curDups, dirs, files) => {
                        latestDups = curDups;
                        syncFabState();
                        renderGroups(
                            summaryEl,
                            resultEl,
                            curDups,
                            `扫描中：已扫 ${dirs} 个目录、${files} 个文件，发现 ${curDups.length} 组疑似重复`
                        );
                    }
                });

                latestDups = dups;
                copyBtn.disabled = dups.length === 0;
                syncFabState();
                renderGroups(
                    summaryEl,
                    resultEl,
                    dups,
                    `${cancelled ? '已中止' : '完成'}：共扫 ${visitedDirs} 个目录、${totalFiles} 个文件，发现 ${dups.length} 组疑似重复`
                );
            } catch (err) {
                summaryEl.textContent = `扫描失败：${err?.message || err}`;
                resultEl.innerHTML = `<div class="muted">请检查登录状态或文件夹 ID 是否正确。</div>`;
                setProgress(`扫描失败：${err?.message || '未知错误'}`, 100, '失败', true);
            } finally {
                scanning = false;
                startBtn.disabled = false;
                stopBtn.disabled = true;
                syncFabState();
            }
        });

        return panel;
    };

    // 支持快捷键 Alt + D 一键显示/隐藏 GUI
    document.addEventListener('keydown', e => {
        if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'd') {
            e.preventDefault();
            togglePanel();
        }
    });

    if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('显示/隐藏可疑重复扫描 GUI', () => togglePanel());
    }

    ensureFab();
    ensurePanel();
})();
