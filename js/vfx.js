/**
 * TRACTOR — VFX, Particle Canvas & Flying Card Animator
 * Honors reduced-motion preferences cleanly and self-cleans all temporary DOM nodes.
 */

class TractorVfx {
  constructor() {
    this.canvas = null;
    this.ctx = null;
    this.particles = [];
    this.rafId = null;
    this.reducedMotion = false;
    this._shakeTimer = null;
    this._vignetteTimer = null;
    this._flyTimers = new Set();
    this._boundResize = () => this.resize();
  }

  mount(canvasEl) {
    this.canvas = canvasEl;
    if (!this.canvas) return;
    this.ctx = this.canvas.getContext('2d');
    this.resize();
    window.addEventListener('resize', this._boundResize);
  }

  setReducedMotion(flag) {
    this.reducedMotion = Boolean(flag);
  }

  resize() {
    if (!this.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(window.innerWidth * dpr);
    this.canvas.height = Math.floor(window.innerHeight * dpr);
    this.canvas.style.width = `${window.innerWidth}px`;
    this.canvas.style.height = `${window.innerHeight}px`;
    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  _ensureLoop() {
    if (this.rafId !== null) return;
    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      this._step(dt);
      if (this.particles.length > 0) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _step(dt) {
    if (!this.ctx) return;
    this.ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    const alive = [];
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;

      if (p.kind === 'ring') {
        const prog = 1 - p.life / p.maxLife;
        p.radius = p.startRadius + (p.endRadius - p.startRadius) * easeOutCubic(prog);
        this.ctx.save();
        this.ctx.globalAlpha = Math.max(0, 1 - prog) * p.alpha;
        this.ctx.strokeStyle = p.color;
        this.ctx.lineWidth = p.lineWidth * (1 - prog * 0.6);
        this.ctx.beginPath();
        this.ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        this.ctx.stroke();
        this.ctx.restore();
      } else {
        p.vy += p.gravity * dt;
        p.vx *= 0.992;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;

        const alpha = Math.min(1, p.life / (p.maxLife * 0.35));
        this.ctx.save();
        this.ctx.translate(p.x, p.y);
        this.ctx.rotate(p.rot);
        this.ctx.globalAlpha = alpha;
        this.ctx.fillStyle = p.color;
        if (p.kind === 'confetti') {
          this.ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        } else {
          this.ctx.beginPath();
          this.ctx.arc(0, 0, p.r, 0, Math.PI * 2);
          this.ctx.fill();
        }
        this.ctx.restore();
      }

      alive.push(p);
    }
    this.particles = alive;
  }

  burstSparks(x, y, { count = 26, colors = ['#f5c451', '#fde68a', '#34d399', '#ffffff'], speed = 280 } = {}) {
    if (this.reducedMotion || !this.ctx) return;
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
      const spd = speed * (0.4 + Math.random() * 0.75);
      const maxLife = 0.5 + Math.random() * 0.45;
      this.particles.push({
        kind: 'spark',
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 45,
        gravity: 340,
        r: 2 + Math.random() * 2.8,
        rot: 0,
        vrot: 0,
        color: colors[i % colors.length],
        life: maxLife,
        maxLife,
      });
    }
    if (this.particles.length > 400) {
      this.particles.splice(0, this.particles.length - 400);
    }
    this._ensureLoop();
  }

  confetti(count = 85) {
    if (this.reducedMotion || !this.ctx) return;
    const w = window.innerWidth;
    const colors = ['#f5c451', '#fde68a', '#4ade80', '#38bdf8', '#fb7185', '#ffffff'];
    for (let i = 0; i < count; i++) {
      const maxLife = 1.9 + Math.random() * 1.4;
      this.particles.push({
        kind: 'confetti',
        x: w * (0.1 + Math.random() * 0.8),
        y: -20 - Math.random() * 90,
        vx: (Math.random() - 0.5) * 240,
        vy: 140 + Math.random() * 260,
        gravity: 210,
        w: 6 + Math.random() * 6,
        h: 4 + Math.random() * 5,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 11,
        color: colors[i % colors.length],
        life: maxLife,
        maxLife,
      });
    }
    if (this.particles.length > 400) {
      this.particles.splice(0, this.particles.length - 400);
    }
    this._ensureLoop();
  }

  shockwave(x, y, { color = '#f5c451', endRadius = 260, duration = 0.55, lineWidth = 5 } = {}) {
    if (this.reducedMotion || !this.ctx) return;
    this.particles.push({
      kind: 'ring',
      x,
      y,
      radius: 16,
      startRadius: 16,
      endRadius,
      alpha: 0.9,
      lineWidth,
      color,
      life: duration,
      maxLife: duration,
    });
    if (this.particles.length > 400) {
      this.particles.splice(0, this.particles.length - 400);
    }
    this._ensureLoop();
  }

  clear() {
    this.particles = [];
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.ctx) {
      this.ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
    const layer = document.getElementById('fx-layer');
    if (layer) layer.innerHTML = '';
    for (const id of this._flyTimers) clearTimeout(id);
    this._flyTimers.clear();
    if (this._shakeTimer) { clearTimeout(this._shakeTimer); this._shakeTimer = null; }
    if (this._vignetteTimer) { clearTimeout(this._vignetteTimer); this._vignetteTimer = null; }
    const target = document.getElementById('table-view');
    if (target) target.classList.remove('fx-shake', 'fx-shake-hard');
    const vig = document.getElementById('fx-vignette');
    if (vig) vig.classList.remove('is-active');
  }

  shakeTable(intensity = 'normal') {
    if (this.reducedMotion) return;
    const target = document.getElementById('table-view') || document.body;
    const cls = intensity === 'hard' ? 'fx-shake-hard' : 'fx-shake';
    if (this._shakeTimer) clearTimeout(this._shakeTimer);
    target.classList.remove('fx-shake', 'fx-shake-hard');
    void target.offsetWidth;
    target.classList.add(cls);
    this._shakeTimer = setTimeout(() => {
      target.classList.remove(cls);
      this._shakeTimer = null;
    }, 520);
  }

  pulseVignette(tone = 'gold') {
    const el = document.getElementById('fx-vignette');
    if (!el || this.reducedMotion) return;
    if (this._vignetteTimer) clearTimeout(this._vignetteTimer);
    el.className = `fx-vignette is-${tone}`;
    void el.offsetWidth;
    el.classList.add('is-active');
    this._vignetteTimer = setTimeout(() => {
      el.classList.remove('is-active');
      this._vignetteTimer = null;
    }, 680);
  }

  floatText(x, y, text, tone = 'gold') {
    const node = document.createElement('div');
    node.className = `fx-float-text is-${tone}`;
    node.textContent = text;
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    document.body.appendChild(node);
    setTimeout(() => node.remove(), 1150);
  }

  /**
   * Animate a flying playing card proxy from a source rect (or element) to a target rect (or element).
   */
  flyCard({ fromEl, toEl, fromRect, toRect, cardHtml = null, suit = null, rank = null, faceDown = true, duration = 360, delay = 0, rotation = 0 }) {
    if (this.reducedMotion) return Promise.resolve();
    const src = fromRect || (fromEl ? fromEl.getBoundingClientRect() : null);
    const dst = toRect || (toEl ? toEl.getBoundingClientRect() : null);
    if (!src || !dst) return Promise.resolve();

    const layer = document.getElementById('fx-layer');
    if (!layer) return Promise.resolve();

    return new Promise((resolve) => {
      const startFn = () => {
        const proxy = document.createElement('div');
        const isFace = !faceDown && rank !== null && rank >= 11;
        proxy.className = `playing-card fx-flying-card ${faceDown ? 'is-back' : ''} ${isFace ? 'is-face-card' : ''}`.trim();
        if (!faceDown) {
          if (suit) proxy.dataset.suit = suit;
          if (cardHtml) proxy.innerHTML = cardHtml;
        }

        const cw = Math.max(44, Math.min(72, src.width || 60));
        const ch = Math.round(cw * 1.42);
        proxy.style.setProperty('--card-w', `${cw}px`);
        proxy.style.setProperty('--card-h', `${ch}px`);
        proxy.style.width = `${cw}px`;
        proxy.style.height = `${ch}px`;
        proxy.style.left = `${src.left + src.width / 2 - cw / 2}px`;
        proxy.style.top = `${src.top + src.height / 2 - ch / 2}px`;

        const dx = (dst.left + dst.width / 2) - (src.left + src.width / 2);
        const dy = (dst.top + dst.height / 2) - (src.top + src.height / 2);
        const midRot = (Math.random() - 0.5) * 20;

        layer.appendChild(proxy);
        const anim = proxy.animate(
          [
            { transform: 'translate3d(0, 0, 0) scale(0.86) rotate(0deg)', opacity: 0.96 },
            { transform: `translate3d(${dx * 0.5}px, ${dy * 0.5 - 24}px, 0) scale(1.06) rotate(${midRot}deg)`, opacity: 1, offset: 0.5 },
            { transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.94) rotate(${rotation}deg)`, opacity: 0.95 },
          ],
          {
            duration,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'forwards',
          }
        );
        anim.onfinish = () => {
          proxy.remove();
          resolve();
        };
        anim.oncancel = () => {
          proxy.remove();
          resolve();
        };
      };

      if (delay > 0) {
        const tid = setTimeout(() => {
          this._flyTimers.delete(tid);
          startFn();
        }, delay);
        this._flyTimers.add(tid);
      } else {
        startFn();
      }
    });
  }
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

export const vfx = new TractorVfx();
