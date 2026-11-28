import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatDayCount,
  getChallengeState,
  getChallengeStateForAddisDate,
  getEffectiveNowMs,
  renderMessageTemplate,
  resolveDevDateOverride,
} from '../src/lib/challenge.js';

test('required 7 calendar test cases in Africa/Addis_Ababa', () => {
  const nov28 = getChallengeStateForAddisDate('2026-11-28');
  assert.equal(nov28.phase, 'before');
  assert.equal(nov28.daysUntilStart, 3);
  assert.equal(nov28.day, null);
  assert.equal(nov28.daysLeft, null);
  assert.equal(nov28.showStartedBanner, false);

  const nov30 = getChallengeStateForAddisDate('2026-11-30');
  assert.equal(nov30.phase, 'before');
  assert.equal(nov30.daysUntilStart, 1);
  assert.equal(formatDayCount(nov30.daysUntilStart!, 'day', 'days'), '1 day');
  assert.equal(nov30.showStartedBanner, false);

  const dec1 = getChallengeStateForAddisDate('2026-12-01');
  assert.equal(dec1.phase, 'active');
  assert.equal(dec1.day, 1);
  assert.equal(dec1.daysLeft, 89);
  assert.equal(dec1.showStartedBanner, true);

  const dec2 = getChallengeStateForAddisDate('2026-12-02');
  assert.equal(dec2.phase, 'active');
  assert.equal(dec2.day, 2);
  assert.equal(dec2.daysLeft, 88);
  assert.equal(dec2.showStartedBanner, false);

  const jan15 = getChallengeStateForAddisDate('2027-01-15');
  assert.equal(jan15.phase, 'active');
  assert.equal(jan15.day, 46);
  assert.equal(jan15.daysLeft, 44);
  assert.equal(jan15.showStartedBanner, false);

  const feb28 = getChallengeStateForAddisDate('2027-02-28');
  assert.equal(feb28.phase, 'active');
  assert.equal(feb28.day, 90);
  assert.equal(feb28.daysLeft, 0);
  assert.equal(feb28.showStartedBanner, false);

  const mar1 = getChallengeStateForAddisDate('2027-03-01');
  assert.equal(mar1.phase, 'complete');
  assert.equal(mar1.day, null);
  assert.equal(mar1.daysLeft, null);
  assert.equal(mar1.showStartedBanner, false);
});

test('midnight transitions use UTC+3 Africa/Addis_Ababa regardless of UTC date', () => {
  // 2026-11-30 20:59:59 UTC == 2026-11-30 23:59:59 EAT (still 1 day before start)
  const oneSecBeforeStart = getChallengeState(Date.parse('2026-11-30T20:59:59Z'));
  assert.equal(oneSecBeforeStart.phase, 'before');
  assert.equal(oneSecBeforeStart.addisDate, '2026-11-30');
  assert.equal(oneSecBeforeStart.daysUntilStart, 1);

  // 2026-11-30 21:00:00 UTC == 2026-12-01 00:00:00 EAT (Day 1 starts!)
  const exactStart = getChallengeState(Date.parse('2026-11-30T21:00:00Z'));
  assert.equal(exactStart.phase, 'active');
  assert.equal(exactStart.addisDate, '2026-12-01');
  assert.equal(exactStart.addisTime, '12:00 AM');
  assert.equal(exactStart.day, 1);
  assert.equal(exactStart.daysLeft, 89);
  assert.equal(exactStart.showStartedBanner, true);

  // 2026-12-01 12:48:00 UTC == 2026-12-01 15:48:00 EAT -> 3:48 PM
  const afternoon = getChallengeState(Date.parse('2026-12-01T12:48:00Z'));
  assert.equal(afternoon.addisTime, '3:48 PM');

  // 2026-12-01 20:59:59 UTC == 2026-12-01 23:59:59 EAT (still Day 1 + banner)
  const endOfDay1 = getChallengeState(Date.parse('2026-12-01T20:59:59Z'));
  assert.equal(endOfDay1.day, 1);
  assert.equal(endOfDay1.showStartedBanner, true);

  // 2026-12-01 21:00:00 UTC == 2026-12-02 00:00:00 EAT (Day 2, banner gone)
  const startOfDay2 = getChallengeState(Date.parse('2026-12-01T21:00:00Z'));
  assert.equal(startOfDay2.day, 2);
  assert.equal(startOfDay2.daysLeft, 88);
  assert.equal(startOfDay2.showStartedBanner, false);

  // 2027-02-28 20:59:59 UTC == 2027-02-28 23:59:59 EAT (Day 90)
  const endOfDay90 = getChallengeState(Date.parse('2027-02-28T20:59:59Z'));
  assert.equal(endOfDay90.phase, 'active');
  assert.equal(endOfDay90.day, 90);
  assert.equal(endOfDay90.daysLeft, 0);

  // 2027-02-28 21:00:00 UTC == 2027-03-01 00:00:00 EAT (complete)
  const exactComplete = getChallengeState(Date.parse('2027-02-28T21:00:00Z'));
  assert.equal(exactComplete.phase, 'complete');
  assert.equal(exactComplete.addisDate, '2027-03-01');
});

test('DEV_DATE_OVERRIDE supports date-only pins, naive Addis datetimes, and zoned ISOs', () => {
  const realMs = Date.parse('2026-11-28T05:00:00Z'); // 08:00 EAT

  const pinned = resolveDevDateOverride('2026-12-01', realMs);
  assert.equal(pinned.kind, 'date-pin');
  const pinnedState = getChallengeState(pinned.timestampMs);
  assert.equal(pinnedState.addisDate, '2026-12-01');
  assert.equal(pinnedState.addisTime, '8:00 AM');
  assert.equal(pinnedState.day, 1);

  const naive = resolveDevDateOverride('2027-02-28T08:00:00', realMs);
  assert.equal(naive.kind, 'instant');
  const naiveState = getChallengeState(naive.timestampMs);
  assert.equal(naiveState.addisDate, '2027-02-28');
  assert.equal(naiveState.addisTime, '8:00 AM');
  assert.equal(naiveState.day, 90);

  const zoned = resolveDevDateOverride('2026-11-30T21:00:00Z', realMs);
  assert.equal(zoned.kind, 'instant');
  assert.equal(getChallengeState(zoned.timestampMs).day, 1);

  assert.equal(getEffectiveNowMs('', realMs), realMs);
  assert.equal(getEffectiveNowMs('not-a-date', realMs), realMs);
});

test('renderMessageTemplate replaces placeholders and rejects out-of-range days', () => {
  assert.equal(
    renderMessageTemplate('Day {day} of 90 ({daysLeft} left) -> {day}', 1),
    'Day 1 of 90 (89 left) -> 1',
  );
  assert.equal(
    renderMessageTemplate('Day {day}, {daysLeft} left', 90),
    'Day 90, 0 left',
  );
  assert.throws(() => renderMessageTemplate('Day {day}', 0));
  assert.throws(() => renderMessageTemplate('Day {day}', 91));
});
