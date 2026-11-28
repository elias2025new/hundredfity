import { getFormattedDayMessage } from './data/messages.js';
import type { SubscriberStore } from './db.js';
import { getChallengeState, getEffectiveNowMs } from './lib/challenge.js';
import {
  buildOpenCounterMarkup,
  resolveMiniAppUrl,
  type TelegramClient,
} from './telegram.js';
import type { AppConfig } from './types.js';

const BATCH_SIZE = 25;
const BATCH_DELAY_MS = 1050;

export interface BroadcastSummary {
  status: 'skipped' | 'completed';
  phase: string;
  addisDate: string;
  day: number | null;
  attempted: number;
  sent: number;
  blocked: number;
  failed: number;
}

export interface BroadcastOptions {
  sleep?: (ms: number) => Promise<void>;
  requestUrl?: string;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runDailyBroadcast(
  config: AppConfig,
  store: SubscriberStore,
  telegram: TelegramClient,
  options: BroadcastOptions = {},
): Promise<BroadcastSummary> {
  const sleep = options.sleep ?? defaultSleep;
  const nowMs = getEffectiveNowMs(config.devDateOverride);
  const state = getChallengeState(nowMs);

  if (state.phase !== 'active' || state.day === null) {
    console.log(
      `[scheduler] Skipping broadcast on ${state.addisDate} EAT (phase=${state.phase})`,
    );
    return {
      status: 'skipped',
      phase: state.phase,
      addisDate: state.addisDate,
      day: null,
      attempted: 0,
      sent: 0,
      blocked: 0,
      failed: 0,
    };
  }

  const day = state.day;
  const hasDevOverride = Boolean(config.devDateOverride?.trim());
  const subscribers = await store.listPendingSubscribersForDay(day, hasDevOverride);

  if (subscribers.length === 0) {
    console.log(`[scheduler] Day ${day}: no pending active subscribers.`);
    return {
      status: 'completed',
      phase: state.phase,
      addisDate: state.addisDate,
      day,
      attempted: 0,
      sent: 0,
      blocked: 0,
      failed: 0,
    };
  }

  const messageText = getFormattedDayMessage(day);
  const miniAppUrl = resolveMiniAppUrl(config.miniAppUrl, options.requestUrl);
  const replyMarkup = buildOpenCounterMarkup(miniAppUrl);
  if (!replyMarkup) {
    console.warn(
      '[scheduler] MINI_APP_URL is missing or not HTTPS; sending without Open Counter button.',
    );
  }

  let sent = 0;
  let blocked = 0;
  let failed = 0;

  for (let i = 0; i < subscribers.length; i += BATCH_SIZE) {
    const batch = subscribers.slice(i, i + BATCH_SIZE);

    const results = await Promise.allSettled(
      batch.map(async (subscriber) => {
        let result = await telegram.sendMessage({
          chatId: subscriber.chat_id,
          text: messageText,
          replyMarkup,
        });

        if (!result.ok && result.status === 429 && result.retryAfterSeconds) {
          const waitMs = Math.ceil((result.retryAfterSeconds + 0.25) * 1000);
          console.warn(
            `[scheduler] Rate limited sending Day ${day} to ${subscriber.chat_id}; waiting ${waitMs}ms`,
          );
          await sleep(waitMs);
          result = await telegram.sendMessage({
            chatId: subscriber.chat_id,
            text: messageText,
            replyMarkup,
          });
        }

        if (result.ok) {
          await store.setLastSentDay(subscriber.chat_id, day);
          return 'sent' as const;
        }

        if (result.blocked) {
          await store.markSubscriberInactive(subscriber.chat_id);
          console.warn(
            `[scheduler] Marked ${subscriber.chat_id} inactive (Telegram ${result.status})`,
          );
          return 'blocked' as const;
        }

        console.error(
          `[scheduler] Failed Day ${day} for ${subscriber.chat_id}: status=${result.status} ${result.description ?? ''}`,
        );
        return 'failed' as const;
      }),
    );

    for (const outcome of results) {
      if (outcome.status === 'fulfilled') {
        if (outcome.value === 'sent') sent += 1;
        else if (outcome.value === 'blocked') blocked += 1;
        else failed += 1;
      } else {
        failed += 1;
        console.error('[scheduler] Unexpected error in batch:', outcome.reason);
      }
    }

    if (i + BATCH_SIZE < subscribers.length) {
      await sleep(BATCH_DELAY_MS);
    }
  }

  console.log(
    `[scheduler] Day ${day} (${state.addisDate} EAT) complete: attempted=${subscribers.length}, sent=${sent}, blocked=${blocked}, failed=${failed}`,
  );

  return {
    status: 'completed',
    phase: state.phase,
    addisDate: state.addisDate,
    day,
    attempted: subscribers.length,
    sent,
    blocked,
    failed,
  };
}
