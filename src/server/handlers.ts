import { handleTelegramUpdate } from '../bot.js';
import { getFormattedDayMessage } from '../data/messages.js';
import type { SubscriberStore } from '../db.js';
import {
  getChallengeState,
  resolveDevDateOverride,
} from '../lib/challenge.js';
import { runDailyBroadcast } from '../scheduler.js';
import { createTelegramClient, type TelegramClient } from '../telegram.js';
import type { AppConfig, TelegramUpdate } from '../types.js';

function jsonResponse(data: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

export function handleHealthRequest(config: AppConfig): Response {
  const resolved = resolveDevDateOverride(config.devDateOverride);
  const state = getChallengeState(resolved.timestampMs);
  return jsonResponse({
    ok: true,
    phase: state.phase,
    addisDate: state.addisDate,
    addisTime: state.addisTime,
    day: state.day,
    devOverrideActive: resolved.kind !== 'none',
    databaseConfigured: Boolean(config.databaseUrl),
    botConfigured: Boolean(config.botToken),
  });
}

export function handleRuntimeRequest(config: AppConfig): Response {
  const resolved = resolveDevDateOverride(config.devDateOverride);
  const state = getChallengeState(resolved.timestampMs);
  const todayMessage =
    state.phase === 'active' && state.day !== null
      ? getFormattedDayMessage(state.day)
      : null;

  return jsonResponse({
    devDateOverride: config.devDateOverride?.trim() || null,
    overrideKind: resolved.kind,
    effectiveTimestampMs: resolved.timestampMs,
    serverRealTimestampMs: Date.now(),
    state,
    todayMessage,
  });
}

export async function handleWebhookRequest(
  request: Request,
  config: AppConfig,
  storeFactory: (databaseUrl: string) => SubscriberStore,
  telegramFactory: (token: string) => TelegramClient = createTelegramClient,
): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  if (config.telegramWebhookSecret) {
    const incomingSecret =
      request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '';
    if (!constantTimeEqual(config.telegramWebhookSecret, incomingSecret)) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }
  }

  if (!config.botToken) {
    console.error('[webhook] BOT_TOKEN is not configured');
    return jsonResponse({ error: 'BOT_TOKEN is not configured' }, 500);
  }

  if (!config.databaseUrl) {
    console.error('[webhook] DATABASE_URL is not configured');
    return jsonResponse({ error: 'DATABASE_URL is not configured' }, 500);
  }

  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  }

  try {
    const store = storeFactory(config.databaseUrl);
    const telegram = telegramFactory(config.botToken);
    await handleTelegramUpdate(update, config, store, telegram, request.url);
  } catch (error) {
    console.error('[webhook] Error processing update:', error);
  }

  // Always return 200 after accepting a valid update so Telegram does not retry-loop
  return jsonResponse({ ok: true }, 200);
}

export async function handleCronRequest(
  request: Request,
  config: AppConfig,
  storeFactory: (databaseUrl: string) => SubscriberStore,
  telegramFactory: (token: string) => TelegramClient = createTelegramClient,
  isVercelProd: boolean = process.env.VERCEL === '1',
): Promise<Response> {
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  if (config.cronSecret) {
    const authHeader = request.headers.get('authorization') ?? '';
    const expected = `Bearer ${config.cronSecret}`;
    if (!constantTimeEqual(expected, authHeader)) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }
  } else if (isVercelProd) {
    console.error('[cron] CRON_SECRET must be configured on Vercel');
    return jsonResponse({ error: 'CRON_SECRET is not configured' }, 500);
  }

  if (!config.botToken) {
    console.error('[cron] BOT_TOKEN is not configured');
    return jsonResponse({ error: 'BOT_TOKEN is not configured' }, 500);
  }

  if (!config.databaseUrl) {
    console.error('[cron] DATABASE_URL is not configured');
    return jsonResponse({ error: 'DATABASE_URL is not configured' }, 500);
  }

  const store = storeFactory(config.databaseUrl);
  const telegram = telegramFactory(config.botToken);
  const summary = await runDailyBroadcast(config, store, telegram, {
    requestUrl: request.url,
  });

  return jsonResponse({ ok: true, summary }, 200);
}
