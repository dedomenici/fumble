// Picks the backend and exposes one client to the UI:
//  - live:  the Node/Express API (same origin when served by Node, or brand.liveApiBase / brand.apiBase / ?api=URL)
//  - local: the in-browser preview backend (localhost static preview or ?api=local)
(function () {
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
  };

  const WAKEUP_MSG = 'Waking up the server\u2026 this can take ~20 seconds the first time';
  const STALLED_MSG = 'The server is taking longer than usual to wake up.';

  function emitWakeup(detail) {
    try { window.dispatchEvent(new CustomEvent('fumble:wakeup', { detail })); } catch {}
  }

  function isTransientStatus(status) {
    return status === 0 || status === 502 || status === 503 || status === 504;
  }

  function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  function sameOriginAs(urlStr) {
    if (!urlStr) return true;
    try { return new URL(urlStr, location.href).origin === location.origin; } catch { return false; }
  }

  function resolveTarget(brand, loc, explicitOverride) {
    const host = (loc && loc.hostname) || '';
    const proto = (loc && loc.protocol) || '';
    const origin = (loc && loc.origin) || '';
    const onLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || proto === 'file:';
    const onStaticHost = /\.github\.io$/i.test(host);
    const norm = u => String(u || '').trim().replace(/\/$/, '');
    const sameOrigin = u => {
      if (!u) return true;
      try { return new URL(u, origin || 'http://localhost').origin === origin; } catch { return false; }
    };
    const explicit = norm(explicitOverride || (brand && brand.apiBase));
    const liveBase = norm(brand && brand.liveApiBase);

    if (explicit) {
      return { kind: 'remote', base: sameOrigin(explicit) ? '' : explicit };
    }
    if (onStaticHost && liveBase) {
      return { kind: 'remote', base: sameOrigin(liveBase) ? '' : liveBase };
    }
    if (onLocalHost) {
      return { kind: 'local-probe', base: '' };
    }
    if (liveBase && sameOrigin(liveBase)) {
      return { kind: 'same-origin', base: '' };
    }
    return { kind: 'same-origin-or-remote', base: '', fallbackRemote: liveBase };
  }

  function liveClient(base) {
    const crossSite = !!base && !sameOriginAs(base);
    const url = p => base + p;
    let slowPending = 0;
    let slowTimer = null;
    let slowShown = false;

    function startSlowWatch() {
      if (!crossSite) return;
      slowPending++;
      if (slowPending === 1 && !slowShown && !slowTimer) {
        slowTimer = setTimeout(() => {
          slowTimer = null;
          if (slowPending > 0) {
            slowShown = true;
            emitWakeup({ waking: true, message: WAKEUP_MSG });
          }
        }, 2500);
      }
    }

    function endSlowWatch() {
      if (!crossSite) return;
      slowPending = Math.max(0, slowPending - 1);
      if (slowPending === 0) {
        if (slowTimer) { clearTimeout(slowTimer); slowTimer = null; }
        if (slowShown) {
          slowShown = false;
          emitWakeup({ waking: false });
        }
      }
    }

    async function req(method, path, body, isForm) {
      const headers = {};
      const token = ls.get('fumble.token');
      const gate = ls.get('fumble.gateToken');
      if (token) headers.Authorization = 'Bearer ' + token;
      if (gate) headers['X-Site-Gate'] = gate;
      if (body && !isForm) headers['Content-Type'] = 'application/json';
      const maxAttempts = (crossSite && method === 'GET') ? 2 : 1;
      startSlowWatch();
      try {
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          let res;
          try {
            res = await fetch(url(path), { method, headers, credentials: 'include', body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
          } catch (e) {
            if (attempt < maxAttempts) {
              slowShown = true;
              emitWakeup({ waking: true, message: WAKEUP_MSG });
              await sleep(2000);
              continue;
            }
            throw Object.assign(new Error('Could not reach the server.'), { status: 0 });
          }
          if (attempt < maxAttempts && isTransientStatus(res.status)) {
            slowShown = true;
            emitWakeup({ waking: true, message: WAKEUP_MSG });
            await sleep(2000);
            continue;
          }
          let data = {};
          try { data = await res.json(); } catch {}
          if (!res.ok) {
            if (data.error === 'site_locked') window.dispatchEvent(new Event('fumble:locked'));
            throw Object.assign(new Error(data.error === 'site_locked' ? 'The site is locked.' : (data.error || 'Something went wrong.')), { status: res.status });
          }
          return data;
        }
      } finally {
        endSlowWatch();
      }
    }
    const fixPhotos = obj => {
      // Photo URLs are server-relative; prefix the API base, and add the gate token for cross-site <img>.
      const gate = ls.get('fumble.gateToken');
      const walk = o => {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) return o.forEach(walk);
        if (o.url && typeof o.url === 'string' && o.url.startsWith('/api/photos/')) o.url = base + o.url + (crossSite && gate ? (o.url.includes('?') ? '&' : '?') + 'g=' + encodeURIComponent(gate) : '');
        Object.values(o).forEach(walk);
      };
      walk(obj); return obj;
    };
    const remember = r => { if (r.token && crossSite) ls.set('fumble.token', r.token); return fixPhotos(r); };
    return {
      mode: 'live', base, crossSite,
      async init() {},
      async gateStatus() {
        try { const r = await fetch(url('/api/gate'), { credentials: 'include', headers: ls.get('fumble.gateToken') ? { 'X-Site-Gate': ls.get('fumble.gateToken') } : {} }); return (await r.json()).unlocked !== false; }
        catch { return true; }
      },
      async siteConfig() { try { return await req('GET', '/api/config'); } catch { return { requireInvite: false }; } },
      async unlock(password) {
        const r = await req('POST', '/api/gate', { password });
        if (r.gateToken) ls.set('fumble.gateToken', r.gateToken);
        return true;
      },
      async lock() { ls.set('fumble.gateToken', null); try { await req('POST', '/api/gate/lock'); } catch {} },
      signup: b => req('POST', '/api/auth/signup', b).then(remember),
      login: b => req('POST', '/api/auth/login', b).then(remember),
      logout: async () => { try { return await req('POST', '/api/auth/logout'); } finally { ls.set('fumble.token', null); } },
      me: () => req('GET', '/api/me').then(fixPhotos).catch(e => { if (e.status === 401) return { user: null }; throw e; }),
      updateProfile: b => req('PUT', '/api/me/profile', b).then(fixPhotos),
      geocode: q => req('GET', '/api/geocode?q=' + encodeURIComponent(q)),
      reverseGeocode: (lat, lng) => req('GET', '/api/geocode/reverse?lat=' + encodeURIComponent(lat) + '&lng=' + encodeURIComponent(lng)),
      getPreferences: () => req('GET', '/api/me/preferences'),
      updatePreferences: b => req('PUT', '/api/me/preferences', b),
      uploadPhotos: (files, caption) => { const fd = new FormData(); [...files].forEach(f => fd.append('photos', f, f.name || 'photo.jpg')); if (caption) fd.append('caption', caption); return req('POST', '/api/me/photos', fd, true).then(fixPhotos); },
      setPhotoCaption: (id, caption) => req('PUT', '/api/me/photos/' + encodeURIComponent(id) + '/caption', { caption: caption || '' }).then(fixPhotos),
      deletePhoto: id => req('DELETE', '/api/me/photos/' + encodeURIComponent(id)).then(fixPhotos),
      reorderPhotos: ids => req('PUT', '/api/me/photos/order', { ids }).then(fixPhotos),
      replacePhoto: (id, file) => { const fd = new FormData(); fd.append('photo', file, file.name || 'photo.jpg'); return req('PUT', '/api/me/photos/' + encodeURIComponent(id), fd, true).then(fixPhotos); },
      discover: () => req('GET', '/api/discover').then(fixPhotos),
      interestProfiles: tag => req('GET', '/api/interests/profiles?tag=' + encodeURIComponent(tag)).then(fixPhotos),
      swipe: (userId, direction) => req('POST', '/api/swipe', { userId, direction }).then(fixPhotos),
      resetPasses: () => req('POST', '/api/discover/reset-passes'),
      undoSwipe: () => req('POST', '/api/swipes/undo', {}).then(fixPhotos),
      report: b => req('POST', '/api/reports', b),
      block: blockedUserId => req('POST', '/api/blocks', { blocked_user_id: blockedUserId }),
      matches: () => req('GET', '/api/matches').then(fixPhotos),
      searchMatches: q => req('GET', '/api/matches/search?q=' + encodeURIComponent(q || '')).then(fixPhotos),
      unmatch: id => req('POST', '/api/matches/' + encodeURIComponent(id) + '/unmatch', {}),
      restoreMatch: id => req('POST', '/api/matches/' + encodeURIComponent(id) + '/restore', {}),
      messages: (id, after = 0) => req('GET', '/api/matches/' + id + '/messages?after=' + after).then(fixPhotos),
      sendMessage: (id, body, image) => req('POST', '/api/matches/' + id + '/messages', image ? { body: body || '', image } : { body }),
      invites: () => req('GET', '/api/invites'),
      createInvite: () => req('POST', '/api/invites', {}),
      revokeInvite: id => req('DELETE', '/api/invites/' + encodeURIComponent(id)),
      modMessages: () => req('GET', '/api/mod-messages'),
      modUnread: () => req('GET', '/api/mod-messages/unread'),
      sendModMessage: body => req('POST', '/api/mod-messages', { body }),
      adminUsers: q => req('GET', '/api/admin/users' + (q ? '?q=' + encodeURIComponent(q) : '')).then(fixPhotos),
      adminUser: id => req('GET', '/api/admin/users/' + encodeURIComponent(id)).then(fixPhotos),
      adminGrantInvites: (id, body) => req('POST', '/api/admin/users/' + encodeURIComponent(id) + '/invites', body || {}),
      adminCreateInvite: () => req('POST', '/api/admin/invites', {}),
      adminDeleteUser: id => req('DELETE', '/api/admin/users/' + encodeURIComponent(id)),
      adminMessages: id => req('GET', '/api/admin/messages/' + encodeURIComponent(id)),
      adminSendMessage: (id, body) => req('POST', '/api/admin/messages/' + encodeURIComponent(id), { body }),
      adminReports: () => req('GET', '/api/admin/reports'),
      adminResolveReport: id => req('POST', '/api/admin/reports/' + encodeURIComponent(id) + '/resolve', {}),
      adminDebug: () => req('GET', '/api/admin/debug'),
      adminDemoSeed: () => req('POST', '/api/admin/demo/seed', {}),
      adminDemoClear: () => req('POST', '/api/admin/demo/clear', {}),
      adminDemoRefresh: () => req('POST', '/api/admin/demo/refresh', {}),
      adminDemoResetSwipes: () => req('POST', '/api/mod/demo/reset-swipes', {}),
      adminDemoMatchAll: () => req('POST', '/api/mod/demo/match-all', {}),
      adminSettings: b => req('PUT', '/api/admin/settings', b),
    };
  }

  function localClient() {
    const L = window.FumbleLocal;
    return Object.assign(Object.create(L), {
      mode: 'local',
      // The static preview has no site password gate.
      async gateStatus() { return true; },
      async siteConfig() { return { requireInvite: false, gated: false }; },
      async lock() { ls.set('fumble.gate.local', null); },
    });
  }

  async function probe(base, timeoutMs = 4000) {
    let t;
    try {
      const ctl = new AbortController();
      t = setTimeout(() => ctl.abort(), timeoutMs);
      const r = await fetch(base + '/api/health', { signal: ctl.signal, credentials: 'include' });
      clearTimeout(t);
      if (!r.ok) return { ok: false, status: r.status };
      const j = await r.json();
      return { ok: !!(j && j.ok), status: r.status };
    } catch {
      clearTimeout(t);
      return { ok: false, status: 0 };
    }
  }

  // Wait for a remote backend (such as Render's free tier) to finish cold-starting.
  // Shows a reassuring non-blocking banner if the first response takes >2.5s or hits 502/503/504,
  // and retries cleanly instead of silently dropping into local preview mode.
  async function waitForLive(base, { maxAttempts = 4, attemptTimeoutMs = 20000, bannerDelayMs = 2500, retryDelayMs = 1500 } = {}) {
    let shown = false;
    const show = () => {
      if (!shown) {
        shown = true;
        emitWakeup({ waking: true, message: WAKEUP_MSG });
      }
    };
    const timer = setTimeout(show, bannerDelayMs);
    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const started = Date.now();
        const r = await probe(base, attemptTimeoutMs);
        if (r.ok) {
          clearTimeout(timer);
          if (shown) emitWakeup({ waking: false });
          return true;
        }
        // Only retry on transient cold-start failures (network/timeout/502/503/504).
        if (!isTransientStatus(r.status)) break;
        show();
        if (attempt < maxAttempts) {
          const elapsed = Date.now() - started;
          const wait = elapsed < 1500 ? retryDelayMs : 800;
          await sleep(wait);
        }
      }
      clearTimeout(timer);
      emitWakeup({ waking: true, stalled: true, message: STALLED_MSG });
      return false;
    } catch {
      clearTimeout(timer);
      emitWakeup({ waking: true, stalled: true, message: STALLED_MSG });
      return false;
    }
  }

  async function connect() {
    const brand = window.FUMBLE_BRAND || {};
    const params = new URLSearchParams(location.search);
    if (params.has('api')) {
      const v = (params.get('api') || '').trim();
      if (v === 'local') {
        ls.set('fumble.apiBase', null);
        const local = localClient();
        await local.init();
        return local;
      }
      ls.set('fumble.apiBase', v ? v.replace(/\/$/, '') : null);
    }

    const target = resolveTarget(brand, location, ls.get('fumble.apiBase'));
    if (target.kind === 'same-origin') {
      return liveClient('');
    }
    if (target.kind === 'remote') {
      if (!target.base) return liveClient('');
      await waitForLive(target.base);
      return liveClient(target.base);
    }
    if (target.kind === 'local-probe') {
      if ((await probe('', 3500)).ok) return liveClient('');
      const local = localClient();
      await local.init();
      return local;
    }
    // same-origin-or-remote: hosted on a custom domain or unknown host
    if ((await probe('', 4000)).ok) return liveClient('');
    if (target.fallbackRemote) {
      await waitForLive(target.fallbackRemote);
      return liveClient(target.fallbackRemote);
    }
    const local = localClient();
    await local.init();
    return local;
  }

  window.FumbleConnect = connect;
  window.FumbleResolveTarget = resolveTarget;
})();
