/* Framer-Motion-style helpers on top of Motion (motion.dev), the vanilla
   library from the Framer Motion team. Springs, presence (enter/exit),
   layout (FLIP) and stagger. Degrades to instant changes if Motion is
   unavailable or the viewer prefers reduced motion. */
(function () {
  const M = window.Motion || null;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const spring = {
    snappy: { type: 'spring', stiffness: 420, damping: 36 },
    soft: { type: 'spring', stiffness: 220, damping: 26 },
    bouncy: { type: 'spring', stiffness: 520, damping: 20 },
    sheet: { type: 'spring', stiffness: 360, damping: 38 },
  };
  const ease = { duration: 0.22, ease: [0.22, 1, 0.36, 1] };

  function done(controls, fallbackMs) {
    return new Promise((resolve) => {
      if (controls && typeof controls.then === 'function') controls.then(resolve, resolve);
      else setTimeout(resolve, fallbackMs);
    });
  }

  // Applies the last keyframe of each value directly (no-animation path).
  function applyFinal(el, kf) {
    const t = [];
    for (const [k, v] of Object.entries(kf)) {
      const val = Array.isArray(v) ? v[v.length - 1] : v;
      if (k === 'x') t.push(`translateX(${typeof val === 'number' ? val + 'px' : val})`);
      else if (k === 'y') t.push(`translateY(${typeof val === 'number' ? val + 'px' : val})`);
      else if (k === 'scale') t.push(`scale(${val})`);
      else if (k === 'rotate') t.push(`rotate(${typeof val === 'number' ? val + 'deg' : val})`);
      else el.style[k] = val;
    }
    if (t.length) el.style.transform = t.join(' ');
  }

  function animate(el, keyframes, options = {}) {
    if (!el) return Promise.resolve();
    const els = el instanceof Element ? [el] : Array.from(el);
    if (!els.length) return Promise.resolve();
    if (reduced || !M || !M.animate) {
      els.forEach((e) => applyFinal(e, keyframes));
      return Promise.resolve();
    }
    return done(M.animate(els.length === 1 ? els[0] : els, keyframes, options), 700);
  }

  // Animate a plain number (camera moves, counters).
  function tween(from, to, options, onUpdate) {
    if (reduced || !M || !M.animate) {
      onUpdate(to);
      return Promise.resolve();
    }
    return done(M.animate(from, to, { ...options, onUpdate }), 700);
  }

  const stagger = (step = 0.05, opts) => (M && M.stagger ? M.stagger(step, opts) : 0);

  // AnimatePresence-style enter.
  function enter(el, { y = 14, x = 0, scale = 1, delay = 0 } = {}) {
    if (!el) return Promise.resolve();
    animate(el, { opacity: [0, 1] }, { ...ease, delay });
    return animate(el, { x: [x, 0], y: [y, 0], scale: [scale, 1] }, { ...spring.snappy, delay });
  }

  // AnimatePresence-style exit, then remove.
  async function exit(el, { y = 0, x = 0, scale = 0.96 } = {}) {
    if (!el) return;
    el.style.pointerEvents = 'none';
    const fallback = setTimeout(() => el.remove(), 450);
    await Promise.all([
      animate(el, { opacity: 0 }, { duration: 0.18 }),
      animate(el, { x, y, scale }, { duration: 0.2 }),
    ]);
    clearTimeout(fallback);
    el.remove();
  }

  // FLIP: snapshot positions, mutate the DOM, then spring each child from its old spot.
  function layout(container, mutate) {
    const kids = Array.from(container.children);
    const before = new Map(kids.map((k) => [k, k.getBoundingClientRect().top]));
    mutate();
    if (reduced || !M) return;
    for (const k of container.children) {
      const was = before.get(k);
      if (was == null) continue;
      const dy = was - k.getBoundingClientRect().top;
      if (Math.abs(dy) > 1) animate(k, { y: [dy, 0] }, spring.soft);
    }
  }

  // whileTap-style press feedback for anything with [data-press].
  function pressable(root) {
    root.addEventListener('pointerdown', (e) => {
      const t = e.target.closest('[data-press]');
      if (!t || reduced || !M) return;
      M.animate(t, { scale: 0.96 }, { duration: 0.12 });
      const up = () => {
        M.animate(t, { scale: 1 }, spring.bouncy);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
      };
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
  }

  window.MK = { M, reduced, spring, ease, animate, tween, stagger, enter, exit, layout, pressable };
})();
