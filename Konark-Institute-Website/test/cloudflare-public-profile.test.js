import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const step = fs.readFileSync(new URL('../src/step15.js', import.meta.url), 'utf8');
const home = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const homeScript = fs.readFileSync(new URL('../scripts/home-leaderboard.js', import.meta.url), 'utf8');
const page = fs.readFileSync(new URL('../student/public-profile.html', import.meta.url), 'utf8');

test('public profile route is handled before student authentication', () => {
  const route = step.indexOf('const publicProfileMatch');
  const auth = step.indexOf('const user = await verifyAuthToken');
  assert.ok(route >= 0 && auth > route);
});

test('public profile API only returns explicitly public active student profiles', () => {
  assert.match(step, /ss\.visibility = 'PUBLIC'/);
  assert.match(step, /s\.status = 'ACTIVE'/);
  assert.match(step, /s\.student_status = 'ACTIVE'/);
  assert.match(step, /u\.status = 'ACTIVE' AND u\.role = 'STUDENT'/);
  assert.match(step, /WHERE s\.student_id = \?/);
  assert.match(step, /student\.profile_photo/);
  const routeStart = step.indexOf('const publicProfileMatch');
  const authStart = step.indexOf('const user = await verifyAuthToken');
  assert.ok(routeStart >= 0 && authStart > routeStart);
  const routeBlock = step.slice(routeStart, authStart);
  assert.doesNotMatch(routeBlock, /email|phone/i);
});

test('home leaderboard links to the separate public profile page', () => {
  assert.match(home + homeScript, /student\/public-profile\.html\?studentId=/);
  assert.doesNotMatch(home, /student\/social\.html\?studentId=/);
});

test('public profile page uses the public API and safe text rendering', () => {
  assert.match(page, /\/api\/social\/public-profile\//);
  assert.match(page, /textContent/);
  assert.match(page, /This profile is private or unavailable/);
});
