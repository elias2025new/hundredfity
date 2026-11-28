import assert from 'node:assert/strict';
import test from 'node:test';
import messagesData from '../src/data/messages.json' with { type: 'json' };
import tonesData from '../src/data/message-tones.json' with { type: 'json' };
import { CHALLENGE_TOTAL_DAYS, renderMessageTemplate } from '../src/lib/challenge.js';

const MAX_LENGTH = 280;
const BANNED_CLICHES = [
  'rise and grind',
  'hustle harder',
  'crush it',
  'unlock your potential',
  'sky is the limit',
  'stay hungry',
  '10x',
  'make it happen',
  'you got this',
  'work smart not hard',
  'no pain no gain',
];

function countEmojis(text: string): number {
  const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
  let count = 0;
  for (const { segment } of segmenter.segment(text)) {
    if (/\p{Extended_Pictographic}/u.test(segment)) {
      count += 1;
    }
  }
  return count;
}

function normalizeWords(text: string, count: number): string {
  return text
    .toLowerCase()
    .replace(/[—–-]/g, ' ')
    .replace(/[^a-z0-9\s']/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, count)
    .join(' ');
}

test('messages.json has exactly 90 unique valid messages', () => {
  const messages = messagesData as Record<string, string>;
  const keys = Object.keys(messages);
  assert.equal(keys.length, CHALLENGE_TOTAL_DAYS, 'Must have exactly 90 messages');

  const rawSeen = new Set<string>();
  const renderedSeen = new Set<string>();
  const opening3Seen = new Set<string>();

  for (let day = 1; day <= CHALLENGE_TOTAL_DAYS; day += 1) {
    const key = String(day);
    assert.ok(Object.hasOwn(messages, key), `Missing key "${key}"`);
    const template = messages[key]!;
    assert.equal(typeof template, 'string');
    assert.ok(template.trim().length > 0, `Day ${day} is empty`);

    // Must mention 150,000 ETB goal
    assert.ok(
      template.includes('150,000 ETB'),
      `Day ${day} does not mention "150,000 ETB"`,
    );

    // Must include {day} or {daysLeft} placeholder and no unknown placeholders
    assert.ok(
      template.includes('{day}') || template.includes('{daysLeft}'),
      `Day ${day} must include {day} or {daysLeft}`,
    );
    const unknownPlaceholders = [...template.matchAll(/\{([^}]+)\}/g)]
      .map((m) => m[1])
      .filter((name) => name !== 'day' && name !== 'daysLeft');
    assert.deepEqual(
      unknownPlaceholders,
      [],
      `Day ${day} has unexpected placeholders: ${unknownPlaceholders.join(', ')}`,
    );

    const rendered = renderMessageTemplate(template, day);

    // Length check
    assert.ok(
      rendered.length <= MAX_LENGTH,
      `Day ${day} exceeds ${MAX_LENGTH} chars (${rendered.length}): ${rendered}`,
    );

    // Emoji-free check
    const emojiCount = countEmojis(rendered);
    assert.equal(
      emojiCount,
      0,
      `Day ${day} has ${emojiCount} emoji(s) (must be 0): ${rendered}`,
    );

    // Uniqueness checks
    assert.ok(!rawSeen.has(template), `Duplicate template on Day ${day}`);
    assert.ok(!renderedSeen.has(rendered), `Duplicate rendered message on Day ${day}`);
    rawSeen.add(template);
    renderedSeen.add(rendered);

    const opening3 = normalizeWords(rendered, 3);
    assert.ok(
      !opening3Seen.has(opening3),
      `Day ${day} shares opening 3-word phrase "${opening3}" with an earlier message`,
    );
    opening3Seen.add(opening3);

    // Cliche check
    const lower = rendered.toLowerCase();
    for (const cliche of BANNED_CLICHES) {
      assert.ok(
        !lower.includes(cliche),
        `Day ${day} contains banned cliche "${cliche}"`,
      );
    }
  }

  // Day 1 launch check
  const day1 = renderMessageTemplate(messages['1']!, 1).toLowerCase();
  assert.ok(
    day1.includes('day 1 of 90') && (day1.includes('begins') || day1.includes('starts')),
    'Day 1 message must clearly announce the launch today',
  );
});

test('message tones are balanced (~1/3 each) and never repeat >2 days in a row', () => {
  const tones = tonesData as Record<string, string>;
  const counts: Record<string, number> = {
    'tough-love': 0,
    'calm-encouraging': 0,
    'firm-but-kind': 0,
  };

  let prevTone = '';
  let streak = 0;

  for (let day = 1; day <= CHALLENGE_TOTAL_DAYS; day += 1) {
    const tone = tones[String(day)];
    assert.ok(
      tone === 'tough-love' ||
        tone === 'calm-encouraging' ||
        tone === 'firm-but-kind',
      `Invalid tone "${tone}" on Day ${day}`,
    );
    counts[tone] = (counts[tone] ?? 0) + 1;

    if (tone === prevTone) {
      streak += 1;
    } else {
      prevTone = tone;
      streak = 1;
    }
    assert.ok(
      streak <= 2,
      `Tone "${tone}" repeats ${streak} days in a row ending on Day ${day}`,
    );
  }

  assert.equal(counts['tough-love'], 30);
  assert.equal(counts['calm-encouraging'], 30);
  assert.equal(counts['firm-but-kind'], 30);
});
