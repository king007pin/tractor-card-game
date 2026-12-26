/**
 * TRACTOR — Device & Screen Sensing / Adaptive Layout Engine
 * Continuously monitors viewport dimensions, visualViewport (soft keyboard / mobile browser bars),
 * orientation, pointer/touch capability, and active hand card count.
 * Writes semantic attributes onto <html> and exact CSS layout variables for zero-clip rendering.
 */

export function detectDeviceSnapshot() {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 720, isTouch: false, orientation: 'landscape', device: 'desktop', compact: false };
  }
  const vv = window.visualViewport;
  const width = Math.round(vv ? vv.width : window.innerWidth);
  const height = Math.round(vv ? vv.height : window.innerHeight);
  const isTouch =
    window.matchMedia?.('(pointer: coarse)').matches ||
    (navigator.maxTouchPoints && navigator.maxTouchPoints > 0) ||
    'ontouchstart' in window;

  const orientation = width >= height ? 'landscape' : 'portrait';
  const device =
    width <= 680 || (orientation === 'landscape' && height <= 520)
      ? 'mobile'
      : width <= 1024
        ? 'tablet'
        : 'desktop';

  const compact = height <= 680 || (device === 'mobile' && orientation === 'landscape');

  return { width, height, isTouch: Boolean(isTouch), orientation, device, compact };
}

/**
 * Compute optimal playing-card dimensions and overlap for the human hand fan
 * so even 11 cards (10 + 1 drawn) remain legible & tappable on 360px portrait phones.
 */
export function computeHandSizing(containerWidth, cardCount, snap) {
  const count = Math.max(1, cardCount);
  const avail = Math.max(260, containerWidth - (snap.device === 'mobile' ? 16 : 28));

  const maxW = snap.device === 'mobile' ? 56 : snap.device === 'tablet' ? 66 : 72;
  const minW = snap.device === 'mobile' ? 44 : 54;
  // Minimum visible strip per overlapped card so rank + suit corner stays readable
  const minVisible = snap.device === 'mobile' ? (count >= 10 ? 22 : 25) : 32;

  let cardW = maxW;
  let overlap = 16;

  if (count > 1) {
    const neededUncompressed = count * cardW - (count - 1) * overlap;
    if (neededUncompressed > avail) {
      // First compress overlap up to keeping minVisible exposed
      const maxOverlapAllowed = cardW - minVisible;
      const requiredOverlap = Math.ceil((count * cardW - avail) / (count - 1));
      if (requiredOverlap <= maxOverlapAllowed) {
        overlap = Math.max(12, requiredOverlap);
      } else {
        // Then scale card width down cleanly so every card corner remains legible
        cardW = Math.min(maxW, Math.max(minW, Math.floor(avail / (1 + (count - 1) * 0.52))));
        overlap = Math.max(14, Math.min(cardW - minVisible, Math.ceil((count * cardW - avail) / (count - 1))));
      }
    }
  }

  const cardH = Math.round(cardW * 1.42);
  const rankSize = Math.max(11, Math.round(cardW * 0.22));
  const suitSmSize = Math.max(9, Math.round(cardW * 0.175));
  const centerSize = Math.max(16, Math.round(cardW * 0.39));

  return { cardW, cardH, overlap, rankSize, suitSmSize, centerSize };
}

export class AdaptiveLayout {
  constructor() {
    this.snapshot = detectDeviceSnapshot();
    this.listeners = new Set();
    this._raf = null;
    this._onResize = () => {
      if (this._raf !== null) return;
      this._raf = requestAnimationFrame(() => {
        this._raf = null;
        this.update();
      });
    };
  }

  start() {
    this.update();
    window.addEventListener('resize', this._onResize, { passive: true });
    window.addEventListener('orientationchange', this._onResize, { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', this._onResize, { passive: true });
    }
    return this.snapshot;
  }

  stop() {
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('orientationchange', this._onResize);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', this._onResize);
    }
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  update() {
    const prev = this.snapshot;
    const next = detectDeviceSnapshot();
    this.snapshot = next;

    const root = document.documentElement;
    root.dataset.device = next.device;
    root.dataset.orientation = next.orientation;
    root.dataset.input = next.isTouch ? 'touch' : 'pointer';
    root.dataset.compact = next.compact ? 'true' : 'false';
    root.style.setProperty('--app-vw', `${next.width}px`);
    root.style.setProperty('--app-vh', `${next.height}px`);

    const changed =
      prev.device !== next.device ||
      prev.orientation !== next.orientation ||
      prev.compact !== next.compact ||
      Math.abs(prev.width - next.width) >= 12 ||
      Math.abs(prev.height - next.height) >= 12;

    if (changed) {
      for (const fn of this.listeners) fn(next);
    }
    return next;
  }

  applyHandSizing(handEl, cardCount) {
    if (!handEl) return;
    const containerW = handEl.clientWidth || Math.min(this.snapshot.width - 24, 900);
    const s = computeHandSizing(containerW, cardCount, this.snapshot);
    handEl.style.setProperty('--card-w', `${s.cardW}px`);
    handEl.style.setProperty('--card-h', `${s.cardH}px`);
    handEl.style.setProperty('--card-rank-size', `${s.rankSize}px`);
    handEl.style.setProperty('--card-suit-sm-size', `${s.suitSmSize}px`);
    handEl.style.setProperty('--card-center-size', `${s.centerSize}px`);
    handEl.style.setProperty('--hand-overlap', `-${s.overlap}px`);
  }
}

export const layout = new AdaptiveLayout();
