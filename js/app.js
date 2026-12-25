/* PostFridge phone app: a web port of the Flutter screens, running on the
   live API through PF.api. Splash, sign in (password or emailed code),
   Home (For You + Following), Explore, Notifications, Profile, post
   detail with video, comments, other people's profiles, and Write. */
(function () {
  const { api } = PF;
  const { animate, enter, spring, stagger } = MK;

  const app = document.getElementById('app');
  const layers = app.querySelector('.layers');
  const overlay = app.querySelector('.overlay');

  const S = {
    user: null,
    tab: 'home',
    homeMode: 'foryou',
    topics: [],
    firstPost: null,
    lastInteract: 0,
  };

  /* ---------- helpers ---------- */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const ic = (n, c = '') => `<span class="ms ${c}" aria-hidden="true">${n}</span>`;
  const $ = (sel, root = app) => root.querySelector(sel);
  const safeUrl = (u) => (u && /^https?:\/\//i.test(String(u).trim()) ? String(u).trim() : null);
  const initials = (n) => String(n || '?').replace(/^@/, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
  function avatar(url, name, size = 36) {
    const u = safeUrl(url), i = initials(name);
    return `<span class="av" style="--s:${size}px" data-i="${esc(i)}">${u ? `<img src="${esc(u)}" alt="" loading="lazy">` : esc(i)}</span>`;
  }
  const compact = (n) => {
    n = Number(n) || 0;
    if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '')}k`;
    return String(n);
  };
  function ago(d) {
    if (!d) return '';
    const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
    if (s < 60) return 'just now';
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h`;
    const days = Math.floor(h / 24);
    if (days < 7) return `${days}d`;
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  }
  // "16 hours ago", as on the website's cards.
  function agoLong(d) {
    if (!d) return '';
    const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
    const unit = (n, w) => `${n} ${w}${n === 1 ? '' : 's'} ago`;
    if (s < 60) return 'just now';
    if (s < 3600) return unit(Math.floor(s / 60), 'minute');
    if (s < 86400) return unit(Math.floor(s / 3600), 'hour');
    if (s < 7 * 86400) return unit(Math.floor(s / 86400), 'day');
    return fullDate(d);
  }
  const fullDate = (d) => (d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
  const handle = (u) => (u ? `@${String(u).replace(/^@/, '')}` : 'a writer');
  const topicName = (id) => S.topics.find((t) => t.id === id)?.name || String(id).toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  const textOf = (html) => new DOMParser().parseFromString(String(html || ''), 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
  const isMe = (id) => !!S.user && !!id && id === S.user.accountId;

  /* ---------- post body: placeholders, then a strict allow-list ---------- */
  const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT', 'BASE', 'FRAME', 'FRAMESET', 'VIDEO', 'AUDIO', 'SOURCE', 'TITLE', 'HEAD']);
  const KEEP = new Set(['P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'DEL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'A', 'IMG', 'SPAN', 'DIV', 'PRE', 'CODE', 'HR', 'FIGURE', 'FIGCAPTION', 'SUB', 'SUP', 'MARK', 'SMALL']);
  function sanitize(html) {
    // DOMParser documents are inert: nothing here runs or loads.
    const root = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').body.firstElementChild;
    (function clean(node) {
      for (const el of [...node.children]) {
        const tag = el.tagName.toUpperCase();
        if (DROP.has(tag)) { el.remove(); continue; }
        clean(el);
        if (!KEEP.has(tag)) { el.replaceWith(...el.childNodes); continue; }
        for (const a of [...el.attributes]) {
          const n = a.name.toLowerCase(), v = a.value.trim();
          const ok = (tag === 'A' && n === 'href' && /^https?:\/\//i.test(v)) || (tag === 'IMG' && (n === 'alt' || (n === 'src' && /^https?:\/\//i.test(v))));
          if (!ok) el.removeAttribute(a.name);
        }
        if (tag === 'A') { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); }
        if (tag === 'IMG') {
          if (!el.getAttribute('src')) { el.remove(); continue; }
          el.setAttribute('loading', 'lazy');
        }
      }
    })(root);
    return root.innerHTML;
  }
  function renderBody(p) {
    // Inline images are {{POST_IMAGE_n}} placeholders that index pictureLinks (same as the app).
    let body = String(p.body || '').replace(/\{\{POST_IMAGE_(\d+)\}\}/g, (_, i) => esc(p.pictures[Number(i)] || ''));
    if (!/<[a-z][\s\S]*>/i.test(body)) body = body.split(/\n\s*\n/).map((b) => `<p>${esc(b.trim()).replace(/\n/g, '<br>')}</p>`).join('');
    return sanitize(body);
  }
  // Same conversion as the app's compose screen. The body is plain text with
  // light markers: **bold**, *italic*, __underline__, [text](https://link),
  // "- " and "1. " lists, "> " quotes, "## " headings, [image n] pictures.
  function inlineHtml(raw) {
    let s = esc(raw);
    s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)"<>]+)\)/g, '<a href="$2">$1</a>');
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__(.+?)__/g, '<u>$1</u>');
    s = s.replace(/(?<![*\w])\*(?!\s)(.+?)(?<!\s)\*(?![*\w])/g, '<em>$1</em>');
    return s;
  }
  function toHtml(text) {
    const bullet = /^[-•] /, numbered = /^\d+\. /;
    return text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean).map((b) => {
      const img = /^\[image (\d+)\]$/.exec(b);
      if (img) return `<p><img src="{{POST_IMAGE_${img[1]}}}" alt=""></p>`;
      const lines = b.split('\n');
      if (lines.every((l) => bullet.test(l))) return `<ul>${lines.map((l) => `<li>${inlineHtml(l.replace(bullet, ''))}</li>`).join('')}</ul>`;
      if (lines.every((l) => numbered.test(l))) return `<ol>${lines.map((l) => `<li>${inlineHtml(l.replace(numbered, ''))}</li>`).join('')}</ol>`;
      if (b.startsWith('> ')) return `<blockquote>${lines.map((l) => inlineHtml(l.startsWith('> ') ? l.slice(2) : l)).join('<br/>')}</blockquote>`;
      if (b.startsWith('## ')) return `<h2>${inlineHtml(b.slice(3))}</h2>`;
      return `<p>${lines.map(inlineHtml).join('<br/>')}</p>`;
    }).join('');
  }
  // The reverse, for editing: a post's HTML back into the marker text above.
  // Inline pictures come back as [image n] so they survive an edit.
  function htmlToText(html) {
    const marked = String(html || '').replace(/\{\{POST_IMAGE_(\d+)\}\}/g, 'https://img.invalid/$1');
    const root = new DOMParser().parseFromString(`<div>${sanitize(marked)}</div>`, 'text/html').body.firstElementChild;
    // Keep spaces outside the markers: "<em>word </em>" -> "*word* ".
    const mark = (m, inner) => {
      const core = inner.trim();
      if (!core) return inner;
      return `${inner.match(/^\s*/)[0]}${m}${core}${m}${inner.match(/\s*$/)[0]}`;
    };
    const BLOCK = /^(P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|FIGURE|SECTION|ARTICLE)$/;
    const inline = (n) => [...n.childNodes].map((c) => {
      if (c.nodeType === 3) return c.textContent.replace(/\s+/g, ' ');
      if (c.nodeType !== 1) return '';
      const t = c.tagName, inner = inline(c);
      if (t === 'BR') return '\n';
      if (t === 'STRONG' || t === 'B') return mark('**', inner);
      if (t === 'EM' || t === 'I') return mark('*', inner);
      if (t === 'U') return mark('__', inner);
      if (t === 'A' && c.getAttribute('href')) return `[${inner}](${c.getAttribute('href').replace(/\)/g, '%29')})`;
      if (t === 'IMG') { const m = /img\.invalid\/(\d+)/.exec(c.getAttribute('src') || ''); return m ? `\n\n[image ${m[1]}]\n\n` : ''; }
      // Nested blocks (e.g. <p> inside <div> or <blockquote>) stay separate paragraphs.
      if (BLOCK.test(t)) return `\n\n${inner}\n\n`;
      return inner;
    }).join('');
    const tidy = (s) => s.split('\n').map((l) => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    const blocks = [];
    let run = []; // loose inline nodes at the top level form one paragraph
    const flush = () => { if (run.length) blocks.push(tidy(inline({ childNodes: run }))); run = []; };
    for (const c of root.childNodes) {
      if (c.nodeType === 3 || (c.nodeType === 1 && !BLOCK.test(c.tagName))) { run.push(c); continue; }
      if (c.nodeType !== 1) continue;
      flush();
      const t = c.tagName;
      if (t === 'UL' || t === 'OL') blocks.push([...c.children].map((li, i) => `${t === 'UL' ? '- ' : `${i + 1}. `}${inline(li).replace(/\s+/g, ' ').trim()}`).join('\n'));
      else if (t === 'BLOCKQUOTE') blocks.push(tidy(inline(c)).split('\n').filter((l) => l.trim()).map((l) => `> ${l}`).join('\n'));
      else if (/^H[1-6]$/.test(t)) blocks.push(`## ${inline(c).replace(/\s+/g, ' ').trim()}`);
      else blocks.push(tidy(inline(c)));
    }
    flush();
    return blocks.filter(Boolean).join('\n\n').replace(/\n{3,}/g, '\n\n');
  }

  /* ---------- toast, overlay, dialog ---------- */
  let toastTimer;
  function toast(msg, icon = 'check_circle') {
    const t = $('.toast');
    t.innerHTML = `${ic(icon)}<span>${esc(msg)}</span>`;
    t.hidden = false;
    enter(t, { y: 30, scale: 0.96 });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(async () => {
      await animate(t, { opacity: 0, y: 20 }, { duration: 0.2 });
      t.hidden = true;
    }, 2800);
  }
  function openOverlay(kind, html) {
    overlay.innerHTML = `<div class="scrim" data-act="closeOverlay"></div><div class="${kind}">${html}</div>`;
    overlay.hidden = false;
    const scrim = overlay.firstElementChild, box = overlay.lastElementChild;
    animate(scrim, { opacity: [0, 1] }, { duration: 0.2 });
    if (kind === 'modal-sheet') animate(box, { y: ['100%', '0%'] }, spring.sheet);
    else {
      animate(box, { opacity: [0, 1] }, { duration: 0.15 });
      animate(box, { scale: [0.9, 1] }, spring.bouncy);
    }
    return box;
  }
  async function closeOverlay() {
    if (overlay.hidden) return;
    const scrim = overlay.firstElementChild, box = overlay.lastElementChild;
    overlay._onClose?.();
    overlay._onClose = null;
    const p = box.classList.contains('modal-sheet')
      ? animate(box, { y: '100%' }, { duration: 0.22, ease: [0.4, 0, 1, 1] })
      : animate(box, { opacity: 0, scale: 0.94 }, { duration: 0.15 });
    animate(scrim, { opacity: 0 }, { duration: 0.2 });
    await p;
    overlay.hidden = true;
    overlay.innerHTML = '';
  }
  function dialog({ title, body, confirm, cancel = 'Cancel', danger = false }) {
    return new Promise((resolve) => {
      const box = openOverlay('dialog', `
        <h3>${esc(title)}</h3><p>${esc(body)}</p>
        <div class="dialog-actions">
          <button class="btn text sm" data-dlg="0">${esc(cancel)}</button>
          <button class="btn ${danger ? 'danger' : 'primary'} sm" data-dlg="1">${esc(confirm)}</button>
        </div>`);
      overlay._onClose = () => resolve(false);
      box.addEventListener('click', (e) => {
        const b = e.target.closest('[data-dlg]');
        if (!b) return;
        overlay._onClose = null;
        resolve(b.dataset.dlg === '1');
        closeOverlay();
      });
    });
  }

  /* ---------- shared bits of UI ---------- */
  const skeleton = (n = 3) => Array.from({ length: n }, () => '<div class="sk"><i class="s"></i><i class="h"></i><i></i><i class="s"></i></div>').join('');
  const stateHtml = (icon, title, text, retry = false) =>
    `<div class="state">${ic(icon)}<b>${esc(title)}</b>${text ? `<p>${esc(text)}</p>` : ''}${retry ? `<button class="btn ghost sm" data-retry>${ic('refresh')} Try again</button>` : ''}</div>`;
  const errorHtml = (e) => stateHtml('cloud_off', "Couldn't load this", e?.message || 'Something went wrong.', true);
  const busy = (btn, on, label) => {
    if (!btn) return;
    if (on) {
      btn._label = btn.innerHTML;
      btn.classList.add('busy');
      btn.innerHTML = `<span class="spin"></span>${label ? ` ${esc(label)}` : ''}`;
    } else {
      btn.classList.remove('busy');
      if (btn._label != null) btn.innerHTML = btn._label;
    }
  };
  const segHtml = (opts, active) => {
    const i = Math.max(0, opts.findIndex(([id]) => id === active));
    return `<div class="seg" role="tablist" data-i="${i}"><span class="seg-ind" style="width:calc((100% - 8px) / ${opts.length});transform:translateX(${i * 100}%)"></span>${opts
      .map(([id, label]) => `<button role="tab" class="${id === active ? 'on' : ''}" aria-selected="${id === active}" data-act="seg" data-arg="${id}">${esc(label)}</button>`)
      .join('')}</div>`;
  };
  function setSeg(seg, id) {
    const btns = [...seg.querySelectorAll('button')];
    const i = btns.findIndex((b) => b.dataset.arg === id);
    const from = Number(seg.dataset.i) || 0;
    if (i < 0) return;
    seg.dataset.i = i;
    btns.forEach((b, j) => { b.classList.toggle('on', j === i); b.setAttribute('aria-selected', String(j === i)); });
    animate(seg.querySelector('.seg-ind'), { x: [`${from * 100}%`, `${i * 100}%`] }, spring.snappy);
  }

  // Website-style post cards. 'feed': image, time + ⋯, title, author, excerpt,
  // counts. 'article' (profile lists): ⋯ on the image, date, counts spread out.
  const cardData = new Map();
  function postCard(p, { unread = false, style = 'feed' } = {}) {
    cardData.set(p.id, p);
    const t = safeUrl(p.thumb);
    const play = p.isVideo ? `<span class="play">${ic('play_circle', 'fill')}</span>` : '';
    const more = `<button class="wc-more" data-act="postMenu" data-id="${esc(p.id)}" aria-label="More options">${ic('more_horiz')}</button>`;
    const art = style === 'article';
    const img = t || p.isVideo ? `<span class="wc-img">${t ? `<img src="${esc(t)}" alt="" loading="lazy">` : ''}${play}${art ? more : ''}</span>` : '';
    const preview = p.preview ? textOf(p.preview) : '';
    const stat = (i, n, label) => `<span title="${label}">${ic(i)}${compact(n)}</span>`;
    const stats = `<span class="wc-stats">${stat('favorite', p.likes, 'Likes')}${stat('chat_bubble', p.comments, 'Comments')}${stat('visibility', p.views, 'Views')}</span>`;
    const open = `role="button" tabindex="0" data-act="openPost" data-id="${esc(p.id)}"${unread && p.feedId != null ? ` data-feed="${esc(p.feedId)}"` : ''}`;
    const title = `<h4>${esc(p.headline || 'Untitled')}</h4>`;
    const excerpt = preview ? `<p>${esc(preview)}</p>` : '';
    if (art) {
      return `<div class="wcard article" ${open}>${img}<span class="wc-body">
        <span class="wc-head">${title}${img ? '' : more}</span>${excerpt}
        ${p.createdAt ? `<span class="wc-time">${ic('schedule')}${esc(fullDate(p.createdAt))}</span>` : ''}${stats}</span></div>`;
    }
    return `<div class="wcard" ${open}>${img}<span class="wc-body">
      <span class="wc-top"><span class="wc-time">${p.createdAt ? `${ic('schedule')}${esc(agoLong(p.createdAt))}` : ''}</span>${more}</span>
      ${title}<span class="wc-author"${p.authorId ? ` data-act="openUser" data-id="${esc(p.authorId)}"` : ''}>${avatar(p.authorImage, p.author, 22)}<span>${esc(handle(p.author))}</span></span>
      ${excerpt}${stats}</span></div>`;
  }

  // The ⋯ menu on a card: Edit (own posts), Save, Share, Delete (own posts).
  async function postMenu(btn) {
    const p = cardData.get(btn.dataset.id);
    if (!p) return;
    const mine = isMe(p.authorId);
    const items = [mine && ['edit', 'edit', 'Edit'], ['save', 'bookmark', 'Save'], ['share', 'share', 'Share'], mine && ['delete', 'delete', 'Delete']].filter(Boolean);
    const box = openOverlay('pmenu', items.map(([a, i, l]) => `<button class="pm-item${a === 'delete' ? ' danger' : ''}" data-pm="${a}">${ic(i)}<span>${l}</span></button>`).join(''));
    // Sit under the button, inside the (scaled) phone; flip above if needed.
    const scale = overlay.getBoundingClientRect().width / overlay.offsetWidth || 1;
    const o = overlay.getBoundingClientRect(), r = btn.getBoundingClientRect();
    const right = Math.max(8, (o.right - r.right) / scale);
    let top = (r.bottom - o.top) / scale + 6;
    if (top + box.offsetHeight > overlay.offsetHeight - 12) top = (r.top - o.top) / scale - box.offsetHeight - 6;
    Object.assign(box.style, { top: `${Math.max(8, top)}px`, right: `${right}px` });
    let saved = p.saved === true;
    const saveBtn = box.querySelector('[data-pm="save"]');
    const paintSave = () => { saveBtn.innerHTML = `${ic(saved ? 'bookmark_remove' : 'bookmark')}<span>${saved ? 'Unsave' : 'Save'}</span>`; };
    paintSave();
    api.isSaved(p.id).then((on) => { saved = on; if (saveBtn.isConnected) paintSave(); }).catch(() => {});
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-pm]');
      if (!b) return;
      const act = b.dataset.pm;
      await closeOverlay();
      if (act === 'edit') push('compose', { editId: p.id });
      else if (act === 'share') {
        const url = `https://frontend-xi-umber-45.vercel.app/post/${encodeURIComponent(p.id)}`;
        try { await navigator.clipboard.writeText(url); toast('Link copied', 'link'); } catch { toast(url, 'link'); }
      } else if (act === 'save') {
        try {
          await api.setSaved(p.id, !saved);
          p.saved = !saved;
          toast(saved ? 'Removed from saved' : 'Saved', saved ? 'bookmark_remove' : 'bookmark_added');
        } catch (err) { toast(err.message, 'error'); }
      } else if (act === 'delete') {
        const ok = await dialog({ title: 'Delete this post?', body: "It's removed from PostFridge for everyone. This can't be undone.", confirm: 'Delete', danger: true });
        if (!ok) return;
        try {
          await api.deletePost(p.id);
          cardData.delete(p.id);
          for (const card of app.querySelectorAll(`.wcard[data-id="${CSS.escape(p.id)}"]`)) {
            await animate(card, { opacity: 0, scale: 0.96 }, { duration: 0.18 });
            card.remove();
          }
          toast('Post deleted', 'delete');
        } catch (err) { toast(err.message, 'error'); }
      }
    });
  }
  function miniRow(p, i) {
    const t = safeUrl(p.thumb);
    return `<div class="mini" role="button" tabindex="0" data-act="openPost" data-id="${esc(p.id)}">
      <span class="rank">${i + 1}</span>
      <span class="c-text"><h4>${esc(p.headline || 'Untitled')}</h4><span class="c-meta"><span>${esc(handle(p.author))}</span><span>${ic('favorite')}${compact(p.likes)}</span><span>${ic('visibility')}${compact(p.views)}</span></span></span>
      ${t ? `<span class="thumb"><img src="${esc(t)}" alt="" loading="lazy">${p.isVideo ? `<span class="play">${ic('play_circle', 'fill')}</span>` : ''}</span>` : ''}
    </div>`;
  }
  const personRow = (u, sub) => `<div class="person" role="button" tabindex="0" data-act="openUser" data-id="${esc(u.accountId)}">${avatar(u.avatar, u.username, 44)}<span class="who"><b>${esc(u.displayName || handle(u.username))}</b><span>${esc(sub || handle(u.username))}</span></span>${ic('chevron_right', 'muted')}</div>`;

  /* ---------- infinite list over a page or cursor API ---------- */
  function pager(container, { load, item, start = 0, empty, skeletons = 3, initial, onPage }) {
    container.innerHTML = '<div class="items"></div><div class="pstatus"></div><div class="sentinel"></div>';
    const items = container.children[0], status = container.children[1], sentinel = container.children[2];
    const st = { next: start, loading: false, done: false, all: [] };
    const root = container.closest('.scroll, .sheet-scroll');

    function add(list) {
      const before = items.children.length;
      items.insertAdjacentHTML('beforeend', list.map((x, i) => item(x, st.all.length + i)).join(''));
      const fresh = [...items.children].slice(before);
      if (fresh.length) {
        animate(fresh, { opacity: [0, 1] }, { duration: 0.3, delay: stagger(0.04) });
        animate(fresh, { y: [10, 0] }, { ...spring.soft, delay: stagger(0.04) });
      }
      st.all.push(...list);
    }
    function nearEnd() {
      if (!root || !container.isConnected || container.closest('[hidden]')) return false;
      return sentinel.getBoundingClientRect().top - root.getBoundingClientRect().bottom < 400;
    }
    async function more() {
      if (st.loading || st.done || !container.isConnected) return;
      st.loading = true;
      status.innerHTML = st.all.length ? '<div class="more-spin"><span class="spin"></span></div>' : skeleton(skeletons);
      let ok = false;
      try {
        const res = await load(st.next);
        status.innerHTML = '';
        add(res.items);
        onPage?.(res.items, st);
        if (res.next == null) {
          st.done = true;
          if (!st.all.length && empty) status.innerHTML = stateHtml(...empty);
        } else st.next = res.next;
        ok = true;
      } catch (e) {
        if (!api.signedIn && e.status === 401) { status.innerHTML = ''; return; }
        status.innerHTML = errorHtml(e);
        status.querySelector('[data-retry]').addEventListener('click', () => more());
      } finally {
        st.loading = false;
      }
      if (ok && !st.done && nearEnd()) more();
    }
    const io = new IntersectionObserver((entries) => {
      if (!container.isConnected) { io.disconnect(); return; }
      if (entries.some((e) => e.isIntersecting)) more();
    }, { root, rootMargin: '0px 0px 400px 0px' });
    io.observe(sentinel);
    if (initial) {
      add(initial.items);
      onPage?.(initial.items, st);
      if (initial.next == null) {
        st.done = true;
        if (!st.all.length && empty) status.innerHTML = stateHtml(...empty);
      } else st.next = initial.next;
    } else more();
    function prepend(list) {
      if (!list.length) return;
      if (!st.all.length) status.innerHTML = ''; // drop the empty state
      items.insertAdjacentHTML('afterbegin', list.map((x, i) => item(x, i)).join(''));
      const fresh = [...items.children].slice(0, list.length);
      animate(fresh, { opacity: [0, 1] }, { duration: 0.3 });
      animate(fresh, { y: [-8, 0] }, spring.soft);
      st.all.unshift(...list);
    }
    return { st, more, prepend, reload() { items.innerHTML = ''; Object.assign(st, { next: start, done: false, all: [] }); more(); } };
  }

  /* ---------- navigation stack ---------- */
  let stack = [];
  const top = () => stack[stack.length - 1];
  const ctrls = new WeakMap();

  function mount(name, params) {
    const def = Screens[name];
    const el = document.createElement('section');
    el.className = `screen ${def.cls || ''}`;
    el.innerHTML = def.html(params);
    layers.appendChild(el);
    const entry = { name, el, params, def, state: {} };
    def.mount?.(el, params, entry);
    return entry;
  }
  function destroy(entry) {
    entry.def.unmount?.(entry.el, entry);
    entry.el.remove();
  }
  function setRoot(name, params) {
    closeOverlay();
    const old = stack;
    const entry = mount(name, params);
    stack = [entry];
    animate(entry.el, { opacity: [0, 1] }, { duration: 0.25 });
    animate(entry.el, { scale: [0.97, 1] }, spring.soft);
    old.forEach((e) => {
      e.el.style.pointerEvents = 'none';
      e.el.style.zIndex = 0;
      entry.el.style.zIndex = 1;
      animate(e.el, { opacity: 0 }, { duration: 0.25 }).then(() => destroy(e));
    });
    return entry;
  }
  function push(name, params) {
    const prev = top();
    const entry = mount(name, params);
    stack.push(entry);
    // Always above the screen underneath (setRoot can leave the root at z-index 1).
    entry.el.style.zIndex = String(stack.length + 1);
    animate(entry.el, { x: ['100%', '0%'] }, spring.snappy);
    if (prev) {
      animate(prev.el, { x: '-24%' }, spring.snappy);
      prev.el.classList.add('covered');
    }
    return entry;
  }
  async function pop() {
    if (stack.length < 2) return;
    const e = stack.pop();
    const prev = top();
    prev.el.classList.remove('covered');
    animate(prev.el, { x: '0%' }, spring.snappy);
    e.el.style.pointerEvents = 'none';
    await animate(e.el, { x: '100%' }, { duration: 0.24, ease: [0.4, 0, 0.6, 1] });
    destroy(e);
  }
  function popAll() {
    while (stack.length > 1) destroy(stack.pop());
    const root = top();
    if (root) {
      root.el.classList.remove('covered');
      animate(root.el, { x: '0%' }, { duration: 0 });
    }
  }

  /* ---------- session ---------- */
  function setUser(user) {
    S.user = user;
    window.dispatchEvent(new CustomEvent('pf-user', { detail: user }));
  }
  const stat = (detail) => window.dispatchEvent(new CustomEvent('pf-stat', { detail }));
  function enterShell() {
    S.tab = 'home';
    S.homeMode = 'foryou';
    setRoot('shell');
  }
  async function loadTopics() {
    if (S.topics.length) return S.topics;
    try {
      S.topics = await api.postTypes();
      window.dispatchEvent(new CustomEvent('pf-topics', { detail: S.topics }));
    } catch { /* the chips just stay empty */ }
    return S.topics;
  }
  window.addEventListener('pf-expired', () => {
    if (!S.user) return;
    setUser(null);
    setRoot('login');
    setTimeout(() => toast('Your session ended. Please sign in again.', 'lock'), 300);
  });

  /* ---------- screens ---------- */
  const authHead = (title, sub) => `
    <span class="auth-logo"><img src="assets/logo.jpg" alt="PostFridge"></span>
    <h1>${title}</h1><p class="sub">${sub}</p>`;
  const emailOk = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
  function showErr(form, msg) {
    const box = $('.err', form);
    box.innerHTML = `${ic('error')}<span>${esc(msg)}</span>`;
    box.hidden = false;
    animate(box, { x: [-8, 8, -5, 5, 0] }, { duration: 0.35 });
  }

  const Screens = {
    splash: {
      html: () => `<div class="splash"><span class="auth-logo"><img src="assets/logo.jpg" alt=""></span><b>Postfridge</b><p data-ref="msg"></p></div>`,
      mount(el) {
        animate($('.auth-logo', el), { scale: [0.6, 1], rotate: [-8, 0] }, spring.bouncy);
        animate($('b', el), { opacity: [0, 1], y: [10, 0] }, { duration: 0.4, delay: 0.15 });
        boot(el);
      },
    },

    login: {
      html: () => `<form class="auth" data-submit="signIn" novalidate>
        ${authHead('Welcome back', 'Sign in to PostFridge with your account.')}
        <div class="field"><label for="lgEmail">Email</label><span class="input">${ic('mail')}<input id="lgEmail" type="email" autocomplete="username" placeholder="you@example.com" required></span></div>
        <div class="field"><label for="lgPass">Password</label><span class="input">${ic('lock')}<input id="lgPass" type="password" autocomplete="current-password" placeholder="Your password" required><button type="button" class="icon-btn" data-act="peek" aria-label="Show password" style="width:34px;height:34px">${ic('visibility')}</button></span></div>
        <div class="err" hidden></div>
        <button class="btn primary" type="submit" data-ref="go">Sign in</button>
        <div class="or">or</div>
        <button class="btn ghost" type="button" data-act="codeLogin">${ic('pin')} Email me a sign-in code</button>
        <p class="fine">${ic('shield')} This talks to the live PostFridge server. Your password goes straight to it and is never stored here.</p>
      </form>`,
      mount(el) {
        animate([...el.querySelector('.auth').children], { opacity: [0, 1], y: [14, 0] }, { duration: 0.35, delay: stagger(0.04) });
        ctrls.set(el, {
          peek(btn) {
            const inp = $('#lgPass', el);
            inp.type = inp.type === 'password' ? 'text' : 'password';
            btn.innerHTML = ic(inp.type === 'password' ? 'visibility' : 'visibility_off');
          },
          async signIn(form) {
            const email = $('#lgEmail', el).value, pass = $('#lgPass', el).value;
            $('.err', form).hidden = true;
            if (!emailOk(email)) return showErr(form, 'Enter a valid email address.');
            if (!pass) return showErr(form, 'Enter your password.');
            const go = $('[data-ref="go"]', el);
            busy(go, true, 'Signing in…');
            try {
              const user = await api.loginWithPassword(email, pass);
              setUser(user);
              enterShell();
              setTimeout(() => toast(`Signed in as ${handle(user.username)}`), 350);
            } catch (e) {
              busy(go, false);
              showErr(form, e.message);
            }
          },
          async codeLogin(btn) {
            const form = $('.auth', el), email = $('#lgEmail', el).value;
            $('.err', form).hidden = true;
            if (!emailOk(email)) return showErr(form, 'Enter your email first, then ask for a code.');
            busy(btn, true, 'Sending code…');
            try {
              const flow = await api.requestLoginCode(email);
              busy(btn, false);
              push('otp', { flow });
            } catch (e) {
              busy(btn, false);
              showErr(form, e.status === 404 ? "We couldn't find an account with this email." : e.message);
            }
          },
        });
      },
    },

    otp: {
      html: ({ flow }) => `<div class="appbar back"><button class="icon-btn" data-act="back" aria-label="Back">${ic('arrow_back')}</button></div>
        <form class="auth" data-submit="verify" novalidate style="padding-top:8px">
          <h1>Check your email</h1>
          <p class="sub">We sent a sign-in code to <b>${esc(flow.email)}</b>. It expires in a few minutes.</p>
          <span class="input"><input class="otp" id="otpIn" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="••••••" aria-label="Sign-in code"></span>
          <div class="err" hidden></div>
          <button class="btn primary" type="submit" data-ref="go">Verify and sign in</button>
          <button class="btn text" type="button" data-act="resend" style="width:100%">Send a new code</button>
        </form>`,
      mount(el, { flow }) {
        setTimeout(() => $('#otpIn', el)?.focus({ preventScroll: true }), 350);
        ctrls.set(el, {
          async verify(form) {
            const code = $('#otpIn', el).value.replace(/\D/g, '');
            $('.err', form).hidden = true;
            if (code.length < 4) return showErr(form, 'Enter the code from the email.');
            const go = $('[data-ref="go"]', el);
            busy(go, true, 'Checking…');
            try {
              const user = await api.loginWithCode(flow, code);
              setUser(user);
              enterShell();
              setTimeout(() => toast(`Signed in as ${handle(user.username)}`), 350);
            } catch (e) {
              busy(go, false);
              showErr(form, e.status === 400 || e.status === 401 ? "That code didn't work. Check it, or send a new one." : e.message);
            }
          },
          async resend(btn) {
            busy(btn, true, 'Sending…');
            try {
              const fresh = await api.requestLoginCode(flow.email);
              flow.requestId = fresh.requestId;
              toast('A new code is on its way', 'mail');
            } catch (e) {
              toast(e.message, 'error');
            }
            busy(btn, false);
          },
        });
      },
    },

    shell: {
      html: () => `<div class="panes">${TABS.map((t) => `<div class="pane" data-pane="${t.id}" hidden></div>`).join('')}</div>
        <nav class="nav" aria-label="Tabs">
          <button class="nav-btn" data-act="tab" data-arg="home">${ic('home')}<span>Home</span></button>
          <button class="nav-btn" data-act="tab" data-arg="explore">${ic('explore')}<span>Explore</span></button>
          <button class="nav-write" data-act="compose" aria-label="Write a post">${ic('edit')}</button>
          <button class="nav-btn" data-act="tab" data-arg="alerts">${ic('notifications')}<span>Alerts</span></button>
          <button class="nav-btn" data-act="tab" data-arg="profile">${ic('person')}<span>Profile</span></button>
        </nav>`,
      mount(el, params, entry) {
        shellEntry = entry;
        entry.state.rendered = {};
        switchTab(S.tab, true);
        if (api.signedIn) entry.state.live = window.PF.live = api.liveNotifications((list) => liveAlerts(entry, list));
      },
      // The old shell is destroyed after the new one mounts (fade-out), so only clear our own reference.
      unmount(el, entry) {
        entry.state.live?.stop();
        if (shellEntry === entry) shellEntry = null;
      },
    },

    post: {
      html: () => `<div class="appbar back"><button class="icon-btn" data-act="back" aria-label="Back">${ic('arrow_back')}</button><h2></h2>
          <button class="icon-btn" data-act="copyLink" aria-label="Copy link">${ic('link')}</button></div>
        <div class="scroll"><div class="pad" data-ref="body">${skeleton(1)}<div class="sk"><i></i><i></i><i></i><i class="s"></i><i></i><i></i></div></div></div>
        <div class="p-actions" data-ref="actions" hidden></div>`,
      mount(el, { id, feedId }) {
        const c = { post: null, saved: false };
        ctrls.set(el, c);
        if (feedId != null) api.markRead([Number(feedId)]).catch(() => {});
        const body = $('[data-ref="body"]', el), actions = $('[data-ref="actions"]', el);

        function renderActions() {
          const p = c.post;
          actions.innerHTML = `
            <button class="act like ${p.liked ? 'on' : ''}" data-act="like" aria-pressed="${p.liked}">${ic('favorite')}<span>${compact(p.likes)}</span></button>
            <button class="act grow" data-act="comments">${ic('chat_bubble')}<span>${p.comments ? `${compact(p.comments)} comment${p.comments === 1 ? '' : 's'}` : 'Add a comment'}</span></button>
            <button class="act icon ${c.saved ? 'on' : ''}" data-act="save" aria-pressed="${c.saved}" aria-label="${c.saved ? 'Remove from saved' : 'Save'}">${ic(c.saved ? 'bookmark_added' : 'bookmark')}</button>`;
        }
        function videoHtml(p) {
          const poster = safeUrl(p.pictures[0] || p.thumb);
          const st = String(p.status || '').toUpperCase();
          const url = safeUrl(p.videoUrl);
          if (url && st !== 'PROCESSING' && st !== 'FAILED') {
            return `<div class="p-video"><video src="${esc(url)}" ${poster ? `poster="${esc(poster)}"` : ''} controls playsinline preload="metadata"></video></div>`;
          }
          const msg = st === 'FAILED' ? [ic('error'), "This video couldn't be processed."]
            : st === 'PROCESSING' ? [ic('hourglass_top'), 'This video is still processing. Check back in a minute.']
            : [ic('videocam_off'), "This video isn't available right now."];
          return `<div class="p-video">${poster ? `<div class="poster"><img src="${esc(poster)}" alt=""></div>` : ''}<div class="vstate">${msg[0]}<span>${msg[1]}</span></div></div>`;
        }
        async function load() {
          try {
            const [p, saved] = await Promise.all([api.getPost(id), api.isSaved(id).catch(() => false)]);
            if (!el.isConnected) return;
            c.post = p;
            c.saved = saved;
            const cover = p.isVideo || /<img/i.test(p.body) ? null : safeUrl(p.pictures[0] || p.thumb);
            const words = textOf(p.body).split(' ').filter(Boolean).length;
            body.innerHTML = `
              ${p.isVideo ? videoHtml(p) : cover ? `<div class="p-cover"><img src="${esc(cover)}" alt=""></div>` : ''}
              ${p.types.length ? `<div class="topics">${p.types.map((t) => `<span class="chip sm">${esc(topicName(t))}</span>`).join('')}</div>` : ''}
              <h1 class="p-title">${esc(p.headline || 'Untitled')}</h1>
              <div class="p-by" role="button" tabindex="0" data-act="openUser" data-id="${esc(p.authorId || '')}">${avatar(p.authorImage, p.author, 40)}
                <span class="who"><b>${esc(handle(p.author))}</b><span>${esc([ago(p.createdAt), words > 40 ? `${Math.max(1, Math.round(words / 200))} min read` : ''].filter(Boolean).join(' · '))}</span></span>${ic('chevron_right', 'muted')}</div>
              <div class="p-body">${renderBody(p)}</div>
              <div class="p-stats"><span>${ic('visibility')}${compact(p.views)} views</span>${p.updatedAt && p.createdAt && p.updatedAt - p.createdAt > 60000 ? `<span>${ic('edit')}edited ${esc(ago(p.updatedAt))}</span>` : ''}</div>`;
            $('.appbar h2', el).textContent = '';
            actions.hidden = false;
            renderActions();
            animate([...body.children], { opacity: [0, 1], y: [12, 0] }, { duration: 0.35, delay: stagger(0.05) });
          } catch (e) {
            body.innerHTML = errorHtml(e);
            body.querySelector('[data-retry]').addEventListener('click', () => { body.innerHTML = skeleton(2); load(); });
          }
        }
        Object.assign(c, {
          async like(btn) {
            const p = c.post;
            if (!p) return;
            p.liked = !p.liked;
            p.likes = Math.max(0, p.likes + (p.liked ? 1 : -1));
            renderActions();
            if (p.liked) animate($('[data-act="like"] .ms', el), { scale: [0.6, 1.25, 1] }, { duration: 0.35 });
            try { await api.toggleLike(p.id); } catch (e) {
              p.liked = !p.liked;
              p.likes = Math.max(0, p.likes + (p.liked ? 1 : -1));
              renderActions();
              toast(e.message, 'error');
            }
          },
          async save() {
            if (!c.post) return;
            c.saved = !c.saved;
            renderActions();
            try {
              await api.setSaved(c.post.id, c.saved);
              toast(c.saved ? 'Saved to your reading list' : 'Removed from saved', c.saved ? 'bookmark_added' : 'bookmark_remove');
            } catch (e) {
              c.saved = !c.saved;
              renderActions();
              toast(e.message, 'error');
            }
          },
          comments() { if (c.post) openComments(c.post, (n) => { c.post.comments = n; renderActions(); }); },
          async copyLink() {
            const url = `https://frontend-xi-umber-45.vercel.app/post/${encodeURIComponent(id)}`;
            try { await navigator.clipboard.writeText(url); toast('Link copied', 'link'); } catch { toast(url, 'link'); }
          },
        });
        load();
      },
    },

    user: {
      html: () => `<div class="appbar back"><button class="icon-btn" data-act="back" aria-label="Back">${ic('arrow_back')}</button><h2 data-ref="title"></h2></div>
        <div class="scroll"><div class="pad" data-ref="prof"></div></div>`,
      mount(el, { id }) { profileView($('[data-ref="prof"]', el), id, false, $('[data-ref="title"]', el)); },
    },

    list: {
      html: ({ title }) => `<div class="appbar back"><button class="icon-btn" data-act="back" aria-label="Back">${ic('arrow_back')}</button><h2>${esc(title)}</h2></div>
        <div class="scroll"><div class="pad"><div data-ref="list"></div></div></div>`,
      mount(el, { load, ranked, empty }) {
        pager($('[data-ref="list"]', el), { load, item: (p, i) => (ranked && i < 3 ? miniRow(p, i) : postCard(p)), empty: empty || ['inbox', 'Nothing here yet', 'Check back later.'] });
      },
    },

    // Create Post, laid out like the website: two steps (write, then pick a
    // category), Post/Video, title, thumbnail, and a body with a toolbar.
    // With { editId } it edits an existing post: only the body can change.
    compose: {
      html: () => `<div class="appbar back"><button class="icon-btn" data-act="back" aria-label="Close">${ic('close')}</button><h2></h2></div>
        <div class="scroll"><div class="pad"><div class="cp" data-ref="cp">${skeleton(1)}</div></div></div>
        <div class="cp-bar" data-ref="bar" hidden>
          <button class="btn ghost sm" data-act="cpBack" data-ref="backBtn" hidden>Back</button>
          <button class="btn primary" data-act="cpNext" data-ref="nextBtn">Next: Select Category</button>
        </div>`,
      mount(el, { editId } = {}) {
        const c = { step: 0, video: false, topic: null, cover: null, videoFile: null, inline: [], edit: null, busy: false };
        ctrls.set(el, c);
        const cp = $('[data-ref="cp"]', el), bar = $('[data-ref="bar"]', el);
        const nextBtn = $('[data-ref="nextBtn"]', el), backBtn = $('[data-ref="backBtn"]', el);
        const TITLE_MAX = 120, THUMB_MAX = 5 * 1024 * 1024, VIDEO_MAX_S = 90;
        const tool = (act, icon, label) => `<button type="button" class="cp-tool" data-act="fmt" data-arg="${act}" aria-label="${label}" title="${label}">${ic(icon)}</button>`;
        const coverEmpty = () => `${ic('add_photo_alternate')}<b>Upload Thumbnail</b><small class="accent">16:9 ratio (e.g. 1280 × 720)</small><small>JPG, PNG, WebP, HEIC • Max 5 MB</small>`;
        const videoEmpty = () => `${ic('videocam')}<b>Upload Video</b><small>Up to 90 seconds</small><small>MP4, MOV, WebM</small>`;
        const thumbLabel = (video) => (video ? 'Thumbnail <i>*</i>' : `Thumbnail <span class="opt">(Optional)</span> <span class="cp-info" title="Shown on the feed card and at the top of your post.">${ic('info')}</span>`);

        function render() {
          const edit = c.edit;
          cp.innerHTML = `
            <h2 class="cp-title">${edit ? 'Edit Post' : 'Create Post'}</h2>
            <p class="cp-sub">${edit ? 'Only the body can be edited. The title and category stay as published.' : 'Share your thoughts, stories, and ideas with the Postfridge community.'}</p>
            ${edit ? '' : `<div class="cp-steps">
              <span class="cp-step on" data-act="cpBack"><i>1</i><small>Create Post</small></span><span class="cp-line"></span>
              <span class="cp-step"><i>2</i><small>Select Category</small></span></div>`}
            <div data-step="0">
              ${edit ? '' : `<div class="cp-toggle"><button type="button" class="on" data-act="cpMode" data-arg="post">${ic('description')}Post</button><button type="button" data-act="cpMode" data-arg="video">${ic('play_arrow')}Video</button></div>`}
              <div class="cp-field" data-ref="vfield" hidden>
                <label>Video <i>*</i></label>
                <button type="button" class="cp-drop" data-act="cpPickVideo" data-ref="vdrop">${videoEmpty()}</button>
                <input type="file" accept="video/*" data-ref="vfile" hidden>
              </div>
              <div class="cp-field">
                <label>Title <i>*</i></label>
                ${edit ? `<div class="cp-locked"><span>${esc(edit.headline)}</span>${ic('lock')}</div>`
                  : `<input class="cp-in" data-ref="headline" maxlength="${TITLE_MAX}" placeholder="Write a compelling title…" aria-label="Title"><span class="cp-count" data-ref="tcount">0 / ${TITLE_MAX}</span>`}
              </div>
              ${edit ? '' : `<div class="cp-field">
                <label data-ref="thumbLabel">${thumbLabel(false)}</label>
                <button type="button" class="cp-drop" data-act="cpPickCover" data-ref="cdrop">${coverEmpty()}</button>
                <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" data-ref="cfile" hidden>
              </div>`}
              <div class="cp-field">
                <label data-ref="bodyLabel">Body <i>*</i></label>
                <div class="cp-editor">
                  <div class="cp-tools">${tool('bold', 'format_bold', 'Bold')}${tool('italic', 'format_italic', 'Italic')}${tool('underline', 'format_underlined', 'Underline')}${tool('ul', 'format_list_bulleted', 'Bulleted list')}${tool('ol', 'format_list_numbered', 'Numbered list')}${tool('quote', 'format_quote', 'Quote')}${tool('link', 'link', 'Link')}${tool('undo', 'undo', 'Undo')}${tool('redo', 'redo', 'Redo')}${edit ? '' : tool('image', 'image', 'Insert image')}</div>
                  <textarea data-ref="body" placeholder="Write your story…" aria-label="Body"></textarea>
                </div>
                <span class="cp-count" data-ref="wcount">0 words</span>
                <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" data-ref="ifile" hidden>
              </div>
            </div>
            <div data-step="1" hidden>
              <div class="cp-field">
                <label>Category <i>*</i></label>
                <p class="cp-hint">Pick the one category that fits your post best.</p>
                <div class="topics" data-ref="topics">${skeleton(0)}</div>
              </div>
              <div class="cp-recap"><small data-ref="rkind">POST</small><b data-ref="rtitle"></b></div>
            </div>`;
          bar.hidden = false;
          nextBtn.textContent = edit ? 'Save changes' : 'Next: Select Category';
          const body = $('[data-ref="body"]', cp), wcount = $('[data-ref="wcount"]', cp);
          const words = () => {
            const n = body.value.trim() ? body.value.trim().split(/\s+/).length : 0;
            wcount.textContent = `${n} word${n === 1 ? '' : 's'}`;
          };
          body.addEventListener('input', words);
          if (edit) { body.value = htmlToText(edit.body); words(); }
          const head = $('[data-ref="headline"]', cp);
          if (head) {
            head.addEventListener('input', () => { $('[data-ref="tcount"]', cp).textContent = `${[...head.value].length} / ${TITLE_MAX}`; });
            setTimeout(() => head.isConnected && head.focus({ preventScroll: true }), 400);
          }
          $('[data-ref="cfile"]', cp)?.addEventListener('change', (e) => setCover(e.target.files[0]));
          $('[data-ref="vfile"]', cp)?.addEventListener('change', (e) => setVideo(e.target.files[0]));
          $('[data-ref="ifile"]', cp)?.addEventListener('change', (e) => { addInline(e.target.files[0]); e.target.value = ''; });
          if (!edit) {
            loadTopics().then((ts) => {
              const box = $('[data-ref="topics"]', cp);
              if (!box) return;
              box.innerHTML = ts.length ? ts.map((t) => `<button type="button" class="chip" data-act="pickTopic" data-arg="${esc(t.id)}">${esc(t.name)}</button>`).join('') : '<span class="muted">Topics could not be loaded.</span>';
            });
          }
        }

        const imageOk = (f) => !!f && (/^image\/(jpeg|png|webp|heic|heif)$/i.test(f.type || '') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name || ''));
        function setCover(f) {
          if (!f) return;
          if (!imageOk(f)) return toast('Use a JPG, PNG, WebP or HEIC image.', 'error');
          if (f.size > THUMB_MAX) return toast('Thumbnail must be 5 MB or smaller.', 'error');
          c.cover = f;
          const drop = $('[data-ref="cdrop"]', cp);
          drop.classList.add('has');
          drop.innerHTML = `<img src="${URL.createObjectURL(f)}" alt=""><span class="cp-x" data-act="cpClearCover" role="button" aria-label="Remove thumbnail">${ic('close')}</span>`;
        }
        function setVideo(f) {
          if (!f) return;
          const v = document.createElement('video');
          v.preload = 'metadata';
          v.onloadedmetadata = () => {
            URL.revokeObjectURL(v.src);
            if (v.duration > VIDEO_MAX_S + 2) { $('[data-ref="vfile"]', cp).value = ''; return toast('Please choose a clip 90 seconds or shorter.', 'error'); }
            c.videoFile = f;
            const s = Math.round(v.duration);
            const drop = $('[data-ref="vdrop"]', cp);
            drop.classList.add('picked');
            drop.innerHTML = `${ic('movie')}<b>${esc(f.name)}</b><small>${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} • ${(f.size / 1048576).toFixed(1)} MB</small><span class="cp-x" data-act="cpClearVideo" role="button" aria-label="Remove video">${ic('close')}</span>`;
          };
          v.onerror = () => { $('[data-ref="vfile"]', cp).value = ''; toast("That file couldn't be read as a video.", 'error'); };
          v.src = URL.createObjectURL(f);
        }
        function addInline(f) {
          if (!f) return;
          if (!imageOk(f)) return toast('Use a JPG, PNG, WebP or HEIC image.', 'error');
          if (f.size > THUMB_MAX) return toast('Images must be 5 MB or smaller.', 'error');
          c.inline.push(f);
          const ta = $('[data-ref="body"]', cp);
          insert(ta, ta.selectionStart, ta.selectionEnd, `\n\n[image ${c.inline.length}]\n\n`);
        }
        // Edit the textarea through insertText so the browser's undo keeps working.
        function insert(ta, start, end, text, selStart, selEnd) {
          ta.focus();
          ta.setSelectionRange(start, end);
          if (!document.execCommand('insertText', false, text)) {
            ta.setRangeText(text, start, end, 'end');
            ta.dispatchEvent(new Event('input'));
          }
          if (selStart != null) ta.setSelectionRange(selStart, selEnd ?? selStart);
        }
        function wrap(ta, left, right = left) {
          const { selectionStart: s, selectionEnd: e, value } = ta;
          const inner = value.slice(s, e);
          insert(ta, s, e, `${left}${inner}${right}`, s + left.length, s + left.length + inner.length);
        }
        const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        function prefixLines(ta, prefix, numbered = false) {
          const { selectionStart: s, selectionEnd: e, value } = ta;
          const ls = value.lastIndexOf('\n', s - 1) + 1;
          let le = value.indexOf('\n', e);
          if (le < 0) le = value.length;
          const lines = value.slice(ls, le).split('\n');
          const pat = numbered ? /^\d+\. / : new RegExp(`^${escRe(prefix)}`);
          const remove = lines.every((l) => pat.test(l));
          const out = lines.map((l, i) => (remove ? l.replace(pat, '') : `${numbered ? `${i + 1}. ` : prefix}${l}`)).join('\n');
          insert(ta, ls, le, out, ls + out.length);
        }
        function askLink() {
          return new Promise((resolve) => {
            const box = openOverlay('dialog', `<h3>Add a link</h3><input class="cp-in" type="url" value="https://" aria-label="Link address">
              <div class="dialog-actions"><button class="btn text sm" data-dlg="0">Cancel</button><button class="btn primary sm" data-dlg="1">Add</button></div>`);
            const input = box.querySelector('input');
            setTimeout(() => input.focus(), 50);
            overlay._onClose = () => resolve(null);
            const done = (ok) => { overlay._onClose = null; resolve(ok ? input.value.trim() : null); closeOverlay(); };
            box.addEventListener('click', (e) => { const b = e.target.closest('[data-dlg]'); if (b) done(b.dataset.dlg === '1'); });
            input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(true); } });
          });
        }
        function setStep(n) {
          c.step = n;
          cp.querySelectorAll('[data-step]').forEach((s) => { s.hidden = Number(s.dataset.step) !== n; });
          const steps = cp.querySelectorAll('.cp-step');
          steps[0]?.classList.toggle('done', n > 0);
          steps[1]?.classList.toggle('on', n === 1);
          $('.cp-line', cp)?.classList.toggle('on', n > 0);
          backBtn.hidden = n === 0;
          nextBtn.textContent = n === 0 ? 'Next: Select Category' : 'Publish';
          if (n === 1) {
            $('[data-ref="rkind"]', cp).textContent = c.video ? 'VIDEO POST' : 'POST';
            $('[data-ref="rtitle"]', cp).textContent = $('[data-ref="headline"]', cp).value.trim();
          }
          $('.scroll', el).scrollTo({ top: 0, behavior: 'smooth' });
        }
        const progress = (t) => { if (c.busy) nextBtn.textContent = t; };
        function setBusy(on) {
          c.busy = on;
          nextBtn.disabled = on;
          backBtn.disabled = on;
          nextBtn.classList.toggle('busy', on);
        }

        async function publish() {
          const headline = $('[data-ref="headline"]', cp).value.trim();
          let text = $('[data-ref="body"]', cp).value.trim();
          // Video posts carry no inline images: drop any [image n] left over from Post mode.
          if (c.video) text = text.replace(/\[image \d+\]/g, '').replace(/\n{3,}/g, '\n\n').trim();
          if (!c.topic) return toast('Pick a category for your post.', 'error');
          const ok = await dialog({ title: 'Publish this post?', body: `It goes live on PostFridge under ${handle(S.user?.username)} straight away.`, confirm: 'Publish' });
          if (!ok) return;
          setBusy(true);
          try {
            let id;
            if (c.video) {
              progress('Uploading thumbnail…');
              const thumbnail = await api.uploadImage(c.cover);
              progress('Uploading video… 0%');
              const key = await api.uploadVideo(c.videoFile, (f) => progress(`Uploading video… ${Math.round(f * 100)}%`));
              progress('Publishing…');
              id = await api.createVideoPost({ headline, bodyHtml: toHtml(text), topics: [c.topic], videoFileKey: key, thumbnail });
            } else {
              let cover = null;
              if (c.cover) { progress('Uploading thumbnail…'); cover = await api.uploadImage(c.cover); }
              const inline = [];
              for (let i = 0; i < c.inline.length; i++) {
                progress(`Uploading image ${i + 1} of ${c.inline.length}…`);
                inline.push(await api.uploadImage(c.inline[i]));
              }
              progress('Publishing…');
              id = await api.createPost({ headline, bodyHtml: toHtml(text), topics: [c.topic], cover, inline });
            }
            toast('Published!', 'celebration');
            c.busy = false;
            if (!el.isConnected) return;
            await pop();
            if (id) push('post', { id });
          } catch (e) {
            setBusy(false);
            nextBtn.textContent = 'Publish';
            toast(e.message, 'error');
          }
        }
        async function saveEdit() {
          const text = $('[data-ref="body"]', cp).value.trim();
          if (text.length < 20) return toast('Write a little more before saving.', 'error');
          setBusy(true);
          progress('Saving…');
          try {
            await api.updatePost(c.edit.id, { headline: c.edit.headline, bodyHtml: toHtml(text), topics: c.edit.types, video: c.edit.isVideo });
            toast('Post updated');
            c.busy = false;
            if (el.isConnected) await pop();
          } catch (e) {
            setBusy(false);
            nextBtn.textContent = 'Save changes';
            toast(e.message, 'error');
          }
        }

        Object.assign(c, {
          // Close is blocked while an upload or save is running.
          back() { if (!c.busy) pop(); },
          cpMode(btn) {
            if (c.busy) return;
            c.video = btn.dataset.arg === 'video';
            cp.querySelectorAll('.cp-toggle button').forEach((b) => b.classList.toggle('on', b === btn));
            $('[data-ref="vfield"]', cp).hidden = !c.video;
            $('[data-ref="thumbLabel"]', cp).innerHTML = thumbLabel(c.video);
            $('[data-ref="bodyLabel"]', cp).innerHTML = c.video ? 'Caption <span class="opt">(Optional)</span>' : 'Body <i>*</i>';
            $('[data-ref="body"]', cp).placeholder = c.video ? 'Say something about your video…' : 'Write your story…';
            const img = cp.querySelector('.cp-tool[data-arg="image"]');
            if (img) img.hidden = c.video;
          },
          cpPickCover() { if (!c.busy && !c.cover) $('[data-ref="cfile"]', cp).click(); },
          cpPickVideo() { if (!c.busy && !c.videoFile) $('[data-ref="vfile"]', cp).click(); },
          cpClearCover() {
            if (c.busy) return;
            c.cover = null;
            $('[data-ref="cfile"]', cp).value = '';
            const d = $('[data-ref="cdrop"]', cp);
            d.classList.remove('has');
            d.innerHTML = coverEmpty();
          },
          cpClearVideo() {
            if (c.busy) return;
            c.videoFile = null;
            $('[data-ref="vfile"]', cp).value = '';
            const d = $('[data-ref="vdrop"]', cp);
            d.classList.remove('picked');
            d.innerHTML = videoEmpty();
          },
          async fmt(btn) {
            if (c.busy) return;
            const ta = $('[data-ref="body"]', cp);
            const a = btn.dataset.arg;
            if (a === 'bold') wrap(ta, '**');
            else if (a === 'italic') wrap(ta, '*');
            else if (a === 'underline') wrap(ta, '__');
            else if (a === 'ul') prefixLines(ta, '- ');
            else if (a === 'ol') prefixLines(ta, '', true);
            else if (a === 'quote') prefixLines(ta, '> ');
            else if (a === 'undo' || a === 'redo') { ta.focus(); document.execCommand(a); }
            else if (a === 'image') $('[data-ref="ifile"]', cp).click();
            else if (a === 'link') {
              const { selectionStart: s, selectionEnd: e } = ta;
              const url = await askLink();
              if (!url) return;
              if (!/^https?:\/\/\S+$/i.test(url)) return toast('Links must start with http:// or https://', 'error');
              const label = ta.value.slice(s, e) || url;
              const md = `[${label}](${url.replace(/\)/g, '%29')})`;
              insert(ta, s, e, md, s + md.length);
            }
          },
          pickTopic(btn) {
            if (c.busy) return;
            c.topic = c.topic === btn.dataset.arg ? null : btn.dataset.arg;
            cp.querySelectorAll('.topics .chip').forEach((b) => b.classList.toggle('on', b.dataset.arg === c.topic));
          },
          cpBack() { if (!c.busy && !c.edit && c.step === 1) setStep(0); },
          cpNext() {
            if (c.busy) return;
            if (c.edit) return saveEdit();
            if (c.step === 1) return publish();
            const headline = $('[data-ref="headline"]', cp).value.trim(), text = $('[data-ref="body"]', cp).value.trim();
            if (headline.length < 5) return toast('Give your post a title (at least 5 characters).', 'error');
            if (c.video) {
              if (!c.videoFile) return toast('Add a video to post.', 'error');
              if (!c.cover) return toast('Add a thumbnail image for your video.', 'error');
            } else if (text.length < 20) return toast('Write a little more before publishing.', 'error');
            document.activeElement?.blur?.();
            setStep(1);
          },
        });

        if (!editId) { render(); return; }
        api.getPost(editId).then((post) => {
          if (!el.isConnected) return;
          if (!isMe(post.authorId)) throw new Error('You can only edit your own posts.');
          c.edit = post;
          render();
        }).catch((e) => { cp.innerHTML = errorHtml(e); });
      },
    },
  };

  /* ---------- boot ---------- */
  async function boot(el) {
    const msg = $('[data-ref="msg"]', el);
    const slow = setTimeout(() => { if (el.isConnected) msg.textContent = 'Waking up the server. This can take up to a minute…'; }, 2500);
    const minDelay = new Promise((r) => setTimeout(r, 900));
    loadTopics();
    let next = 'login';
    if (api.signedIn) {
      try {
        setUser(await api.restoreSession());
        next = 'shell';
      } catch (e) {
        if (api.signedIn) {
          // Server unreachable while we still hold a session: offer a retry.
          clearTimeout(slow);
          await minDelay;
          if (!el.isConnected) return;
          msg.innerHTML = `${esc(e.message)}<br><button class="btn ghost sm" style="margin-top:12px" data-retry>${ic('refresh')} Try again</button>`;
          msg.querySelector('[data-retry]').addEventListener('click', () => setRoot('splash'));
          return;
        }
      }
    }
    clearTimeout(slow);
    await minDelay;
    if (!el.isConnected || top()?.el !== el) return;
    if (next === 'shell') enterShell();
    else setRoot('login');
  }

  /* ---------- tabs ---------- */
  let shellEntry = null;
  const TABS = [
    { id: 'home' }, { id: 'explore' }, { id: 'alerts' }, { id: 'profile' },
  ];
  const Tabs = {
    home: {
      html: () => `<div class="appbar"><span class="brand"><img src="assets/logo.jpg" alt=""><b>Postfridge</b></span>
          <button class="icon-btn" data-act="points" aria-label="Points">${ic('redeem')}</button>
          <button class="icon-btn" data-act="tab" data-arg="explore" aria-label="Search">${ic('search')}</button>
          <button class="icon-btn" data-act="tab" data-arg="alerts" aria-label="Notifications">${ic('notifications')}</button></div>
        <div class="scroll"><div class="pad">
          ${segHtml([['foryou', 'For You'], ['following', 'Following']], S.homeMode)}
          <div data-mode="foryou">
            <div data-ref="writers" style="display:flex;flex-direction:column;gap:10px;margin-bottom:14px">
              <div class="head-row"><h3>Writers to follow</h3></div>
              <div class="stories" data-ref="stories">${Array.from({ length: 5 }, () => '<span class="story"><span class="ring"><span class="av" style="--s:58px;border-color:var(--hair)"></span></span><span class="nm">&nbsp;</span></span>').join('')}</div>
            </div>
            <div data-ref="feed"></div>
          </div>
          <div data-mode="following" hidden>
            <div class="chips" style="margin-bottom:14px"><button class="chip on" data-act="ff" data-arg="unread">Unread</button><button class="chip" data-act="ff" data-arg="all">All</button></div>
            <div data-ref="ffeed"></div>
          </div>
        </div></div>`,
      mount(pane, r) {
        r.filter = 'unread';
        ctrls.set(pane, {
          seg(btn) { setHomeMode(btn.dataset.arg); },
          ff(btn) {
            r.filter = btn.dataset.arg;
            pane.querySelectorAll('[data-act="ff"]').forEach((b) => b.classList.toggle('on', b === btn));
            followingFeed(pane, r);
          },
        });
        pager($('[data-ref="feed"]', pane), {
          load: (page) => api.homeFeed(page),
          item: (p) => postCard(p),
          empty: ['auto_stories', 'Your feed is empty', 'Pick a few topics in the phone app, or follow some writers, and posts will show up here.'],
          onPage(items, st) {
            if (!S.firstPost && items[0]) S.firstPost = items[0].id;
            if (st.all.length === items.length && items[0]) stat({ top: items[0].headline });
          },
        });
        api.suggestions().then((users) => {
          const box = $('[data-ref="stories"]', pane);
          if (!users.length) { $('[data-ref="writers"]', pane).hidden = true; return; }
          box.innerHTML = users.slice(0, 12).map((u) => `<button class="story" data-act="openUser" data-id="${esc(u.accountId)}"><span class="ring new">${avatar(u.avatar, u.username, 58)}</span><span class="nm">${esc(u.displayName || u.username)}</span></button>`).join('');
          animate([...box.children], { opacity: [0, 1], scale: [0.85, 1] }, { duration: 0.3, delay: stagger(0.04) });
        }).catch(() => { $('[data-ref="writers"]', pane).hidden = true; });
        if (S.homeMode === 'following') followingFeed(pane, r);
      },
    },
    explore: {
      html: () => `<div class="appbar"><h2>Explore</h2></div>
        <div class="scroll"><div class="pad">
          <form class="searchbar" data-submit="search" style="margin:0"><span class="input">${ic('search')}<input type="search" data-ref="q" placeholder="Search posts" aria-label="Search posts" enterkeyhint="search"></span></form>
          <div class="chips" data-ref="topics"></div>
          <div class="head-row"><h3>Trending now</h3><button data-act="trendingAll">See all</button></div>
          <div data-ref="trending">${skeleton(2)}</div>
          <div class="head-row" data-ref="freshHead"><h3>Fresh voices</h3></div>
          <div data-ref="fresh"></div>
        </div></div>`,
      mount(pane) {
        ctrls.set(pane, {
          search(form) {
            const q = $('[data-ref="q"]', pane).value.trim();
            if (q.length < 2) return toast('Type at least two letters to search', 'search');
            $('[data-ref="q"]', pane).blur();
            push('list', { title: `“${q}”`, load: (page) => api.search(q, page), empty: ['search_off', 'No posts found', `Nothing matched “${q}”. Try another word.`] });
          },
          trendingAll() {
            push('list', { title: 'Trending', ranked: true, load: (page) => api.trending(page, false), empty: ['trending_flat', 'Nothing trending yet', 'Check back soon.'] });
          },
          topic(btn) {
            const id = btn.dataset.arg;
            push('list', { title: topicName(id), load: (page) => api.byTopic(id, page), empty: ['inbox', 'No posts in this topic yet', 'Be the first to write one.'] });
          },
        });
        loadTopics().then((ts) => {
          const box = $('[data-ref="topics"]', pane);
          box.innerHTML = ts.map((t) => `<button class="chip" data-act="topic" data-arg="${esc(t.id)}">${esc(t.name)}</button>`).join('');
        });
        const tBox = $('[data-ref="trending"]', pane);
        const loadTrending = () => api.trending(0, true).then(({ items }) => {
          const top4 = items.slice(0, 4);
          tBox.innerHTML = top4.length ? top4.map(miniRow).join('') : stateHtml('trending_flat', 'Nothing trending yet', 'Check back soon.');
          if (top4[0]) stat({ trending: top4[0].headline });
          animate([...tBox.children], { opacity: [0, 1], x: [-10, 0] }, { duration: 0.3, delay: stagger(0.05) });
        }).catch((e) => {
          tBox.innerHTML = errorHtml(e);
          tBox.querySelector('[data-retry]').addEventListener('click', () => { tBox.innerHTML = skeleton(2); loadTrending(); });
        });
        loadTrending();
        const fBox = $('[data-ref="fresh"]', pane);
        fBox.innerHTML = skeleton(1);
        api.freshVoices().then((list) => {
          if (!list.length) { fBox.remove(); $('[data-ref="freshHead"]', pane).remove(); return; }
          fBox.innerHTML = list.slice(0, 6).map((v) => `<div class="person" role="button" tabindex="0" data-act="openPost" data-id="${esc(v.post.id)}">${avatar(v.avatar, v.username, 44)}<span class="who"><b>${esc(handle(v.username))}</b><span>${esc(v.post.headline || 'New post')}</span></span>${ic('chevron_right', 'muted')}</div>`).join('');
        }).catch(() => { fBox.remove(); $('[data-ref="freshHead"]', pane)?.remove(); });
      },
    },
    alerts: {
      html: () => `<div class="appbar"><h2>Notifications</h2></div><div class="scroll"><div class="pad"><div data-ref="list"></div></div></div>`,
      mount(pane, r) {
        r.pager = pager($('[data-ref="list"]', pane), {
          start: null,
          load: (cursor) => api.notifications(cursor),
          item: (n) => {
            const open = n.postId ? `role="button" tabindex="0" data-act="openPost" data-id="${esc(n.postId)}"` : '';
            return `<div class="person" ${open} style="align-items:flex-start">${avatar(n.authorImage, n.author, 42)}<span class="who" style="gap:2px"><span style="color:var(--ink);white-space:normal"><b>${esc(handle(n.author))}</b> published a new post</span>${n.title ? `<b style="font-family:var(--serif);font-size:16px;white-space:normal">${esc(n.title)}</b>` : ''}<span>${esc(ago(n.createdAt))}</span></span></div>`;
          },
          empty: ['notifications_off', 'No notifications yet', 'When someone you follow publishes, it shows up here.'],
          skeletons: 4,
        });
      },
    },
    profile: {
      html: () => `<div class="appbar"><h2>Profile</h2><button class="icon-btn" data-act="signOut" aria-label="Sign out">${ic('logout')}</button></div>
        <div class="scroll"><div class="pad" data-ref="prof"></div></div>`,
      mount(pane) {
        if (S.user) profileView($('[data-ref="prof"]', pane), S.user.accountId, true);
      },
    },
  };

  function followingFeed(pane, r) {
    pager($('[data-ref="ffeed"]', pane), {
      start: null,
      load: (cursor) => api.following(r.filter, cursor),
      item: (p) => postCard(p, { unread: r.filter === 'unread' }),
      empty: r.filter === 'unread'
        ? ['done_all', "You're all caught up", 'No unread posts from the people you follow.']
        : ['group', 'Nothing here yet', 'Follow some writers and their posts will appear here.'],
      onPage(items, st) {
        if (r.filter === 'unread' && st.all.length === items.length) stat({ unread: items.length, more: !st.done && st.next != null });
      },
    });
  }

  function setHomeMode(mode) {
    S.homeMode = mode;
    const pane = shellEntry?.el.querySelector('[data-pane="home"]');
    const r = shellEntry?.state.rendered.home;
    if (!pane || !r) return;
    setSeg($('.seg', pane), mode);
    pane.querySelectorAll('[data-mode]').forEach((m) => { m.hidden = m.dataset.mode !== mode; });
    const shown = pane.querySelector(`[data-mode="${mode}"]`);
    animate(shown, { opacity: [0, 1], x: [mode === 'following' ? 16 : -16, 0] }, { duration: 0.25 });
    if (mode === 'following' && !r.followingLoaded) {
      r.followingLoaded = true;
      followingFeed(pane, r);
    }
  }

  function switchTab(id, instant = false) {
    if (!shellEntry) return;
    const el = shellEntry.el;
    const prev = S.tab;
    S.tab = id;
    el.querySelectorAll('.pane').forEach((p) => { p.hidden = p.dataset.pane !== id; });
    const pane = el.querySelector(`[data-pane="${id}"]`);
    const rendered = shellEntry.state.rendered;
    if (!rendered[id]) {
      pane.innerHTML = Tabs[id].html();
      rendered[id] = {};
      if (id === 'home' && S.homeMode === 'following') rendered[id].followingLoaded = true;
      Tabs[id].mount(pane, rendered[id]);
      if (id === 'home' && S.homeMode === 'following') {
        pane.querySelectorAll('[data-mode]').forEach((m) => { m.hidden = m.dataset.mode !== 'following'; });
      }
    }
    el.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('on', b.dataset.arg === id));
    if (id === 'alerts') el.querySelector('.nav-btn[data-arg="alerts"] .badge')?.remove();
    if (!instant && prev !== id) {
      animate(pane, { opacity: [0, 1] }, { duration: 0.22 });
      animate(pane, { y: [10, 0] }, spring.snappy);
      const ms = el.querySelector(`.nav-btn[data-arg="${id}"] .ms`);
      if (ms) animate(ms, { scale: [0.7, 1] }, spring.bouncy);
    }
  }

  /* ---------- points (rewards store, cart, orders, daily tasks, referrals) ----------
     Same screens, wording and API calls as the website's /points pages and the
     Flutter app's lib/features/points. */
  const pts = (n) => (n == null || !Number.isFinite(Number(n)) ? '—' : Math.round(Number(n)).toLocaleString('en-IN'));
  const cap = (s) => { const t = String(s || '').replace(/_/g, ' ').trim().toLowerCase(); return t ? t[0].toUpperCase() + t.slice(1) : t; };
  const coin = (s = 22) => `<span class="pt-coin" style="--c:${s}px" aria-hidden="true"><b>P</b></span>`;
  const ptAmt = (n, s = 22) => `<span class="pt-amt">${coin(s)}<b>${pts(n)} Points</b></span>`;
  const ptDate = (d, time = true) => {
    if (!d) return '—';
    const day = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    return time ? `${day}, ${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase()}` : day;
  };
  const ptImg = (url, cls = '') => (safeUrl(url) ? `<img class="pt-img ${cls}" src="${esc(safeUrl(url))}" alt="" loading="lazy">` : `<span class="pt-img ph ${cls}">${ic('redeem')}</span>`);
  const ptLine = (text, kind = 'muted', retry) => `<div class="pt-line ${kind}">${esc(text)}${retry ? ` <button class="pt-retry" data-act="${retry}">Retry</button>` : ''}</div>`;
  const ptBack = (title, sub) => `<div class="appbar back"><button class="icon-btn" data-act="back" aria-label="Back">${ic('arrow_back')}</button><div class="pt-head"><h2>${esc(title)}</h2>${sub ? `<span data-ref="sub">${esc(sub)}</span>` : ''}</div></div>`;
  const storeOrder = (list) => list.filter((p) => p.active).sort((a, b) => a.pointsRequired - b.pointsRequired || Number(a.id) - Number(b.id));
  const productTile = (p) => `<button class="pt-tile" data-act="openProduct" data-id="${esc(p.id)}">
      <span class="pt-tile-img">${ptImg(p.images[0])}${p.stock <= 0 ? '<span class="pt-oos">Out of stock</span>' : ''}</span>
      <b class="pt-name">${esc(p.name)}</b>${ptAmt(p.pointsRequired, 18)}</button>`;
  const STATUS_UI = {
    PLACED: ['Placed', 'inventory_2', 'slate'], CONFIRMED: ['Confirmed', 'inventory_2', 'blue'], PROCESSING: ['Processing', 'schedule', 'amber'],
    SHIPPED: ['Shipped', 'local_shipping', 'sky'], DELIVERED: ['Delivered', 'check', 'green'], CANCELLED: ['Cancelled', 'close', 'red'],
  };
  const badge = (o) => { const [label, icon, tone] = STATUS_UI[o.status] || [o.rawStatus ? String(o.rawStatus).trim() : 'Unknown', 'inventory_2', 'slate']; return `<span class="pt-badge ${tone}">${ic(icon)}${esc(label)}</span>`; };
  const STEPS = ['PLACED', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED'];
  function stepper(status) {
    if (status === 'CANCELLED') return '<div class="pt-cancelled">This order was cancelled.</div>';
    const a = Math.max(0, STEPS.indexOf(status));
    const curDone = ['PLACED', 'CONFIRMED', 'DELIVERED'].includes(status);
    return `<div class="pt-steps">${STEPS.map((s, r) => {
      const done = r < a || (r === a && curDone), active = r === a && !curDone;
      return `${r ? `<i class="pt-conn ${r - 1 < a ? 'on' : ''}"></i>` : ''}<span class="pt-step ${done ? 'done' : active ? 'active' : ''}"><span>${done ? ic('check') : r + 1}</span><em>${STATUS_UI[s][0]}</em></span>`;
    }).join('')}</div>`;
  }
  const orderView = (o, p) => ({
    name: o.productName || p?.name || `Product #${o.productId || ''}`,
    image: o.productImage || p?.images?.[0] || null,
    points: o.pointsUsed ?? (p ? p.pointsRequired * o.quantity : null),
  });
  const deliveryCard = (o) => `<div class="pt-card"><h4>${ic('location_on')} Delivery Address</h4><b>${esc(o.fullName || '—')}</b><p class="muted">${esc(o.deliveryAddress || '—')}</p>${o.nearbyLandmark ? `<p class="muted">Near ${esc(o.nearbyLandmark)}</p>` : ''}${o.phoneNumber ? `<p class="muted pt-ph">${ic('call')} ${esc(o.phoneNumber)}</p>` : ''}</div>`;
  const detailsCard = (o, v) => `<div class="pt-card"><h4>Order Details</h4><dl class="pt-dl">
      <dt>Order ID</dt><dd>#${esc(o.id)}</dd><dt>Order Date</dt><dd>${esc(ptDate(o.createdAt))}</dd>
      <dt>Points Used</dt><dd>${v.points == null ? '—' : `${pts(v.points)} Points`}</dd><dt>Order Status</dt><dd>${badge(o)}</dd><dt>Payment Method</dt><dd>PostFridge Points</dd></dl></div>`;
  const itemBox = (o, v) => `<div class="pt-card"><h4>Order Items</h4><div class="pt-item">${ptImg(v.image, 'sm')}<span class="pt-grow"><b>${esc(v.name)}</b><span class="pt-navy">${v.points == null ? '—' : `${pts(v.points)} Points`}</span></span><span class="muted">Qty: ${o.quantity}</span></div></div>`;
  async function productIndex() {
    try { return Object.fromEntries((await api.pointsProducts()).map((p) => [p.id, p])); } catch { return {}; }
  }

  const TASK_UI = {
    READ_POST: (n) => [`Read ${n} posts`, 'Read and explore more content', 'menu_book', 'home', 'Continue'],
    CREATE_POST: (n) => [n === 1 ? 'Create a post' : `Create ${n} posts`, 'Share your insights, news or analysis', 'edit', 'write', 'Create'],
    LIKE_POST: (n) => [`Like ${n} posts`, 'Support great content', 'favorite', 'home', 'Continue'],
    FOLLOW_USER: (n) => [`Follow ${n} writers`, 'Discover and follow new creators', 'person_add', 'explore', 'Continue'],
    DAILY_CHECKIN: () => ['Daily check-in', 'Open PostFridge today', 'event_available', 'home', 'Continue'],
  };
  function taskRow(t) {
    const [title, desc, icon, go, label] = (TASK_UI[t.type] || (() => [t.name, '', 'calendar_month', 'home', 'Continue']))(t.target);
    const done = t.progress >= t.target;
    const pct = t.target > 0 ? Math.round(Math.min(1, t.progress / t.target) * 100) : 100;
    return `<div class="pt-task"><div class="pt-task-top"><span class="pt-ticon">${ic(icon)}</span><span class="pt-grow"><b>${esc(title)}</b>${desc ? `<span class="muted">${esc(desc)}</span>` : ''}</span><span class="pt-pill">+${pts(t.points)} pts</span></div>
      <div class="pt-task-bot"><span class="pt-grow"><span class="pt-frac">${Math.min(t.progress, t.target)}/${t.target}</span><span class="pt-bar"><i class="${done ? 'ok' : ''}" style="width:${pct}%"></i></span></span>
      ${done ? `<span class="pt-done">${ic('check')}Completed</span>` : `<button class="pt-go" data-act="taskGo" data-arg="${go}">${label}</button>`}</div></div>`;
  }

  function policyHtml() {
    const S10 = [
      ['1. Daily Points Conversion', ['Points earned during the current day will be converted into your redeemable points balance the following day at 12:15 AM (IST).', 'Points earned through eligible activities will be credited after the system completes its daily verification. Points pending verification may not be immediately available for redemption.']],
      ['2. Genuine Content Matters', ['Every post must contain meaningful, relevant, and original content.', 'Random text, meaningless sentences, repeated content, spam, or posts created only to collect points will not qualify.', 'PostFridge may review content to verify its quality and authenticity before awarding points.', 'Content copied from other websites or creators without proper originality or attribution may be rejected.']],
      ['3. Fair Follow & Like Rewards', ['Points for following creators and liking posts are awarded only once for each eligible action.', 'If you like a post and then unlike it on the same day, you will not receive points for that action.', 'Similarly, unfollowing a creator after following them will make that activity ineligible for rewards.', 'Repeatedly performing the same action will not generate additional points.']],
      ['4. Accurate Delivery Information', ['Please provide your correct name, phone number, and complete delivery address when placing an order.', 'If incorrect, misleading, or unverifiable information is found during delivery verification, your order may be cancelled.', '**Points used for an order cancelled due to incorrect or misleading user-provided details will not be reimbursed.', 'Please double-check your information before placing an order.']],
      ['5. Use Knowledge Responsibly', ['You are welcome to research topics using information available on the internet.', "However, do not simply copy and paste someone else's work. Create your own explanations, add useful insights, and give proper credit to original sources wherever applicable.", 'We encourage learning, research, and responsible content creation.']],
      ['6. Strictly No Adult or Inappropriate Content', ['18+ content, sexually explicit material, and other prohibited content are not allowed on PostFridge.', 'Publishing such content can result in content removal, suspension, or permanent account termination.', 'Repeated violations or serious misconduct may lead to a permanent ban.']],
      ['7. No Spam or Reward Manipulation', ['Creating multiple accounts, fake engagement, artificial likes, follow/unfollow manipulation, or any attempt to exploit the reward system is strictly prohibited.', 'Automated or fraudulent activity designed to collect points may result in reward cancellation and account restrictions.']],
      ['8. One Account, One Genuine Identity', ['Maintain accurate account information. Do not impersonate another person or use misleading information to obtain rewards.', 'PostFridge reserves the right to verify suspicious activity before approving rewards or orders.']],
      ['9. Points Are Non-Transferable', ['Points belong to the account that earned them. They cannot be transferred, sold, exchanged for cash, or shared with other users unless PostFridge officially introduces such a feature.']],
      ['10. Our Right to Verify', ['PostFridge may review posts, engagement activities, and reward transactions to maintain a fair platform.', 'Points earned through invalid, fraudulent, or policy-violating activities may be withheld or revoked.', 'PostFridge reserves the right to update reward rules and eligibility criteria when necessary. Material changes will be communicated to users.']],
    ];
    return `<div class="ms-grab"><i></i></div><div class="sheet-scroll pt-policy">
      <h3 class="pt-pol-brand">POSTFRIDGE</h3><b class="pt-pol-sub">POINTS &amp; REWARDS POLICY</b><p class="muted">How to earn points, maintain eligibility, and redeem rewards</p>
      ${S10.map(([t, items]) => `<h4>${esc(t)}</h4><ul>${items.map((x) => (x.startsWith('**') ? `<li><b>${esc(x.slice(2))}</b></li>` : `<li>${esc(x)}</li>`)).join('')}</ul>`).join('')}
      <h4>OUR MESSAGE TO YOU</h4><p>PostFridge is built to encourage genuine knowledge sharing, creativity, and community engagement. Earn points by contributing something meaningful, support other creators, explore interesting content, and enjoy the rewards you earn.</p>
      <p class="pt-c"><b>Create genuinely. Engage honestly. Earn fairly.</b></p><p class="pt-c">Thank you for being a part of PostFridge!</p>
      <p class="pt-c muted">Need help? Contact <a href="mailto:support@postfridge.com">support@postfridge.com</a></p></div>`;
  }

  function openReferred() {
    const box = openOverlay('modal-sheet', `<div class="ms-grab"><i></i></div><h3 class="ms-title">Referred users</h3><div class="sheet-scroll" data-ref="list">${ptLine('Loading referred users…')}</div>`);
    const list = $('[data-ref="list"]', box);
    const load = async () => {
      list.innerHTML = ptLine('Loading referred users…');
      try {
        const users = await api.referredUsers();
        list.innerHTML = users.length ? users.map((u) => `<div class="person">${avatar(null, u, 40)}<span class="who"><b>${esc(u)}</b></span></div>`).join('') : ptLine('No referred users yet.');
      } catch (e) {
        list.innerHTML = `${ptLine(e.message, 'bad')}<div class="pt-c"><button class="btn ghost sm" data-act="again">Try again</button></div>`;
      }
    };
    ctrls.set(box, { again: load });
    load();
  }

  // "Delivery details": one order per item; from the cart the ordered item is
  // removed afterwards. Only the X closes it, like the website.
  function openRedeem(items, { fromCart = false, balance = null, onDone } = {}) {
    const total = items.reduce((s, i) => s + i.pointsRequired * i.quantity, 0);
    const short = balance != null && total > balance;
    const box = openOverlay('modal-sheet', `<div class="ms-grab"><i></i></div>
      <div class="pt-sheet-head"><h3 class="ms-title">Delivery details</h3><button class="icon-btn" data-act="closeRedeem" aria-label="Close">${ic('close')}</button></div>
      <form class="sheet-scroll pt-form" data-submit="redeem" novalidate>
        <span class="input"><input data-ref="fullName" placeholder="Full name" autocomplete="name"></span>
        <span class="input"><input data-ref="phoneNumber" placeholder="Phone number" inputmode="tel" autocomplete="tel"></span>
        <span class="input pt-ta"><textarea data-ref="deliveryAddress" rows="3" placeholder="Delivery address" autocomplete="street-address"></textarea></span>
        <span class="input"><input data-ref="nearbyLandmark" placeholder="Nearby landmark"></span>
        <div class="pt-sum">${items.map((i) => `<div><span>${esc(i.name)} × ${i.quantity}</span><span>${pts(i.pointsRequired * i.quantity)}</span></div>`).join('')}
          <hr><div><b>Total points</b><b class="pt-navy">${pts(total)}</b></div>
          ${balance != null ? `<p class="${short ? 'bad' : 'muted'}">Your balance: ${pts(balance)} points</p>` : ''}</div>
        <div class="err" data-ref="err" hidden></div>
        <button class="btn pt-btn" type="submit" ${short ? 'disabled' : ''}>${ic('redeem')} Redeem with ${pts(total)} Points</button>
      </form>`);
    // The scrim must not close it.
    box.previousElementSibling.removeAttribute('data-act');
    const ordered = new Map();
    let busyNow = false;
    ctrls.set(box, {
      closeRedeem() { if (!busyNow) closeOverlay(); },
      async redeem() {
        const v = (k) => $(`[data-ref="${k}"]`, box).value.trim();
        const to = { fullName: v('fullName'), phoneNumber: v('phoneNumber'), deliveryAddress: v('deliveryAddress'), nearbyLandmark: v('nearbyLandmark') };
        const err = $('[data-ref="err"]', box);
        const fail = (m) => { err.innerHTML = `${ic('error')}<span>${esc(m)}</span>`; err.hidden = false; };
        if (!to.fullName || !to.deliveryAddress || !to.nearbyLandmark) return fail('Please fill in all the fields.');
        if (!/^\+?[0-9\s-]{10,15}$/.test(to.phoneNumber)) return fail('Please enter a valid phone number.');
        if (short) return fail("You don't have enough points for this order.");
        err.hidden = true;
        const btn = $('button[type="submit"]', box);
        busyNow = true;
        busy(btn, true, 'Placing order…');
        const failures = [];
        for (const it of items) {
          if (ordered.has(it.productId)) continue;
          try { ordered.set(it.productId, await api.placeOrder(it.productId, it.quantity, to)); } catch (e) { failures.push(`${it.name}: ${e.message}`); }
        }
        if (fromCart) for (const pid of ordered.keys()) { try { await api.removeFromCart(pid); } catch { /* order is placed; a stale row is harmless */ } }
        busyNow = false;
        busy(btn, false);
        if (failures.length) return fail(failures.join(' • '));
        await closeOverlay();
        const ids = [...ordered.values()].filter(Boolean);
        onDone?.();
        if (items.length === 1 && ids.length === 1) push('porder', { id: ids[0] });
        else push('porders');
      },
    });
  }

  Object.assign(Screens, {
    points: {
      html: () => `${ptBack('Points')}<div class="scroll"><div class="pad pt">
        <section class="pt-hero"><div><h1>PostFridge Points</h1><p>Complete tasks, stay consistent, refer friends and earn points to grow on PostFridge.</p>
          <button class="pt-btn sm" data-act="policy">How It Works ${ic('chevron_right')}</button></div>${coin(64)}</section>
        <div class="pt-stats">
          <div class="pt-card pt-stat"><span class="pt-circ">${coin(28)}</span><span><span class="muted">Your Points</span><b data-ref="bal">—</b><span data-ref="balErr"></span></span></div>
          <div class="pt-card pt-stat"><span class="pt-circ fire">${ic('local_fire_department')}</span><span><span class="muted">Daily Streak</span><span class="pt-pill" data-ref="streak">Loading...</span><span data-ref="streakErr"></span></span></div>
          <button class="pt-card pt-stat" data-act="referred" data-ref="refBtn" aria-label="View referred users"><span class="pt-circ">${ic('person_add')}</span><span><span class="muted">Total Referrals</span><b data-ref="refs">—</b></span>${ic('chevron_right', 'muted')}</button>
        </div>
        <section><div class="pt-title">${ic('redeem')}<h3>Featured Products</h3></div><p class="muted pt-subt">Redeem your points for exclusive merchandise.</p>
          <div class="pt-links"><button data-act="go" data-arg="porders">My Orders</button><button data-act="go" data-arg="pcart" data-ref="cartLink">Cart (0)</button><button data-act="go" data-arg="pproducts">View All Products</button></div>
          <div data-ref="featured">${ptLine('Loading products…')}</div></section>
        <section class="pt-card"><div class="pt-title">${ic('calendar_month')}<h3>Daily Tasks</h3></div><p class="muted pt-subt">Complete these tasks today and earn points.</p>
          <p class="pt-reset">${ic('schedule')} Resets in <b data-ref="left">--:--:--</b></p><div data-ref="tasks">${ptLine('Loading tasks…')}</div></section>
        <section class="pt-card" data-ref="refer"></section>
      </div></div>`,
      mount(el, params, entry) {
        const r = (k) => $(`[data-ref="${k}"]`, el);
        let balance = null, target = null, referral = null, refErr = null, generating = false;
        const loadBalance = async () => {
          r('balErr').innerHTML = '';
          try { balance = await api.pointsBalance(); r('bal').textContent = pts(balance); } catch (e) { r('bal').textContent = '—'; r('balErr').innerHTML = ptLine(e.message, 'bad sm', 'retryBal'); }
        };
        const loadStreak = async () => {
          r('streakErr').innerHTML = ''; r('streak').textContent = 'Loading...';
          try { const n = await api.streak(); r('streak').textContent = `${n} ${n === 1 ? 'day' : 'days'}`; } catch (e) { r('streak').textContent = 'Unavailable'; r('streakErr').innerHTML = ptLine(e.message, 'bad sm', 'retryStreak'); }
        };
        const loadFeatured = async () => {
          r('featured').innerHTML = ptLine('Loading products…');
          try {
            const list = storeOrder(await api.pointsProducts()).slice(0, 8);
            r('featured').innerHTML = list.length ? `<div class="pt-row">${list.map(productTile).join('')}</div>` : ptLine('No products available yet.');
          } catch (e) { r('featured').innerHTML = ptLine(e.message, 'bad', 'retryFeatured'); }
        };
        const loadCart = async () => { try { r('cartLink').textContent = `Cart (${(await api.cart()).length})`; } catch { /* keep (0) */ } };
        const loadTasks = async () => {
          r('tasks').innerHTML = ptLine('Loading tasks…');
          try {
            const tasks = await api.dailyTasks();
            const reset = tasks[0]?.resetAt;
            const mid = new Date(); mid.setHours(24, 0, 0, 0);
            target = reset && reset > new Date() ? reset : mid;
            r('tasks').innerHTML = tasks.length ? tasks.map(taskRow).join('') : ptLine('No tasks available today.');
          } catch (e) { r('tasks').innerHTML = ptLine(e.message, 'bad', 'retryTasks'); }
        };
        const renderRefer = () => {
          const code = referral?.referralCode;
          r('refer').innerHTML = `<div class="pt-title">${ic('person_add')}<h3>Refer &amp; Earn</h3><span class="pt-rew"><span class="pt-pill">+20 pts</span><small class="muted">per valid referral</small></span></div>
            <p class="muted">Invite friends to join PostFridge and both of you earn rewards!</p>
            ${referral?.referralRedeemed && referral.redeemedReferralCode ? `<p class="muted">You signed up using referral code <b>${esc(referral.redeemedReferralCode)}</b>.</p>` : ''}
            ${refErr && !referral ? ptLine("Couldn't load referral details.", 'bad', 'retryRefer')
              : code ? `<div class="pt-code"><b>${esc(code)}</b><button data-act="copyCode" data-ref="copy">${ic('content_copy')}Copy</button></div><div data-ref="copyErr"></div>
                <button class="btn pt-btn" data-act="invite">${ic('share')} Invite Friends</button>`
              : `${refErr ? ptLine(refErr, 'bad') : ''}<button class="btn pt-btn" data-act="generate" ${generating || !referral ? 'disabled' : ''}>${generating ? 'Generating...' : !referral ? 'Loading...' : 'Generate referral code'}</button>`}`;
        };
        const loadReferral = async () => {
          refErr = null; renderRefer();
          try { referral = await api.referral(); r('refs').textContent = String(referral.totalReferrals || 0); r('refBtn').setAttribute('aria-label', `View ${referral.totalReferrals || 0} referred users`); } catch (e) { refErr = e.message; }
          renderRefer();
        };
        const tick = () => {
          if (!el.isConnected) { clearInterval(timer); return; }
          if (!target) return;
          let d = target - new Date();
          if (d <= 0) { target = null; d = 0; loadTasks(); }
          const two = (n) => String(n).padStart(2, '0');
          r('left').textContent = `${two(Math.floor(d / 3600000))}:${two(Math.floor(d / 60000) % 60)}:${two(Math.floor(d / 1000) % 60)}`;
        };
        const timer = setInterval(tick, 1000);
        entry.state.timer = timer;
        ctrls.set(el, {
          policy: () => openOverlay('modal-sheet', policyHtml()),
          referred: () => openReferred(),
          go: (b) => push(b.dataset.arg),
          retryBal: loadBalance, retryStreak: loadStreak, retryFeatured: loadFeatured, retryTasks: loadTasks, retryRefer: loadReferral,
          taskGo(b) {
            const to = b.dataset.arg;
            if (to === 'write') { push('compose'); return; }
            popAll(); switchTab(to);
          },
          async generate(b) {
            generating = true; refErr = null; renderRefer();
            try { await api.generateReferral(); referral = await api.referral(); } catch (e) { refErr = e.message; }
            generating = false; renderRefer();
          },
          async copyCode() {
            const btn = r('copy');
            try {
              await navigator.clipboard.writeText(referral.referralCode);
              btn.innerHTML = `${ic('check')}Copied`; btn.classList.add('ok');
              setTimeout(() => { if (btn.isConnected) { btn.innerHTML = `${ic('content_copy')}Copy`; btn.classList.remove('ok'); } }, 1800);
            } catch { r('copyErr').innerHTML = ptLine("Couldn't copy the referral code. Please copy it manually.", 'bad sm'); }
          },
          async invite() {
            const code = referral.referralCode;
            const url = `https://postfridge.com/ref/${encodeURIComponent(code)}`;
            if (navigator.share) {
              try { await navigator.share({ title: 'Join me on PostFridge', text: 'Join PostFridge and we both earn rewards!', url }); } catch { /* cancelled */ }
              return;
            }
            try { await navigator.clipboard.writeText(code); toast('Referral code copied'); } catch { toast("Couldn't copy the referral code. Please copy it manually.", 'error'); }
          },
        });
        entry.state.reload = () => { loadBalance(); loadCart(); loadFeatured(); };
        loadBalance(); loadStreak(); loadReferral(); loadFeatured(); loadCart(); loadTasks();
      },
      unmount(el, entry) { clearInterval(entry.state.timer); },
    },

    pproducts: {
      html: () => `${ptBack('All Products')}<div class="scroll"><div class="pad pt"><div data-ref="chips"></div><div data-ref="grid">${ptLine('Loading products…')}</div></div></div>`,
      mount(el) {
        let all = [], cat = 'ALL';
        const draw = () => {
          const cats = [...new Set(all.map((p) => p.category).filter(Boolean))];
          $('[data-ref="chips"]', el).innerHTML = cats.length >= 2 ? `<div class="chips">${['ALL', ...cats].map((c) => `<button class="chip sm pt-chip ${c === cat ? 'on' : ''}" data-act="cat" data-arg="${esc(c)}">${c === 'ALL' ? 'All' : esc(cap(c))}</button>`).join('')}</div>` : '';
          const shown = cat === 'ALL' ? all : all.filter((p) => p.category === cat);
          $('[data-ref="grid"]', el).innerHTML = shown.length ? `<div class="pt-grid">${shown.map(productTile).join('')}</div>` : ptLine('No products found.');
        };
        const load = async () => {
          $('[data-ref="grid"]', el).innerHTML = ptLine('Loading products…');
          try { all = storeOrder(await api.pointsProducts()); draw(); } catch (e) { $('[data-ref="grid"]', el).innerHTML = ptLine(e.message, 'bad', 'retry'); }
        };
        ctrls.set(el, { cat: (b) => { cat = b.dataset.arg; draw(); }, retry: load });
        load();
      },
    },

    pproduct: {
      html: () => `${ptBack('')}<div class="scroll"><div class="pad pt" data-ref="body">${ptLine('Loading product…')}</div></div>`,
      mount(el, { id }) {
        const body = $('[data-ref="body"]', el);
        let p = null, qty = 1, img = 0, balance = null;
        const draw = () => {
          const ok = p.active && p.stock > 0;
          const q = ok ? Math.min(Math.max(qty, 1), p.stock) : 0;
          const total = p.pointsRequired * (ok ? q : 1);
          const short = balance != null && total > balance;
          const imgs = p.images, i = imgs.length ? img % imgs.length : 0;
          body.innerHTML = `<p class="pt-crumb">Points › Products › ${esc(p.name)}</p>
            <div class="pt-card pt-gallery"><span class="pt-main">${ptImg(imgs[i])}${imgs.length > 1 ? `<button class="pt-arrow l" data-act="img" data-arg="-1" aria-label="Previous image">${ic('chevron_left')}</button><button class="pt-arrow r" data-act="img" data-arg="1" aria-label="Next image">${ic('chevron_right')}</button>` : ''}</span>
              ${imgs.length > 1 ? `<div class="pt-thumbs">${imgs.map((u, j) => `<button class="${j === i ? 'on' : ''}" data-act="thumb" data-arg="${j}">${ptImg(u, 'sm')}</button>`).join('')}</div>` : ''}</div>
            <h1 class="pt-h1">${esc(p.name)}</h1>
            <div class="pt-pills">${ok ? `<span class="pt-pill green">${ic('check')}In Stock (${p.stock})</span>` : '<span class="pt-pill red">Out of Stock</span>'}${p.category ? `<span class="pt-pill">${ic('redeem')}${esc(cap(p.category))}</span>` : ''}</div>
            <div class="pt-price">${ptAmt(p.pointsRequired, 28)}</div>
            <h4>Description</h4><p class="muted pt-desc">${esc(p.description)}</p>${p.company ? `<p class="muted">Brand: <b class="pt-ink">${esc(cap(p.company))}</b></p>` : ''}
            <div class="pt-qrow"><h4>Quantity</h4><span class="pt-qty"><button data-act="qty" data-arg="-1" aria-label="Decrease" ${!ok || q <= 1 ? 'disabled' : ''}>${ic('remove')}</button><b>${q}</b><button data-act="qty" data-arg="1" aria-label="Increase" ${!ok || q >= p.stock ? 'disabled' : ''}>${ic('add')}</button></span></div>
            ${short ? ptLine(`You need ${pts(total - balance)} more points for this.`, 'bad sm left') : ''}
            <button class="btn pt-btn" data-act="redeemNow" ${!ok || short ? 'disabled' : ''}>${ic('redeem')} Redeem with ${pts(total)} Points</button>
            <button class="btn ghost pt-btn-o" data-act="addCart">${ic('shopping_cart')} Add to Cart</button><div data-ref="added"></div>`;
        };
        const load = async () => {
          body.innerHTML = ptLine('Loading product…');
          try {
            [p, balance] = await Promise.all([api.pointsProduct(id), api.pointsBalance().catch(() => null)]);
            draw();
          } catch (e) { body.innerHTML = ptLine(e.status === 404 ? 'Product not found.' : e.message, 'bad', 'retry'); }
        };
        ctrls.set(el, {
          retry: load,
          img: (b) => { img = (img + Number(b.dataset.arg) + p.images.length) % p.images.length; draw(); },
          thumb: (b) => { img = Number(b.dataset.arg); draw(); },
          qty: (b) => { qty = Math.min(Math.max(qty + Number(b.dataset.arg), 1), p.stock); draw(); },
          redeemNow() {
            const q = Math.min(Math.max(qty, 1), p.stock);
            openRedeem([{ productId: p.id, name: p.name, quantity: q, pointsRequired: p.pointsRequired }], { balance });
          },
          async addCart(btn) {
            if (!(p.active && p.stock > 0)) { toast('This product is out of stock.', 'error'); return; }
            busy(btn, true);
            try {
              await api.addToCart(p.id);
              const q = Math.min(Math.max(qty, 1), p.stock);
              if (q > 1) await api.setCartQty(p.id, q);
              $('[data-ref="added"]', el).innerHTML = '<p class="pt-added">Added to cart. <button data-act="toCart">View cart</button></p>';
            } catch (e) { toast(e.message, 'error'); }
            busy(btn, false);
          },
          toCart: () => push('pcart'),
        });
        load();
      },
    },

    pcart: {
      html: () => `${ptBack('Your Cart', ' ')}<div class="scroll"><div class="pad pt" data-ref="body">${ptLine('Loading your cart…')}</div></div>`,
      mount(el) {
        const body = $('[data-ref="body"]', el), sub = $('[data-ref="sub"]', el);
        let items = [], index = {}, balance = null, sel = null;
        const rowBusy = new Set();
        const draw = () => {
          sub.textContent = `${items.length} ${items.length === 1 ? 'item' : 'items'} in your cart`;
          if (!items.length) { body.innerHTML = `<div class="pt-card pt-empty">${ic('shopping_cart')}<p>Your cart is empty.</p><button class="pt-link" data-act="browse">Browse products</button></div>`; return; }
          const s = items.find((i) => i.productId === sel) || items[0];
          sel = s.productId;
          const total = s.pointsRequired * s.quantity;
          const oos = s.stock <= 0, short = balance != null && total > balance;
          body.innerHTML = `<div class="pt-card"><p class="muted sm">You can redeem one product at a time. Select the product you want to redeem.</p>
            ${items.map((i) => {
              const b = rowBusy.has(i.productId), out = i.stock <= 0;
              return `<div class="pt-crow"><input type="radio" name="cart-item" data-act="pick" data-arg="${esc(i.productId)}" ${i.productId === sel ? 'checked' : ''} aria-label="Select ${esc(i.name)}">
                <button class="pt-cimg" data-act="openProduct" data-id="${esc(i.productId)}">${ptImg(index[i.productId]?.images?.[0] || i.image)}</button>
                <span class="pt-grow"><b>${esc(i.name)}</b><span class="${out ? 'bad' : 'muted'} sm">${out ? 'Out of stock' : `${i.stock} in stock`}</span><span class="pt-navy">${pts(i.pointsRequired * i.quantity)} Points</span>
                <span class="pt-crow-act"><span class="pt-qty"><button data-act="qty" data-arg="${esc(i.productId)}" data-d="-1" aria-label="Decrease" ${b || out || i.quantity <= 1 ? 'disabled' : ''}>${ic('remove')}</button><b>${i.quantity}</b><button data-act="qty" data-arg="${esc(i.productId)}" data-d="1" aria-label="Increase" ${b || out || i.quantity >= i.stock ? 'disabled' : ''}>${ic('add')}</button></span>
                <button class="icon-btn pt-del" data-act="remove" data-arg="${esc(i.productId)}" aria-label="Remove item" ${b ? 'disabled' : ''}>${b ? '<span class="spin"></span>' : ic('delete')}</button></span></span></div>`;
            }).join('')}</div>
            <div class="pt-card"><h3 class="pt-h3">Order Summary</h3><div class="pt-kv"><span>${esc(s.name)} × ${s.quantity}</span><span>${pts(total)} Points</span></div>
              <div class="pt-kv hl"><b>Total Points Required</b><b class="pt-navy">${pts(total)} Points</b></div>
              <div class="pt-balbox">${coin(32)}<span><span class="muted sm">Your Points Balance</span><b>${pts(balance)} Points</b></span></div>
              ${oos ? ptLine('This product is out of stock.', 'bad sm left') : short ? ptLine('Not enough points for this product.', 'bad sm left') : ''}
              <button class="btn pt-btn" data-act="redeemSel" ${oos || short || rowBusy.size ? 'disabled' : ''}>${ic('redeem')} Redeem with ${pts(total)} Points</button></div>`;
        };
        const load = async (first) => {
          if (first) body.innerHTML = ptLine('Loading your cart…');
          try {
            const [c, idx, bal] = await Promise.all([api.cart(), productIndex(), api.pointsBalance().catch(() => null)]);
            items = c; index = idx; balance = bal; draw();
          } catch (e) { body.innerHTML = ptLine(e.message, 'bad', 'retry'); }
        };
        ctrls.set(el, {
          retry: () => load(true),
          browse: () => push('pproducts'),
          pick: (b) => { sel = b.dataset.arg; draw(); },
          async qty(b) {
            const it = items.find((i) => i.productId === b.dataset.arg);
            const next = Math.min(Math.max(it.quantity + Number(b.dataset.d), 1), Math.max(it.stock, 1));
            it.quantity = next; rowBusy.add(it.productId); draw();
            try { await api.setCartQty(it.productId, next); } catch (e) { toast(e.message, 'error'); }
            rowBusy.delete(it.productId); await load();
          },
          async remove(b) {
            rowBusy.add(b.dataset.arg); draw();
            try { await api.removeFromCart(b.dataset.arg); } catch (e) { toast(e.message, 'error'); }
            rowBusy.delete(b.dataset.arg); await load();
          },
          redeemSel() {
            const s = items.find((i) => i.productId === sel);
            openRedeem([{ productId: s.productId, name: s.name, quantity: s.quantity, pointsRequired: s.pointsRequired }], { fromCart: true, balance, onDone: () => load() });
          },
        });
        load(true);
      },
    },

    porders: {
      html: () => `${ptBack('My Orders', 'Track and view all your product orders')}<div class="scroll"><div class="pad pt">
        <div class="pt-tabs">${['All Orders', 'Processing', 'Shipped', 'Delivered', 'Cancelled'].map((t, i) => `<button class="${i ? '' : 'on'}" data-act="tabTo" data-arg="${i}">${t}</button>`).join('')}</div>
        <div data-ref="list">${ptLine('Loading orders…')}</div></div></div>`,
      mount(el) {
        let all = [], index = {}, tab = 0;
        const match = (o) => [true, ['PLACED', 'CONFIRMED', 'PROCESSING'].includes(o.status), o.status === 'SHIPPED', o.status === 'DELIVERED', o.status === 'CANCELLED'][tab];
        const draw = () => {
          const shown = all.filter(match);
          $('[data-ref="list"]', el).innerHTML = shown.length ? shown.map((o) => {
            const v = orderView(o, index[o.productId]);
            return `<button class="pt-card pt-orow" data-act="openOrder" data-arg="${esc(o.id)}">${ptImg(v.image, 'md')}<span class="pt-grow"><b>${esc(v.name)}</b><span class="muted sm">Order #${esc(o.id)} • ${esc(ptDate(o.createdAt, false))}</span><span class="pt-orow-b"><span class="pt-navy">${v.points == null ? '—' : `${pts(v.points)} Points`}</span>${badge(o)}</span></span>${ic('chevron_right', 'muted')}</button>`;
          }).join('') : ptLine('No orders here yet.');
        };
        const load = async () => {
          try { [all, index] = await Promise.all([api.orders(), productIndex()]); draw(); } catch (e) { $('[data-ref="list"]', el).innerHTML = ptLine(e.message, 'bad', 'retry'); }
        };
        ctrls.set(el, {
          retry: load,
          tabTo(b) { tab = Number(b.dataset.arg); el.querySelectorAll('.pt-tabs button').forEach((x, i) => x.classList.toggle('on', i === tab)); draw(); },
          openOrder: (b) => push('porder', { id: b.dataset.arg, onChange: load }),
        });
        load();
      },
    },

    porder: {
      html: ({ id }) => `${ptBack('Order Summary', `Order #${id}`)}<div class="scroll"><div class="pad pt" data-ref="body">${ptLine('Loading order…')}</div></div>`,
      mount(el, { id, onChange }) {
        const body = $('[data-ref="body"]', el);
        let o = null, v = null;
        const load = async () => {
          try {
            const [ord, index] = await Promise.all([api.order(id), productIndex()]);
            o = ord; v = orderView(o, index[o.productId]);
            const mail = `mailto:support@postfridge.com?subject=${encodeURIComponent(`Help with order #${o.id}`)}&body=${encodeURIComponent(`Hi PostFridge Support,\n\nI need help with my order #${o.id} (${v.name}).\n\n`)}`;
            body.innerHTML = `<div class="pt-card"><div class="pt-ohead"><span><h3 class="pt-h3">Order #${esc(o.id)}</h3><span class="muted sm">Placed on ${esc(ptDate(o.createdAt))}</span></span>${badge(o)}</div>${stepper(o.status)}</div>
              ${itemBox(o, v)}${deliveryCard(o)}${detailsCard(o, v)}
              <div class="pt-card pt-ded"><span class="muted">Points Deducted</span>${v.points == null ? '<b class="pt-big">—</b>' : ptAmt(v.points, 28)}</div>
              <div class="pt-card"><h4>${ic('headset_mic')} Need Help?</h4><p class="muted">For any queries related to this order, contact PostFridge Support.</p><a class="btn ghost pt-btn-o" href="${esc(mail)}">${ic('mail')} Contact Support</a></div>
              ${['PLACED', 'CONFIRMED'].includes(o.status) ? `<div class="pt-card"><button class="btn pt-cancel" data-act="cancel">${ic('close')} Cancel Order</button><p class="muted sm pt-c">You can cancel this order only before it is shipped.</p></div>` : ''}`;
          } catch (e) { body.innerHTML = ptLine(e.status === 404 ? 'Order not found.' : e.message, 'bad', 'retry'); }
        };
        ctrls.set(el, {
          retry: load,
          async cancel() {
            const box = openOverlay('dialog', `<span class="pt-xcirc">${ic('close')}</span><h3>Cancel this order?</h3><p>Order #${esc(o.id)} (${esc(v.name)}) will be cancelled. This can't be undone.</p>
              <div class="err" data-ref="err" hidden></div><div class="dialog-actions"><button class="btn ghost sm" data-act="keep">Keep Order</button><button class="btn danger sm" data-act="yes">Yes, Cancel</button></div>`);
            let inflight = false;
            const scrim = box.previousElementSibling;
            ctrls.set(box, {
              keep: () => { if (!inflight) closeOverlay(); },
              async yes(btn) {
                inflight = true; scrim.removeAttribute('data-act'); busy(btn, true);
                try {
                  await api.cancelOrder(o.id);
                  await closeOverlay();
                  onChange?.(); load();
                } catch (e) {
                  const err = $('[data-ref="err"]', box);
                  err.innerHTML = `${ic('error')}<span>${esc(e.message || 'Could not cancel the order.')}</span>`; err.hidden = false;
                  inflight = false; scrim.setAttribute('data-act', 'closeOverlay'); busy(btn, false);
                }
              },
            });
          },
        });
        load();
      },
    },
  });

  /* ---------- live notifications ---------- */
  const noteKey = (n) => `${n.type}:${n.postId || ''}:${+n.createdAt || ''}`;
  function liveAlerts(entry, list) {
    const pg = entry.state.rendered.alerts?.pager;
    const have = new Set((pg?.st.all || []).map(noteKey));
    const fresh = list.filter((n) => !have.has(noteKey(n)));
    if (!fresh.length) return;
    pg?.prepend(fresh);
    if (S.tab !== 'alerts' || document.visibilityState !== 'visible') {
      const btn = entry.el.querySelector('.nav-btn[data-arg="alerts"]');
      if (btn && !btn.querySelector('.badge')) btn.insertAdjacentHTML('beforeend', '<i class="badge" aria-label="New notifications"></i>');
    }
    const n = fresh[0];
    if (S.tab !== 'alerts') toast(n.author ? `${handle(n.author)} published a new post` : 'New notification', 'notifications');
  }

  /* ---------- profile (mine or someone else's) ---------- */
  function profileView(box, accountId, mine, titleEl) {
    box.innerHTML = `<div class="prof"><span class="av" style="--s:88px;border-color:var(--hair)"></span><div class="sk" style="width:70%;border:0;padding:0"><i class="h" style="margin:auto"></i><i class="s" style="margin:auto"></i></div></div>${skeleton(2)}`;
    const c = { following: false };
    ctrls.set(box, c);
    async function load() {
      try {
        const [p, stats, following] = await Promise.all([
          api.profile(accountId, 0),
          api.stats(accountId).catch(() => null),
          mine ? Promise.resolve(false) : api.isFollowing(accountId).catch(() => false),
        ]);
        if (!box.isConnected) return;
        c.following = following;
        c.stats = stats;
        if (titleEl) titleEl.textContent = handle(p.username);
        const joinedLong = p.joinedAt ? p.joinedAt.toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : null;
        const link = safeUrl(p.link);
        box.innerHTML = `
          <div class="prof">
            ${avatar(p.avatar, p.username, 96)}
            <h3>${esc(handle(p.username))}</h3>
            ${p.displayName ? `<span class="pname">${esc(p.displayName)}</span>` : ''}
            <div class="pcounts"><span><b data-ref="followers">${stats ? compact(stats.followers) : '–'}</b> <i data-ref="flabel">${stats?.followers === 1 ? 'Follower' : 'Followers'}</i></span><span><b>${stats ? compact(stats.following) : '–'}</b> Following</span></div>
            <div class="pactions">
              ${mine
                ? `<a class="btn ghost sm" href="https://frontend-xi-umber-45.vercel.app/profile/${encodeURIComponent(accountId)}" target="_blank" rel="noopener noreferrer">Edit profile</a>`
                : `<button class="btn ${following ? 'ghost' : 'primary'} sm" data-act="follow">${following ? `${ic('check')} Following` : `${ic('person_add')} Follow`}</button>`}
              <button class="btn ghost sm" data-act="shareProfile">${ic('share')} Share profile</button>
              ${mine ? `<button class="btn ghost sm pmore" data-act="signOut" aria-label="Sign out">${ic('more_horiz')}</button>` : ''}
            </div>
          </div>
          ${p.about || p.place || link || joinedLong ? `<div class="pcard">
            <h4>About</h4>
            ${p.about ? `<p class="about">${esc(p.about)}</p>` : ''}
            ${p.place ? `<span class="pmeta">${ic('location_on')}${esc(p.place)}</span>` : ''}
            ${link ? `<span class="pmeta">${ic('link')}<a class="link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(link.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a></span>` : ''}
            ${joinedLong ? `<span class="pmeta">${ic('calendar_today')}Joined ${esc(joinedLong)}</span>` : ''}
          </div>` : ''}
          <div class="pcard" data-ref="top" hidden><h4>Top Posts</h4><div class="toprail" data-ref="rail"></div></div>
          ${mine ? segHtml([['posts', 'My posts'], ['saved', 'Saved']], 'posts') : `<div class="head-row"><h3>Posts</h3></div>`}
          <div data-ref="list"></div>`;
        animate([...box.children], { opacity: [0, 1], y: [10, 0] }, { duration: 0.3, delay: stagger(0.05) });
        const list = $('[data-ref="list"]', box);
        api.topPosts(accountId).then((top) => {
          if (!box.isConnected || !top.length) return;
          $('[data-ref="rail"]', box).innerHTML = top.slice(0, 5).map((t, i) => `<div class="toppost" role="button" tabindex="0" data-act="openPost" data-id="${esc(t.id)}">
            <span class="rank r${i % 3}">${i + 1}</span>
            ${t.thumb && safeUrl(t.thumb) ? `<img src="${esc(safeUrl(t.thumb))}" alt="" loading="lazy">` : '<span class="tp-ph"></span>'}
            <span class="tp-title">${esc(t.headline || 'Untitled')}</span>
            <span class="tp-views">${ic('visibility')}${compact(t.views)}</span>
          </div>`).join('');
          const card = $('[data-ref="top"]', box);
          card.hidden = false;
          animate(card, { opacity: [0, 1], y: [8, 0] }, { duration: 0.3 });
        }).catch(() => {});
        const posts = () => pager(list, {
          load: (page) => api.profilePosts(accountId, page),
          initial: { items: p.posts, next: p.posts.length ? 1 : null },
          item: (x) => postCard(x, { style: 'article' }),
          empty: mine ? ['edit_note', 'No posts yet', 'Tap the pen to write your first one.'] : ['article', 'No posts yet', `${handle(p.username)} hasn't published anything yet.`],
        });
        posts();
        c.seg = (btn) => {
          setSeg($('.seg', box), btn.dataset.arg);
          if (btn.dataset.arg === 'saved') {
            pager(list, { load: (page) => api.saved(page), item: (x) => postCard(x, { style: 'article' }), empty: ['bookmark', 'Nothing saved yet', 'Save posts from their ⋯ menu to keep them here.'] });
          } else posts();
        };
      } catch (e) {
        box.innerHTML = errorHtml(e);
        box.querySelector('[data-retry]').addEventListener('click', load);
      }
    }
    c.shareProfile = async () => {
      const url = `https://frontend-xi-umber-45.vercel.app/profile/${encodeURIComponent(accountId)}`;
      try { await navigator.clipboard.writeText(url); toast('Profile link copied', 'link'); } catch { toast(url, 'link'); }
    };
    c.follow = async (btn) => {
      const on = !c.following;
      c.following = on;
      btn.className = `btn ${on ? 'ghost' : 'primary'} sm`;
      btn.innerHTML = on ? `${ic('check')} Following` : `${ic('person_add')} Follow`;
      animate(btn, { scale: [0.95, 1] }, spring.bouncy);
      const f = $('[data-ref="followers"]', box);
      if (c.stats && f) { c.stats.followers = Math.max(0, c.stats.followers + (on ? 1 : -1)); f.textContent = compact(c.stats.followers); const fl = $('[data-ref="flabel"]', box); if (fl) fl.textContent = c.stats.followers === 1 ? 'Follower' : 'Followers'; }
      try {
        await api.setFollowing(accountId, on);
      } catch (e) {
        c.following = !on;
        btn.className = `btn ${!on ? 'ghost' : 'primary'} sm`;
        btn.innerHTML = !on ? `${ic('check')} Following` : `${ic('person_add')} Follow`;
        if (c.stats && f) { c.stats.followers = Math.max(0, c.stats.followers + (on ? -1 : 1)); f.textContent = compact(c.stats.followers); const fl = $('[data-ref="flabel"]', box); if (fl) fl.textContent = c.stats.followers === 1 ? 'Follower' : 'Followers'; }
        toast(e.message, 'error');
      }
    };
    load();
  }

  /* ---------- comments sheet ---------- */
  function openComments(post, onCount) {
    const box = openOverlay('modal-sheet', `<div class="ms-grab"><i></i></div><h3 class="ms-title">Comments</h3>
      <div class="sheet-scroll"><div data-ref="list"></div></div>
      <form class="composer" data-submit="sendComment"><span class="input">${avatar(S.user?.avatar, S.user?.username, 28)}<input data-ref="msg" maxlength="1000" placeholder="Add a comment…" aria-label="Comment"></span><button class="send" type="submit" aria-label="Send" disabled>${ic('arrow_upward')}</button></form>`);
    const cmt = (m) => `<div class="cmt">${avatar(m.authorImage, m.author, 34)}<div class="bubble"><b>${esc(handle(m.author))}</b><span class="when">${esc(ago(m.createdAt))}</span><p>${esc(m.content)}</p></div></div>`;
    const list = $('[data-ref="list"]', box);
    pager(list, { load: (page) => api.comments(post.id, page), item: cmt, empty: ['forum', 'No comments yet', 'Start the conversation.'], skeletons: 2 });
    const input = $('[data-ref="msg"]', box), send = $('.send', box);
    input.addEventListener('input', () => { send.disabled = !input.value.trim(); });
    ctrls.set(box, {
      async sendComment() {
        const text = input.value.trim();
        if (!text) return;
        send.disabled = true;
        try {
          const made = await api.addComment(post.id, text);
          const m = made && made.content ? made : { content: text, author: S.user?.username, authorImage: S.user?.avatar, createdAt: new Date() };
          if (!m.author) Object.assign(m, { author: S.user?.username, authorImage: S.user?.avatar });
          if (!m.createdAt) m.createdAt = new Date();
          const items = list.querySelector('.items');
          list.querySelector('.pstatus').innerHTML = '';
          items.insertAdjacentHTML('afterbegin', cmt(m));
          enter(items.firstElementChild, { y: -10 });
          input.value = '';
          onCount(post.comments + 1);
        } catch (e) {
          toast(e.message, 'error');
          send.disabled = false;
        }
      },
    });
  }

  /* ---------- input: actions, forms, keys ---------- */
  function dispatch(act, el, e) {
    for (let n = el; n && n !== app.parentElement; n = n.parentElement) {
      const c = ctrls.get(n);
      if (c && typeof c[act] === 'function') return c[act](el, e);
    }
    return actions[act]?.(el, e);
  }
  const actions = {
    back: () => pop(),
    closeOverlay: () => closeOverlay(),
    tab: (b) => { popAll(); switchTab(b.dataset.arg); },
    compose: () => push('compose'),
    points: () => push('points'),
    openProduct: (b) => { if (b.dataset.id) push('pproduct', { id: b.dataset.id }); },
    postMenu: (b) => postMenu(b),
    openPost(b) {
      if (!b.dataset.id) return;
      if (b.dataset.feed) b.classList.add('read');
      push('post', { id: b.dataset.id, feedId: b.dataset.feed });
    },
    openUser(b) {
      const id = b.dataset.id;
      if (!id) return;
      closeOverlay();
      if (isMe(id)) { popAll(); switchTab('profile'); return; }
      push('user', { id });
    },
    async signOut() {
      const ok = await dialog({ title: 'Sign out?', body: 'You can sign back in any time with your email.', confirm: 'Sign out', danger: true });
      if (!ok) return;
      api.signOut();
      setUser(null);
      S.firstPost = null;
      setRoot('login');
    },
  };
  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || !app.contains(el)) return;
    if (el.tagName === 'A') return;
    e.preventDefault();
    dispatch(el.dataset.act, el, e);
  });
  app.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-submit]');
    if (!form) return;
    e.preventDefault();
    dispatch(form.dataset.submit, form, e);
  });
  app.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][data-act]')) {
      e.preventDefault();
      dispatch(e.target.dataset.act, e.target, e);
    }
  });
  app.addEventListener('pointerdown', () => { S.lastInteract = Date.now(); });
  // Broken images (expired signed links, deleted files): avatars fall back to
  // initials, images in a post body collapse, framed images leave their frame.
  app.addEventListener('error', (e) => {
    const img = e.target;
    if (img.tagName !== 'IMG') return;
    const av = img.closest('.av');
    if (av) av.textContent = av.dataset.i || '?';
    else if (img.closest('.p-body')) img.style.display = 'none';
    else img.style.visibility = 'hidden';
  }, true);
  MK.pressable(app);

  /* ---------- status bar clock ---------- */
  const sb = app.querySelector('.sb-time');
  const clock = () => { const d = new Date(); sb.textContent = `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`; };
  clock();
  setInterval(clock, 15000);

  function setDark(on) { app.classList.toggle('dark', on); }

  /* ---------- public API for the website ---------- */
  window.PFApp = {
    restart() { closeOverlay(); setRoot('splash'); },
    lastInteract: () => S.lastInteract,
    setDark,
    get user() { return S.user; },
    focusLogin() {
      if (S.user) { this.show('home'); toast(`You're signed in as ${handle(S.user.username)}`); return; }
      if (!['login', 'otp'].includes(top()?.name)) setRoot('login');
      setTimeout(() => $('#lgEmail', top().el)?.focus({ preventScroll: true }), 450);
    },
    show(step) {
      if (step === 'login') return this.focusLogin();
      if (!S.user) {
        if (!['login', 'otp', 'splash'].includes(top()?.name)) setRoot('login');
        toast('Sign in first to see this with your live data', 'lock');
        return;
      }
      closeOverlay();
      if (!shellEntry) enterShell();
      popAll();
      if (step === 'write') { push('compose'); return; }
      if (step === 'points') { push('points'); return; }
      if (step === 'home' || step === 'following' || step === 'post') {
        switchTab('home');
        setHomeMode(step === 'following' ? 'following' : 'foryou');
        if (step === 'post') {
          if (S.firstPost) push('post', { id: S.firstPost });
          else toast('The feed is still loading. Try again in a moment.', 'hourglass_top');
        }
        return;
      }
      switchTab(step);
    },
  };

  setRoot('splash');
})();
