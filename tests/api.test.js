import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import shortcutHandler, { __resetShortcutCachesForTest } from '../api/shortcut.js';
import keepaliveHandler from '../api/keepalive.js';

function withMockFetch(fn, metaOverride = null) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input?.url || '';
    if (!url.includes('mock-test.supabase.local')) {
      return originalFetch(input, init);
    }
    let body = {};
    try { body = JSON.parse(init?.body || '{}'); } catch {}
    calls.push({ url, body });

    if (url.endsWith('/rpc/shortcut_get_meta')) {
      const metaPayload =
        typeof metaOverride === 'function'
          ? metaOverride(body, calls)
          : metaOverride || {
              wallets: ['UPI', 'Cash', 'HDFC Bank'],
              categories: ['Food & Drinks', 'Groceries', 'Transport', 'Income & Allowance']
            };
      return new Response(
        JSON.stringify(metaPayload),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/rpc/shortcut_quick_log')) {
      return new Response(
        JSON.stringify({
          amount: body.p_amount,
          wallet_name: body.p_wallet_name,
          category_name: body.p_category_name,
          type: body.p_type,
          currency: '₹',
          new_balance: 2500
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/rpc/keep_alive_ping')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 404 });
  };

  return fn(calls).finally(() => {
    globalThis.fetch = originalFetch;
  });
}

function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    send(b) { this.body = b; return this; },
    json(b) { this.body = b; return this; }
  };
  return res;
}

function makeStreamReq(method, chunks, { headers = {}, query = {} } = {}) {
  const stream = new Readable({
    read() {}
  });
  stream.method = method;
  stream.headers = headers;
  stream.query = query;
  queueMicrotask(() => {
    for (const c of chunks) stream.push(c);
    stream.push(null);
  });
  return stream;
}

test('api/shortcut rejects oversized payloads, malformed numbers, arrays, and fixes split UTF-8 + shorthand +', async () => {
  process.env.VITE_SUPABASE_URL = 'http://mock-test.supabase.local';
  process.env.VITE_SUPABASE_ANON_KEY = 'mock-anon-key';
  process.env.SHORTCUT_RATE_LIMIT_MAX = '0';
  __resetShortcutCachesForTest();

  await withMockFetch(async (calls) => {
    // 1. Shorthand "cash +500" must resolve to income
    const rPlus = makeRes();
    await shortcutHandler(
      { method: 'GET', headers: {}, query: { token: 't1', q: 'cash +500' }, readableEnded: true },
      rPlus
    );
    assert.equal(rPlus.statusCode, 200);
    assert.equal(calls.at(-1).body.p_type, 'income');
    assert.equal(calls.at(-1).body.p_wallet_name, 'Cash');
    assert.equal(rPlus.headers['cache-control'], 'no-store, private');

    // 2. JSON array [999, "UPI"] must be rejected with 400
    const rArr = makeRes();
    await shortcutHandler(
      { method: 'POST', headers: { 'x-shortcut-token': 't1' }, query: {}, body: '[999, "UPI"]', readableEnded: true },
      rArr
    );
    assert.equal(rArr.statusCode, 400);

    // 3. Infinity ("9"x400) and arithmetic string ("100-50") must be rejected with 400
    const rInf = makeRes();
    await shortcutHandler(
      { method: 'POST', headers: { 'x-shortcut-token': 't1' }, query: {}, body: { amount: '9'.repeat(400) }, readableEnded: true },
      rInf
    );
    assert.equal(rInf.statusCode, 400);

    const rMath = makeRes();
    await shortcutHandler(
      { method: 'POST', headers: { 'x-shortcut-token': 't1' }, query: {}, body: { amount: '100-50' }, readableEnded: true },
      rMath
    );
    assert.equal(rMath.statusCode, 400);

    // 4. Split 4-byte UTF-8 emoji across TCP chunks must decode cleanly without replacement chars
    const emojiBuf = Buffer.from(JSON.stringify({ amount: 250, wallet: 'UPI', note: 'Lunch 🍔🍕' }), 'utf8');
    const splitIdx = emojiBuf.indexOf(Buffer.from('🍔')) + 2;
    const reqSplit = makeStreamReq('POST', [emojiBuf.subarray(0, splitIdx), emojiBuf.subarray(splitIdx)], {
      headers: { 'x-shortcut-token': 't1', 'content-type': 'application/json' }
    });
    const rSplit = makeRes();
    await shortcutHandler(reqSplit, rSplit);
    assert.equal(rSplit.statusCode, 200);
    assert.ok(calls.at(-1).body.p_note.includes('Lunch 🍔🍕'));

    // 5. Payload > 64KB must return 413 Payload Too Large
    const bigBuf = Buffer.from(JSON.stringify({ amount: 10, note: 'A'.repeat(70 * 1024) }), 'utf8');
    const reqBig = makeStreamReq('POST', [bigBuf], {
      headers: { 'x-shortcut-token': 't1', 'content-type': 'application/json' }
    });
    const rBig = makeRes();
    await shortcutHandler(reqBig, rBig);
    assert.equal(rBig.statusCode, 413);

    // 6. Idempotency-Key deduplicates duplicate requests without extra RPC writes
    const callsBeforeIdem = calls.length;
    const rIdem1 = makeRes();
    await shortcutHandler(
      {
        method: 'POST',
        headers: { 'x-shortcut-token': 't1', 'idempotency-key': 'req-123' },
        query: {},
        body: { amount: 75, wallet: 'UPI', note: 'Tea' },
        readableEnded: true
      },
      rIdem1
    );
    const afterFirstCount = calls.length;
    const rIdem2 = makeRes();
    await shortcutHandler(
      {
        method: 'POST',
        headers: { 'x-shortcut-token': 't1', 'idempotency-key': 'req-123' },
        query: {},
        body: { amount: 75, wallet: 'UPI', note: 'Tea' },
        readableEnded: true
      },
      rIdem2
    );
    assert.equal(rIdem1.statusCode, 200);
    assert.equal(rIdem2.statusCode, 200);
    assert.equal(rIdem2.body, rIdem1.body);
    assert.ok(afterFirstCount > callsBeforeIdem);
    assert.equal(calls.length, afterFirstCount);
  });
});

test('api/shortcut enforces rate limit when enabled and api/keepalive checks method & CRON_SECRET', async () => {
  process.env.VITE_SUPABASE_URL = 'http://mock-test.supabase.local';
  process.env.VITE_SUPABASE_ANON_KEY = 'mock-anon-key';
  process.env.SHORTCUT_RATE_LIMIT_MAX = '2';
  process.env.CRON_SECRET = 'super-secret-cron';
  __resetShortcutCachesForTest();

  await withMockFetch(async () => {
    const r1 = makeRes();
    const r2 = makeRes();
    const r3 = makeRes();
    await shortcutHandler({ method: 'GET', headers: {}, query: { token: 'rate-tok' }, readableEnded: true }, r1);
    await shortcutHandler({ method: 'GET', headers: {}, query: { token: 'rate-tok' }, readableEnded: true }, r2);
    await shortcutHandler({ method: 'GET', headers: {}, query: { token: 'rate-tok' }, readableEnded: true }, r3);
    assert.equal(r1.statusCode, 200);
    assert.equal(r2.statusCode, 200);
    assert.equal(r3.statusCode, 429);
    assert.ok(Number(r3.headers['retry-after']) >= 1);

    const kMethod = makeRes();
    await keepaliveHandler({ method: 'POST', headers: { authorization: 'Bearer super-secret-cron' } }, kMethod);
    assert.equal(kMethod.statusCode, 405);

    const kUnauth = makeRes();
    await keepaliveHandler({ method: 'GET', headers: { authorization: 'Bearer wrong' } }, kUnauth);
    assert.equal(kUnauth.statusCode, 401);

    const kOk = makeRes();
    await keepaliveHandler({ method: 'GET', headers: { authorization: 'Bearer super-secret-cron' } }, kOk);
    assert.equal(kOk.statusCode, 200);
    assert.equal(kOk.headers['cache-control'], 'no-store, private');
  });

  process.env.SHORTCUT_RATE_LIMIT_MAX = '0';
});

test('api/shortcut does not resurrect deleted default categories when user has custom categories', async () => {
  process.env.VITE_SUPABASE_URL = 'http://mock-test.supabase.local';
  process.env.VITE_SUPABASE_ANON_KEY = 'mock-anon-key';
  process.env.SHORTCUT_RATE_LIMIT_MAX = '0';
  __resetShortcutCachesForTest();

  const customExpense = ['Coffee', 'Commute', 'Rent', 'Books'];
  const customIncome = ['Freelance'];
  const customAll = [...customExpense, ...customIncome];

  // 1. Updated shortcut_get_meta payload (expense_categories + income_categories)
  await withMockFetch(
    async (calls) => {
      const rMeta = makeRes();
      await shortcutHandler({ method: 'GET', headers: {}, query: { token: 'custom-tok' }, readableEnded: true }, rMeta);
      assert.equal(rMeta.statusCode, 200);
      assert.deepEqual(rMeta.body.categories, customAll);
      assert.deepEqual(rMeta.body.Categories, customAll);
      assert.deepEqual(rMeta.body.category, customAll);
      assert.deepEqual(rMeta.body.Category, customAll);
      assert.deepEqual(rMeta.body.Expense, customExpense);
      assert.deepEqual(rMeta.body.expense, customExpense);
      assert.deepEqual(rMeta.body.Income, customIncome);
      assert.deepEqual(rMeta.body.income, customIncome);

      const rIncomePost = makeRes();
      await shortcutHandler(
        {
          method: 'POST',
          headers: { 'x-shortcut-token': 'custom-tok' },
          query: {},
          body: { amount: 1200, wallet: 'UPI', type: 'income' },
          readableEnded: true
        },
        rIncomePost
      );
      assert.equal(rIncomePost.statusCode, 200);
      assert.equal(calls.at(-1).body.p_category_name, 'Freelance');

      const rExpenseShort = makeRes();
      await shortcutHandler(
        { method: 'GET', headers: {}, query: { token: 'custom-tok', q: '150 cash' }, readableEnded: true },
        rExpenseShort
      );
      assert.equal(rExpenseShort.statusCode, 200);
      assert.equal(calls.at(-1).body.p_category_name, 'Coffee');
    },
    {
      currency: '₹',
      wallets: ['UPI', 'Cash'],
      categories: customAll,
      expense_categories: customExpense,
      income_categories: customIncome
    }
  );

  // 2. Legacy shortcut_get_meta payload (only categories array, 5 custom expense categories, no defaults)
  __resetShortcutCachesForTest();
  const fiveCustomOnly = ['Coffee', 'Commute', 'Rent', 'Books', 'Gym'];
  await withMockFetch(
    async (calls) => {
      const rMeta = makeRes();
      await shortcutHandler({ method: 'GET', headers: {}, query: { token: 'legacy-tok' }, readableEnded: true }, rMeta);
      assert.equal(rMeta.statusCode, 200);
      assert.deepEqual(rMeta.body.categories, fiveCustomOnly);
      assert.deepEqual(rMeta.body.Expense, fiveCustomOnly);
      assert.deepEqual(rMeta.body.Income, []);
      assert.deepEqual(rMeta.body.income, []);

      const rIncomeShort = makeRes();
      await shortcutHandler(
        { method: 'GET', headers: {}, query: { token: 'legacy-tok', q: 'cash +500' }, readableEnded: true },
        rIncomeShort
      );
      assert.equal(rIncomeShort.statusCode, 200);
      assert.equal(calls.at(-1).body.p_category_name, '');
      assert.equal(calls.at(-1).body.p_note, '');
    },
    {
      currency: '₹',
      wallets: ['UPI', 'Cash'],
      categories: fiveCustomOnly
    }
  );

  // 3. Explicit empty categories [] stays empty; omitted categories falls back to defaults
  __resetShortcutCachesForTest();
  await withMockFetch(
    async () => {
      const rEmpty = makeRes();
      await shortcutHandler({ method: 'GET', headers: {}, query: { token: 'empty-tok' }, readableEnded: true }, rEmpty);
      assert.equal(rEmpty.statusCode, 200);
      assert.deepEqual(rEmpty.body.categories, []);
      assert.deepEqual(rEmpty.body.Expense, []);
      assert.deepEqual(rEmpty.body.Income, []);
    },
    { currency: '₹', wallets: ['Cash'], categories: [], expense_categories: [], income_categories: [] }
  );

  __resetShortcutCachesForTest();
  await withMockFetch(
    async () => {
      const rFallback = makeRes();
      await shortcutHandler({ method: 'GET', headers: {}, query: { token: 'missing-tok' }, readableEnded: true }, rFallback);
      assert.equal(rFallback.statusCode, 200);
      assert.ok(rFallback.body.Expense.includes('Food & Drinks'));
      assert.deepEqual(rFallback.body.Income, ['Income & Allowance']);
    },
    { currency: '₹', wallets: ['Cash'] }
  );
});
