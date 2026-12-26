(() => {
  'use strict';

  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = window.matchMedia('(pointer: fine)').matches;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  const nav = $('#nav');
  const toTop = $('#toTop');

  /* ---------- nav scroll state ---------- */
  const onScrollState = (y) => {
    nav.classList.toggle('is-scrolled', y > 24);
    toTop.classList.toggle('is-visible', y > 640);
  };

  /* ---------- mobile menu ---------- */
  const burger = $('#burger');
  const closeMenu = () => {
    nav.classList.remove('is-open');
    burger.setAttribute('aria-expanded', 'false');
  };
  burger.addEventListener('click', () => {
    const open = nav.classList.toggle('is-open');
    burger.setAttribute('aria-expanded', String(open));
  });
  $$('.nav__links a, .nav__actions .btn').forEach((link) => link.addEventListener('click', closeMenu));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

  /* ---------- masked line headlines ---------- */
  const maskTargets = $$('.hero h1, .section-head h2, .cta__panel h2');
  maskTargets.forEach((heading) => {
    const chunks = heading.innerHTML.split(/<br\s*\/?>/i).map((s) => s.trim()).filter(Boolean);
    if (!chunks.length) return;
    heading.innerHTML = chunks
      .map((chunk, i) => `<span class="line-mask"><span class="line-inner" style="--i:${i}">${chunk}</span></span>`)
      .join('');
    const host = heading.closest('.reveal');
    if (host) host.classList.add('has-lines');
  });

  /* ---------- scroll reveal (staggered for catalog cards) ---------- */
  const revealEls = $$('.reveal, .reveal-card');
  if (reduceMotion || !('IntersectionObserver' in window)) {
    revealEls.forEach((el) => el.classList.add('is-visible'));
  } else {
    const io = new IntersectionObserver((entries) => {
      let cardIndex = 0;
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const el = entry.target;
        io.unobserve(el);
        if (el.classList.contains('reveal-card')) {
          const delay = cardIndex * 90;
          cardIndex += 1;
          if (delay > 0) setTimeout(() => el.classList.add('is-visible'), delay);
          else el.classList.add('is-visible');
        } else {
          el.classList.add('is-visible');
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
    revealEls.forEach((el) => io.observe(el));
  }

  /* ---------- active nav link ---------- */
  const sections = $$('main section[id]');
  const navLinks = $$('.nav__link');
  if ('IntersectionObserver' in window && sections.length) {
    const spy = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const id = entry.target.id;
        navLinks.forEach((l) => l.classList.toggle('is-active', l.getAttribute('href') === `#${id}`));
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    sections.forEach((s) => spy.observe(s));
  }

  /* ---------- scroll engine: smooth scroll + scroll-linked choreography ---------- */
  const hero = $('#hero');
  const heroCopy = $('.hero__copy');
  const heroParallax = $('.hero__parallax');
  const stageEls = ['#features', '#catalog', '.cta']
    .map((sel) => $(`${sel} > .container`))
    .filter(Boolean);
  const smoothEnabled = finePointer && !reduceMotion;
  if (smoothEnabled) document.documentElement.classList.add('js-smooth');

  let heroH = 1;
  let stages = [];

  const measure = () => {
    stageEls.forEach((el) => { el.style.transform = ''; el.style.opacity = ''; });
    heroH = hero ? hero.offsetHeight : 1;
    stages = stageEls.map((el) => {
      const rect = el.getBoundingClientRect();
      return { el, top: rect.top + window.scrollY, height: el.offsetHeight };
    });
    applyEffects(smoothEnabled && smooth ? current : window.scrollY);
  };

  const applyEffects = (y) => {
    if (reduceMotion) return;

    if (hero && heroCopy && heroParallax) {
      const p = clamp(y / (heroH * 0.92), 0, 1);
      heroCopy.style.transform = `translate3d(0, ${(-p * 120).toFixed(1)}px, 0)`;
      heroCopy.style.opacity = clamp(1 - p * 1.35, 0, 1).toFixed(3);
      const hp = clamp(y / (heroH * 1.25), 0, 1);
      heroParallax.style.transform = `translate3d(0, ${(hp * 110).toFixed(1)}px, 0) scale(${(1 - hp * 0.1).toFixed(4)}) rotate(${(hp * 2.5).toFixed(2)}deg)`;
      heroParallax.style.opacity = clamp(1 - Math.max(0, (hp - 0.35) / 0.65) * 1.1, 0, 1).toFixed(3);
    }

    const vh = window.innerHeight;
    for (const st of stages) {
      const raw = (y + vh - st.top) / (st.height + vh);
      if (raw <= 0) {
        st.el.style.transform = 'translate3d(0, 96px, 0) scale(.95)';
        st.el.style.opacity = '1';
        continue;
      }
      if (raw >= 1) {
        st.el.style.transform = 'translate3d(0, -70px, 0) scale(.96)';
        st.el.style.opacity = '0.25';
        continue;
      }
      const enter = easeOutCubic(clamp(raw / 0.36, 0, 1));
      const exit = easeInOutCubic(clamp((raw - 0.72) / 0.28, 0, 1));
      const ty = (1 - enter) * 96 - exit * 66;
      const sc = 0.95 + 0.05 * enter - exit * 0.035;
      st.el.style.transform = `translate3d(0, ${ty.toFixed(1)}px, 0) scale(${sc.toFixed(4)})`;
      st.el.style.opacity = (1 - exit * 0.72).toFixed(3);
    }
  };

  const SMOOTH_AMOUNT = 0.1;
  let current = window.scrollY;
  let targetY = current;
  let lastWritten = -1;
  let smooth = false;
  let ticking = false;
  let lastTick = 0;

  const maxScroll = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

  const beginSmoothTo = (y) => {
    targetY = clamp(y, 0, maxScroll());
    if (!smoothEnabled) {
      window.scrollTo({ top: targetY, behavior: reduceMotion ? 'auto' : 'smooth' });
      return;
    }
    smooth = true;
    requestTick();
  };

  function requestTick() {
    if (ticking) return;
    ticking = true;
    lastTick = performance.now();
    requestAnimationFrame(tick);
  }

  function tick(now) {
    const dt = Math.min(Math.max(now - lastTick, 4), 50);
    lastTick = now;
    if (smoothEnabled && smooth) {
      const k = 1 - Math.pow(1 - SMOOTH_AMOUNT, dt / 16.667);
      current += (targetY - current) * k;
      if (Math.abs(targetY - current) < 0.35) {
        current = targetY;
        smooth = false;
      }
      lastWritten = current;
      window.scrollTo(0, current);
    } else {
      current = window.scrollY;
    }
    applyEffects(current);
    onScrollState(current);
    if (smoothEnabled && smooth) requestAnimationFrame(tick);
    else ticking = false;
  }

  if (smoothEnabled) {
    window.addEventListener('wheel', (e) => {
      if (e.ctrlKey) return;
      if (e.deltaY === 0 && e.deltaX === 0) return;
      e.preventDefault();
      if (!smooth) current = window.scrollY;
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? window.innerHeight : 1;
      targetY = clamp(targetY + e.deltaY * unit, 0, maxScroll());
      smooth = true;
      requestTick();
    }, { passive: false });
  }

  window.addEventListener('scroll', () => {
    if (smoothEnabled && smooth && Math.abs(window.scrollY - lastWritten) < 1.5) return;
    current = targetY = window.scrollY;
    requestTick();
  }, { passive: true });

  // anchor links routed through the smooth engine
  $$('a[href^="#"]').forEach((link) => {
    link.addEventListener('click', (e) => {
      const href = link.getAttribute('href');
      if (!href || href === '#') { e.preventDefault(); return; }
      const dest = document.getElementById(href.slice(1));
      if (!dest || !smoothEnabled) return;
      e.preventDefault();
      const y = dest.getBoundingClientRect().top + window.scrollY - 96;
      beginSmoothTo(y);
    });
  });

  toTop.addEventListener('click', () => {
    if (smoothEnabled) {
      beginSmoothTo(0);
    } else {
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    }
  });

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(measure, 120);
  });
  window.addEventListener('load', measure);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);

  measure();
  onScrollState(window.scrollY);
  applyEffects(window.scrollY);

  /* ---------- catalog categories ---------- */
  const filterBar = $('#catalogFilters');
  const catalogGrid = $('#catalogGrid');
  if (filterBar && catalogGrid) {
    const filterBtns = $$('.filter-btn', filterBar);
    const cards = $$('.product-card', catalogGrid);
    const applyFilter = (filter) => {
      filterBtns.forEach((btn) => {
        const active = btn.dataset.filter === filter;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
      let shown = 0;
      cards.forEach((card) => {
        const cats = (card.dataset.cat || '').split(/\s+/).filter(Boolean);
        const match = filter === 'all' || cats.includes(filter);
        const wasHidden = card.classList.contains('is-hidden');
        card.classList.remove('is-entering');
        card.style.animationDelay = '';
        if (!match) {
          card.classList.add('is-hidden');
          card.classList.remove('is-visible');
          return;
        }
        card.classList.remove('is-hidden');
        card.classList.add('is-visible');
        if (wasHidden && !reduceMotion) {
          const delay = Math.min(shown, 5) * 55;
          card.style.animationDelay = `${delay}ms`;
          card.classList.add('is-entering');
          setTimeout(() => {
            card.classList.remove('is-entering');
            card.style.animationDelay = '';
          }, 520 + delay);
          shown += 1;
        }
      });
      measure();
    };
    filterBtns.forEach((btn) => btn.addEventListener('click', () => {
      if (btn.classList.contains('is-active')) return;
      applyFilter(btn.dataset.filter || 'all');
    }));
  }

  /* ---------- tilt on hero card ---------- */
  if (!reduceMotion && finePointer) {
    $$('[data-tilt]').forEach((el) => {
      const MAX = 9;
      el.addEventListener('mousemove', (e) => {
        const r = el.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5;
        const y = (e.clientY - r.top) / r.height - 0.5;
        el.style.transform = `perspective(1000px) rotateX(${(-y * MAX).toFixed(2)}deg) rotateY(${(x * MAX).toFixed(2)}deg) translateY(-4px)`;
      });
      el.addEventListener('mouseleave', () => { el.style.transform = ''; });
    });
  }

  /* ---------- cursor glow ---------- */
  const glow = $('#cursorGlow');
  if (glow && !reduceMotion && finePointer) {
    let tx = window.innerWidth / 2;
    let ty = window.innerHeight / 2;
    let cx = tx;
    let cy = ty;
    window.addEventListener('mousemove', (e) => { tx = e.clientX; ty = e.clientY; }, { passive: true });
    const loop = () => {
      cx += (tx - cx) * 0.12;
      cy += (ty - cy) * 0.12;
      glow.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  } else if (glow) {
    glow.style.display = 'none';
  }

  /* ---------- download buttons ---------- */
  const toast = $('#toast');
  let toastTimer;
  const showToast = (msg) => {
    toast.textContent = '';
    const dot = document.createElement('i');
    const text = document.createElement('span');
    text.textContent = msg;
    toast.append(dot, text);
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 3600);
  };
  $$('.btn-download').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.name || 'Сборка';
      showToast(`Загрузка «${name}» началась — архив сохраняется в папку загрузок.`);
    });
  });

  /* ---------- animated particle background ---------- */
  const canvas = $('#bgCanvas');
  if (canvas && canvas.getContext) {
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const COLORS = ['255,255,255', '224,224,224', '176,176,176', '128,128,128'];
    const mouse = { x: -9999, y: -9999 };
    let w = 0;
    let h = 0;
    let particles = [];

    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.min(110, Math.max(40, Math.floor((w * h) / 16000)));
      particles = Array.from({ length: count }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.35,
        vy: (Math.random() - 0.5) * 0.35,
        r: Math.random() * 1.8 + 0.6,
        c: COLORS[Math.floor(Math.random() * COLORS.length)],
        a: Math.random() * 0.5 + 0.25,
      }));
    };

    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        for (let j = i + 1; j < particles.length; j++) {
          const q = particles[j];
          const dx = p.x - q.x;
          const dy = p.y - q.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 110 * 110) {
            const alpha = (1 - Math.sqrt(d2) / 110) * 0.14;
            ctx.strokeStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(q.x, q.y);
            ctx.stroke();
          }
        }
      }
      for (const p of particles) {
        ctx.fillStyle = `rgba(${p.c},${p.a})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const step = () => {
      for (const p of particles) {
        const dx = mouse.x - p.x;
        const dy = mouse.y - p.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 220 && dist > 1) {
          p.vx += (dx / dist) * 0.012;
          p.vy += (dy / dist) * 0.012;
        }
        p.vx = Math.max(-0.9, Math.min(0.9, p.vx * 0.995));
        p.vy = Math.max(-0.9, Math.min(0.9, p.vy * 0.995));
        p.x += p.vx;
        p.y += p.vy;
        if (p.x < -20) p.x = w + 20;
        else if (p.x > w + 20) p.x = -20;
        if (p.y < -20) p.y = h + 20;
        else if (p.y > h + 20) p.y = -20;
      }
      draw();
      requestAnimationFrame(step);
    };

    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resize();
        if (reduceMotion) draw();
      }, 120);
    });
    window.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; }, { passive: true });
    window.addEventListener('mouseleave', () => { mouse.x = -9999; mouse.y = -9999; });

    resize();
    if (reduceMotion) draw();
    else requestAnimationFrame(step);
  }

  /* ---------- community chat + online + anti-spam ---------- */
  const chatWidget = $('#chatWidget');
  if (chatWidget) {
    const launcher = $('#chatLauncher');
    const panel = $('#chatPanel');
    const closeBtn = $('#chatClose');
    const list = $('#chatMessages');
    const form = $('#chatForm');
    const input = $('#chatInput');
    const hint = $('#chatHint');
    const trap = $('#chatWebsite');
    const sendBtn = $('#chatSend');
    const countEls = $$('[data-online-count]');

    const MAX_TEXT = 280;
    const SEND_GAP = 2500;
    const RATE_WINDOW = 60000;
    const RATE_MAX = 6;
    const DUP_WINDOW = 30000;
    const STORE_KEY = 'vc_chat_rate_v1';
    const URL_RE = /(?:https?:\/\/|www\.|t\.me\/|discord(?:\.gg|\.com)\/|\b[a-z0-9-]+\.(?:ru|com|net|org|io|gg|me|xyz|top|su|info|site|online|shop|club)\b)/i;
    const REPEAT_RE = /(.)\1{11,}/s;
    const STRIP_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

    let online = 0;
    let driftTimer = null;
    let offline = false;
    let serverReady = false;
    let seeded = false;
    let syncing = false;
    let pollTimer = null;
    let lastRenderedId = 0;
    let lastLocalSent = 0;
    let lastLocalText = '';
    let sending = false;
    let hintTimer = null;
    const renderedIds = new Set();
    const ownIds = new Set();

    const readLog = () => {
      try {
        const parsed = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
        return Array.isArray(parsed) ? parsed.filter((n) => typeof n === 'number' && Number.isFinite(n)) : [];
      } catch (err) { return []; }
    };
    const writeLog = (log) => {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(log)); } catch (err) {}
    };
    let sendLog = readLog();

    const paintOnline = () => countEls.forEach((el) => { el.textContent = String(online); });

    const showHint = (msg, ms = 5000) => {
      clearTimeout(hintTimer);
      if (!msg) {
        hint.textContent = '';
        hint.classList.remove('is-visible');
        return;
      }
      hint.textContent = msg;
      hint.classList.add('is-visible');
      if (ms > 0) {
        hintTimer = setTimeout(() => {
          hint.textContent = '';
          hint.classList.remove('is-visible');
        }, ms);
      }
    };

    const formatTime = () => {
      const d = new Date();
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    };
    const appendMessage = ({ author, time, text, self = false, system = false }) => {
      const item = document.createElement('div');
      item.className = `chat-msg${self ? ' chat-msg--self' : ''}${system ? ' chat-msg--system' : ''}`;
      const meta = document.createElement('span');
      meta.className = 'chat-msg__meta';
      meta.textContent = `${author} · ${time}`;
      const bubble = document.createElement('p');
      bubble.className = 'chat-msg__bubble';
      bubble.textContent = text;
      item.append(meta, bubble);
      list.append(item);
      list.scrollTop = list.scrollHeight;
    };

    const startFallback = () => {
      offline = true;
      clearTimeout(pollTimer);
      if (!driftTimer) {
        online = 74 + Math.floor(Math.random() * 46);
        paintOnline();
        driftTimer = setInterval(() => {
          online = clamp(online + Math.floor(Math.random() * 5) - 2, 58, 160);
          paintOnline();
        }, 7000);
      }
      if (!seeded) {
        seeded = true;
        appendMessage({ author: 'VortexCrack', time: 'только что', text: 'Это общий чат сайта. Будь вежлив — без спама и рекламы.', system: true });
        appendMessage({ author: 'VortexCrack', time: 'только что', text: 'Сборки уже в пути: как только они появятся в каталоге, напишем здесь первыми.', system: true });
      }
    };

    const renderServerMessages = (messages) => {
      if (!Array.isArray(messages)) messages = [];
      const last = messages.length ? messages[messages.length - 1].id : 0;
      if (typeof last === 'number' && last < lastRenderedId) {
        list.textContent = '';
        renderedIds.clear();
        lastRenderedId = 0;
      }
      for (const m of messages) {
        if (!m || typeof m.id !== 'number' || renderedIds.has(m.id)) continue;
        renderedIds.add(m.id);
        if (m.id > lastRenderedId) lastRenderedId = m.id;
        const self = ownIds.has(m.id);
        appendMessage({
          author: self ? 'Вы' : String(m.author || 'Гость'),
          time: String(m.time || ''),
          text: String(m.text || ''),
          self,
          system: Boolean(m.system),
        });
      }
    };

    const schedulePoll = (delay) => {
      clearTimeout(pollTimer);
      if (document.hidden || offline) return;
      pollTimer = setTimeout(syncServer, delay);
    };

    const syncServer = async () => {
      if (syncing || offline) return;
      syncing = true;
      clearTimeout(pollTimer);
      const ctrl = new AbortController();
      const abort = setTimeout(() => ctrl.abort(), 6000);
      try {
        const res = await fetch('/api/chat', { headers: { Accept: 'application/json' }, cache: 'no-store', signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data || data.ok !== true) throw new Error('bad payload');
        serverReady = true;
        if (typeof data.online === 'number') {
          online = Math.max(1, data.online);
          paintOnline();
        }
        renderServerMessages(data.messages);
      } catch (err) {
        if (!serverReady) startFallback();
      } finally {
        clearTimeout(abort);
        syncing = false;
        if (!offline) schedulePoll(chatWidget.classList.contains('is-open') ? 4000 : 15000);
      }
    };

    const validateText = (raw) => {
      const text = raw.replace(STRIP_RE, ' ').replace(/\s+/g, ' ').trim();
      if (!text) return { error: 'Введите сообщение.' };
      if (text.length > MAX_TEXT) return { error: `Максимум ${MAX_TEXT} символов.` };
      if (URL_RE.test(text)) return { error: 'Ссылки в чате запрещены.' };
      if (REPEAT_RE.test(text)) return { error: 'Похоже на спам — сообщение отклонено.' };
      return { text };
    };

    const noteSent = (normText) => {
      const now = Date.now();
      lastLocalSent = now;
      lastLocalText = normText;
      sendLog = sendLog.filter((t) => now - t < RATE_WINDOW);
      sendLog.push(now);
      writeLog(sendLog);
    };

    const rateCheck = () => {
      const now = Date.now();
      sendLog = sendLog.filter((t) => now - t < RATE_WINDOW);
      if (sendLog.length >= RATE_MAX) {
        const wait = Math.ceil((RATE_WINDOW - (now - sendLog[0])) / 1000);
        return { error: `Слишком много сообщений. Подождите ${wait} с.` };
      }
      if (lastLocalSent && now - lastLocalSent < SEND_GAP) {
        const wait = Math.ceil((lastLocalSent + SEND_GAP - now) / 1000);
        return { error: `Не так быстро. Подождите ${wait} с.` };
      }
      return null;
    };

    const submitMessage = async () => {
      if (sending) return;
      if (trap && trap.value) {
        trap.value = '';
        return;
      }
      const checked = validateText(input.value);
      if (checked.error) {
        showHint(checked.error, 3500);
        return;
      }
      const text = checked.text;
      const norm = text.toLowerCase();
      const now = Date.now();
      if (lastLocalText && norm === lastLocalText && now - lastLocalSent < DUP_WINDOW) {
        showHint('Вы уже отправляли это сообщение.', 3500);
        return;
      }
      const limited = rateCheck();
      if (limited) {
        showHint(limited.error, 0);
        return;
      }

      sending = true;
      sendBtn.disabled = true;
      try {
        if (offline) {
          appendMessage({ author: 'Вы', time: formatTime(), text, self: true });
          noteSent(norm);
          input.value = '';
          showHint('');
          return;
        }
        const ctrl = new AbortController();
        const abort = setTimeout(() => ctrl.abort(), 8000);
        let res;
        try {
          res = await fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'VortexChat', Accept: 'application/json' },
            body: JSON.stringify({ text, website: trap ? trap.value : '' }),
            signal: ctrl.signal,
          });
        } catch (err) {
          if (!serverReady) startFallback();
          showHint(offline ? '' : 'Нет связи с чатом. Попробуйте ещё раз.');
          return;
        } finally {
          clearTimeout(abort);
        }
        let data = null;
        try { data = await res.json(); } catch (err) { data = null; }

        if (res.status === 404 || res.status === 501) {
          // static hosting without chat API: local-only mode
          startFallback();
          appendMessage({ author: 'Вы', time: formatTime(), text, self: true });
          noteSent(norm);
          input.value = '';
          return;
        }
        if (res.status === 201 && data && data.ok && data.message) {
          const m = data.message;
          ownIds.add(m.id);
          renderedIds.add(m.id);
          if (typeof m.id === 'number' && m.id > lastRenderedId) lastRenderedId = m.id;
          noteSent(norm);
          input.value = '';
          showHint('');
          appendMessage({
            author: 'Вы',
            time: String(m.time || formatTime()),
            text: String(m.text || text),
            self: true,
          });
          if (typeof data.online === 'number') {
            online = Math.max(1, data.online);
            paintOnline();
          }
          schedulePoll(4000);
          return;
        }
        const retrySec = parseInt(res.headers.get('Retry-After') || '0', 10);
        if (Number.isFinite(retrySec) && retrySec > 0) {
          lastLocalSent = Date.now() - SEND_GAP + retrySec * 1000;
        }
        const msg = data && data.message ? String(data.message) : 'Не удалось отправить сообщение.';
        showHint(msg, 6000);
      } finally {
        sending = false;
        sendBtn.disabled = false;
      }
    };

    const setOpen = (open) => {
      chatWidget.classList.toggle('is-open', open);
      launcher.setAttribute('aria-expanded', String(open));
      launcher.setAttribute('aria-label', open ? 'Закрыть чат' : 'Открыть чат');
      panel.setAttribute('aria-hidden', String(!open));
      if (open) {
        requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
        if (!offline) syncServer();
      } else {
        showHint('');
        if (!offline) schedulePoll(15000);
      }
    };

    launcher.addEventListener('click', () => setOpen(!chatWidget.classList.contains('is-open')));
    closeBtn.addEventListener('click', () => { setOpen(false); launcher.focus(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && chatWidget.classList.contains('is-open')) setOpen(false);
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      submitMessage();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearTimeout(pollTimer);
      else if (!offline) syncServer();
    });

    paintOnline();
    syncServer();
  }
})();
