export interface InlineKeyboardMarkup {
  inline_keyboard: Array<
    Array<{
      text: string;
      web_app?: { url: string };
    }>
  >;
}

export interface SendMessageOptions {
  chatId: string;
  text: string;
  replyMarkup?: InlineKeyboardMarkup;
}

export interface TelegramSendResult {
  ok: boolean;
  status: number;
  blocked: boolean;
  retryAfterSeconds?: number;
  description?: string;
}

export interface TelegramClient {
  sendMessage(options: SendMessageOptions): Promise<TelegramSendResult>;
}

interface TelegramApiResponse {
  ok?: boolean;
  error_code?: number;
  description?: string;
  parameters?: {
    retry_after?: number;
  };
}

export function buildOpenCounterMarkup(
  miniAppUrl?: string | null,
): InlineKeyboardMarkup | undefined {
  const url = miniAppUrl?.trim();
  if (!url || !/^https:\/\//i.test(url)) {
    return undefined;
  }
  return {
    inline_keyboard: [
      [
        {
          text: 'Open Counter',
          web_app: { url },
        },
      ],
    ],
  };
}

export function resolveMiniAppUrl(
  configuredUrl?: string | null,
  requestUrl?: string,
): string | null {
  const explicit = configuredUrl?.trim();
  if (explicit && /^https:\/\//i.test(explicit)) {
    return explicit;
  }
  if (requestUrl) {
    try {
      const parsed = new URL(requestUrl);
      if (parsed.protocol === 'https:') {
        return `${parsed.origin}/`;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function createTelegramClient(
  botToken: string,
  fetchFn: typeof fetch = fetch,
): TelegramClient {
  const endpoint = `https://api.telegram.org/bot${botToken}/sendMessage`;

  return {
    async sendMessage({ chatId, text, replyMarkup }: SendMessageOptions) {
      try {
        const body: Record<string, unknown> = {
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
        };
        if (replyMarkup) {
          body.reply_markup = replyMarkup;
        }

        const response = await fetchFn(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });

        let payload: TelegramApiResponse | null = null;
        try {
          payload = (await response.json()) as TelegramApiResponse;
        } catch {
          payload = null;
        }

        const status = payload?.error_code ?? response.status;
        const description = payload?.description ?? response.statusText;
        const blocked =
          status === 403 ||
          (typeof description === 'string' &&
            description.toLowerCase().includes('forbidden'));

        if (response.ok && payload?.ok !== false) {
          return {
            ok: true,
            status: response.status,
            blocked: false,
          };
        }

        return {
          ok: false,
          status,
          blocked,
          retryAfterSeconds: payload?.parameters?.retry_after,
          description,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          ok: false,
          status: 0,
          blocked: false,
          description: message,
        };
      }
    },
  };
}
