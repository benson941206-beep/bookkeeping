'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../server');

async function withServer(run, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bookkeeping-test-'));
  const dbPath = path.join(dir, 'db.json');
  const server = createServer({ dbPath, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function json(base, pathname, options = {}) {
  const response = await fetch(`${base}${pathname}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const payload = await response.json();
  return { response, payload };
}

test('health, state and homepage are available', async () => {
  await withServer(async (base) => {
    const health = await json(base, '/api/health');
    assert.equal(health.response.status, 200);
    assert.equal(health.payload.ok, true);

    const state = await json(base, '/api/state');
    assert.equal(state.response.status, 200);
    assert.ok(state.payload.accounts.length >= 4);
    assert.ok(state.payload.categories.length >= 10);
    assert.ok(state.payload.transactions.length >= 1);

    const homepage = await fetch(`${base}/`);
    assert.equal(homepage.status, 200);
    const html = await homepage.text();
    assert.match(html, /Bookkeeping/);
    assert.match(html, /firebase-bootstrap\.mjs/);

    const firebaseModule = await fetch(`${base}/firebase-store.mjs`);
    assert.equal(firebaseModule.status, 200);
    assert.match(firebaseModule.headers.get('content-type'), /javascript/);

    const firebaseConfig = await fetch(`${base}/firebase-config.js`);
    assert.equal(firebaseConfig.status, 200);
  });
});

test('creating expense, income and transfer updates balances and report', async () => {
  await withServer(async (base) => {
    await json(base, '/api/reset', {
      method: 'POST',
      body: JSON.stringify({ mode: 'empty' }),
    });

    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-15`;
    const month = date.slice(0, 7);

    const income = await json(base, '/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        type: 'income', date, amount: 10000, accountId: 'acc_bank',
        categoryId: 'cat_salary', merchant: '測試薪資',
      }),
    });
    assert.equal(income.response.status, 201);

    const expense = await json(base, '/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        type: 'expense', date, amount: 250, accountId: 'acc_cash',
        categoryId: 'cat_food', projectId: 'project_daily',
        merchant: '測試午餐', tags: '外食, 測試',
      }),
    });
    assert.equal(expense.response.status, 201);
    assert.deepEqual(expense.payload.tags, ['外食', '測試']);

    const transfer = await json(base, '/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        type: 'transfer', date, amount: 1000,
        accountId: 'acc_bank', toAccountId: 'acc_cash',
      }),
    });
    assert.equal(transfer.response.status, 201);
    assert.equal(transfer.payload.toAmount, 1000);

    const state = await json(base, '/api/state');
    const bank = state.payload.accounts.find((item) => item.id === 'acc_bank');
    const cash = state.payload.accounts.find((item) => item.id === 'acc_cash');
    assert.equal(bank.balance, 9000);
    assert.equal(cash.balance, 750);

    const report = await json(base, `/api/reports?month=${month}`);
    assert.equal(report.payload.income, 10000);
    assert.equal(report.payload.expense, 250);
    assert.equal(report.payload.balance, 9750);
    assert.equal(report.payload.byCategory[0].key, 'cat_food');
  });
});

test('validation rejects invalid transactions and protected account deletion', async () => {
  await withServer(async (base) => {
    const invalid = await json(base, '/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        type: 'expense', date: '2026-02-30', amount: -1, accountId: 'acc_cash',
      }),
    });
    assert.equal(invalid.response.status, 400);

    const sameAccountTransfer = await json(base, '/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        type: 'transfer', date: '2026-12-16', amount: 100,
        accountId: 'acc_cash', toAccountId: 'acc_cash',
      }),
    });
    assert.equal(sameAccountTransfer.response.status, 400);

    const deleteAccount = await json(base, '/api/accounts/acc_bank', { method: 'DELETE' });
    assert.equal(deleteAccount.response.status, 409);
  });
});

test('CSV export contains transaction headers and data', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/export.csv`);
    assert.equal(response.status, 200);
    const csv = await response.text();
    assert.match(csv, /日期/);
    assert.match(csv, /範例：薪資/);
  });
});

test('SQLite data survives server restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bookkeeping-persistence-test-'));
  const dbPath = path.join(dir, 'bookkeeping.sqlite');

  try {
    const first = createServer({ dbPath });
    await new Promise((resolve) => first.listen(0, '127.0.0.1', resolve));
    const firstPort = first.address().port;
    await json(`http://127.0.0.1:${firstPort}`, '/api/reset', {
      method: 'POST',
      body: JSON.stringify({ mode: 'empty' }),
    });
    await json(`http://127.0.0.1:${firstPort}`, '/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        type: 'income',
        date: '2026-12-17',
        amount: 1234,
        accountId: 'acc_bank',
        categoryId: 'cat_salary',
        merchant: '持久化測試',
      }),
    });
    await new Promise((resolve) => first.close(resolve));

    const second = createServer({ dbPath });
    await new Promise((resolve) => second.listen(0, '127.0.0.1', resolve));
    const secondPort = second.address().port;
    const state = await json(`http://127.0.0.1:${secondPort}`, '/api/state');
    assert.equal(state.payload.transactions.length, 1);
    assert.equal(state.payload.transactions[0].merchant, '持久化測試');
    await new Promise((resolve) => second.close(resolve));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('concurrent device writes do not overwrite each other', async () => {
  await withServer(async (base) => {
    await json(base, '/api/reset', {
      method: 'POST',
      body: JSON.stringify({ mode: 'empty' }),
    });

    const transactions = [
      { type: 'expense', date: '2026-12-17', amount: 120, accountId: 'acc_cash', categoryId: 'cat_food', merchant: '裝置 A' },
      { type: 'expense', date: '2026-12-17', amount: 80, accountId: 'acc_cash', categoryId: 'cat_food', merchant: '裝置 B' },
    ];
    const responses = await Promise.all(transactions.map((transaction) => json(base, '/api/transactions', {
      method: 'POST',
      body: JSON.stringify(transaction),
    })));
    assert.ok(responses.every(({ response }) => response.status === 201));

    const state = await json(base, '/api/state');
    assert.deepEqual(
      state.payload.transactions.map((transaction) => transaction.merchant).sort(),
      ['裝置 A', '裝置 B'],
    );
  });
});

test('shared account authentication protects APIs and supports logout', async () => {
  const auth = {
    username: 'test-account',
    password: 'a-strong-test-password',
    sessionSecret: 'test-session-secret-with-at-least-32-characters',
    secureCookies: false,
  };

  await withServer(async (base) => {
    const status = await json(base, '/api/auth/status');
    assert.deepEqual(status.payload, { required: true, authenticated: false });

    const unauthorized = await json(base, '/api/state');
    assert.equal(unauthorized.response.status, 401);

    const invalidLogin = await json(base, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: auth.username, password: 'incorrect-password' }),
    });
    assert.equal(invalidLogin.response.status, 401);

    const login = await json(base, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: auth.username, password: auth.password }),
    });
    assert.equal(login.response.status, 200);
    const setCookie = login.response.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    const cookie = setCookie.split(';')[0];

    const authorized = await json(base, '/api/state', { headers: { Cookie: cookie } });
    assert.equal(authorized.response.status, 200);

    const logout = await json(base, '/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(logout.response.status, 200);

    const afterLogout = await json(base, '/api/state', { headers: { Cookie: cookie } });
    assert.equal(afterLogout.response.status, 401);
  }, { auth });
});

test('network deployment refuses to start without authentication settings', () => {
  assert.throws(
    () => createServer({ requireAuth: true }),
    /APP_USERNAME、APP_PASSWORD 與 SESSION_SECRET/,
  );
});
