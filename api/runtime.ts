import { readEnvConfig } from '../src/server/config.js';
import { handleRuntimeRequest } from '../src/server/handlers.js';

export async function GET(): Promise<Response> {
  return handleRuntimeRequest(readEnvConfig());
}
