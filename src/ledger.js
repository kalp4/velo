import { getTransferReceiveAmount, roundMoney } from './analytics.js';

const MAX_CAS_RETRIES = 4;

function roundLedgerMoney(value) {
  return roundMoney(value, 3);
}

function isAtomicRpcEnabled(options) {
  if (typeof options?.atomicRpc === 'boolean') return options.atomicRpc;
  try {
    return import.meta.env?.VITE_ATOMIC_LEDGER_RPC === 'true';
  } catch {
    return false;
  }
}

export function newEntryId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function walletChanges(transaction) {
  const amount = Number(transaction.amount) || 0;
  const byAccount = new Map();

  if (transaction.wallet_id) {
    const firstDelta = transaction.type === 'income' ? amount : -amount;
    byAccount.set(transaction.wallet_id, roundLedgerMoney(firstDelta));
  }
  if (transaction.type === 'transfer' && transaction.to_wallet_id) {
    const receiveAmount = getTransferReceiveAmount(transaction);
    const prev = byAccount.get(transaction.to_wallet_id) || 0;
    const next = roundLedgerMoney(prev + receiveAmount);
    if (next === 0) byAccount.delete(transaction.to_wallet_id);
    else byAccount.set(transaction.to_wallet_id, next);
  }

  return [...byAccount.entries()];
}

export function applyChanges(wallets, deltas) {
  return wallets.map((wallet) => {
    const delta = deltas.get(wallet.id);
    return delta ? { ...wallet, balance: roundLedgerMoney(Number(wallet.balance) + delta) } : wallet;
  });
}

export function sortTransactionsDesc(transactions) {
  const tsCache = new Map();
  const getTs = (tx) => {
    let ts = tsCache.get(tx);
    if (ts === undefined) {
      ts = tx?.created_at ? Date.parse(tx.created_at) || 0 : 0;
      tsCache.set(tx, ts);
    }
    return ts;
  };
  return [...transactions].sort((a, b) => getTs(b) - getTs(a));
}

export function insertTransactionSorted(transactions, entry) {
  const entryTs = entry?.created_at ? Date.parse(entry.created_at) || 0 : 0;
  if (!transactions.length) return [entry];
  const firstTs = transactions[0]?.created_at ? Date.parse(transactions[0].created_at) || 0 : 0;
  if (entryTs >= firstTs) return [entry, ...transactions];

  const next = transactions.slice();
  let insertAt = next.length;
  for (let i = 1; i < next.length; i++) {
    const rowTs = next[i]?.created_at ? Date.parse(next[i].created_at) || 0 : 0;
    if (entryTs >= rowTs) {
      insertAt = i;
      break;
    }
  }
  next.splice(insertAt, 0, entry);
  return next;
}

export function withPendingEntries(wallets, transactions, queue) {
  const persistedIds = new Set(transactions.map((transaction) => transaction.id));
  const pendingItems = queue.filter((item) => !persistedIds.has(item.payload.id));
  const pendingDeltas = new Map();

  for (const { payload } of pendingItems) {
    for (const [accountId, delta] of walletChanges(payload)) {
      pendingDeltas.set(accountId, roundLedgerMoney((pendingDeltas.get(accountId) || 0) + delta));
    }
  }

  return {
    wallets: applyChanges(wallets, pendingDeltas),
    transactions: sortTransactionsDesc([
      ...transactions,
      ...pendingItems.map(({ tempId, payload }) => ({ ...payload, id: tempId, pendingSync: true }))
    ])
  };
}

async function readBalances(db, deltas) {
  const accountIds = [...deltas].map(([accountId]) => accountId);
  if (!accountIds.length) return {};

  const { data, error } = await db.from('wallets').select('id,balance').in('id', accountIds);
  if (error) throw error;
  if (data.length !== accountIds.length) {
    throw new Error('An account referenced by this transaction is no longer available.');
  }
  return Object.fromEntries(data.map((account) => [account.id, account.balance]));
}

async function executeBalanceCas(db, accountId, previousBalance, targetBalance) {
  const baseQuery = db.from('wallets').update({ balance: targetBalance }).eq('id', accountId);
  const filteredQuery = previousBalance == null
    ? baseQuery.is('balance', null)
    : baseQuery.eq('balance', previousBalance);
  return typeof filteredQuery?.select === 'function' ? filteredQuery.select('id') : filteredQuery;
}

async function commitBalanceUpdates(
  db,
  balancesBefore,
  deltas,
  onAccountApplied,
  { allowTriggerNoop = false, atomicRpc = false } = {}
) {
  for (const [accountId, delta] of deltas) {
    if (atomicRpc && typeof db.rpc === 'function') {
      const { error } = await db.rpc('ledger_adjust_wallet_balance', {
        p_wallet_id: accountId,
        p_delta: roundLedgerMoney(delta)
      });
      if (error) throw error;
      onAccountApplied?.(accountId);
      continue;
    }

    let previousBalance = balancesBefore[accountId];
    let applied = false;

    for (let attempt = 0; attempt <= MAX_CAS_RETRIES; attempt++) {
      const targetBalance = roundLedgerMoney(Number(previousBalance) + delta);
      const result = await executeBalanceCas(db, accountId, previousBalance, targetBalance);
      if (result.error) throw result.error;

      // Real PostgREST returns data rows when .select('id') is supported; mock DBs omit data.
      if (!Array.isArray(result.data) || result.data.length > 0) {
        applied = true;
        break;
      }

      // Zero rows matched previousBalance: verify whether a DB insert trigger already updated or a concurrent writer collided.
      const freshBalances = await readBalances(db, [[accountId, delta]]);
      const currentBalance = freshBalances[accountId];
      if (allowTriggerNoop && roundLedgerMoney(currentBalance) === targetBalance) {
        applied = true;
        break;
      }
      previousBalance = currentBalance;
    }

    if (!applied) {
      throw new Error('Concurrent balance modification detected. Please sync and retry.');
    }
    onAccountApplied?.(accountId);
  }
}

export async function writeTransactionChange(db, changes, executeMutation, options = {}) {
  const atomicRpc = isAtomicRpcEnabled(options);
  const nonZeroDeltas = [...changes].filter(([, delta]) => roundLedgerMoney(delta) !== 0);
  const balancesBefore = atomicRpc ? {} : await readBalances(db, nonZeroDeltas);
  const { error } = await executeMutation().select('id').single();
  if (error) throw error;

  try {
    await commitBalanceUpdates(db, balancesBefore, nonZeroDeltas, null, {
      allowTriggerNoop: true,
      atomicRpc
    });
    return true;
  } catch {
    return false;
  }
}

// Supports schemas both with and without an insert balance trigger by persisting
// pre-insert balances alongside the queued UUID so retries finish pending transfer legs safely.
export async function sendQueuedEntry(db, entry, checkpoint, options = {}) {
  const atomicRpc = isAtomicRpcEnabled(options);
  const payload = { ...entry.payload, id: entry.payload.id || newEntryId() };
  const deltas = walletChanges(payload).filter(([, delta]) => roundLedgerMoney(delta) !== 0);
  let balancesBefore = entry.balancesBefore;

  if (!balancesBefore && !atomicRpc) {
    balancesBefore = await readBalances(db, deltas);
    checkpoint({ ...entry, payload, balancesBefore });
  }

  const { data: insertedRow, error } = await db
    .from('transactions')
    .upsert(payload, { onConflict: 'id', ignoreDuplicates: true })
    .select()
    .maybeSingle();

  if (error) {
    // Clear pre-insert balance snapshots only on explicit SQLSTATE rejections; preserve on transient transport loss.
    if (/^[0-9A-Z]{5}$/.test(error.code || '')) {
      checkpoint({ ...entry, payload, balancesBefore: null });
    }
    throw error;
  }

  let persistedRow = insertedRow;
  if (!persistedRow) {
    const existing = await db.from('transactions').select('*').eq('id', payload.id).single();
    if (existing.error) throw existing.error;
    persistedRow = existing.data;
  }

  let appliedAccounts = entry.appliedWallets || [];
  const remainingDeltas = deltas.filter(([accountId]) => !appliedAccounts.includes(accountId));
  await commitBalanceUpdates(
    db,
    balancesBefore,
    remainingDeltas,
    (accountId) => {
      appliedAccounts = [...appliedAccounts, accountId];
      checkpoint({ ...entry, payload, balancesBefore, appliedWallets: appliedAccounts });
    },
    { allowTriggerNoop: true, atomicRpc }
  );

  return persistedRow;
}
