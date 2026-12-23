// Picks the backend and exposes one client to the UI:
//  - live:  the Node/Express API (same origin when served by Node, or brand.apiBase / ?api=URL)
//  - local: the in-browser preview backend (static GitHub Pages, no server reachable)
(function () {
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
  };

  async function sha256(text) {
    if (crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
    }
    return null; // insecure context: fall back handled by caller
  }

  function liveClient(base) {
    const crossSite = !!base && new URL(base, location.href).origin !== location.origin;
    const url = p => base + p;
    async function req(method, path, body, isForm) {
      const headers = {};
      const token = ls.get('fumble.token');
      const gate = ls.get('fumble.gateToken');
      if (token) headers.Authorization = 'Bearer ' + token;
      if (gate) headers['X-Site-Gate'] = gate;
      if (body && !isForm) headers['Content-Type'] = 'application/json';
      let res;
      try {
        res = await fetch(url(path), { method, headers, credentials: 'include', body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
      } catch (e) { throw Object.assign(new Error('Could not reach the server.'), { status: 0 }); }
      let data = {};
      try { data = await res.json(); } catch {}
      if (!res.ok) {
        if (data.error === 'site_locked') window.dispatchEvent(new Event('fumble:locked'));
        throw Object.assign(new Error(data.error === 'site_locked' ? 'The site is locked.' : (data.error || 'Something went wrong.')), { status: res.status });
      }
      return data;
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
      logout: () => { ls.set('fumble.token', null); return req('POST', '/api/auth/logout'); },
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

  async function probe(base) {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
      const r = await fetch(base + '/api/health', { signal: ctl.signal, credentials: 'include' });
      clearTimeout(t);
      if (!r.ok) return false;
      const j = await r.json();
      return !!(j && j.ok);
    } catch { return false; }
  }

  async function connect() {
    const brand = window.FUMBLE_BRAND || {};
    const params = new URLSearchParams(location.search);
    if (params.has('api')) ls.set('fumble.apiBase', params.get('api') ? params.get('api').replace(/\/$/, '') : null);
    const configured = (ls.get('fumble.apiBase') || brand.apiBase || '').replace(/\/$/, '');
    if (configured && await probe(configured)) return liveClient(configured);
    const onStaticHost = /\.github\.io$/i.test(location.hostname) || location.protocol === 'file:';
    if (!onStaticHost && !configured && await probe('')) return liveClient('');
    if (onStaticHost && !configured) {
      // Same-origin probe is pointless on Pages, but harmless if someone proxies /api.
    }
    const local = localClient();
    await local.init();
    return local;
  }

  window.FumbleConnect = connect;
})();
