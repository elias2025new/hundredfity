export interface AppConfig {
  botToken: string;
  databaseUrl: string;
  cronSecret?: string;
  adminChatId?: string;
  miniAppUrl?: string;
  devDateOverride?: string;
  telegramWebhookSecret?: string;
}

export interface Subscriber {
  chat_id: string;
  first_name: string;
  joined_at: string;
  active: boolean;
  last_sent_day: number | null;
}

export interface TelegramUser {
  id: number;
  first_name?: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type: string;
  first_name?: string;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
}
