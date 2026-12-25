/* PostFridge API client for the web preview.
   A port of the Flutter app's network layer:
     lib/core/network/api_client.dart      -> request()
     lib/core/network/auth_interceptor.dart -> bearer token, proactive refresh, retry once on 401
     lib/features/* /data/*_repository.dart  -> the PF.api methods below
   Field names are read the same tolerant way as the app's models. */
(function () {
  // Served by server.mjs: go through its proxy. Otherwise call the backend directly.
  const BASE = window.PF_BASE || 'https://blogpostbackend-pzgx.onrender.com';
  const KEY = { access: 'pf.access', refresh: 'pf.refresh', user: 'pf.user', guest: 'pf.guest' };

  class ApiError extends Error {
    constructor(message, status = 0, data = null) {
      super(message);
      this.status = status;
      this.data = data;
    }
  }

  /* ---------- tokens ---------- */
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
  };
  const tokens = {
    get access() { return store.get(KEY.access); },
    get refresh() { return store.get(KEY.refresh); },
    save(access, refresh) {
      store.set(KEY.access, access);
      // Keep the previous refresh id if a response leaves it out.
      if (refresh) store.set(KEY.refresh, refresh);
    },
    clear() { [KEY.access, KEY.refresh, KEY.user].forEach((k) => store.set(k, null)); },
  };

  function jwt(token) {
    try {
      const p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(decodeURIComponent(escape(atob(p.padEnd(Math.ceil(p.length / 4) * 4, '=')))));
    } catch { return null; }
  }
  // Same window as the app: refresh when the token has under 5 minutes left.
  function expiresSoon(token) {
    const exp = token && jwt(token)?.exp;
    return !!exp && exp * 1000 - Date.now() < 5 * 60 * 1000;
  }
  // Expired or unreadable. Needed because the backend answers an expired
  // token with 500 instead of 401 (known backend bug).
  function isDead(token) {
    const exp = token && jwt(token)?.exp;
    return !exp || exp * 1000 <= Date.now();
  }

  function expire() {
    tokens.clear();
    window.dispatchEvent(new CustomEvent('pf-expired'));
  }

  /* ---------- refresh (shared by concurrent callers) ---------- */
  let refreshing = null;
  function refresh(force = false) {
    if (!force && !expiresSoon(tokens.access)) return Promise.resolve(true);
    if (!refreshing) refreshing = doRefresh().finally(() => { refreshing = null; });
    return refreshing;
  }
  async function doRefresh() {
    const refreshId = tokens.refresh;
    if (!refreshId) return false;
    let res;
    try {
      res = await fetch(`${BASE}/users/refresh-token?refreshId=${encodeURIComponent(refreshId)}`, { headers: { Accept: 'application/json' } });
    } catch {
      return false; // offline: keep the session, the request fails normally
    }
    if ([400, 401, 403].includes(res.status)) { expire(); return false; }
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    const token = data && data.token;
    if (!token) { expire(); return false; }
    // Never accept a token for a different account.
    const before = jwt(tokens.access)?.sub;
    if (before && jwt(token)?.sub !== before) { expire(); return false; }
    tokens.save(token, data.refreshToken);
    return true;
  }

  /* ---------- the one HTTP entry point ---------- */
  const messageOf = (d) => {
    if (d && typeof d === 'object') return d.message || d.error || null;
    if (typeof d === 'string' && d.length && d.length < 200 && !d.startsWith('<')) return d;
    return null;
  };

  async function request(method, path, { query, body, auth = true, noRefresh = false, _retried = false } = {}) {
    const hadSession = !!tokens.access;
    if (auth && hadSession && !noRefresh) await refresh();
    const url = new URL(BASE + path, location.href);
    if (query) for (const [k, v] of Object.entries(query)) if (v != null) url.searchParams.set(k, v);
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const sent = auth ? tokens.access : null;
    if (sent) headers.Authorization = `Bearer ${sent}`;

    let res;
    try {
      res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new ApiError("Couldn't reach PostFridge. The server may still be waking up, so try again in a moment.");
    }

    const authFailed = res.status === 401 || (res.status === 500 && sent && isDead(sent));
    if (authFailed && auth && hadSession && !noRefresh && !_retried) {
      if (await refresh(true)) return request(method, path, { query, body, auth, noRefresh, _retried: true });
      if (!tokens.access) throw new ApiError('Your session ended. Please sign in again.', 401);
    }

    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) throw new ApiError(messageOf(data) || `Request failed (${res.status})`, res.status, data);
    // Several endpoints answer 200 with {"success": false, "message": ...}.
    if (data && typeof data === 'object' && data.success === false) throw new ApiError(messageOf(data) || 'Request failed', res.status, data);
    return data;
  }
  const get = (p, o) => request('GET', p, o);
  const post = (p, body, o = {}) => request('POST', p, { ...o, body });
  const put = (p, body, o = {}) => request('PUT', p, { ...o, body });
  const del = (p, o) => request('DELETE', p, o);

  /* ---------- tolerant field readers (same keys as the app's models) ---------- */
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const pick = (o, keys) => {
    if (!isObj(o)) return null;
    for (const k of keys) {
      const v = o[k];
      if (v != null && v !== '') return String(v);
    }
    return null;
  };
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const strList = (v) => (Array.isArray(v) ? v.filter((x) => x != null).map(String) : v == null || v === '' ? [] : [String(v)]);
  const bool = (v) => v === true || v === 'true';
  function parseDate(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number' || /^\d+$/.test(String(v))) {
      const n = Number(v);
      return new Date(n < 100000000000 ? n * 1000 : n);
    }
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const objList = (v) => (Array.isArray(v) ? v.filter(isObj) : []);

  function createdId(j) {
    for (const scope of [j, j?.data, j?.post, j?.content]) {
      const id = pick(scope, ['postId', 'postid', 'id']);
      if (id) return id;
    }
    return null;
  }
  // PUT a file or slice to a presigned S3 link. S3 only accepts browser
  // uploads from origins on the bucket's CORS list, so a blocked request is
  // reported as that rather than as a generic network error.
  async function s3Put(url, blob, type) {
    let res;
    try {
      res = await fetch(url, { method: 'PUT', body: blob, headers: type ? { 'Content-Type': type } : {} });
    } catch {
      throw new ApiError(`Storage refused the upload from ${location.origin}. Uploads work when the preview runs with npm start (localhost:3000); for this address the bucket's CORS list needs ${location.origin}.`);
    }
    if (!res.ok) throw new ApiError(`The upload failed (${res.status}). Please try again.`, res.status);
    return res;
  }

  /* ---------- models ---------- */
  function postSummary(j) {
    const feed = j.feedid ?? j.feedId;
    return {
      id: pick(j, ['postId', 'postid', 'id']) || '',
      headline: j.headline || '',
      preview: j.bodyPreview || null,
      thumb: pick(j, ['thumbnaillink', 'thumbnailLink', 'thumbnail']),
      authorId: pick(j, ['accountid', 'accountId']),
      author: pick(j, ['publisher', 'username', 'userName']),
      authorImage: pick(j, ['userImage', 'profilePicLink', 'profilepiclink']),
      likes: num(j.likeCount),
      views: num(j.viewCount),
      comments: num(j.commentCount),
      createdAt: parseDate(j.createdAt),
      types: strList(j.postType),
      feedId: feed == null || feed === '' ? null : Number(feed),
      isVideo: String(j.mediaType || '').toUpperCase() === 'VIDEO',
      videoUrl: pick(j, ['videourl', 'videoUrl']),
      status: pick(j, ['processingstatus', 'processingStatus']),
      saved: bool(j.saved) || bool(j.isSaved),
    };
  }
  function postItems(data) {
    const list = Array.isArray(data) ? data : isObj(data) ? data.content || data.data || data.posts || data.items : null;
    return objList(list).map(postSummary).filter((p) => p.id);
  }
  // Spring Page -> page-number cursor.
  const springPage = (j, page) => {
    const items = postItems(j);
    return { items, next: j?.last === true || !items.length ? null : page + 1 };
  };

  function postDetail(j) {
    const pics = strList(j.pictureLinks);
    return {
      id: pick(j, ['postId', 'postid', 'id']) || '',
      headline: j.headline || '',
      body: j.body || '',
      pictures: pics.length ? pics : j.picturelink ? [String(j.picturelink)] : [],
      thumb: pick(j, ['thumbnaillink', 'thumbnailLink']),
      videoUrl: pick(j, ['videoUrl', 'videourl']),
      status: pick(j, ['processingStatus', 'processingstatus']),
      createdAt: parseDate(j.createdAt),
      updatedAt: parseDate(j.lastUpdatedAt),
      authorId: pick(j, ['accountid', 'accountId']),
      author: j.publisher || null,
      authorImage: j.userImage || null,
      isVideo: String(j.mediaType || '').toUpperCase() === 'VIDEO',
      views: num(j.viewCount),
      likes: num(j.likeCount),
      comments: num(j.commentCount),
      liked: bool(j.likedByMe) || bool(j.liked),
      types: strList(j.postType),
    };
  }

  function userSummary(j) {
    return {
      accountId: pick(j, ['accountId', 'accountid']) || '',
      username: pick(j, ['userName', 'username']) || '',
      displayName: j.displayName || null,
      avatar: pick(j, ['profilePicUrl', 'profileImageUrl', 'profilePicLink', 'profilepiclink', 'userImage']),
      followers: j.followersCount == null ? null : num(j.followersCount),
      categories: strList(j.categories),
    };
  }

  function sessionUser(j) {
    return {
      accountId: pick(j, ['accountId', 'accountid']) || '',
      username: pick(j, ['userName', 'username']) || '',
      displayName: j.displayName || null,
      avatar: pick(j, ['profilePicLink', 'profilepiclink']),
    };
  }

  function comment(j) {
    return {
      id: pick(j, ['commentId', 'id']) || '',
      content: pick(j, ['content', 'message', 'commentText']) || '',
      authorId: pick(j, ['accountId', 'authorId']),
      author: pick(j, ['userName', 'username']),
      authorImage: pick(j, ['userImage', 'profilePicLink']),
      createdAt: parseDate(j.createdAt),
      replies: num(j.childCommentCount ?? j.replyCount),
    };
  }

  function notification(j) {
    return {
      type: j.type || 'NEW_POST',
      createdAt: parseDate(j.createdAt),
      postId: pick(j, ['postId', 'postid']),
      author: pick(j, ['authorUsername', 'userName', 'publisher']),
      title: pick(j, ['postTitle', 'headline']),
      authorImage: pick(j, ['authorImage', 'userImage', 'profilePicLink']),
      authorId: pick(j, ['authorId', 'accountId']),
    };
  }

  /* ---------- session ---------- */
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));

  function cachedUser() {
    try { return JSON.parse(store.get(KEY.user)) || null; } catch { return null; }
  }
  function viewerId() {
    const u = cachedUser();
    if (u?.accountId) return u.accountId;
    let g = store.get(KEY.guest);
    if (!g) { g = uuid(); store.set(KEY.guest, g); }
    return g;
  }

  // GET /users/user-session: rotates the tokens and returns the signed-in user.
  async function fetchSession() {
    const res = await get('/users/user-session');
    const user = sessionUser(res || {});
    if (!res?.token || !res?.refreshToken || !user.accountId) throw new ApiError('The session response was incomplete.');
    const sub = jwt(res.token)?.sub;
    if (sub && sub !== user.accountId) {
      expire();
      throw new ApiError('Session mismatch. Please sign in again.', 401);
    }
    tokens.save(res.token, res.refreshToken);
    store.set(KEY.user, JSON.stringify(user));
    return user;
  }

  // Login and signup return only `token`; the rest comes from user-session.
  async function completeSignIn(res) {
    const token = pick(res, ['token', 'accessToken']);
    if (!token) throw new ApiError('Sign-in failed: no token came back.');
    tokens.save(token, pick(res, ['refreshToken']));
    try {
      return await fetchSession();
    } catch (e) {
      tokens.clear();
      throw e;
    }
  }

  const normEmail = (e) => String(e || '').trim().toLowerCase();

  /* ---------- live notifications (WebSocket) ----------
     Same contract as the website and the Flutter app:
     wss://<backend>/ws/notification?token=<jwt>. Connects only while signed in
     and the tab is visible. Backoff 1s..30s, 8 attempts. The backend accepts the
     handshake and then closes with 1003 when the token is bad, so 1003 counts as
     an auth failure: refresh the token, then reconnect. */
  const WS_AUTH_CODES = new Set([1003, 1008, 4001, 4003, 4401, 4403]);
  const DIRECT = 'https://blogpostbackend-pzgx.onrender.com';
  function liveNotifications(onItems) {
    const base = /^https?:\/\//.test(BASE) ? BASE : DIRECT; // a local proxy doesn't carry WebSockets
    let ws = null, retry = null, stable = null, attempts = 0, stopped = false, authRetried = false, opening = false;
    const live = { state: 'idle', lastClose: null, stop };

    function clearTimers() { clearTimeout(retry); clearTimeout(stable); retry = stable = null; }
    function drop() {
      clearTimers();
      const s = ws; ws = null;
      if (s) { s.onopen = s.onmessage = s.onerror = s.onclose = null; if (s.readyState <= 1) s.close(); }
    }
    function later() {
      if (stopped || document.visibilityState !== 'visible' || !tokens.access) return;
      if (attempts >= 8) { live.state = 'gave-up'; return; }
      const ms = Math.min(30000, 1000 * 2 ** attempts);
      attempts++;
      live.state = 'waiting';
      retry = setTimeout(connect, ms);
    }
    async function connect() {
      if (stopped || ws || document.visibilityState !== 'visible' || !tokens.access) return;
      if (opening) return;
      opening = true;
      try { await refresh(); } finally { opening = false; } // don't open with a token about to expire
      if (stopped || ws || document.visibilityState !== 'visible' || !tokens.access) return;
      const url = base.replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws/notification?token=' + encodeURIComponent(tokens.access);
      let s;
      try { s = new WebSocket(url); } catch { later(); return; }
      ws = s;
      live.state = 'connecting';
      s.onopen = () => {
        live.state = 'open';
        console.info('[ws] connected');
        // Only count it as healthy once it stays open; a socket the server
        // closes straight away must keep using up attempts.
        stable = setTimeout(() => { attempts = 0; authRetried = false; }, 10000);
      };
      s.onmessage = (e) => {
        try {
          const d = JSON.parse(e.data);
          const list = (Array.isArray(d) ? d : [d]).filter(isObj).map(notification);
          if (list.length) onItems(list);
        } catch { /* not JSON: ignore */ }
      };
      s.onclose = async (e) => {
        if (ws !== s) return;
        ws = null;
        clearTimers();
        live.state = 'closed';
        live.lastClose = { code: e.code, reason: e.reason };
        console.info('[ws] closed', e.code, e.reason || '');
        if (stopped) return;
        const r = (e.reason || '').toLowerCase();
        const auth = WS_AUTH_CODES.has(e.code) || ['unauth', 'forbidden', 'expired', 'jwt'].some((w) => r.includes(w));
        // One forced refresh per run of failures; after that just back off.
        if (auth && !authRetried) { authRetried = true; await refresh(true); }
        later();
      };
    }
    function onVisibility() {
      if (document.visibilityState === 'hidden') { drop(); live.state = 'paused'; }
      else { attempts = 0; authRetried = false; connect(); }
    }
    function stop() {
      stopped = true;
      drop();
      live.state = 'stopped';
      document.removeEventListener('visibilitychange', onVisibility);
    }
    document.addEventListener('visibilitychange', onVisibility);
    connect();
    return live;
  }

  const api = {
    BASE,
    liveNotifications,
    ApiError,
    get signedIn() { return !!tokens.access; },
    cachedUser,
    viewerId,

    // Wakes the free-tier server; this one endpoint needs no sign-in.
    async postTypes() {
      const j = await get('/post/post-type', { auth: false });
      return objList(j?.types).map((t) => ({ id: String(t.enumName), name: String(t.displayName || t.enumName) }));
    },

    /* auth */
    async loginWithPassword(email, password) {
      try {
        const res = await post('/users/login', { loginType: 'PASSWORD', email: normEmail(email), password }, { auth: false });
        return await completeSignIn(res);
      } catch (e) {
        if (e.status === 401 || e.status === 403) throw new ApiError('Email or password is incorrect.', e.status);
        throw e;
      }
    },
    // Step 1 of the code flow. Returns the flow to carry into verify + login.
    async requestLoginCode(email) {
      const flow = { email: normEmail(email), requestId: uuid() };
      const res = await post('/otp/login-otp-request', { email: flow.email, requestId: flow.requestId }, { auth: false });
      const serverId = pick(res, ['requestId']);
      if (serverId) flow.requestId = serverId;
      return flow;
    },
    async loginWithCode(flow, code) {
      await post('/otp/verify-otp', { email: flow.email, requestId: flow.requestId, otp: String(code).trim() }, { auth: false });
      const res = await post('/users/login', { loginType: 'OTP', email: flow.email, requestId: flow.requestId }, { auth: false });
      return completeSignIn(res);
    },
    restoreSession: fetchSession,
    signOut() { tokens.clear(); },

    /* feeds */
    async homeFeed(page) {
      return springPage(await get('/home/feed', { query: { page } }), page);
    },
    async following(filter, cursor) {
      const j = await get(filter === 'unread' ? '/home/following-feed/unread-post' : '/home/following-feed/all-post', { query: { cursor } });
      const items = postItems(j);
      const next = j?.nextCursor;
      return { items, next: j?.hasMore === true && next != null && items.length ? next : null };
    },
    markRead(feedIds) {
      const ids = feedIds.filter((x) => x != null && !Number.isNaN(x));
      return ids.length ? post('/home/following-feed/make-it-read', { feedIds: ids }) : Promise.resolve();
    },
    async trending(page, overview = false) {
      const res = await get('/trending/all', { query: { page, explorePageType: overview ? 'OVERVIEW' : 'DETAIL' } });
      const items = postItems(res);
      const last = isObj(res) && res.last === true;
      return { items, next: !items.length || last || overview ? null : page + 1 };
    },
    async byTopic(topic, page) {
      return springPage(await get(`/home/get-post-by-type/${encodeURIComponent(topic)}`, { query: { page, explorePageType: 'DETAIL' } }), page);
    },
    async search(keyword, page) {
      return springPage(await get('/home/search', { query: { keyword, page } }), page);
    },
    async freshVoices() {
      const j = await get('/trending/new-users');
      return objList(j?.posts).map((p) => ({
        accountId: String(p.accountId || ''),
        username: String(p.username || ''),
        avatar: p.profilePicLink || null,
        post: postSummary({ ...p, publisher: p.username, userImage: p.profilePicLink }),
      }));
    },
    async suggestions() {
      const j = await post('/author-suggestions/v2');
      return objList(j?.content).map(userSummary).filter((u) => u.accountId);
    },

    /* posts */
    async getPost(id) {
      const j = await get(`/post/getpostbypostid/${encodeURIComponent(id)}/${encodeURIComponent(viewerId())}`);
      if (j?.ispresent === false) throw new ApiError('This post is no longer available.', 404);
      return postDetail(j || {});
    },
    // The backend flips the like on every call.
    toggleLike(id) {
      return get('/post/hitlike', { query: { postid: id, userid: viewerId() } });
    },
    async isSaved(id) {
      const j = await get(`/saved/${encodeURIComponent(id)}/status`);
      return bool(j?.saved);
    },
    setSaved(id, on) {
      return on ? post(`/saved/${encodeURIComponent(id)}`) : del(`/saved/${encodeURIComponent(id)}`);
    },
    async saved(page) {
      const j = await get('/saved', { query: { page } });
      const items = postItems(j).map((p) => ({ ...p, saved: true }));
      const more = j?.hasNext === true || j?.last === false;
      return { items, next: more && items.length ? page + 1 : null };
    },
    // Same payloads as the app's createPost / createVideoPost / updatePost.
    // files[0] is the cover (or null); inline pictures follow as {{POST_IMAGE_1}}...
    async createPost({ headline, bodyHtml, topics, cover = null, inline = [] }) {
      const j = await post('/post/createpost', { headline, body: bodyHtml, mediaType: 'IMAGE', files: [cover, ...inline], postType: topics });
      return createdId(j);
    },
    async createVideoPost({ headline, bodyHtml, topics, videoFileKey, thumbnail }) {
      const j = await post('/post/createpost', { headline, body: bodyHtml, mediaType: 'VIDEO', videoFileKey, files: [thumbnail], postType: topics });
      return createdId(j);
    },
    updatePost(id, { headline, bodyHtml, topics, video = false }) {
      return put(`/post/updatepost/${encodeURIComponent(id)}`, { headline, body: bodyHtml, mediaType: video ? 'VIDEO' : 'IMAGE', postType: topics });
    },
    deletePost(id) {
      return del(`/post/deletepost/${encodeURIComponent(id)}`);
    },

    /* uploads: straight from the browser to S3 with presigned links, like the app */
    async uploadImage(file) {
      const t = await get('/files/upload-url');
      if (!t?.uploadUrl || !t?.fileKey || !t?.token) throw new ApiError('Upload is unavailable right now.');
      await s3Put(t.uploadUrl, file, file.type || 'image/jpeg');
      return { fileKey: t.fileKey, token: t.token };
    },
    // S3 multipart, max 5 parts in flight (same as the app). Returns the fileKey.
    async uploadVideo(file, onProgress) {
      const init = await post('/api/video/initiate', { fileName: file.name || 'video.mp4', contentType: file.type || 'video/mp4', size: file.size });
      const { fileKey, uploadId } = init || {};
      const partSize = num(init?.partSize);
      if (!fileKey || !uploadId || partSize <= 0) throw new ApiError("Couldn't start the video upload.");
      try {
        const totalParts = Math.ceil(file.size / partSize);
        const urls = objList(await post('/api/video/part-urls', { fileKey, uploadId, totalParts }))
          .map((u) => ({ partNumber: num(u.partNumber), uploadUrl: String(u.uploadUrl) }))
          .sort((a, b) => a.partNumber - b.partNumber);
        if (urls.length !== totalParts) throw new ApiError("Couldn't prepare the video upload.");
        const parts = [];
        let done = 0;
        const one = async ({ partNumber, uploadUrl }) => {
          const start = (partNumber - 1) * partSize;
          const blob = file.slice(start, Math.min(start + partSize, file.size));
          const res = await s3Put(uploadUrl, blob);
          const etag = res.headers.get('ETag');
          if (!etag) throw new ApiError('The storage service did not confirm the upload.');
          done += blob.size;
          onProgress?.(done / file.size);
          return { partNumber, etag };
        };
        for (let i = 0; i < urls.length; i += 5) {
          // Let every part in the batch finish before failing, so abort never races an upload.
          const batch = await Promise.allSettled(urls.slice(i, i + 5).map(one));
          const bad = batch.find((r) => r.status === 'rejected');
          if (bad) throw bad.reason;
          parts.push(...batch.map((r) => r.value));
        }
        parts.sort((a, b) => a.partNumber - b.partNumber);
        await post('/api/video/complete', { fileKey, uploadId, parts });
        return fileKey;
      } catch (e) {
        post('/api/video/abort', { fileKey, uploadId }).catch(() => {});
        throw e;
      }
    },

    /* comments (writes never refresh or retry, like the app) */
    async comments(postId, page) {
      const j = await get(`/comment/get-all-comment-post/${encodeURIComponent(postId)}/${page}`);
      const items = objList(j?.content).map(comment);
      const last = isObj(j) && 'last' in j ? j.last === true : items.length < 10;
      return { items, next: last || !items.length ? null : page + 1 };
    },
    async addComment(postId, content) {
      const j = await post('/comment/post-comment', { postId, content: content.trim() }, { noRefresh: true });
      for (const scope of [j?.comment, j?.data, j?.content, j?.item, j]) {
        if (isObj(scope) && (scope.commentId ?? scope.id) != null) return comment(scope);
      }
      return null;
    },

    /* profiles */
    async profile(accountId, page = 0) {
      const j = await get(`/profile/${encodeURIComponent(accountId)}`, { query: { page } });
      if (j?.data == null) throw new ApiError('This profile does not exist.', 404);
      const d = isObj(j.data) ? j.data : j;
      return {
        accountId,
        username: pick(d, ['userName', 'username']) || '',
        displayName: d.displayName || null,
        about: d.about || null,
        avatar: pick(d, ['profilepiclink', 'profilePicLink']),
        joinedAt: parseDate(d.createdAt),
        link: d.link || null,
        place: [d.city, d.country].filter(Boolean).join(', ') || null,
        posts: objList(d.profilePostMetaData).map((p) => postSummary({ ...p, accountid: accountId, publisher: d.userName, userImage: d.profilepiclink })).filter((p) => p.id),
      };
    },
    async profilePosts(accountId, page) {
      const p = await api.profile(accountId, page);
      return { items: p.posts, next: p.posts.length ? page + 1 : null };
    },
    // A writer's most-viewed posts (same endpoint and fields as the app).
    async topPosts(accountId) {
      const j = await get(`/profile/top-posts/${encodeURIComponent(accountId)}`);
      const list = Array.isArray(j) ? j : objList(j?.data ?? j?.content);
      return objList(list).map((t) => ({
        id: pick(t, ['postId', 'postid']) || '',
        headline: t.headline || '',
        thumb: pick(t, ['thumbnail', 'thumbnaillink']),
        views: num(t.viewCount),
      })).filter((t) => t.id);
    },
    async stats(accountId) {
      const j = await get(`/social/${encodeURIComponent(accountId)}/social-stats`);
      return { followers: num(j?.followersCount), following: num(j?.followingCount) };
    },
    async isFollowing(accountId) {
      const r = await get(`/social/${encodeURIComponent(accountId)}/is-following`);
      return r === true || String(r) === 'true' || (isObj(r) && r.following === true);
    },
    setFollowing(accountId, on) {
      const p = `/social/${encodeURIComponent(accountId)}/follow`;
      return on ? post(p) : del(p);
    },

    /* notifications */
    async notifications(cursor) {
      const j = await get('/notification', { query: { cursor } });
      const items = objList(j?.content).map(notification);
      const next = j?.nextCursor;
      return { items, next: j?.hasMore === true && next != null ? next : null };
    },

    /* points: same calls, fallbacks and messages as the website */
    pointsProducts: () => withFallback("Couldn't load products.", async () =>
      listOf(await get('/points/products'), ['products', 'content']).map(product)),
    pointsProduct: (id) => withFallback("Couldn't load this product.", async () => {
      const j = await get(`/points/products/${encodeURIComponent(id)}`);
      if (!isObj(j)) throw new ApiError("Couldn't load this product: invalid response.");
      return product(j);
    }),
    pointsBalance: () => withFallback("Couldn't load your points balance.", async () => {
      const j = await get('/points/balance');
      if (typeof j === 'number') return j;
      if (typeof j === 'string' && j.trim() && Number.isFinite(Number(j))) return Number(j);
      if (isObj(j)) for (const k of ['balance', 'points', 'totalPoints', 'currentPoints']) if (typeof j[k] === 'number') return j[k];
      return 0;
    }),
    cart: () => withFallback("Couldn't load your cart.", async () =>
      listOf(await get('/api/cart'), ['items', 'cart', 'content']).map(cartItem)),
    addToCart: (pid) => withFallback("Couldn't add this product to your cart.", () => post(`/api/cart/${encodeURIComponent(pid)}`)),
    setCartQty: (pid, q) => withFallback("Couldn't update the quantity.", () =>
      put(`/api/cart/${encodeURIComponent(pid)}/quantity`, undefined, { query: { quantity: q } })),
    removeFromCart: (pid) => withFallback("Couldn't remove this item from your cart.", () => del(`/api/cart/${encodeURIComponent(pid)}`)),
    placeOrder: (pid, quantity, to) => withFallback("Couldn't place your order.", async () => {
      const j = await post('/points/orders', {
        productId: Number.isFinite(Number(pid)) ? Number(pid) : pid,
        quantity,
        fullName: to.fullName, phoneNumber: to.phoneNumber, deliveryAddress: to.deliveryAddress, nearbyLandmark: to.nearbyLandmark,
      });
      return pick(j, ['id']);
    }),
    orders: () => withFallback("Couldn't load your orders.", async () =>
      listOf(await get('/points/orders'), ['orders', 'content']).map(order).sort(newestFirst)),
    order: (id) => withFallback("Couldn't load this order.", async () => {
      const j = await get(`/points/orders/${encodeURIComponent(id)}`);
      if (!isObj(j)) throw new ApiError("Couldn't load this order: invalid response.");
      return order(j);
    }),
    cancelOrder: (id) => withFallback("Couldn't cancel this order.", () => request('PATCH', `/points/orders/${encodeURIComponent(id)}/cancel`)),
    streak: () => withFallback("Couldn't load your daily streak.", async () => {
      const v = (await get('/api/tasks/streak'))?.streakCount;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new ApiError('The daily streak response was invalid.');
      return v;
    }),
    // Tasks with progress; a failed progress call counts as 0 unless all fail.
    async dailyTasks() {
      const tasks = await withFallback("Couldn't load the daily tasks.", async () => parseTasks(await get('/api/tasks/all')));
      const res = await Promise.allSettled(tasks.map((t) => (TASK_PROGRESS[t.type] ? get(TASK_PROGRESS[t.type]) : Promise.resolve(0))));
      if (tasks.length && res.every((r) => r.status === 'rejected')) throw new ApiError("Couldn't load your task progress.");
      const rank = (t) => { const i = TASK_ORDER.indexOf(t.type); return i < 0 ? TASK_ORDER.length : i; };
      return tasks
        .map((t, i) => {
          const r = res[i];
          const raw = r.status === 'fulfilled' ? (isObj(r.value) ? r.value.progress : r.value) : 0;
          const n = Number(raw);
          return { ...t, progress: Number.isFinite(n) ? n : 0 };
        })
        .sort((a, b) => rank(a) - rank(b));
    },
    referral: () => withFallback("Couldn't load your referral details.", async () => {
      const j = await get('/api/referrals/my');
      if (!isObj(j)) throw new ApiError('The referral details response was invalid.');
      const d = isObj(j.data) ? j.data : j;
      const s = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
      return {
        referralCode: s(d.referralCode),
        totalReferrals: num(d.totalReferrals),
        redeemedReferralCode: s(d.redeemedReferralCode),
        referralRedeemed: d.referralRedeemed === true,
      };
    }),
    generateReferral: () => withFallback("Couldn't generate a referral code.", async () => {
      const j = await post('/api/referrals/generate');
      const d = isObj(j?.data) ? j.data : j;
      const code = typeof j === 'string' ? j : pick(d, ['referralCode', 'code']);
      if (!code) throw new ApiError('The referral code response was incomplete.');
      return code;
    }),
    referredUsers: () => withFallback("Couldn't load your referred users.", async () => {
      const j = await get('/api/referrals/my/users');
      let list = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : null;
      if (!list && isObj(j)) {
        const d = isObj(j.data) ? j.data : j;
        list = [d.users, d.content, d.referrals].find(Array.isArray) || null;
      }
      if (!list) throw new ApiError('The referred users response was invalid.');
      return list.map((u) => pick(u, ['displayName', 'userName', 'username', 'name']) || 'Referred user');
    }),
  };

  /* ---------- points helpers ---------- */
  const GENERIC = new Set(['Something went wrong.', 'Not Found', 'Internal Server Error', 'Forbidden', 'Method Not Allowed', 'Bad Request']);
  // Keep real server messages; use the website's wording for generic ones.
  async function withFallback(msg, fn) {
    try { return await fn(); } catch (e) {
      const m = e?.message || '';
      if (e?.status === 401 || /^Couldn't reach|session ended/i.test(m)) throw e;
      if (!m || GENERIC.has(m) || /^Request failed/.test(m)) throw new ApiError(msg, e?.status || 0, e?.data);
      throw e;
    }
  }
  const listOf = (j, keys) => {
    if (Array.isArray(j)) return j.filter(isObj);
    if (isObj(j)) for (const k of keys) if (Array.isArray(j[k])) return j[k].filter(isObj);
    return [];
  };
  function product(j) {
    return {
      id: pick(j, ['id']) || '',
      name: pick(j, ['name']) || 'Product',
      images: strList(j.images).filter(Boolean),
      stock: num(j.stock),
      description: pick(j, ['description']) || '',
      pointsRequired: num(j.pointsRequired),
      category: pick(j, ['productCategory']),
      company: pick(j, ['productCompany']),
      active: j.active == null || bool(j.active),
    };
  }
  function cartItem(j) {
    const img = strList(j.images)[0];
    return {
      productId: pick(j, ['productId', 'id']) || '',
      name: pick(j, ['name', 'productName']) || 'Product',
      stock: num(j.stock),
      quantity: j.quantity == null ? 1 : num(j.quantity),
      pointsRequired: num(j.pointsRequired),
      image: img && /^http/.test(img) ? img : null,
    };
  }
  const STATUS = { PENDING: 'PLACED', ORDERED: 'PLACED', CANCELED: 'CANCELLED' };
  function order(j) {
    const raw = String(j.status || '').trim().toUpperCase();
    const pts = j.pointsUsed ?? j.totalPoints;
    return {
      id: pick(j, ['id']) || '',
      status: STATUS[raw] || raw,
      rawStatus: j.status,
      createdAt: parseDate(j.createdAt),
      productId: pick(j, ['productId']),
      quantity: j.quantity == null ? 1 : num(j.quantity),
      productName: pick(j, ['productName']),
      productImage: pick(j, ['productImage']) || strList(j.productImages)[0] || null,
      pointsUsed: pts == null ? null : num(pts),
      fullName: pick(j, ['fullName']),
      deliveryAddress: pick(j, ['deliveryAddress']),
      nearbyLandmark: pick(j, ['nearbyLandmark']),
      phoneNumber: pick(j, ['phoneNumber']),
    };
  }
  const newestFirst = (a, b) => (+(b.createdAt || 0) - +(a.createdAt || 0)) || (num(b.id) - num(a.id));
  const TASK_PROGRESS = {
    READ_POST: '/api/tasks/read-post-progress',
    LIKE_POST: '/api/tasks/like-post-progress',
    FOLLOW_USER: '/api/tasks/follow-user-progress',
    DAILY_CHECKIN: '/api/tasks/daily-checkin-progress',
    CREATE_POST: '/api/tasks/create-post-progress',
  };
  const TASK_ORDER = ['READ_POST', 'CREATE_POST', 'LIKE_POST', 'FOLLOW_USER', 'DAILY_CHECKIN'];
  function parseTasks(j) {
    const resetOf = (o) => {
      const v = o?.resetAt ?? o?.resetTime ?? o?.nextResetAt;
      if (typeof v === 'number' && Number.isFinite(v)) return new Date(v);
      if (typeof v === 'string' && v.trim()) { const d = new Date(v); return Number.isNaN(+d) ? null : d; }
      return null;
    };
    const root = Array.isArray(j) ? null : (isObj(j?.data) ? j.data : j);
    const list = Array.isArray(j) ? j.filter(isObj) : listOf(root, ['tasks', 'content']);
    const wrapReset = resetOf(root);
    return list.map((t) => ({
      id: pick(t, ['taskId', 'id']) || '',
      name: pick(t, ['taskName']) || 'Task',
      type: String(t.taskType || '').toUpperCase(),
      target: t.targetCount == null ? 1 : num(t.targetCount),
      points: num(t.points),
      resetAt: resetOf(t) || wrapReset,
    }));
  }

  window.PF = { api };
})();
