import { readEnvConfig } from '../src/server/config.js';
import { handleHealthRequest } from '../src/server/handlers.js';

export async function GET(): Promise<Response> {
  return handleHealthRequest(readEnvConfig());
}
