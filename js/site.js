/* Landing page: phone fit, live API status, rotating topic, scroll-driven
   tour, callouts fed by real data, and the video upload explainer. */
(function () {
  const { animate, spring, stagger, reduced } = MK;
  const { api } = PF;
  const root = document.documentElement;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const mobile = () => window.innerWidth <= 980;

  /* ---------- theme ---------- */
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : systemDark.matches);
  function syncTheme() {
    $('#themeBtn .ms').textContent = isDark() ? 'light_mode' : 'dark_mode';
    $$('.logo-mark img').forEach((img) => { img.src = isDark() ? 'assets/logo-dark.png' : 'assets/logo.jpg'; });
    PFApp.setDark(isDark());
  }
  $('#themeBtn').addEventListener('click', () => {
    root.dataset.theme = isDark() ? 'light' : 'dark';
    syncTheme();
  });
  systemDark.addEventListener('change', () => { if (!root.dataset.theme) syncTheme(); });
  syncTheme();

  /* ---------- fit the phone to the viewport ---------- */
  function fit() {
    const s = mobile()
      ? Math.min(1, (window.innerWidth - 32) / 414)
      : Math.min(1, Math.max(0.6, (window.innerHeight - 76 - 150) / 868));
    root.style.setProperty('--ps', s.toFixed(3));
  }
  fit();
  window.addEventListener('resize', fit);

  /* ---------- hero entrance ---------- */
  const heroEls = $$('.hero-eyebrow, .ht-line, .ht-swap, .hero-lead, .hero-cta, .facts');
  animate(heroEls, { y: [26, 0] }, { ...spring.soft, delay: stagger(0.07) });
  animate(heroEls, { opacity: [0, 1] }, { duration: 0.5, delay: stagger(0.07) });
  animate($('#phoneWrap'), { opacity: [0, 1] }, { duration: 0.4, delay: 0.25 });
  animate($('#phoneWrap'), { y: [80, 0], scale: [0.94, 1] }, { ...spring.soft, delay: 0.25 });
  animate($$('.phone-controls, .phone-hint'), { opacity: [0, 1] }, { duration: 0.4, delay: 0.6 });
  // Safety net: the entrance must never leave anything invisible.
  setTimeout(() => {
    [...heroEls, $('#phoneWrap'), ...$$('.phone-controls, .phone-hint')].forEach((el) => {
      if (parseFloat(getComputedStyle(el).opacity) < 1) {
        el.style.opacity = '1';
        el.style.transform = 'none';
      }
    });
  }, 2200);

  /* ---------- live API status + rotating topic ---------- */
  let words = ['Stories', 'Poetry', 'Technology & AI', 'Science', 'Travel'];
  const dot = $('#liveDot'), status = $('#apiStatus');
  const slow = setTimeout(() => {
    dot.className = 'live-dot wait';
    status.textContent = 'Waking up the live server…';
  }, 1800);
  (async function connect(attempt = 0) {
    try {
      const topics = await api.postTypes();
      clearTimeout(slow);
      dot.className = 'live-dot on';
      status.textContent = 'Connected to the live PostFridge API';
      if (topics.length) {
        words = topics.map((t) => t.name);
        $('#factTopics').textContent = topics.length;
        animate($('#factTopics'), { scale: [1.3, 1] }, spring.bouncy);
      }
    } catch {
      // Opened as a file: the browser blocks every API call, so say how to open it.
      if (location.protocol === 'file:') {
        clearTimeout(slow);
        dot.className = 'live-dot';
        status.textContent = 'Run npm start and open http://localhost:3000';
        return;
      }
      // Hosted somewhere without the proxy (e.g. GitHub Pages): the backend's
      // CORS rules block this origin, so waiting won't help.
      if (!window.PF_BASE && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
        clearTimeout(slow);
        dot.className = 'live-dot';
        status.textContent = 'The API blocks this website. Run it locally with npm start';
        return;
      }
      // The free server can take about a minute to wake, so keep trying for ~90s.
      if (attempt < 14) {
        if (attempt >= 2) status.textContent = 'Waking up the live server, this can take a minute…';
        return setTimeout(() => connect(attempt + 1), 6000);
      }
      clearTimeout(slow);
      dot.className = 'live-dot';
      status.textContent = "Can't reach the live API right now";
    }
  })();

  let wi = 0;
  const word = $('#heroWord');
  // Long topic names ("Places & Exploration") shrink to fit the line.
  function fitWord() {
    word.style.fontSize = '';
    const room = word.parentElement.clientWidth, need = word.scrollWidth;
    if (need > room && room > 0) word.style.fontSize = `${Math.max(0.55, room / need).toFixed(3)}em`;
  }
  window.addEventListener('resize', fitWord);
  setInterval(async () => {
    if (document.hidden || words.length < 2) return;
    wi = (wi + 1) % words.length;
    await animate(word, { y: '-110%', opacity: 0 }, { duration: 0.28, ease: [0.4, 0, 1, 1] });
    word.textContent = words[wi];
    fitWord();
    animate(word, { opacity: [0, 1] }, { duration: 0.2 });
    animate(word, { y: ['110%', '0%'] }, spring.bouncy);
  }, 2600);

  /* ---------- who's signed in + callouts from real data ---------- */
  function setCallout(n, icon, text) {
    const el = $(`#callout${n}`);
    el.querySelector('.ms').textContent = icon;
    const t = $(`#callout${n}Text`);
    if (t.textContent === text) return;
    t.textContent = text;
    animate(el, { scale: [0.94, 1] }, spring.bouncy);
  }
  window.addEventListener('pf-user', (e) => {
    const u = e.detail;
    $('#whoPill .ms').textContent = u ? 'person' : 'person_off';
    $('#whoText').textContent = u ? `Signed in as @${u.username}` : 'Signed out';
    if (u) {
      setCallout(1, 'trending_up', 'Loading your feed…');
      setCallout(2, 'mark_email_unread', 'Checking who you follow…');
    } else {
      setCallout(1, 'trending_up', 'Live data, no dummies');
      setCallout(2, 'mark_email_unread', 'Sign in to see your feed');
    }
  });
  const clip = (s, n = 34) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
  window.addEventListener('pf-stat', (e) => {
    const d = e.detail;
    if (d.trending) setCallout(1, 'trending_up', `Trending: ${clip(d.trending)}`);
    else if (d.top && $('#callout1Text').textContent.startsWith('Loading')) setCallout(1, 'auto_stories', `For you: ${clip(d.top)}`);
    if (d.unread != null) setCallout(2, d.unread ? 'mark_email_unread' : 'done_all', d.unread ? `${d.unread}${d.more ? '+' : ''} unread from people you follow` : "You're all caught up");
  });
  if (!reduced && MK.M) {
    MK.M.animate('#callout1', { y: [0, -10, 0] }, { duration: 4, repeat: Infinity, ease: 'easeInOut' });
    MK.M.animate('#callout2', { y: [0, 9, 0] }, { duration: 4.6, repeat: Infinity, ease: 'easeInOut', delay: 0.8 });
  }

  $('#restartBtn').addEventListener('click', () => {
    PFApp.restart();
    animate($('#restartBtn .ms'), { rotate: [0, -360] }, { duration: 0.6, ease: [0.22, 1, 0.36, 1] });
  });

  function nudgePhone() {
    const p = $('#phone');
    p.classList.remove('attn');
    void p.offsetWidth;
    p.classList.add('attn');
    if (mobile()) $('#demo').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }
  $('#tryBtn').addEventListener('click', () => {
    nudgePhone();
    PFApp.focusLogin();
  });

  /* ---------- scroll-driven tour ---------- */
  const steps = $$('.step');
  let current = null;
  function activate(step, drive) {
    if (current === step) return;
    current = step;
    steps.forEach((s) => s.classList.toggle('active', s.dataset.step === step));
    // Only steer the phone for a signed-in viewer who isn't using it right now.
    if (drive && PFApp.user && step !== 'login' && Date.now() - PFApp.lastInteract() > 5000) PFApp.show(step);
  }
  const io = new IntersectionObserver((entries) => {
    if (mobile()) return;
    for (const en of entries) if (en.isIntersecting) activate(en.target.dataset.step, true);
  }, { rootMargin: '-45% 0px -45% 0px' });
  steps.forEach((s) => io.observe(s));

  $$('[data-show]').forEach((b) => b.addEventListener('click', () => {
    const step = b.dataset.show;
    current = null;
    activate(step, false);
    PFApp.show(step);
    nudgePhone();
  }));

  if (MK.M && MK.M.inView && !reduced) {
    MK.M.inView('.step, .upload-copy, .upload-calc, .sg-item, .tour-head', (el) => {
      animate(el, { opacity: [0.2, 1] }, { duration: 0.5 });
      animate(el, { y: [28, 0] }, spring.soft);
    }, { amount: 0.25 });
  }

  /* ---------- video upload explainer ---------- */
  // Same rule as the app: parts = ceil(size / partSize), uploaded 5 at a time.
  const PART_MB = 10, PARALLEL = 5, SHOW_MAX = 30;
  const range = $('#sizeRange'), grid = $('#ucGrid'), playBtn = $('#ucPlay');
  let playing = false;
  function rounds(parts) {
    const out = [];
    for (let i = 0; i < parts; i += PARALLEL) out.push(Math.min(PARALLEL, parts - i));
    return out;
  }
  function calc() {
    const mb = Number(range.value);
    const parts = Math.ceil(mb / PART_MB);
    const rs = rounds(parts);
    $('#sizeOut').textContent = `${mb} MB`;
    $('#ucSize').textContent = mb;
    const out = $('#ucParts');
    if (out.textContent !== String(parts)) {
      out.textContent = parts;
      animate(out, { scale: [1.3, 1] }, spring.bouncy);
    }
    $('#ucParts').nextElementSibling.textContent = parts === 1 ? 'part' : 'parts';
    const seq = rs.length <= 4 ? rs.join(', then ') : `${rs.slice(0, 2).join(', then ')} … and ${rs[rs.length - 1]} last`;
    $('#ucNote').textContent = parts === 1
      ? 'A file this small goes up as a single part.'
      : `${parts} parts go up in ${rs.length} round${rs.length === 1 ? '' : 's'}: ${seq}.`;
    let shown = 0;
    grid.innerHTML = rs.map((n, r) => {
      if (shown >= SHOW_MAX) return '';
      const k = Math.min(n, SHOW_MAX - shown);
      shown += k;
      return `<div class="uc-round" data-label="Round ${r + 1}">${'<span class="uc-part"><i></i></span>'.repeat(k)}</div>`;
    }).join('') + (parts > SHOW_MAX ? `<span class="uc-more">+${parts - SHOW_MAX} more</span>` : '');
  }
  range.addEventListener('input', () => { if (!playing) calc(); });
  calc();

  playBtn.addEventListener('click', async () => {
    if (playing) return;
    playing = true;
    playBtn.disabled = true;
    range.disabled = true;
    calc();
    for (const round of grid.querySelectorAll('.uc-round')) {
      const fills = [...round.querySelectorAll('.uc-part i')];
      round.style.borderColor = 'var(--accent)';
      // A round finishes when its slowest part does.
      await Promise.all(fills.map((f) => animate(f, { height: ['0%', '100%'] }, { duration: reduced ? 0 : 0.45 + Math.random() * 0.5, ease: 'easeOut' })));
      round.style.borderColor = '';
      fills.forEach((f) => { f.style.height = '100%'; });
    }
    playBtn.innerHTML = '<span class="ms">check</span> Uploaded';
    setTimeout(() => {
      playBtn.innerHTML = '<span class="ms">play_arrow</span> Play upload';
      playBtn.disabled = false;
      range.disabled = false;
      playing = false;
      calc();
    }, 1600);
  });

  /* ---------- deep links: #home, #explore, #post ... ---------- */
  const hash = location.hash.slice(1);
  if (['home', 'following', 'explore', 'post', 'profile', 'write'].includes(hash)) {
    window.addEventListener('pf-user', function once(e) {
      if (!e.detail) return;
      window.removeEventListener('pf-user', once);
      setTimeout(() => { PFApp.show(hash); activate(hash, false); }, 500);
    });
  }
})();
