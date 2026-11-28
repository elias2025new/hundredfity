import { createPostgresSubscriberStore } from '../src/db.js';
import { readEnvConfig } from '../src/server/config.js';
import { handleWebhookRequest } from '../src/server/handlers.js';

export async function POST(request: Request): Promise<Response> {
  return handleWebhookRequest(
    request,
    readEnvConfig(),
    createPostgresSubscriberStore,
  );
}
