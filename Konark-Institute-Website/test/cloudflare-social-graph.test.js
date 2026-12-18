import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync('src/step15.js', 'utf8');
const index = fs.readFileSync('src/index.js', 'utf8');
const migration = fs.readFileSync('migrations/0024_student_social_graph.sql', 'utf8');

test('Patch 13 social graph handler is wired into the Worker', () => {
  assert.match(index, /import \{ handleStep15 \} from "\.\/step15\.js";/);
  assert.match(index, /await handleStep15\(\{ request, env, path, url, corsHeaders, verifyAuthToken \}\)/);
});

test('social graph requires authenticated active student ownership', () => {
  assert.match(source, /user\.role !== 'STUDENT'/);
  assert.match(source, /JOIN d1_user u ON u\.id = s\.user_id AND u\.status = 'ACTIVE' AND u\.role = 'STUDENT'/);
  assert.match(source, /WHERE s\.user_id = \? AND s\.status = 'ACTIVE' AND s\.student_status = 'ACTIVE'/);
});

test('follow operations prevent self-follow and duplicate active requests', () => {
  assert.match(source, /target\.id === me\.id/);
  assert.match(source, /existing\?\.status === 'ACCEPTED' \|\| existing\?\.status === 'REQUESTED'/);
  assert.match(migration, /UNIQUE \(follower_student_id, followed_student_id\)/);
});

test('private accounts require accepted follow relationships to view profiles and lists', () => {
  assert.match(migration, /visibility TEXT NOT NULL DEFAULT 'PRIVATE'/);
  assert.match(source, /\(settings\?\.visibility \|\| 'PRIVATE'\) === 'PUBLIC'/);
  assert.match(source, /return edge\?\.status === 'ACCEPTED'/);
  assert.match(source, /profilePrivate: true/);
});

test('follow requests can only be moderated by their intended recipient', () => {
  assert.match(source, /WHERE id = \? AND followed_student_id = \? AND status = 'REQUESTED'/);
  assert.match(source, /action === 'ACCEPT' \? 'ACCEPTED' : 'REJECTED'/);
});

test('migration enforces relationship integrity and lookup indexes', () => {
  assert.match(migration, /CHECK \(follower_student_id <> followed_student_id\)/);
  assert.match(migration, /FOREIGN KEY \(follower_student_id\) REFERENCES d1_student\(id\)/);
  assert.match(migration, /FOREIGN KEY \(followed_student_id\) REFERENCES d1_student\(id\)/);
  assert.match(migration, /ix_d1_student_follow_followers/);
  assert.match(migration, /ix_d1_student_follow_following/);
});
