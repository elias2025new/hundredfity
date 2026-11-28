import assert from 'node:assert/strict';
import test from 'node:test';
import { handleTelegramUpdate } from '../src/bot.js';
import { getFormattedDayMessage } from '../src/data/messages.js';
import type { SubscriberStore } from '../src/db.js';
import { runDailyBroadcast } from '../src/scheduler.js';
import {
  handleCronRequest,
  handleHealthRequest,
  handleRuntimeRequest,
  handleWebhookRequest,
} from '../src/server/handlers.js';
import type { SendMessageOptions, TelegramClient, TelegramSendResult } from '../src/telegram.js';
import type { AppConfig, Subscriber } from '../src/types.js';

class MemorySubscriberStore implements SubscriberStore {
  public readonly rows = new Map<string, Subscriber>();

  async getSubscriber(chatId: string): Promise<Subscriber | null> {
    const row = this.rows.get(chatId);
    return row ? { ...row } : null;
  }

  async upsertSubscriber(
    chatId: string,
    firstName: string,
    joinedAtIso: string,
  ): Promise<{ previousLastSentDay: number | null; subscriber: Subscriber }> {
    const existing = this.rows.get(chatId);
    const previousLastSentDay = existing?.last_sent_day ?? null;

    if (existing) {
      existing.first_name = firstName !== '' ? firstName : existing.first_name;
      existing.active = true;
      return { previousLastSentDay, subscriber: { ...existing } };
    }

    const created: Subscriber = {
      chat_id: chatId,
      first_name: firstName,
      joined_at: joinedAtIso,
      active: true,
      last_sent_day: null,
    };
    this.rows.set(chatId, created);
    return { previousLastSentDay: null, subscriber: { ...created } };
  }

  async markSubscriberInactive(chatId: string): Promise<void> {
    const existing = this.rows.get(chatId);
    if (existing) existing.active = false;
  }

  async setLastSentDay(chatId: string, day: number): Promise<void> {
    const existing = this.rows.get(chatId);
    if (existing) existing.last_sent_day = day;
  }

  async listPendingSubscribersForDay(
    day: number,
    allowOutOfOrderDevOverride: boolean = false,
  ): Promise<Subscriber[]> {
    return [...this.rows.values()]
      .filter((row) => {
        if (!row.active) return false;
        if (row.last_sent_day === null) return true;
        return allowOutOfOrderDevOverride
          ? row.last_sent_day !== day
          : row.last_sent_day < day;
      })
      .sort(
        (a, b) =>
          a.joined_at.localeCompare(b.joined_at) ||
          a.chat_id.localeCompare(b.chat_id),
      )
      .map((row) => ({ ...row }));
  }
}

function createTestContext(overrides: Partial<AppConfig> = {}) {
  const store = new MemorySubscriberStore();
  const config: AppConfig = {
    botToken: 'test-token',
    databaseUrl: 'postgres://memory/test',
    cronSecret: 'cron-secret-123456',
    adminChatId: '999',
    miniAppUrl: 'https://challenge-app.vercel.app/',
    ...overrides,
  };
  return { config, store };
}

function createMockTelegram(
  handler?: (opts: SendMessageOptions, attempt: number) => TelegramSendResult,
): { client: TelegramClient; sent: SendMessageOptions[] } {
  const sent: SendMessageOptions[] = [];
  const attempts = new Map<string, number>();

  const client: TelegramClient = {
    async sendMessage(opts) {
      sent.push(opts);
      const count = (attempts.get(opts.chatId) ?? 0) + 1;
      attempts.set(opts.chatId, count);
      if (handler) {
        return handler(opts, count);
      }
      return { ok: true, status: 200, blocked: false };
    },
  };

  return { client, sent };
}

test('/start and /today before Dec 1 send no day message and register user', async () => {
  const { config, store } = createTestContext({ devDateOverride: '2026-11-28' });
  const { client, sent } = createMockTelegram();

  await handleTelegramUpdate(
    {
      update_id: 1,
      message: {
        message_id: 1,
        from: { id: 101, first_name: 'Abebe' },
        chat: { id: 101, type: 'private' },
        text: '/start',
      },
    },
    config,
    store,
    client,
  );

  const sub = store.rows.get('101');
  assert.ok(sub);
  assert.equal(sub.active, true);
  assert.equal(sub.first_name, 'Abebe');
  assert.equal(sub.last_sent_day, null);

  assert.equal(sent.length, 1);
  assert.match(sent[0]!.text, /Welcome, Abebe!/);
  assert.match(sent[0]!.text, /150,000 ETB in 3 months/);
  assert.match(sent[0]!.text, /Starts Dec 1 at 8:00 AM Addis time/);
  assert.match(sent[0]!.text, /Let's get it\./);
  assert.equal(sent[0]!.replyMarkup?.inline_keyboard[0]?.[0]?.text, 'Open Counter');

  await handleTelegramUpdate(
    {
      update_id: 2,
      message: {
        message_id: 2,
        from: { id: 101, first_name: 'Abebe' },
        chat: { id: 101, type: 'private' },
        text: '/today',
      },
    },
    config,
    store,
    client,
  );

  assert.equal(sent.length, 2);
  assert.match(sent[1]!.text, /hasn't started yet/i);
  assert.match(sent[1]!.text, /3 days remaining/);
});

test('/start mid-challenge sends welcome + today message immediately and prevents duplicate cron', async () => {
  const { config, store } = createTestContext({ devDateOverride: '2026-12-05' });
  const { client, sent } = createMockTelegram();

  await handleTelegramUpdate(
    {
      update_id: 10,
      message: {
        message_id: 10,
        from: { id: 202, first_name: 'Sara' },
        chat: { id: 202, type: 'private' },
        text: '/start',
      },
    },
    config,
    store,
    client,
  );

  assert.equal(sent.length, 2);
  assert.equal(sent[1]!.text, getFormattedDayMessage(5));
  assert.equal(store.rows.get('202')?.last_sent_day, 5);

  const cronResult = await runDailyBroadcast(config, store, client);
  assert.equal(cronResult.attempted, 0);
  assert.equal(sent.length, 2);
});

test('/stop unsubscribes user and /testday is restricted to ADMIN_CHAT_ID', async () => {
  const { config, store } = createTestContext({ devDateOverride: '2026-11-28' });
  const { client, sent } = createMockTelegram();

  await handleTelegramUpdate(
    {
      update_id: 20,
      message: {
        message_id: 20,
        from: { id: 303, first_name: 'Dawit' },
        chat: { id: 303, type: 'private' },
        text: '/start',
      },
    },
    config,
    store,
    client,
  );

  await handleTelegramUpdate(
    {
      update_id: 21,
      message: {
        message_id: 21,
        from: { id: 303, first_name: 'Dawit' },
        chat: { id: 303, type: 'private' },
        text: '/testday 1',
      },
    },
    config,
    store,
    client,
  );
  assert.match(sent[1]!.text, /Unauthorized/);

  await handleTelegramUpdate(
    {
      update_id: 22,
      message: {
        message_id: 22,
        from: { id: 999, first_name: 'Admin' },
        chat: { id: 999, type: 'private' },
        text: '/testday 46',
      },
    },
    config,
    store,
    client,
  );
  assert.equal(sent[2]!.chatId, '999');
  assert.equal(sent[2]!.text, getFormattedDayMessage(46));

  await handleTelegramUpdate(
    {
      update_id: 23,
      message: {
        message_id: 23,
        from: { id: 303, first_name: 'Dawit' },
        chat: { id: 303, type: 'private' },
        text: '/stop',
      },
    },
    config,
    store,
    client,
  );
  assert.equal(store.rows.get('303')?.active, false);
});

test('scheduler skips outside active window, batches by 25, handles 403/429, and is idempotent', async () => {
  const { config, store } = createTestContext({ devDateOverride: '2026-11-30' });
  const sleepCalls: number[] = [];
  const sleep = async (ms: number) => {
    sleepCalls.push(ms);
  };

  for (let i = 1; i <= 30; i += 1) {
    store.rows.set(String(i), {
      chat_id: String(i),
      first_name: `User${i}`,
      joined_at: `2026-11-28T08:00:${String(i).padStart(2, '0')}Z`,
      active: true,
      last_sent_day: null,
    });
  }

  const preStartMock = createMockTelegram();
  const skippedBefore = await runDailyBroadcast(config, store, preStartMock.client, { sleep });
  assert.equal(skippedBefore.status, 'skipped');
  assert.equal(preStartMock.sent.length, 0);

  config.devDateOverride = '2026-12-01';
  const day1Mock = createMockTelegram((opts, attempt) => {
    if (opts.chatId === '5') {
      return { ok: false, status: 403, blocked: true, description: 'Forbidden: bot was blocked by the user' };
    }
    if (opts.chatId === '10' && attempt === 1) {
      return { ok: false, status: 429, blocked: false, retryAfterSeconds: 1, description: 'Too Many Requests' };
    }
    if (opts.chatId === '12' && attempt === 1) {
      return { ok: false, status: 500, blocked: false, description: 'Internal error' };
    }
    return { ok: true, status: 200, blocked: false };
  });

  const day1Run = await runDailyBroadcast(config, store, day1Mock.client, { sleep });
  assert.equal(day1Run.status, 'completed');
  assert.equal(day1Run.day, 1);
  assert.equal(day1Run.attempted, 30);
  assert.equal(day1Run.sent, 28);
  assert.equal(day1Run.blocked, 1);
  assert.equal(day1Run.failed, 1);
  assert.equal(store.rows.get('5')?.active, false);
  assert.equal(store.rows.get('12')?.last_sent_day, null);
  assert.ok(sleepCalls.includes(1050), 'Should pause between 25-message batches');
  assert.ok(sleepCalls.includes(1250), 'Should respect 429 retry_after delay');

  const retryMock = createMockTelegram();
  const retryRun = await runDailyBroadcast(config, store, retryMock.client, { sleep });
  assert.equal(retryRun.attempted, 1);
  assert.equal(retryRun.sent, 1);
  assert.equal(retryMock.sent[0]!.chatId, '12');

  config.devDateOverride = '2027-03-01';
  const afterMock = createMockTelegram();
  const skippedAfter = await runDailyBroadcast(config, store, afterMock.client, { sleep });
  assert.equal(skippedAfter.status, 'skipped');
  assert.equal(afterMock.sent.length, 0);
});

test('HTTP handlers enforce /api/webhook auth, /api/cron CRON_SECRET, and return /api/runtime state', async () => {
  const { config, store } = createTestContext({
    devDateOverride: '2026-12-01',
    telegramWebhookSecret: 'secret-abc',
  });
  const storeFactory = () => store;
  const mockTg = createMockTelegram();
  const telegramFactory = () => mockTg.client;

  const healthRes = handleHealthRequest(config);
  assert.equal(healthRes.status, 200);
  const healthJson = (await healthRes.json()) as { day: number; phase: string; databaseConfigured: boolean };
  assert.equal(healthJson.phase, 'active');
  assert.equal(healthJson.day, 1);
  assert.equal(healthJson.databaseConfigured, true);

  const runtimeRes = handleRuntimeRequest(config);
  assert.equal(runtimeRes.status, 200);
  const runtimeJson = (await runtimeRes.json()) as {
    devDateOverride: string;
    todayMessage: string;
    state: { showStartedBanner: boolean };
  };
  assert.equal(runtimeJson.devDateOverride, '2026-12-01');
  assert.equal(runtimeJson.state.showStartedBanner, true);
  assert.equal(runtimeJson.todayMessage, getFormattedDayMessage(1));

  const unauthWebhook = await handleWebhookRequest(
    new Request('https://example.vercel.app/api/webhook', {
      method: 'POST',
      body: '{}',
    }),
    config,
    storeFactory,
    telegramFactory,
  );
  assert.equal(unauthWebhook.status, 401);

  const badMethod = await handleWebhookRequest(
    new Request('https://example.vercel.app/api/webhook', { method: 'GET' }),
    config,
    storeFactory,
    telegramFactory,
  );
  assert.equal(badMethod.status, 405);

  const unauthCron = await handleCronRequest(
    new Request('https://example.vercel.app/api/cron', { method: 'GET' }),
    config,
    storeFactory,
    telegramFactory,
    true,
  );
  assert.equal(unauthCron.status, 401);

  const missingCronSecretProd = await handleCronRequest(
    new Request('https://example.vercel.app/api/cron', { method: 'GET' }),
    { ...config, cronSecret: undefined },
    storeFactory,
    telegramFactory,
    true,
  );
  assert.equal(missingCronSecretProd.status, 500);

  const validCron = await handleCronRequest(
    new Request('https://example.vercel.app/api/cron', {
      method: 'GET',
      headers: { Authorization: 'Bearer cron-secret-123456' },
    }),
    config,
    storeFactory,
    telegramFactory,
    true,
  );
  assert.equal(validCron.status, 200);
});
