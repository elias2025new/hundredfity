import messagesData from './messages.json' with { type: 'json' };
import { CHALLENGE_TOTAL_DAYS, renderMessageTemplate } from '../lib/challenge.js';

const MESSAGES: Record<string, string> = messagesData;

export function getRawDayMessage(day: number): string {
  if (!Number.isInteger(day) || day < 1 || day > CHALLENGE_TOTAL_DAYS) {
    throw new Error(`Day must be between 1 and ${CHALLENGE_TOTAL_DAYS}. Received: ${day}`);
  }
  const msg = MESSAGES[String(day)];
  if (!msg) {
    throw new Error(`Missing message for day ${day}`);
  }
  return msg;
}

export function getFormattedDayMessage(day: number): string {
  return renderMessageTemplate(getRawDayMessage(day), day);
}

export { MESSAGES };
