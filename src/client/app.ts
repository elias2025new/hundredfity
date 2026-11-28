import { getFormattedDayMessage } from '../data/messages.js';
import {
  ADDIS_OFFSET_MS,
  formatDayCount,
  getAddisDateParts,
  getChallengeState,
  resolveDevDateOverride,
  type ChallengeState,
} from '../lib/challenge.js';

interface TelegramThemeParams {
  bg_color?: string;
  secondary_bg_color?: string;
  text_color?: string;
  hint_color?: string;
}

interface TelegramWebApp {
  ready(): void;
  expand(): void;
  colorScheme?: 'light' | 'dark';
  themeParams?: TelegramThemeParams;
  onEvent?(eventType: string, callback: () => void): void;
  setHeaderColor?(color: string): void;
  setBackgroundColor?(color: string): void;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebApp;
    };
  }
}

interface RuntimeConfigResponse {
  devDateOverride: string | null;
  overrideKind: 'none' | 'date-pin' | 'instant';
  effectiveTimestampMs: number;
  serverRealTimestampMs: number;
}

interface ClockSync {
  devDateOverride: string | null;
  overrideKind: 'none' | 'date-pin' | 'instant';
  anchorEffectiveMs: number;
  anchorLocalMs: number;
  serverOffsetMs: number;
}

const sync: ClockSync = {
  devDateOverride: null,
  overrideKind: 'none',
  anchorEffectiveMs: Date.now(),
  anchorLocalMs: Date.now(),
  serverOffsetMs: 0,
};

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing DOM element #${id}`);
  }
  return el as T;
}

function isValidHexColor(value?: string): value is string {
  return Boolean(value && /^#[0-9a-fA-F]{6}$/.test(value));
}

function relativeLuminance(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const lin = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function applyTheme(): void {
  const tg = window.Telegram?.WebApp;
  const prefersDark =
    window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  const scheme: 'light' | 'dark' =
    tg?.colorScheme === 'dark' || (!tg?.colorScheme && prefersDark)
      ? 'dark'
      : 'light';

  const root = document.documentElement;
  root.setAttribute('data-theme', scheme);

  const tp = tg?.themeParams;
  if (!tp) return;

  const fallbackBg = scheme === 'dark' ? '#1c1917' : '#fdfbf7';
  const fallbackSurface = scheme === 'dark' ? '#262220' : '#ffffff';
  const fallbackText = scheme === 'dark' ? '#faf7f2' : '#1c1917';
  const fallbackMuted = scheme === 'dark' ? '#a8a29e' : '#57534e';

  const rawBg = isValidHexColor(tp.bg_color) ? tp.bg_color : null;
  const rawSecondary = isValidHexColor(tp.secondary_bg_color)
    ? tp.secondary_bg_color
    : null;

  // On Telegram, secondary_bg_color is the page canvas and bg_color is the card surface when both exist
  const bg =
    rawBg && rawSecondary && rawBg.toLowerCase() !== rawSecondary.toLowerCase()
      ? rawSecondary
      : (rawBg ?? fallbackBg);

  const surfaceCandidate =
    rawBg && rawSecondary && rawBg.toLowerCase() !== rawSecondary.toLowerCase()
      ? rawBg
      : (rawSecondary ?? fallbackSurface);

  const surface =
    surfaceCandidate.toLowerCase() !== bg.toLowerCase()
      ? surfaceCandidate
      : fallbackSurface;

  const text =
    isValidHexColor(tp.text_color) &&
    contrastRatio(tp.text_color, surface) >= 4.5 &&
    contrastRatio(tp.text_color, bg) >= 4.5
      ? tp.text_color
      : fallbackText;

  const muted =
    isValidHexColor(tp.hint_color) && contrastRatio(tp.hint_color, surface) >= 3.2
      ? tp.hint_color
      : fallbackMuted;

  root.style.setProperty('--bg', bg);
  root.style.setProperty('--surface', surface);
  root.style.setProperty('--text', text);
  root.style.setProperty('--muted', muted);

  try {
    tg?.setBackgroundColor?.(bg);
    tg?.setHeaderColor?.(bg);
  } catch {
    // Older Telegram WebApp clients ignore custom color calls
  }
}

function computeEffectiveNowMs(): number {
  const nowLocal = Date.now();
  if (sync.overrideKind === 'date-pin' && sync.devDateOverride) {
    return resolveDevDateOverride(sync.devDateOverride, nowLocal + sync.serverOffsetMs)
      .timestampMs;
  }
  if (sync.overrideKind === 'instant') {
    const elapsed = Math.max(0, nowLocal - sync.anchorLocalMs);
    return sync.anchorEffectiveMs + elapsed;
  }
  return nowLocal + sync.serverOffsetMs;
}

function render(state: ChallengeState): void {
  const addisClock = getEl<HTMLSpanElement>('addis-clock');
  addisClock.textContent = `EAT ${state.addisTime}`;

  const devBadge = getEl<HTMLSpanElement>('dev-badge');
  devBadge.hidden = sync.overrideKind === 'none';

  const viewBefore = getEl<HTMLElement>('view-before');
  const viewActive = getEl<HTMLElement>('view-active');
  const viewComplete = getEl<HTMLElement>('view-complete');

  viewBefore.hidden = state.phase !== 'before';
  viewActive.hidden = state.phase !== 'active';
  viewComplete.hidden = state.phase !== 'complete';

  if (state.phase === 'before') {
    const count = state.daysUntilStart ?? 0;
    getEl<HTMLSpanElement>('before-days-num').textContent = String(count);
    getEl<HTMLSpanElement>('before-days-unit').textContent =
      count === 1 ? 'day' : 'days';
    getEl<HTMLHeadingElement>('before-headline').textContent =
      `Challenge starts in ${formatDayCount(count, 'day', 'days')}`;
    return;
  }

  if (state.phase === 'active' && state.day !== null && state.daysLeft !== null) {
    const banner = getEl<HTMLDivElement>('started-banner');
    banner.hidden = !state.showStartedBanner;

    getEl<HTMLSpanElement>('active-date-label').textContent = state.addisDate;
    getEl<HTMLHeadingElement>('active-day-title').textContent =
      `Day ${state.day} of ${state.totalDays}`;
    getEl<HTMLSpanElement>('active-days-left').textContent =
      `${formatDayCount(state.daysLeft, 'day', 'days')} left`;

    const pctText = `${String(state.progressPercent).replace(/\.0$/, '')}% elapsed`;
    getEl<HTMLSpanElement>('active-percent-label').textContent = pctText;

    const fill = getEl<HTMLDivElement>('progress-bar-fill');
    fill.style.width = `${state.progressPercent}%`;
    getEl<HTMLDivElement>('progress-bar-track').setAttribute(
      'aria-valuenow',
      String(Math.round(state.progressPercent)),
    );

    getEl<HTMLParagraphElement>('today-message-text').textContent =
      getFormattedDayMessage(state.day);
  }
}

let lastRenderedKey = '';

function updateView(): void {
  const effectiveNow = computeEffectiveNowMs();
  const state = getChallengeState(effectiveNow);
  const key = `${state.phase}|${state.addisDate}|${state.addisTime}|${sync.overrideKind}`;
  if (key !== lastRenderedKey) {
    lastRenderedKey = key;
    render(state);
  }
}

async function fetchRuntimeConfig(): Promise<void> {
  try {
    const response = await fetch('/api/runtime', { cache: 'no-store' });
    if (!response.ok) return;
    const data = (await response.json()) as RuntimeConfigResponse;
    const nowLocal = Date.now();
    sync.devDateOverride = data.devDateOverride;
    sync.overrideKind = data.overrideKind;
    sync.anchorEffectiveMs = data.effectiveTimestampMs;
    sync.anchorLocalMs = nowLocal;
    sync.serverOffsetMs =
      Math.abs(data.serverRealTimestampMs - nowLocal) > 5000
        ? data.serverRealTimestampMs - nowLocal
        : 0;
    lastRenderedKey = '';
    updateView();
  } catch {
    // Offline or standalone static preview continues seamlessly with client Addis calculation
  }
}

function scheduleMinuteAndMidnightTicks(): void {
  // Periodic minute check + tighter tick near midnight Addis time
  const scheduleNext = () => {
    const effectiveNow = computeEffectiveNowMs();
    const parts = getAddisDateParts(effectiveNow);
    const msUntilNextMinute = (60 - parts.second) * 1000 - (effectiveNow % 1000) + 50;
    const delay = Math.min(Math.max(msUntilNextMinute, 500), 60_000);

    window.setTimeout(() => {
      updateView();
      scheduleNext();
    }, delay);
  };

  scheduleNext();
  // Safety interval every 60 seconds as required
  window.setInterval(updateView, 60_000);
}

function bootstrap(): void {
  const tg = window.Telegram?.WebApp;
  if (tg) {
    try {
      tg.ready();
      tg.expand();
      tg.onEvent?.('themeChanged', applyTheme);
    } catch {
      // Ignore Telegram SDK initialization issues outside WebView
    }
  }

  applyTheme();

  if (window.matchMedia) {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener?.('change', applyTheme);
  }

  updateView();
  void fetchRuntimeConfig();
  scheduleMinuteAndMidnightTicks();

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      updateView();
      void fetchRuntimeConfig();
    }
  });

  window.addEventListener('focus', () => {
    updateView();
  });

  // Expose Addis offset constant reference to avoid unused import lint if needed
  void ADDIS_OFFSET_MS;
}

bootstrap();
