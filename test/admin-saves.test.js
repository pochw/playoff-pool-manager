// test/admin-saves.test.js — a failed admin save says why, and is marked so the page can show it.

import { test, afterEach } from 'node:test';
import assert from 'node:assert';
import { ApiRepository } from '../src/data/apiRepository.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const answer = (status, body) => { globalThis.fetch = async () => new Response(JSON.stringify(body), { status }); };
const repo = new ApiRepository();

test('a failed save is marked unsaved and says why', async () => {
  answer(403, { error: 'Admin only' });
  await assert.rejects(repo.saveConfig({}), { unsaved: true, code: 403, message: /logged out/ });
  answer(400, { error: 'Those settings are incomplete.' });
  await assert.rejects(repo.saveConfig({}), { unsaved: true, message: 'Those settings are incomplete.' });
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(repo.setPlayerScore('WC', 'allen', '3'), { unsaved: true, message: /No connection/ });
});

test('a failed read is not called a failed save', async () => {
  answer(500, { error: 'Server error' });
  await assert.rejects(repo.getConfig(), { unsaved: false, message: 'Server error' });
});
