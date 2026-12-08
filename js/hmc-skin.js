// ============================================================================
// HMC PORTAL SKIN · js/hmc-skin.js
// Presentation only: entrance motion, time-of-day greeting and "today"
// highlights. It never reads or writes data, and every step quietly does
// nothing if the element it looks for is missing.
// ============================================================================
(() => {
  const root = document.documentElement;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // 1. One calm entrance per page load
  function enter() {
    if (reduce) return;
    const groups = [
      '.page-header', '.welcome-banner', '.page-body > *', '.student-section > *', '.login-container > *'
    ];
    let i = 0;
    document.querySelectorAll(groups.join(',')).forEach(el => {
      if (i > 9) return;
      el.style.setProperty('--hmc-i', i++);
    });
    root.classList.add('hmc-enter');
    setTimeout(() => root.classList.remove('hmc-enter'), 1400);
  }

  // 2. "Good morning, Dhairya" instead of "Welcome"
  function greet() {
    const h = new Date().getHours();
    const word = h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    const name = document.getElementById('wb-name');
    if (!name) return;
    const label = name.previousElementSibling;
    if (label && /^\s*welcome( back)?\s*$/i.test(label.textContent)) label.textContent = word;
  }

  // 3. Leaf marks what is happening now
  const MEALS = [[8 * 60, 10 * 60], [12 * 60 + 30, 14 * 60 + 30], [17 * 60, 18 * 60 + 30], [20 * 60, 22 * 60]];
  const DAY = new Date().toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();
  function markNow() {
    // student dashboard: the current or next meal of today
    const box = document.getElementById('today-menu-container');
    const grid = box && box.firstElementChild;
    if (grid && grid.children.length === 4 && !grid.querySelector('.hmc-now')) {
      const d = new Date(); const m = d.getHours() * 60 + d.getMinutes();
      const idx = MEALS.findIndex(([, end]) => m < end);
      if (idx >= 0) {
        const cell = grid.children[idx];
        cell.classList.add('hmc-now');
        const time = cell.querySelector(':scope > div:first-child > span:last-child');
        if (time) time.dataset.hmcLabel = m >= MEALS[idx][0] ? 'Now' : 'Next';
      }
    }
    // weekly menu tables: today's row
    document.querySelectorAll('table tbody tr').forEach(tr => {
      const c = tr.firstElementChild;
      if (c && c.textContent.trim().toLowerCase() === DAY) tr.classList.add('hmc-today');
    });
  }
  let t = null;
  const schedule = () => { clearTimeout(t); t = setTimeout(markNow, 120); };

  // 4. Login ambient video: fade in once it actually plays; rest on the poster
  //    for reduced motion or data-saver connections.
  function ambient() {
    const v = document.querySelector('.login-ambient');
    if (!v) return;
    const saveData = navigator.connection && navigator.connection.saveData;
    if (reduce || saveData) { v.removeAttribute('autoplay'); v.pause(); v.classList.add('is-playing'); return; }
    const on = () => v.classList.add('is-playing');
    if (!v.paused && v.readyState > 2) on(); else v.addEventListener('playing', on, { once: true });
    v.play && v.play().catch(() => on());
  }

  // 5. Theme switch: a one-second "blinds" reveal of the new theme.
  //    We only wrap the existing toggle buttons; their own handlers still do the switching.
  const TOGGLES = '#sidebar-theme-toggle, #theme-toggle-btn';
  let passing = false;
  window.addEventListener('click', e => {
    const btn = e.target.closest && e.target.closest(TOGGLES);
    if (!btn || passing || reduce || !document.startViewTransition) return;
    e.stopPropagation(); e.preventDefault();
    const goingDark = root.getAttribute('data-theme') !== 'dark';
    root.classList.add('hmc-theme-vt', goingDark ? 'hmc-to-dark' : 'hmc-to-light');
    const vt = document.startViewTransition(() => { passing = true; btn.click(); passing = false; });
    vt.finished.finally(() => root.classList.remove('hmc-theme-vt', 'hmc-to-dark', 'hmc-to-light'));
  }, true);

  function start() {
    enter(); greet(); markNow(); ambient();
    new MutationObserver(() => { greet(); schedule(); }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
