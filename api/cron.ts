import { createPostgresSubscriberStore } from '../src/db.js';
import { readEnvConfig } from '../src/server/config.js';
import { handleCronRequest } from '../src/server/handlers.js';

export async function GET(request: Request): Promise<Response> {
  return handleCronRequest(
    request,
    readEnvConfig(),
    createPostgresSubscriberStore,
  );
}
