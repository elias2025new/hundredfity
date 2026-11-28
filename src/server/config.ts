import type { AppConfig } from '../types.js';

export function readEnvConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const productionHost = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const autoMiniAppUrl = productionHost
    ? `https://${productionHost.replace(/^https?:\/\//i, '')}/`
    : undefined;

  return {
    botToken: env.BOT_TOKEN?.trim() ?? '',
    databaseUrl: env.DATABASE_URL?.trim() ?? '',
    cronSecret: env.CRON_SECRET?.trim() || undefined,
    adminChatId: env.ADMIN_CHAT_ID?.trim() || undefined,
    miniAppUrl: env.MINI_APP_URL?.trim() || autoMiniAppUrl,
    devDateOverride: env.DEV_DATE_OVERRIDE?.trim() || undefined,
    telegramWebhookSecret: env.TELEGRAM_WEBHOOK_SECRET?.trim() || undefined,
  };
}
