import { getFormattedDayMessage } from './data/messages.js';
import type { SubscriberStore } from './db.js';
import {
  CHALLENGE_GOAL_ETB,
  CHALLENGE_NAME,
  CHALLENGE_RANGE_DISPLAY,
  CHALLENGE_START_DISPLAY,
  CHALLENGE_TOTAL_DAYS,
  formatDayCount,
  getChallengeState,
  getEffectiveNowMs,
} from './lib/challenge.js';
import {
  buildOpenCounterMarkup,
  resolveMiniAppUrl,
  type TelegramClient,
  type TelegramSendResult,
} from './telegram.js';
import type { AppConfig, TelegramUpdate } from './types.js';

interface ParsedCommand {
  command: string;
  arg: string;
}

function parseCommand(text?: string): ParsedCommand | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return null;
  const [rawHead = '', ...rest] = trimmed.split(/\s+/);
  const command = rawHead.split('@')[0]?.toLowerCase() ?? '';
  return {
    command,
    arg: rest.join(' ').trim(),
  };
}

async function sendWithBlockedCheck(
  store: SubscriberStore,
  telegram: TelegramClient,
  chatId: string,
  text: string,
  miniAppUrl: string | null,
): Promise<TelegramSendResult> {
  const result = await telegram.sendMessage({
    chatId,
    text,
    replyMarkup: buildOpenCounterMarkup(miniAppUrl),
  });

  if (!result.ok) {
    if (result.blocked) {
      await store.markSubscriberInactive(chatId);
      console.warn(`Marked subscriber ${chatId} inactive after 403 from Telegram`);
    } else {
      console.error(
        `Telegram sendMessage failed for chat ${chatId}: status=${result.status} ${result.description ?? ''}`,
      );
    }
  }

  return result;
}

export async function handleTelegramUpdate(
  update: TelegramUpdate,
  config: AppConfig,
  store: SubscriberStore,
  telegram: TelegramClient,
  requestUrl?: string,
): Promise<void> {
  const message = update.message;
  if (!message) return;

  const chatId = String(message.chat.id);
  const firstName = (message.from?.first_name ?? message.chat.first_name ?? '').trim();
  const parsed = parseCommand(message.text);
  const nowMs = getEffectiveNowMs(config.devDateOverride);
  const state = getChallengeState(nowMs);
  const miniAppUrl = resolveMiniAppUrl(config.miniAppUrl, requestUrl);

  if (!parsed) {
    await sendWithBlockedCheck(
      store,
      telegram,
      chatId,
      `Use /today to check today's status, /help for commands, or open the counter below.`,
      miniAppUrl,
    );
    return;
  }

  switch (parsed.command) {
    case '/start': {
      const joinedAtIso = new Date(nowMs).toISOString();
      const { previousLastSentDay } = await store.upsertSubscriber(
        chatId,
        firstName,
        joinedAtIso,
      );
      const greeting = firstName ? `Welcome, ${firstName}!` : 'Welcome!';

      if (state.phase === 'before') {
        const startsIn = formatDayCount(state.daysUntilStart ?? 0, 'day', 'days');
        await sendWithBlockedCheck(
          store,
          telegram,
          chatId,
          `${greeting} You're registered for the ${CHALLENGE_NAME} (${CHALLENGE_GOAL_ETB.toLocaleString('en-US')} ETB goal).\n\nThe challenge starts on December 1, 2026, and your first message arrives at 8:00 AM Addis Ababa time that morning (${startsIn} left).`,
          miniAppUrl,
        );
        return;
      }

      if (state.phase === 'complete') {
        await sendWithBlockedCheck(
          store,
          telegram,
          chatId,
          `${greeting} The ${CHALLENGE_NAME} (${CHALLENGE_RANGE_DISPLAY}) has finished. All 90 days are complete—open the counter to view the final summary.`,
          miniAppUrl,
        );
        return;
      }

      const currentDay = state.day!;
      if (previousLastSentDay === currentDay) {
        await sendWithBlockedCheck(
          store,
          telegram,
          chatId,
          `${greeting} You're active on Day ${currentDay} of ${CHALLENGE_TOTAL_DAYS}. Daily reminders arrive at 8:00 AM Addis Ababa time—use /today anytime to re-read today's message.`,
          miniAppUrl,
        );
        return;
      }

      await sendWithBlockedCheck(
        store,
        telegram,
        chatId,
        `${greeting} You're in for the ${CHALLENGE_NAME} (${CHALLENGE_GOAL_ETB.toLocaleString('en-US')} ETB goal). Daily messages arrive at 8:00 AM Addis Ababa time. Here is today's message:`,
        null,
      );

      const dayText = getFormattedDayMessage(currentDay);
      const daySend = await sendWithBlockedCheck(
        store,
        telegram,
        chatId,
        dayText,
        miniAppUrl,
      );
      if (daySend.ok) {
        await store.setLastSentDay(chatId, currentDay);
      }
      return;
    }

    case '/today': {
      if (state.phase === 'before') {
        const remaining = formatDayCount(state.daysUntilStart ?? 0, 'day', 'days');
        await sendWithBlockedCheck(
          store,
          telegram,
          chatId,
          `The ${CHALLENGE_NAME} hasn't started yet. Challenge begins on ${CHALLENGE_START_DISPLAY} (${remaining} remaining).`,
          miniAppUrl,
        );
        return;
      }

      if (state.phase === 'complete') {
        await sendWithBlockedCheck(
          store,
          telegram,
          chatId,
          `The ${CHALLENGE_NAME} (${CHALLENGE_RANGE_DISPLAY}) is complete. Daily reminders have ended.`,
          miniAppUrl,
        );
        return;
      }

      const dayText = getFormattedDayMessage(state.day!);
      await sendWithBlockedCheck(store, telegram, chatId, dayText, miniAppUrl);
      return;
    }

    case '/stop': {
      await store.markSubscriberInactive(chatId);
      await sendWithBlockedCheck(
        store,
        telegram,
        chatId,
        `You've been unsubscribed from daily 8:00 AM Addis Ababa reminders. Send /start anytime to rejoin.`,
        null,
      );
      return;
    }

    case '/help': {
      await sendWithBlockedCheck(
        store,
        telegram,
        chatId,
        `${CHALLENGE_NAME}\n` +
          `Goal: ${CHALLENGE_GOAL_ETB.toLocaleString('en-US')} ETB across 90 days (${CHALLENGE_RANGE_DISPLAY})\n` +
          `Daily reminder: 8:00 AM Africa/Addis_Ababa\n\n` +
          `Commands:\n` +
          `/start - Join daily reminders\n` +
          `/today - Read today's status or message\n` +
          `/stop - Pause daily reminders\n` +
          `/help - Show this guide`,
        miniAppUrl,
      );
      return;
    }

    case '/testday': {
      const adminChatId = config.adminChatId?.trim();
      if (!adminChatId || chatId !== adminChatId) {
        await sendWithBlockedCheck(
          store,
          telegram,
          chatId,
          `Unauthorized: /testday is restricted to the bot admin.`,
          null,
        );
        return;
      }

      const parsedDay = Number(parsed.arg);
      if (
        !parsed.arg ||
        !Number.isInteger(parsedDay) ||
        parsedDay < 1 ||
        parsedDay > CHALLENGE_TOTAL_DAYS
      ) {
        await sendWithBlockedCheck(
          store,
          telegram,
          chatId,
          `Usage: /testday <1-${CHALLENGE_TOTAL_DAYS}> (for example, /testday 1)`,
          null,
        );
        return;
      }

      const preview = getFormattedDayMessage(parsedDay);
      await sendWithBlockedCheck(store, telegram, chatId, preview, miniAppUrl);
      return;
    }

    default: {
      await sendWithBlockedCheck(
        store,
        telegram,
        chatId,
        `Unknown command. Try /today, /start, /stop, or /help.`,
        miniAppUrl,
      );
    }
  }
}
