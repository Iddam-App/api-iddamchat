/* ═══════════════════════════════════════════════════════════════════
   IddamChat — Shared JavaScript (Performance-optimized)
   ═══════════════════════════════════════════════════════════════════ */

const API = '';
const REACTIONS = {like:'👍', love:'❤️', pray:'🙏', amen:'🙌', fire:'🔥'};

// ─── Cached user data (avoid repeated JSON.parse of localStorage) ───
let _cachedUserData = null;
function getCachedUser() {
    if (!_cachedUserData) {
        try { _cachedUserData = JSON.parse(localStorage.getItem('user_data') || '{}'); }
        catch(e) { _cachedUserData = {}; }
    }
    return _cachedUserData;
}
function invalidateUserCache() { _cachedUserData = null; }

// ─── Auth Helpers ─────────────────────────────────────────
function getToken() { return localStorage.getItem('access_token'); }
function isLoggedIn() { return !!getToken(); }

// ─── API Response Cache (stale-while-revalidate) ─────────
const _apiCache = {};
const API_CACHE_TTL = 60000; // 60s - serve from cache
const API_CACHE_MAX = 50;

function _apiCacheKey(url) { return url; }

function _apiCacheGet(url) {
    const entry = _apiCache[url];
    if (!entry) return null;
    return entry;
}

function _apiCacheSet(url, body, status) {
    // Evict oldest if too many
    const keys = Object.keys(_apiCache);
    if (keys.length >= API_CACHE_MAX) {
        let oldest = keys[0], oldestTime = _apiCache[keys[0]].ts;
        for (const k of keys) {
            if (_apiCache[k].ts < oldestTime) { oldest = k; oldestTime = _apiCache[k].ts; }
        }
        delete _apiCache[oldest];
    }
    _apiCache[url] = { body, status, ts: Date.now() };
}

function apiCacheClear(pattern) {
    if (!pattern) { for (const k in _apiCache) delete _apiCache[k]; return; }
    for (const k in _apiCache) { if (k.includes(pattern)) delete _apiCache[k]; }
}

async function authFetch(url, opts = {}) {
    const method = (opts.method || 'GET').toUpperCase();
    const isGet = method === 'GET' && !opts.signal;

    // For GET requests, return cached response immediately if available
    if (isGet) {
        const cached = _apiCacheGet(url);
        if (cached && (Date.now() - cached.ts) < API_CACHE_TTL) {
            // Return a fake Response with cached data
            const res = new Response(JSON.stringify(cached.body), {
                status: cached.status,
                headers: { 'Content-Type': 'application/json', 'X-Cache': 'hit' },
            });
            // Revalidate in background (silent)
            _authFetchReal(url, opts).then(bgRes => {
                if (bgRes.ok) bgRes.clone().json().then(d => _apiCacheSet(url, d, bgRes.status)).catch(() => {});
            }).catch(() => {});
            return res;
        }
    }

    const res = await _authFetchReal(url, opts);

    // Cache successful GET responses
    if (isGet && res.ok) {
        try {
            const clone = res.clone();
            const data = await clone.json();
            _apiCacheSet(url, data, res.status);
            // Return a new response since we consumed the clone
            return new Response(JSON.stringify(data), {
                status: res.status,
                headers: { 'Content-Type': 'application/json' },
            });
        } catch(e) {
            return res;
        }
    }

    // Invalidate cache on mutations
    if (!isGet && res.ok) {
        // Invalidate related cache entries
        const base = url.split('?')[0].split('/').slice(0, 4).join('/');
        apiCacheClear(base);
    }

    return res;
}

async function _authFetchReal(url, opts = {}) {
    // Build headers, preserving any already-set headers
    if (!opts.headers) opts.headers = {};
    opts.headers['Authorization'] = 'Bearer ' + getToken();
    // Only set Content-Type for non-FormData bodies
    if (!(opts.body instanceof FormData)) {
        if (!opts.headers['Content-Type']) {
            opts.headers['Content-Type'] = 'application/json';
        }
    } else {
        // Ensure Content-Type is NOT set for FormData (browser sets boundary)
        delete opts.headers['Content-Type'];
    }

    let res;
    try {
        res = await fetch(API + url, opts);
    } catch (e) {
        console.error('authFetch network error:', e);
        throw e;
    }

    if (res.status === 401) {
        const refreshToken = localStorage.getItem('refresh_token');
        if (!refreshToken) {
            logout();
            return res;
        }
        try {
            const refreshRes = await fetch(API + '/api/auth/token/refresh/', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refresh: refreshToken })
            });
            if (refreshRes.ok) {
                const data = await refreshRes.json();
                localStorage.setItem('access_token', data.access);
                if (data.refresh) localStorage.setItem('refresh_token', data.refresh);
                opts.headers['Authorization'] = 'Bearer ' + data.access;
                res = await fetch(API + url, opts);
            } else {
                logout();
                return res;
            }
        } catch (e) {
            console.error('Token refresh failed:', e);
            logout();
            return res;
        }
    }
    return res;
}

function logout() {
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    localStorage.removeItem('user_data');
    window.location.href = '/login/';
}

// ─── Upload with Progress (uses XHR for upload.onprogress) ───
function uploadWithProgress(url, formData, onProgress, method) {
    method = method || 'POST';

    function makeXhr(token) {
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open(method, API + url);
            xhr.setRequestHeader('Authorization', 'Bearer ' + token);

            xhr.upload.onprogress = (e) => {
                if (e.lengthComputable && onProgress) {
                    onProgress(Math.round((e.loaded / e.total) * 100));
                }
            };

            xhr.onload = () => resolve({
                status: xhr.status,
                ok: xhr.status >= 200 && xhr.status < 300,
                json: () => JSON.parse(xhr.responseText),
            });

            xhr.onerror = () => reject(new Error('Network error'));
            xhr.send(formData);
        });
    }

    return makeXhr(getToken()).then(res => {
        if (res.status === 401) {
            const refreshToken = localStorage.getItem('refresh_token');
            if (!refreshToken) { logout(); return Promise.reject(new Error('Auth failed')); }
            return fetch(API + '/api/auth/token/refresh/', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refresh: refreshToken })
            }).then(r => {
                if (!r.ok) { logout(); return Promise.reject(new Error('Refresh failed')); }
                return r.json();
            }).then(data => {
                localStorage.setItem('access_token', data.access);
                if (data.refresh) localStorage.setItem('refresh_token', data.refresh);
                return makeXhr(data.access);
            });
        }
        return res;
    });
}

// ─── Upload Progress Bar Helper ──────────────────────────
function showUploadProgress(containerId) {
    const bar = document.getElementById(containerId);
    if (!bar) return;
    bar.style.display = 'block';
    const fill = bar.querySelector('.upload-progress-fill');
    const text = bar.querySelector('.upload-progress-text');
    if (fill) fill.style.width = '0%';
    if (text) text.textContent = '0%';
}

function updateUploadProgress(containerId, percent) {
    const bar = document.getElementById(containerId);
    if (!bar) return;
    const fill = bar.querySelector('.upload-progress-fill');
    const text = bar.querySelector('.upload-progress-text');
    if (fill) fill.style.width = percent + '%';
    if (text) text.textContent = percent + '%';
}

function hideUploadProgress(containerId) {
    const bar = document.getElementById(containerId);
    if (!bar) return;
    bar.style.display = 'none';
}

// ─── Utilities ────────────────────────────────────────────
function formatTimeAgo(dateStr) {
    if (!dateStr) return '';
    const diff = (Date.now() - new Date(dateStr).getTime()) / 1000;
    if (isNaN(diff)) return '';
    if (diff < 60) return 'Ahora';
    if (diff < 3600) return Math.floor(diff / 60) + ' min';
    if (diff < 86400) return Math.floor(diff / 3600) + ' h';
    if (diff < 604800) return Math.floor(diff / 86400) + ' d';
    return new Date(dateStr).toLocaleDateString('es');
}

// Reuse a single element for escapeHtml (avoid creating DOM nodes per call)
const _escapeEl = document.createElement('span');
function escapeHtml(text) {
    if (!text) return '';
    _escapeEl.textContent = text;
    return _escapeEl.innerHTML;
}

function renderHashtags(escapedHtml) {
    // Render both #hashtags and @mentions as clickable links
    let result = escapedHtml.replace(/#(\w+)/g, '<a href="/explore/?hashtag=$1" class="hashtag-link">#$1</a>');
    result = result.replace(/@(\w+)/g, '<a href="#" class="mention-link" onclick="navigateToUser(\'$1\'); return false;">@$1</a>');
    return result;
}

// Navigate to a mentioned user's profile (uses mention cache)
async function navigateToUser(username) {
    // Check mention cache first
    const cacheKey = username.toLowerCase();
    if (_mentionCache[cacheKey]) {
        const match = _mentionCache[cacheKey].find(u => u.username.toLowerCase() === cacheKey);
        if (match) { _spaEnabled ? spaNavigate(`/profile/${match.id}/`) : (window.location.href = `/profile/${match.id}/`); return; }
    }
    try {
        const res = await authFetch(`/api/auth/users/search/?q=${encodeURIComponent(username)}`);
        if (res.ok) {
            const data = await res.json();
            const users = data.results || data;
            _mentionCache[cacheKey] = users;
            const match = users.find(u => u.username.toLowerCase() === cacheKey);
            if (match) { _spaEnabled ? spaNavigate(`/profile/${match.id}/`) : (window.location.href = `/profile/${match.id}/`); return; }
        }
    } catch(e) {}
    showToast('Usuario no encontrado');
}

// ─── SPA Navigation (Turbolinks-style) ───────────────────────
let _pageUnloadCallbacks = [];
const _pageCache = new Map();
const SPA_MAX_CACHE = 8;
let _spaEnabled = false;

/** Replace DOMContentLoaded — runs fn immediately (scripts load after DOM) */
function onPageReady(fn) { fn(); }

/** Register cleanup for current page (intervals, listeners, observers) */
function onPageUnload(fn) { _pageUnloadCallbacks.push(fn); }

function _runPageUnload() {
    _pageUnloadCallbacks.forEach(fn => { try { fn(); } catch(e) { console.warn('unload err', e); } });
    _pageUnloadCallbacks = [];
    // Remove page-scoped styles
    document.querySelectorAll('style[data-spa-page]').forEach(s => s.remove());
}

function initSpaRouter() {
    if (_spaEnabled || !isLoggedIn()) return;
    _spaEnabled = true;

    // Intercept link clicks (delegated)
    document.addEventListener('click', (e) => {
        if (!_spaEnabled) return;
        const link = e.target.closest('a[href]');
        if (!link) return;

        const href = link.getAttribute('href');
        if (!href || href === '#' || href.startsWith('#') || href.startsWith('javascript:')) return;
        if (link.target === '_blank' || link.hasAttribute('download')) return;
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        // Skip modal triggers
        if (link.hasAttribute('data-bs-toggle')) return;

        let url;
        try { url = new URL(href, window.location.origin); } catch(_) { return; }
        if (url.origin !== window.location.origin) return;

        // Skip auth/api/admin paths
        const p = url.pathname;
        if (p.startsWith('/api/') || p.startsWith('/login') || p.startsWith('/register') || p.startsWith('/admin')) return;

        e.preventDefault();
        spaNavigate(url.pathname + url.search + url.hash);
    });

    // Back/forward buttons
    window.addEventListener('popstate', () => {
        _spaLoadPage(window.location.pathname + window.location.search, false);
    });

    // Mark initial state
    history.replaceState({ spa: true }, '', window.location.href);

    // Mark initial page styles for cleanup on first SPA navigation
    const ps = document.getElementById('page-scripts');
    if (ps) ps.querySelectorAll('style').forEach(s => s.setAttribute('data-spa-page', '1'));

    // Prefetch nav links on hover/touch
    const navLinks = document.querySelectorAll('.bottom-nav .nav-tab[href], .nav-icon-btn[href]');
    navLinks.forEach(link => {
        const prefetch = () => _spaPrefetch(link.getAttribute('href'));
        link.addEventListener('mouseenter', prefetch, { passive: true, once: true });
        link.addEventListener('touchstart', prefetch, { passive: true, once: true });
    });

    // Prefetch nav pages lazily (staggered to avoid flooding the server)
    let prefetchIdx = 0;
    const prefetchNext = () => {
        if (prefetchIdx < navLinks.length) {
            _spaPrefetch(navLinks[prefetchIdx].getAttribute('href'));
            prefetchIdx++;
            setTimeout(prefetchNext, 3000);
        }
    };
    setTimeout(prefetchNext, 4000);
}

function spaNavigate(path) {
    const current = window.location.pathname + window.location.search;
    if (path === current) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    history.pushState({ spa: true }, '', path);
    _spaLoadPage(path, true);
}

async function _spaLoadPage(path, animate) {
    _runPageUnload();
    _spaShowBar();

    try {
        let html = _pageCache.get(path);
        if (!html) {
            const res = await fetch(path, { credentials: 'same-origin' });
            if (!res.ok || !res.headers.get('content-type')?.includes('text/html')) {
                window.location.href = path; return;
            }
            html = await res.text();
        }

        const doc = new DOMParser().parseFromString(html, 'text/html');
        const newMain = doc.querySelector('main');
        const newPageScripts = doc.getElementById('page-scripts');
        const newTitle = doc.querySelector('title');

        if (!newMain) { window.location.href = path; return; }

        // Update title
        if (newTitle) document.title = newTitle.textContent;

        const main = document.querySelector('main');

        if (animate) {
            main.classList.add('spa-exit');
            await new Promise(r => setTimeout(r, 120));
        }

        // Swap content
        main.innerHTML = newMain.innerHTML;
        main.classList.remove('spa-exit');
        if (animate) main.classList.add('spa-enter');

        // Update nav highlights
        _spaUpdateNav(path);

        // Execute page scripts + styles
        if (newPageScripts) _spaExecScripts(newPageScripts);

        // Scroll up
        window.scrollTo(0, 0);

        if (animate) {
            requestAnimationFrame(() => {
                requestAnimationFrame(() => main.classList.remove('spa-enter'));
            });
        }

        // Cache (limit size)
        _pageCache.set(path, html);
        if (_pageCache.size > SPA_MAX_CACHE) {
            _pageCache.delete(_pageCache.keys().next().value);
        }
    } catch(e) {
        console.error('SPA nav error:', e);
        window.location.href = path;
    } finally {
        _spaHideBar();
    }
}

function _spaExecScripts(container) {
    // Styles first
    container.querySelectorAll('style').forEach(s => {
        const el = document.createElement('style');
        el.setAttribute('data-spa-page', '1');
        el.textContent = s.textContent;
        document.head.appendChild(el);
    });
    // Then scripts (replace top-level let/const with var for re-declaration safety)
    container.querySelectorAll('script').forEach(old => {
        const el = document.createElement('script');
        if (old.src) { el.src = old.src; }
        else { el.textContent = old.textContent.replace(/^(let |const )/gm, 'var '); }
        document.body.appendChild(el);
        if (!old.src) el.remove();
    });
}

function _spaUpdateNav(path) {
    // Bottom nav
    document.querySelectorAll('.bottom-nav .nav-tab').forEach(tab => {
        tab.classList.remove('active');
        const page = tab.dataset.page;
        if (!page) return;
        if (page === 'feed' && (path === '/feed/' || path === '/')) tab.classList.add('active');
        else if (page === 'hobbies' && path.startsWith('/hobbies')) tab.classList.add('active');
        else if (page === 'chat' && path.startsWith('/chat')) tab.classList.add('active');
        else if (page === 'profile' && path.startsWith('/profile')) tab.classList.add('active');
    });
    // Top nav
    const topBtns = {
        'nav-hosting-btn': '/hosting',
        'nav-bible-btn': '/bible',
        'nav-jobs-btn': '/jobs',
        'nav-groups-btn': '/groups',
        'nav-notif-btn': '/notifications',
    };
    Object.entries(topBtns).forEach(([id, prefix]) => {
        const btn = document.getElementById(id);
        if (btn) btn.classList.toggle('active', path.startsWith(prefix));
    });
}

function _spaShowBar() {
    let bar = document.getElementById('spa-loading-bar');
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'spa-loading-bar';
        bar.className = 'spa-loading-bar';
        document.body.appendChild(bar);
    }
    bar.style.display = 'block';
    bar.style.opacity = '1';
    bar.style.width = '0%';
    bar.style.transition = 'none';
    requestAnimationFrame(() => {
        bar.style.transition = 'width 6s cubic-bezier(0.1, 0.7, 0.2, 1)';
        bar.style.width = '80%';
    });
}

function _spaHideBar() {
    const bar = document.getElementById('spa-loading-bar');
    if (!bar) return;
    bar.style.transition = 'width 0.15s ease';
    bar.style.width = '100%';
    setTimeout(() => {
        bar.style.transition = 'opacity 0.25s ease';
        bar.style.opacity = '0';
        setTimeout(() => { bar.style.display = 'none'; }, 250);
    }, 150);
}

function _spaPrefetch(path) {
    if (!path || _pageCache.has(path)) return;
    fetch(path, { credentials: 'same-origin' })
        .then(r => r.ok ? r.text() : null)
        .then(html => { if (html) _pageCache.set(path, html); })
        .catch(() => {});
}

/** Invalidate SPA cache (call after creating posts, etc.) */
function spaClearCache() { _pageCache.clear(); }

// ─── Double-tap to Like on Post Images ────────────────────
function initDoubleTapLike() {
    document.addEventListener('dblclick', function(e) {
        const imgContainer = e.target.closest('.post-card-images');
        if (!imgContainer) return;
        const card = imgContainer.closest('.post-card');
        if (!card) return;
        const postId = card.id.replace('post-', '');
        if (!postId) return;

        // Show heart animation
        const heart = document.createElement('div');
        heart.className = 'double-tap-heart';
        heart.innerHTML = '<i class="bi bi-heart-fill"></i>';
        imgContainer.appendChild(heart);
        setTimeout(() => heart.remove(), 900);

        // Like the post
        const likeBtn = card.querySelector('.action-btn[data-reaction]');
        if (likeBtn && !likeBtn.dataset.reaction) {
            react(parseInt(postId), 'like');
            likeBtn.classList.add('just-liked');
            setTimeout(() => likeBtn.classList.remove('just-liked'), 500);
        }
    });
}

// Initialize double-tap
initDoubleTapLike();

// ─── Mention Autocomplete for Post/Group Post Creation ────
let mentionSearchTimer = null;
const _mentionCache = {}; // cache search results to avoid redundant API calls

function initMentionAutocomplete(textareaId, dropdownId) {
    const textarea = document.getElementById(textareaId);
    if (!textarea) return;

    // Create dropdown if not exists
    let dropdown = document.getElementById(dropdownId);
    if (!dropdown) {
        dropdown = document.createElement('div');
        dropdown.id = dropdownId;
        dropdown.className = 'mention-autocomplete';
        textarea.parentElement.style.position = 'relative';
        textarea.parentElement.appendChild(dropdown);
    }

    textarea.addEventListener('input', function() {
        const val = this.value;
        const cursorPos = this.selectionStart;
        const textBeforeCursor = val.substring(0, cursorPos);

        // Find @ pattern before cursor
        const match = textBeforeCursor.match(/@(\w{1,20})$/);
        if (match) {
            const query = match[1];
            clearTimeout(mentionSearchTimer);
            mentionSearchTimer = setTimeout(() => searchMentions(query, dropdown, textarea), 180);
        } else {
            dropdown.classList.remove('show');
        }
    });

    textarea.addEventListener('keydown', function(e) {
        if (!dropdown.classList.contains('show')) return;
        const options = dropdown.querySelectorAll('.mention-option');
        const highlighted = dropdown.querySelector('.mention-option.highlighted');
        let idx = Array.from(options).indexOf(highlighted);

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (highlighted) highlighted.classList.remove('highlighted');
            idx = (idx + 1) % options.length;
            options[idx].classList.add('highlighted');
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (highlighted) highlighted.classList.remove('highlighted');
            idx = idx <= 0 ? options.length - 1 : idx - 1;
            options[idx].classList.add('highlighted');
        } else if (e.key === 'Enter' && highlighted) {
            e.preventDefault();
            selectMention(highlighted.dataset.username, textarea, dropdown);
        } else if (e.key === 'Escape') {
            dropdown.classList.remove('show');
        }
    });
}

async function searchMentions(query, dropdown, textarea) {
    if (query.length < 1) { dropdown.classList.remove('show'); return; }

    // Check cache first
    const cacheKey = query.toLowerCase();
    let users;
    if (_mentionCache[cacheKey]) {
        users = _mentionCache[cacheKey];
    } else {
        try {
            const res = await authFetch(`/api/auth/users/search/?q=${encodeURIComponent(query)}`);
            if (!res.ok) return;
            const data = await res.json();
            users = (data.results || data).slice(0, 5);
            _mentionCache[cacheKey] = users;
        } catch(e) { return; }
    }
        if (!users || users.length === 0) { dropdown.classList.remove('show'); return; }

        dropdown.innerHTML = users.map(u => {
            const initial = ((u.first_name || u.username || '?')[0]).toUpperCase();
            const avatarInner = u.avatar ? `<img src="${u.avatar}" alt="">` : initial;
            const name = u.display_name || [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username;
            return `<div class="mention-option" data-username="${u.username}" onclick="selectMention('${u.username}', document.getElementById('${textarea.id}'), this.parentElement)">
                <div class="mention-avatar">${avatarInner}</div>
                <div>
                    <div class="mention-name">${escapeHtml(name)}</div>
                    <div class="mention-username">@${u.username}</div>
                </div>
            </div>`;
        }).join('');

        dropdown.classList.add('show');
        const first = dropdown.querySelector('.mention-option');
        if (first) first.classList.add('highlighted');
}

function selectMention(username, textarea, dropdown) {
    const val = textarea.value;
    const cursorPos = textarea.selectionStart;
    const textBefore = val.substring(0, cursorPos);
    const textAfter = val.substring(cursorPos);

    // Replace @partial with @username
    const newBefore = textBefore.replace(/@\w*$/, '@' + username + ' ');
    textarea.value = newBefore + textAfter;
    textarea.selectionStart = textarea.selectionEnd = newBefore.length;
    textarea.focus();
    dropdown.classList.remove('show');
}

function showToast(message) {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.className = 'toast-container';
        container.id = 'toast-container';
        document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = 'toast-iddam';
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.transition = 'opacity 0.3s, transform 0.3s';
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(8px)';
        setTimeout(() => toast.remove(), 300);
    }, 2700);
}

// ─── Post Card Rendering ─────────────────────────────────
function renderPostCard(post, opts = {}) {
    const author = post.author || {};
    const initial = (author.first_name || author.username || '?')[0].toUpperCase();
    const avatarHtml = author.avatar
        ? `<img src="${author.avatar}" alt="">`
        : initial;
    const displayName = author.display_name || author.first_name || author.username;
    const timeAgo = formatTimeAgo(post.created_at);
    const me = getCachedUser();
    const isMe = me.id === author.id;

    let imagesHtml = '';
    if (post.images && post.images.length > 0) {
        if (post.images.length === 1) {
            imagesHtml = `<div class="post-card-images"><img src="${post.images[0].image}" alt="" loading="lazy"></div>`;
        } else {
            const gridClass = post.images.length >= 3 ? 'grid-3' : 'grid-2';
            const imgs = post.images.slice(0, 4).map(i => `<img src="${i.image}" alt="" loading="lazy">`).join('');
            imagesHtml = `<div class="post-card-images"><div class="image-grid ${gridClass}">${imgs}</div></div>`;
        }
    }

    const reactionEmoji = post.my_reaction ? REACTIONS[post.my_reaction] || '👍' : '';
    const likedClass = post.my_reaction ? 'liked' : '';

    let menuHtml = '';
    if (isMe) {
        const hiddenLabel = post.is_hidden ? 'Mostrar' : 'Ocultar';
        menuHtml = `
        <div class="post-dropdown">
            <div class="post-menu" onclick="toggleMenu(this)"><i class="bi bi-three-dots"></i></div>
            <div class="post-dropdown-menu">
                <button onclick="toggleHidePost(${post.id})"><i class="bi bi-eye-slash"></i> ${hiddenLabel}</button>
                <button class="text-danger" onclick="deletePost(${post.id})"><i class="bi bi-trash"></i> Eliminar</button>
            </div>
        </div>`;
    }

    const hiddenBadge = post.is_hidden ? '<span class="meta-badge ms-2" style="font-size:0.68rem; opacity:0.7;">Oculto</span>' : '';
    const typeLabel = opts.showType && post.post_type === 'hobby' ? '<span class="meta-badge ms-2" style="font-size:0.68rem;">Hobby</span>' : '';
    const timeExtra = opts.showTypeInline && post.post_type === 'hobby' ? ' · Hobby' : '';

    // Comment button: link vs focus
    let commentBtn;
    if (opts.commentFocus) {
        commentBtn = `<button class="action-btn" onclick="document.getElementById('comment-input').focus()" style="flex:1;">
            <i class="bi bi-chat"></i><span>Comentar</span>
        </button>`;
    } else {
        commentBtn = `<a href="/post/${post.id}/" class="action-btn" style="flex:1; text-decoration:none;">
            <i class="bi bi-chat"></i><span>Comentar</span>
        </a>`;
    }

    return `
    <div class="post-card" id="post-${post.id}" style="${post.is_hidden ? 'opacity:0.5;' : ''}">
        <div class="post-card-header">
            <a href="/profile/${author.id}/" class="avatar-sm">${avatarHtml}</a>
            <div class="author-info">
                <a href="/profile/${author.id}/" class="author-name">${escapeHtml(displayName)}</a>${hiddenBadge}${typeLabel}
                <div class="post-time">${timeAgo}${timeExtra}</div>
            </div>
            ${menuHtml}
        </div>
        <div class="post-card-body">
            ${post.title ? `<div class="post-title">${escapeHtml(post.title)}</div>` : ''}
            <div class="post-text">${renderHashtags(escapeHtml(post.content))}</div>
        </div>
        ${imagesHtml}
        <div class="post-card-stats">
            <div class="reactions-count" id="reactions-${post.id}">
                ${post.reaction_count > 0 ? '👍 ' + post.reaction_count : ''}
            </div>
            <div>
                ${post.comment_count > 0 ? post.comment_count + ' comentario' + (post.comment_count > 1 ? 's' : '') : ''}
            </div>
        </div>
        <div class="post-card-actions">
            <div style="position:relative; flex:1; display:flex;">
                <div class="reaction-picker" id="picker-${post.id}">
                    ${Object.entries(REACTIONS).map(([k,v]) => `<button onclick="react(${post.id},'${k}')" title="${k}">${v}</button>`).join('')}
                </div>
                <button class="action-btn ${likedClass}" style="flex:1;" onclick="react(${post.id},'like')" onmouseenter="showPicker(${post.id})" onmouseleave="hidePicker(${post.id})" data-reaction="${post.my_reaction || ''}">
                    <i class="bi ${post.my_reaction ? 'bi-hand-thumbs-up-fill' : 'bi-hand-thumbs-up'}"></i>
                    <span>${reactionEmoji || 'Me gusta'}</span>
                </button>
            </div>
            ${commentBtn}
            <button class="action-btn" onclick="savePost(${post.id})" style="flex:1;" data-action="save">
                <i class="bi ${post.is_saved ? 'bi-bookmark-fill' : 'bi-bookmark'}"></i>
                <span>${post.is_saved ? 'Guardado' : 'Guardar'}</span>
            </button>
        </div>
    </div>`;
}

// ─── Reactions ────────────────────────────────────────────
let pickerTimeout;
function showPicker(postId) {
    clearTimeout(pickerTimeout);
    const el = document.getElementById('picker-' + postId);
    if (el) el.classList.add('show');
}
function hidePicker(postId) {
    pickerTimeout = setTimeout(() => {
        const el = document.getElementById('picker-' + postId);
        if (el) el.classList.remove('show');
    }, 300);
}

async function react(postId, type) {
    hidePicker(postId);
    const card = document.getElementById('post-' + postId);
    if (!card) return;
    const btn = card.querySelector('.action-btn[data-reaction]');
    if (!btn) return;
    const current = btn.dataset.reaction;
    const icon = btn.querySelector('i');
    const span = btn.querySelector('span');

    // Optimistic UI — update instantly, revert on failure
    if (current === type) {
        // Unreact optimistically
        btn.dataset.reaction = '';
        btn.classList.remove('liked');
        icon.className = 'bi bi-hand-thumbs-up';
        span.textContent = 'Me gusta';

        authFetch(`/api/posts/${postId}/react/`, { method: 'DELETE' }).then(res => {
            if (res.ok) {
                return res.json().then(data => {
                    const el = document.getElementById(`reactions-${postId}`);
                    if (el) el.textContent = data.reaction_count > 0 ? '👍 ' + data.reaction_count : '';
                });
            }
            // Revert
            btn.dataset.reaction = type;
            btn.classList.add('liked');
            icon.className = 'bi bi-hand-thumbs-up-fill';
            span.textContent = REACTIONS[type];
        }).catch(() => {
            btn.dataset.reaction = type;
            btn.classList.add('liked');
            icon.className = 'bi bi-hand-thumbs-up-fill';
            span.textContent = REACTIONS[type];
        });
    } else {
        // React optimistically
        btn.dataset.reaction = type;
        btn.classList.add('liked');
        icon.className = 'bi bi-hand-thumbs-up-fill';
        span.textContent = REACTIONS[type];
        btn.classList.add('just-liked');
        setTimeout(() => btn.classList.remove('just-liked'), 500);

        authFetch(`/api/posts/${postId}/react/`, {
            method: 'POST',
            body: JSON.stringify({ reaction_type: type })
        }).then(res => {
            if (res.ok) {
                return res.json().then(data => {
                    const el = document.getElementById(`reactions-${postId}`);
                    if (el && data.reaction_count != null) el.textContent = data.reaction_count > 0 ? '👍 ' + data.reaction_count : '';
                });
            }
            // Revert
            btn.dataset.reaction = current || '';
            btn.classList.toggle('liked', !!current);
            icon.className = current ? 'bi bi-hand-thumbs-up-fill' : 'bi bi-hand-thumbs-up';
            span.textContent = current ? (REACTIONS[current] || 'Me gusta') : 'Me gusta';
        }).catch(() => {
            btn.dataset.reaction = current || '';
            btn.classList.toggle('liked', !!current);
            icon.className = current ? 'bi bi-hand-thumbs-up-fill' : 'bi bi-hand-thumbs-up';
            span.textContent = current ? (REACTIONS[current] || 'Me gusta') : 'Me gusta';
        });
    }
}

// ─── Save Post (optimistic UI) ────────────────────────────
function savePost(postId) {
    const card = document.getElementById('post-' + postId);
    if (!card) return;
    const saveBtn = card.querySelector('.action-btn[data-action="save"]');
    if (!saveBtn) return;
    const icon = saveBtn.querySelector('i');
    const span = saveBtn.querySelector('span');
    const wasSaved = icon.classList.contains('bi-bookmark-fill');

    // Optimistic toggle
    icon.className = wasSaved ? 'bi bi-bookmark' : 'bi bi-bookmark-fill';
    span.textContent = wasSaved ? 'Guardar' : 'Guardado';

    authFetch(`/api/posts/${postId}/save/`, { method: 'POST' }).then(res => {
        if (res.ok) {
            res.json().then(data => {
                icon.className = data.saved ? 'bi bi-bookmark-fill' : 'bi bi-bookmark';
                span.textContent = data.saved ? 'Guardado' : 'Guardar';
                showToast(data.saved ? 'Guardado' : 'Removida de guardados');
            });
        } else {
            // Revert
            icon.className = wasSaved ? 'bi bi-bookmark-fill' : 'bi bi-bookmark';
            span.textContent = wasSaved ? 'Guardado' : 'Guardar';
        }
    }).catch(() => {
        icon.className = wasSaved ? 'bi bi-bookmark-fill' : 'bi bi-bookmark';
        span.textContent = wasSaved ? 'Guardado' : 'Guardar';
        showToast('Error de conexion');
    });
}

// ─── Post Menu ────────────────────────────────────────────
function toggleMenu(el) {
    const menu = el.nextElementSibling;
    document.querySelectorAll('.post-dropdown-menu.show').forEach(m => {
        if (m !== menu) m.classList.remove('show');
    });
    menu.classList.toggle('show');
}

document.addEventListener('click', (e) => {
    if (!e.target.closest('.post-dropdown')) {
        document.querySelectorAll('.post-dropdown-menu.show').forEach(m => m.classList.remove('show'));
    }
}, { passive: true });

async function toggleHidePost(postId) {
    try {
        const res = await authFetch(`/api/posts/${postId}/hide/`, { method: 'POST' });
        if (res.ok) {
            const data = await res.json();
            const card = document.getElementById('post-' + postId);
            if (card) card.style.opacity = data.is_hidden ? '0.5' : '1';
            showToast(data.is_hidden ? 'Publicacion oculta' : 'Publicacion visible');
        }
    } catch(e) {
        showToast('Error de conexion');
    }
}

async function deletePost(postId) {
    if (!window.confirm('Seguro que deseas eliminar esta publicacion?')) return;
    try {
        const res = await authFetch(`/api/posts/${postId}/`, { method: 'DELETE' });
        if (res.ok || res.status === 204) {
            const card = document.getElementById('post-' + postId);
            if (card) {
                card.style.transition = 'opacity 0.3s, transform 0.3s';
                card.style.opacity = '0';
                card.style.transform = 'translateY(-8px)';
                setTimeout(() => card.remove(), 300);
            }
            showToast('Publicacion eliminada');
        }
    } catch(e) {
        showToast('Error de conexion');
    }
}
