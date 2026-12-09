import { WALLET_COLORS, CHART_COLORS } from './constants.js';
import { formatCurrencyAmount, getCurrencyMeta, normalizeCurrencyCode } from './currencies.js';

const MS_PER_DAY = 86400000;
const LEGACY_CATEGORY_HEXES = new Set([
  '#f43f5e', '#10b981', '#f59e0b', '#3b82f6', '#8b5cf6', '#06b6d4', '#ec4899',
  '#f26b5b', '#52b788', '#f4b942', '#5c9ead', '#9b7ede', '#e07a5f', '#e56b6f', '#d8cbb3'
]);
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const WEEKDAY_LABELS = { 0: 'Sun', 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat' };

const CATEGORY_COLOR_RULES = [
  [/food|drink|dining/, '#FF5470'],
  [/grocer/, '#22D38A'],
  [/transport|fuel|cab/, '#FFB800'],
  [/shop/, '#A78BFA'],
  [/entertain|movie/, '#F472B6'],
  [/bill|recharge/, '#38BDF8'],
  [/health|fitness/, '#FF7A2F'],
  [/income|allowance|salary/, '#22D38A']
];

const SLIDING_WINDOWS = {
  week: { offsetDays: 6, label: 'Last 7 Days', daysCount: 7 },
  '30d': { offsetDays: 29, label: 'Last 30 Days', daysCount: 30 },
  '90d': { offsetDays: 89, label: 'Last 90 Days', daysCount: 90 }
};

/** Resolve the numeric amount from a currency bucket (`amount` or `pendingOwed`). */
export function getCurrencyBucketAmount(entry) {
  return Number(entry?.amount ?? entry?.pendingOwed ?? 0) || 0;
}

export function roundMoney(value, decimals = 2) {
  const num = Number(value) || 0;
  const factor = 10 ** decimals;
  const sign = num < 0 ? -1 : 1;
  const rounded = (sign * Math.round((Math.abs(num) + Number.EPSILON) * factor)) / factor;
  return rounded === 0 ? 0 : rounded;
}

export function isSettlementTx(tx) {
  return Boolean(tx?.split_parent_id);
}

export function isSplitExpense(tx) {
  if (tx?.type !== 'expense') return false;
  if (tx.my_share === null || tx.my_share === undefined || tx.my_share === '') return false;
  const amount = Number(tx.amount);
  const share = Number(tx.my_share);
  return Number.isFinite(amount) && Number.isFinite(share) && share >= 0 && share < amount;
}

export function getPersonalExpenseAmount(tx, decimals = 3) {
  if (tx?.type !== 'expense') return 0;
  const amount = Math.max(0, Number(tx.amount) || 0);
  if (tx.my_share !== null && tx.my_share !== undefined && tx.my_share !== '') {
    const share = Number(tx.my_share);
    if (Number.isFinite(share)) return roundMoney(Math.max(0, Math.min(amount, share)), decimals);
  }
  return roundMoney(amount, decimals);
}

export function computeSplitShareFromPreset(amount, splitState, currencyCode = null) {
  const decimals = currencyCode ? getCurrencyMeta(currencyCode).decimals : 2;
  const total = roundMoney(amount, decimals);
  if (!splitState?.enabled || total <= 0) {
    return { isSplit: false, myShare: total, owed: 0, invalid: false };
  }

  if (splitState.mode === 'owed') {
    return { isSplit: true, myShare: 0, owed: total, invalid: false };
  }

  if (splitState.mode === 'custom') {
    const raw = String(splitState.customShare ?? '').trim();
    if (raw === '') {
      return { isSplit: false, myShare: total, owed: 0, invalid: true };
    }
    const parsed = Number(raw);
    const rounded = roundMoney(parsed, decimals);
    const invalid = !Number.isFinite(parsed) || rounded < 0 || rounded >= total;
    return {
      isSplit: !invalid && rounded < total,
      myShare: invalid ? total : rounded,
      owed: invalid ? 0 : roundMoney(total - rounded, decimals),
      invalid
    };
  }

  const divisor = Math.max(2, Math.min(99, Math.floor(Number(splitState.divisor) || 2)));
  const myShare = roundMoney(total / divisor, decimals);
  const owed = roundMoney(Math.max(0, total - myShare), decimals);
  return {
    isSplit: myShare < total && owed > 0,
    myShare,
    owed,
    invalid: false
  };
}

export function computeClearedMyShare(tx, totalSettledAmount = 0, currencyCode = 'INR') {
  const code = normalizeCurrencyCode(currencyCode || tx?.currency, 'INR');
  const decimals = getCurrencyMeta(code).decimals;
  const total = roundMoney(Math.max(0, Number(tx?.amount) || 0), decimals);
  const settled = roundMoney(Math.min(total, Math.max(0, Number(totalSettledAmount) || 0)), decimals);
  const prevMyShare = getPersonalExpenseAmount(tx, decimals);
  const nextMyShare = roundMoney(Math.max(0, total - settled), decimals);
  const absorbedAmount = roundMoney(Math.max(0, nextMyShare - prevMyShare), decimals);
  return {
    total,
    settled,
    prevMyShare,
    nextMyShare,
    absorbedAmount
  };
}

export function allocatePersonSettlement(pendingSplits = [], totalPayback = 0, currencyCode = 'INR') {
  const code = normalizeCurrencyCode(currencyCode, 'INR');
  const decimals = getCurrencyMeta(code).decimals;
  const requested = roundMoney(Math.max(0, Number(totalPayback) || 0), decimals);

  const ordered = [...pendingSplits]
    .filter((item) => item?.tx && (Number(item.pendingOwed) || 0) > 0)
    .sort((a, b) => {
      const tsA = Date.parse(a.tx.created_at || '') || 0;
      const tsB = Date.parse(b.tx.created_at || '') || 0;
      return tsA - tsB;
    });

  let remainingToApply = requested;
  let totalApplied = 0;
  let totalRemaining = 0;

  const allocations = ordered.map((item) => {
    const pendingOwed = roundMoney(Math.max(0, Number(item.pendingOwed) || 0), decimals);
    const settledBefore = roundMoney(Math.max(0, Number(item.settledAmount) || 0), decimals);
    const paybackAmount = roundMoney(Math.min(remainingToApply, pendingOwed), decimals);
    remainingToApply = roundMoney(Math.max(0, remainingToApply - paybackAmount), decimals);
    totalApplied = roundMoney(totalApplied + paybackAmount, decimals);

    const remainingOwed = roundMoney(Math.max(0, pendingOwed - paybackAmount), decimals);
    totalRemaining = roundMoney(totalRemaining + remainingOwed, decimals);

    const cleared = computeClearedMyShare(item.tx, roundMoney(settledBefore + paybackAmount, decimals), code);
    return {
      tx: item.tx,
      pendingOwed,
      settledBefore,
      paybackAmount,
      remainingOwed,
      nextMyShareIfCleared: cleared.nextMyShare,
      absorbedIfCleared: cleared.absorbedAmount
    };
  });

  return {
    totalRequested: requested,
    totalApplied,
    totalRemaining,
    allocations
  };
}

export function computeSplitSummary(transactions = [], wallets = [], homeCurrency = 'INR') {
  const baseCurrency = normalizeCurrencyCode(homeCurrency, 'INR');
  const walletCurrencyById = new Map(
    (Array.isArray(wallets) ? wallets : []).map((w) => [w.id, normalizeCurrencyCode(w?.currency, baseCurrency)])
  );

  const parentCurrencyById = new Map();
  for (const tx of transactions) {
    if (!isSplitExpense(tx)) continue;
    parentCurrencyById.set(
      tx.id,
      normalizeCurrencyCode(tx.currency || walletCurrencyById.get(tx.wallet_id), baseCurrency)
    );
  }

  const settlementsByParentId = new Map();
  for (const tx of transactions) {
    if (!isSettlementTx(tx)) continue;
    const parentId = tx.split_parent_id;
    const parentCurr = parentCurrencyById.get(parentId);
    const hasExplicitSettlementCurr = Boolean(tx.currency) || walletCurrencyById.has(tx.wallet_id);
    if (parentCurr && hasExplicitSettlementCurr) {
      const settlementCurr = normalizeCurrencyCode(tx.currency || walletCurrencyById.get(tx.wallet_id), baseCurrency);
      if (settlementCurr !== parentCurr) continue;
    }
    const settleDecimals = parentCurr ? getCurrencyMeta(parentCurr).decimals : 3;
    const amount = roundMoney(Number(tx.amount) || 0, settleDecimals);
    let bucket = settlementsByParentId.get(parentId);
    if (!bucket) {
      bucket = { totalSettled: 0, items: [] };
      settlementsByParentId.set(parentId, bucket);
    }
    bucket.totalSettled = roundMoney(bucket.totalSettled + amount, settleDecimals);
    bucket.items.push(tx);
  }

  const splitInfoById = new Map();
  const personBuckets = new Map();
  const knownPeopleOrder = [];
  const knownPeopleSeen = new Set();
  const parentPersonByTxId = new Map();
  const pendingTotalByCurrencyMap = new Map();
  let totalPendingOwed = 0;
  let pendingSplitCount = 0;

  for (const tx of transactions) {
    if (!isSplitExpense(tx)) continue;
    const txCurrency = normalizeCurrencyCode(tx.currency || walletCurrencyById.get(tx.wallet_id), baseCurrency);
    const txDecimals = getCurrencyMeta(txCurrency).decimals;
    const totalPaid = roundMoney(Number(tx.amount) || 0, txDecimals);
    const myShare = getPersonalExpenseAmount(tx, txDecimals);
    const originalOwed = roundMoney(Math.max(0, totalPaid - myShare), txDecimals);
    const bucket = settlementsByParentId.get(tx.id);
    const settledAmount = roundMoney(bucket?.totalSettled || 0, txDecimals);
    const pendingOwed = roundMoney(Math.max(0, originalOwed - settledAmount), txDecimals);
    const isSettled = pendingOwed <= 0;
    const splitWith = parseSplitWithTag(tx.note).splitWith;

    if (splitWith) {
      parentPersonByTxId.set(tx.id, splitWith);
      const personKey = splitWith.toLowerCase();
      if (!knownPeopleSeen.has(personKey)) {
        knownPeopleSeen.add(personKey);
        knownPeopleOrder.push(splitWith);
      }
      let pBucket = personBuckets.get(personKey);
      if (!pBucket) {
        pBucket = {
          key: personKey,
          name: splitWith,
          currency: txCurrency,
          totalOwed: 0,
          settledAmount: 0,
          pendingOwed: 0,
          pendingCount: 0,
          totalCount: 0,
          pendingTxIds: [],
          pendingTxIdsByCurrency: {},
          _currencyMap: new Map()
        };
        personBuckets.set(personKey, pBucket);
      }
      pBucket.totalOwed = roundMoney(pBucket.totalOwed + originalOwed, 3);
      pBucket.settledAmount = roundMoney(pBucket.settledAmount + Math.min(originalOwed, settledAmount), 3);
      pBucket.totalCount += 1;
      let cEntry = pBucket._currencyMap.get(txCurrency);
      if (!cEntry) {
        cEntry = { currency: txCurrency, totalOwed: 0, settledAmount: 0, pendingOwed: 0, pendingTxIds: [] };
        pBucket._currencyMap.set(txCurrency, cEntry);
      }
      cEntry.totalOwed = roundMoney(cEntry.totalOwed + originalOwed, txDecimals);
      cEntry.settledAmount = roundMoney(cEntry.settledAmount + Math.min(originalOwed, settledAmount), txDecimals);

      if (pendingOwed > 0) {
        pBucket.pendingOwed = roundMoney(pBucket.pendingOwed + pendingOwed, 3);
        pBucket.pendingCount += 1;
        pBucket.pendingTxIds.push(tx.id);
        cEntry.pendingOwed = roundMoney(cEntry.pendingOwed + pendingOwed, txDecimals);
        cEntry.pendingTxIds.push(tx.id);
        if (!pBucket.pendingTxIdsByCurrency[txCurrency]) pBucket.pendingTxIdsByCurrency[txCurrency] = [];
        pBucket.pendingTxIdsByCurrency[txCurrency].push(tx.id);
      }
    }

    if (pendingOwed > 0) {
      totalPendingOwed = roundMoney(totalPendingOwed + pendingOwed, 3);
      pendingSplitCount += 1;
      pendingTotalByCurrencyMap.set(
        txCurrency,
        roundMoney((pendingTotalByCurrencyMap.get(txCurrency) || 0) + pendingOwed, txDecimals)
      );
    }

    splitInfoById.set(tx.id, {
      currency: txCurrency,
      totalPaid,
      myShare,
      originalOwed,
      settledAmount,
      pendingOwed,
      isSettled,
      splitWith: splitWith || null,
      settlements: bucket?.items || []
    });
  }

  const personBalances = Array.from(personBuckets.values())
    .map(({ _currencyMap, ...rest }) => {
      const byCurrency = Array.from(_currencyMap.values());
      const pendingByCurrency = byCurrency
        .filter((c) => c.pendingOwed > 0)
        .map((c) => ({ ...c, amount: c.pendingOwed }));
      const primaryCurrency = pendingByCurrency[0]?.currency || byCurrency[0]?.currency || rest.currency;
      return {
        ...rest,
        currency: primaryCurrency,
        byCurrency,
        pendingByCurrency
      };
    })
    .sort((a, b) => b.pendingOwed - a.pendingOwed || b.totalOwed - a.totalOwed || a.name.localeCompare(b.name));

  const pendingByCurrency = Array.from(pendingTotalByCurrencyMap.entries()).map(([currency, amount]) => ({
    currency,
    amount
  }));

  return {
    settlementsByParentId,
    splitInfoById,
    personBalances,
    knownSplitPeople: knownPeopleOrder.slice(0, 12),
    parentPersonByTxId,
    totalPendingOwed,
    pendingByCurrency,
    pendingSplitCount
  };
}

export function getInitialSyncSession(cachedData) {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const storageKey = localStorage.key(i);
      if (storageKey && storageKey.startsWith('sb-') && storageKey.endsWith('-auth-token')) {
        const raw = localStorage.getItem(storageKey);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const session = parsed?.currentSession || parsed?.session || parsed;
        if (session?.user?.id) return session;
      }
    }
  } catch {
    // Storage access may be restricted in private browsing contexts.
  }

  if (cachedData?.userId) {
    return {
      user: {
        id: cachedData.userId,
        email: cachedData.userEmail || '',
        user_metadata: cachedData.userMetadata || {}
      }
    };
  }

  return null;
}

export function hasOAuthParamsInUrl() {
  if (typeof window === 'undefined') return false;
  const searchParams = new URLSearchParams(window.location.search || '');
  const hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
  return (
    searchParams.has('code') ||
    searchParams.has('error') ||
    hashParams.has('access_token') ||
    hashParams.has('error_description')
  );
}

export function parseShortcutCategoryTag(rawNote) {
  const text = String(rawNote || '');
  if (!text || text.indexOf('[') === -1 || !text.toLowerCase().includes('[cat:')) {
    return { cleanNote: text, tagCategoryName: null };
  }
  const match = text.match(/\[cat:([^\]]+)\]/i);
  if (!match) return { cleanNote: text, tagCategoryName: null };
  return {
    cleanNote: text.replace(/\[cat:[^\]]+\]/gi, '').replace(/\s+/g, ' ').trim(),
    tagCategoryName: match[1].trim()
  };
}

export function parseSplitWithTag(rawNote) {
  const text = String(rawNote || '');
  if (!text || text.indexOf('[') === -1 || !text.toLowerCase().includes('[with:')) {
    return { cleanNote: text, splitWith: null };
  }
  const match = text.match(/\[with:([^\]]+)\]/i);
  if (!match) return { cleanNote: text, splitWith: null };
  const person = match[1].replace(/[\[\]]/g, '').trim();
  return {
    cleanNote: text.replace(/\[with:[^\]]+\]/gi, '').replace(/\s+/g, ' ').trim(),
    splitWith: person || null
  };
}

function roundTransferPrecision(value) {
  return Math.round((Number(value) || 0) * 1000) / 1000;
}

export function parseTransferReceiveTag(rawNote) {
  const text = String(rawNote || '');
  if (!text || text.indexOf('[') === -1 || !text.toLowerCase().includes('[recv:')) {
    return { cleanNote: text, receiveAmount: null };
  }
  const match = text.match(/\[recv:([0-9]+(?:\.[0-9]+)?)\]/i);
  if (!match) return { cleanNote: text, receiveAmount: null };
  const parsed = Number(match[1]);
  return {
    cleanNote: text.replace(/\[recv:[^\]]+\]/gi, '').replace(/\s+/g, ' ').trim(),
    receiveAmount: Number.isFinite(parsed) && parsed > 0 ? roundTransferPrecision(parsed) : null
  };
}

export function getTransferReceiveAmount(tx) {
  const direct = Number(tx?.to_amount);
  if (Number.isFinite(direct) && direct > 0) return roundTransferPrecision(direct);
  const tagVal = parseTransferReceiveTag(tx?.note).receiveAmount;
  if (Number.isFinite(tagVal) && tagVal > 0) return tagVal;
  return roundTransferPrecision(Number(tx?.amount) || 0);
}

export function formatTransferNote(rawNote, receiveAmount) {
  const cleanNote = parseTransferReceiveTag(rawNote).cleanNote.trim();
  const numeric = Number(receiveAmount);
  if (!Number.isFinite(numeric) || numeric <= 0) return cleanNote;
  const tag = `[recv:${roundTransferPrecision(numeric)}]`;
  return cleanNote ? `${cleanNote} ${tag}` : tag;
}

export function parseNoteTags(rawNote) {
  const { cleanNote: withoutCat, tagCategoryName } = parseShortcutCategoryTag(rawNote);
  const { cleanNote: withoutSplit, splitWith } = parseSplitWithTag(withoutCat);
  const { cleanNote, receiveAmount } = parseTransferReceiveTag(withoutSplit);
  return { cleanNote, tagCategoryName, splitWith, receiveAmount };
}

export function formatNoteWithSplitTag(rawNote, splitWith) {
  const cleanNote = parseSplitWithTag(rawNote).cleanNote.trim();
  const cleanPerson = String(splitWith || '')
    .replace(/[\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32);
  if (!cleanPerson) return cleanNote;
  return cleanNote ? `${cleanNote} [with:${cleanPerson}]` : `[with:${cleanPerson}]`;
}

export function cleanCategoryString(value) {
  return String(value || '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .trim()
    .toLowerCase();
}

export function findMatchingCategoryObj(categoryName, categories) {
  if (!categoryName || !Array.isArray(categories) || categories.length === 0) return null;

  const rawTarget = String(categoryName).trim().toLowerCase();
  const exactRawMatch = categories.find(
    (category) => String(category?.name || '').trim().toLowerCase() === rawTarget
  );
  if (exactRawMatch) return exactRawMatch;

  const normalizedTarget = cleanCategoryString(categoryName);
  if (!normalizedTarget) return null;

  const exactNormalized = categories.find((category) => cleanCategoryString(category.name) === normalizedTarget);
  if (exactNormalized) return exactNormalized;

  return (
    categories.find((category) => {
      const candidate = cleanCategoryString(category.name);
      return candidate && (candidate.includes(normalizedTarget) || normalizedTarget.includes(candidate));
    }) || null
  );
}

export function getCategoryAccentColor(category, index = 0) {
  if (category?.color && !LEGACY_CATEGORY_HEXES.has(String(category.color).toLowerCase())) return category.color;
  const lowerName = String(category?.name || '').toLowerCase();
  const matchedRule = CATEGORY_COLOR_RULES.find(([pattern]) => pattern.test(lowerName));
  return matchedRule ? matchedRule[1] : CHART_COLORS[index % CHART_COLORS.length];
}

export function formatDisplayAmount(rawAmount, currencyCode = 'INR') {
  if (!rawAmount || rawAmount === '0') return '0';
  const locale = getCurrencyMeta(currencyCode).locale;
  const [integerDigits, decimalDigits] = String(rawAmount).split('.');
  const formattedInt = Number(integerDigits || 0).toLocaleString(locale);
  return decimalDigits !== undefined ? `${formattedInt}.${decimalDigits}` : formattedInt;
}

export function createDayGroupFormatter(now = new Date()) {
  const todayStr = now.toDateString();
  const yesterdayStr = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString();
  const currentYear = now.getFullYear();

  return (isoTimestamp) => {
    if (!isoTimestamp) return 'Recent';
    const date = new Date(isoTimestamp);
    if (isNaN(date.getTime())) return 'Recent';

    const dateStr = date.toDateString();
    if (dateStr === todayStr) return 'Today';
    if (dateStr === yesterdayStr) return 'Yesterday';

    return date.toLocaleDateString('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...(date.getFullYear() !== currentYear ? { year: 'numeric' } : {})
    });
  };
}

export function formatDayGroupLabel(isoTimestamp) {
  return createDayGroupFormatter()(isoTimestamp);
}

export function formatTimeOnly(isoTimestamp) {
  if (!isoTimestamp) return '';
  const date = new Date(isoTimestamp);
  if (isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
}

export function escapeCsvCell(value) {
  let text = String(value ?? '');
  // Prefix formula-trigger characters to mitigate CSV spreadsheet injection.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function endOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

function utcDayIndex(date) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / MS_PER_DAY);
}

export function resolvePeriodWindow(rangeKey, customStartStr, customEndStr, now = new Date()) {
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);

  const sliding = SLIDING_WINDOWS[rangeKey];
  if (sliding) {
    const start = new Date(todayStart);
    start.setDate(start.getDate() - sliding.offsetDays);
    return { start, end: todayEnd, label: sliding.label, daysCount: sliding.daysCount };
  }

  if (rangeKey === 'month') {
    return {
      start: new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0),
      end: todayEnd,
      label: 'This Month',
      daysCount: Math.max(1, now.getDate())
    };
  }

  if (rangeKey === 'last_month') {
    const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    return {
      start: new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0),
      end,
      label: 'Last Month',
      daysCount: Math.max(1, end.getDate())
    };
  }

  if (rangeKey === 'custom') {
    const parsedStart = customStartStr ? new Date(`${customStartStr}T00:00:00`) : null;
    const parsedEnd = customEndStr ? new Date(`${customEndStr}T23:59:59.999`) : null;
    let start = parsedStart && !isNaN(parsedStart.getTime())
      ? parsedStart
      : new Date(now.getFullYear(), now.getMonth(), 1);
    let end = parsedEnd && !isNaN(parsedEnd.getTime()) ? parsedEnd : todayEnd;

    if (start > end) [start, end] = [startOfDay(end), endOfDay(start)];

    return {
      start: startOfDay(start),
      end: endOfDay(end),
      label: 'Custom Range',
      daysCount: Math.max(1, Math.round((endOfDay(end).getTime() - startOfDay(start).getTime()) / MS_PER_DAY))
    };
  }

  return { start: null, end: todayEnd, label: 'All Time', daysCount: null };
}

function resolvePreviousPeriodWindow(rangeKey, activeWindow, now) {
  if (!activeWindow.start) return null;

  if (rangeKey === 'month') {
    const prevYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
    const prevMonth = now.getMonth() === 0 ? 11 : now.getMonth() - 1;
    const matchedDay = Math.min(now.getDate(), new Date(prevYear, prevMonth + 1, 0).getDate());
    return {
      start: new Date(prevYear, prevMonth, 1, 0, 0, 0, 0),
      end: new Date(prevYear, prevMonth, matchedDay, 23, 59, 59, 999)
    };
  }

  if (rangeKey === 'last_month') {
    return {
      start: new Date(now.getFullYear(), now.getMonth() - 2, 1, 0, 0, 0, 0),
      end: new Date(now.getFullYear(), now.getMonth() - 1, 0, 23, 59, 59, 999)
    };
  }

  const daysSpan = Math.max(1, activeWindow.daysCount || 1);
  const prevEnd = new Date(
    activeWindow.start.getFullYear(),
    activeWindow.start.getMonth(),
    activeWindow.start.getDate() - 1
  );
  const prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), prevEnd.getDate() - (daysSpan - 1));
  return { start: startOfDay(prevStart), end: endOfDay(prevEnd) };
}

function buildTrendBars(expenseEntries, periodStartDate, periodEndDate, effectiveDays, now) {
  const todayStartTs = startOfDay(now).getTime();
  const todayStr = now.toDateString();
  const startAnchor =
    periodStartDate ||
    new Date(startOfDay(periodEndDate).getTime() - (Math.max(7, effectiveDays) - 1) * MS_PER_DAY);

  const buckets = [];

  if (effectiveDays <= 7) {
    for (let i = effectiveDays - 1; i >= 0; i--) {
      const day = new Date(startOfDay(periodEndDate));
      day.setDate(day.getDate() - i);
      buckets.push({
        startMs: startOfDay(day).getTime(),
        endMs: endOfDay(day).getTime(),
        label: day.toLocaleDateString('en-US', { weekday: 'short' }),
        fullDateLabel: day.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }),
        isToday: day.toDateString() === todayStr,
        amount: 0
      });
    }
  } else {
    const baseDay = startOfDay(startAnchor);
    const totalDays = Math.max(7, effectiveDays);

    for (let i = 0; i < 7; i++) {
      const startOffset = Math.floor((i * totalDays) / 7);
      const endOffset = Math.max(startOffset, Math.floor(((i + 1) * totalDays) / 7) - 1);
      const rangeStart = new Date(baseDay);
      rangeStart.setDate(rangeStart.getDate() + startOffset);
      const rangeEndDay = new Date(baseDay);
      rangeEndDay.setDate(rangeEndDay.getDate() + endOffset);

      const shortLabel = rangeStart.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
      const fullDateLabel =
        rangeStart.toDateString() === rangeEndDay.toDateString()
          ? shortLabel
          : `${shortLabel} – ${rangeEndDay.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
      const startMs = rangeStart.getTime();
      const endMs = endOfDay(rangeEndDay).getTime();

      buckets.push({
        startMs,
        endMs,
        label: shortLabel,
        fullDateLabel,
        isToday: todayStartTs >= startMs && todayStartTs <= endMs,
        amount: 0
      });
    }
  }

  for (let i = 0; i < expenseEntries.length; i++) {
    const entry = expenseEntries[i];
    const ts = entry.ts;
    for (let b = 0; b < buckets.length; b++) {
      if (ts >= buckets[b].startMs && ts <= buckets[b].endMs) {
        buckets[b].amount += entry.personalAmount;
        break;
      }
    }
  }

  return buckets.map(({ label, fullDateLabel, isToday, amount }) => ({
    label,
    fullDateLabel,
    isToday,
    amount: roundMoney(amount)
  }));
}

function computeZeroSpendStreaks(activeDayIdxSet, startDayIdx, endDayIdx) {
  if (endDayIdx < startDayIdx) {
    return { longestNoSpendStreak: 0, currentNoSpendStreak: 0 };
  }
  const span = endDayIdx - startDayIdx + 1;
  if (activeDayIdxSet.size === 0) {
    return { longestNoSpendStreak: span, currentNoSpendStreak: span };
  }

  const sorted = Array.from(activeDayIdxSet)
    .filter((d) => d >= startDayIdx && d <= endDayIdx)
    .sort((a, b) => a - b);

  if (sorted.length === 0) {
    return { longestNoSpendStreak: span, currentNoSpendStreak: span };
  }

  let longest = sorted[0] - startDayIdx;
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i] - sorted[i - 1] - 1;
    if (gap > longest) longest = gap;
  }
  const tail = Math.max(0, endDayIdx - sorted[sorted.length - 1]);
  if (tail > longest) longest = tail;

  return { longestNoSpendStreak: longest, currentNoSpendStreak: tail };
}

function buildPaceSeries(dailyAmtByDayIdx, prevDailyAmtByDayIdx, startDayIdx, endDayIdx, prevStartDayIdx, totalDaysInScope) {
  const totalDays = Math.max(1, endDayIdx - startDayIdx + 1);
  const sampleCount = Math.min(totalDays, 12);
  const activeCumMap = new Map();
  let runningCur = 0;

  const sortedCur = Array.from(dailyAmtByDayIdx.entries())
    .filter(([idx]) => idx >= startDayIdx && idx <= endDayIdx)
    .sort((a, b) => a[0] - b[0]);

  let cursor = 0;
  const points = [];
  for (let s = 0; s < sampleCount; s++) {
    const offset = sampleCount === 1 ? 0 : Math.round((s * (totalDays - 1)) / (sampleCount - 1));
    const targetDayIdx = startDayIdx + offset;
    while (cursor < sortedCur.length && sortedCur[cursor][0] <= targetDayIdx) {
      runningCur += sortedCur[cursor][1];
      cursor++;
    }
    activeCumMap.set(s, roundMoney(runningCur));
  }

  const hasPrev = prevStartDayIdx !== null && prevDailyAmtByDayIdx.size > 0;
  const sortedPrev = hasPrev
    ? Array.from(prevDailyAmtByDayIdx.entries()).sort((a, b) => a[0] - b[0])
    : [];
  let prevCursor = 0;
  let runningPrev = 0;

  for (let s = 0; s < sampleCount; s++) {
    const offset = sampleCount === 1 ? 0 : Math.round((s * (totalDays - 1)) / (sampleCount - 1));
    const dayDate = new Date((startDayIdx + offset) * MS_PER_DAY);
    if (hasPrev) {
      const targetPrevIdx = prevStartDayIdx + offset;
      while (prevCursor < sortedPrev.length && sortedPrev[prevCursor][0] <= targetPrevIdx) {
        runningPrev += sortedPrev[prevCursor][1];
        prevCursor++;
      }
    }
    const dayNumber = offset + 1;
    points.push({
      dayNumber,
      progressPct: Math.round((dayNumber / Math.max(1, totalDaysInScope)) * 100),
      label: dayDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
      currentCum: activeCumMap.get(s) || 0,
      prevCum: hasPrev ? roundMoney(runningPrev) : null
    });
  }

  return points;
}

function buildCalendarHeatmap(allDailyByDayIdx, now) {
  const todayStart = startOfDay(now);
  const todayIdx = utcDayIndex(todayStart);
  // Monday=0 .. Sunday=6
  const mondayOffset = (todayStart.getDay() + 6) % 7;
  const gridStartDate = new Date(todayStart);
  gridStartDate.setDate(todayStart.getDate() - mondayOffset - 28);
  const gridStartIdx = utcDayIndex(gridStartDate);

  const cells = [];
  let maxAmount = 0;
  for (let i = 0; i < 35; i++) {
    const dayIdx = gridStartIdx + i;
    const isFuture = dayIdx > todayIdx;
    const info = !isFuture ? allDailyByDayIdx.get(dayIdx) : null;
    const amount = info ? roundMoney(info.amount) : 0;
    if (amount > maxAmount) maxAmount = amount;
    const d = new Date(gridStartDate);
    d.setDate(gridStartDate.getDate() + i);
    cells.push({
      dayIdx,
      isFuture,
      isToday: dayIdx === todayIdx,
      dateLabel: d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }),
      dayNum: d.getDate(),
      amount,
      count: info?.count || 0
    });
  }

  return cells.map((cell) => {
    let level = 0;
    if (!cell.isFuture && cell.amount > 0 && maxAmount > 0) {
      const ratio = cell.amount / maxAmount;
      level = ratio >= 0.75 ? 4 : ratio >= 0.45 ? 3 : ratio >= 0.2 ? 2 : 1;
    }
    return { ...cell, level };
  });
}

function buildDualTrendBars(expenseEntries, incomeEntries, periodStartDate, periodEndDate, effectiveDays, now, decimals = 2) {
  const todayStartTs = startOfDay(now).getTime();
  const todayStr = now.toDateString();
  const startAnchor =
    periodStartDate ||
    new Date(startOfDay(periodEndDate).getTime() - (Math.max(7, effectiveDays) - 1) * MS_PER_DAY);

  const buckets = [];

  if (effectiveDays <= 7) {
    for (let i = effectiveDays - 1; i >= 0; i--) {
      const day = new Date(startOfDay(periodEndDate));
      day.setDate(day.getDate() - i);
      buckets.push({
        startMs: startOfDay(day).getTime(),
        endMs: endOfDay(day).getTime(),
        label: day.toLocaleDateString('en-US', { weekday: 'short' }),
        fullDateLabel: day.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }),
        isToday: day.toDateString() === todayStr,
        spend: 0,
        income: 0
      });
    }
  } else {
    const baseDay = startOfDay(startAnchor);
    const totalDays = Math.max(7, effectiveDays);

    for (let i = 0; i < 7; i++) {
      const startOffset = Math.floor((i * totalDays) / 7);
      const endOffset = Math.max(startOffset, Math.floor(((i + 1) * totalDays) / 7) - 1);
      const rangeStart = new Date(baseDay);
      rangeStart.setDate(rangeStart.getDate() + startOffset);
      const rangeEndDay = new Date(baseDay);
      rangeEndDay.setDate(rangeEndDay.getDate() + endOffset);

      const shortLabel = rangeStart.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
      const fullDateLabel =
        rangeStart.toDateString() === rangeEndDay.toDateString()
          ? shortLabel
          : `${shortLabel} – ${rangeEndDay.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
      const startMs = rangeStart.getTime();
      const endMs = endOfDay(rangeEndDay).getTime();

      buckets.push({
        startMs,
        endMs,
        label: shortLabel,
        fullDateLabel,
        isToday: todayStartTs >= startMs && todayStartTs <= endMs,
        spend: 0,
        income: 0
      });
    }
  }

  for (let i = 0; i < expenseEntries.length; i++) {
    const { ts, personalAmount } = expenseEntries[i];
    for (let b = 0; b < buckets.length; b++) {
      if (ts >= buckets[b].startMs && ts <= buckets[b].endMs) {
        buckets[b].spend += personalAmount;
        break;
      }
    }
  }

  for (let i = 0; i < incomeEntries.length; i++) {
    const { ts, amount } = incomeEntries[i];
    for (let b = 0; b < buckets.length; b++) {
      if (ts >= buckets[b].startMs && ts <= buckets[b].endMs) {
        buckets[b].income += amount;
        break;
      }
    }
  }

  return buckets.map(({ label, fullDateLabel, isToday, spend, income }) => {
    const s = roundMoney(spend, decimals);
    const inc = roundMoney(income, decimals);
    return {
      label,
      fullDateLabel,
      isToday,
      spend: s,
      income: inc,
      net: roundMoney(inc - s, decimals)
    };
  });
}

function buildBalanceTrajectory(netDeltaByDayIdx, currentBalance, startDayIdx, endDayIdx, decimals = 2) {
  let netAfterEnd = 0;
  let netInsidePeriod = 0;

  for (const [dayIdx, delta] of netDeltaByDayIdx.entries()) {
    if (dayIdx > endDayIdx) netAfterEnd += delta;
    else if (dayIdx >= startDayIdx) netInsidePeriod += delta;
  }

  const endBalance = roundMoney(currentBalance - netAfterEnd, decimals);
  const startBalance = roundMoney(endBalance - netInsidePeriod, decimals);
  const totalDays = Math.max(1, endDayIdx - startDayIdx + 1);
  const sampleCount = Math.min(Math.max(2, totalDays + 1), 16);

  const sortedInPeriod = [];
  for (const [dayIdx, delta] of netDeltaByDayIdx.entries()) {
    if (dayIdx >= startDayIdx && dayIdx <= endDayIdx) sortedInPeriod.push([dayIdx, delta]);
  }
  sortedInPeriod.sort((a, b) => a[0] - b[0]);

  const points = [];
  let cursor = 0;
  let running = startBalance;

  // First point is opening balance before startDayIdx changes, remaining points track end-of-day checkpoints.
  const startLabel = new Date((startDayIdx - 1) * MS_PER_DAY).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC'
  });
  points.push({
    label: 'Start',
    fullLabel: `Before ${startLabel}`,
    balance: startBalance,
    deltaFromStart: 0
  });

  const checkpoints = sampleCount - 1;
  for (let s = 0; s < checkpoints; s++) {
    const offset = checkpoints === 1 ? totalDays - 1 : Math.round((s * (totalDays - 1)) / (checkpoints - 1));
    const targetDayIdx = startDayIdx + offset;
    while (cursor < sortedInPeriod.length && sortedInPeriod[cursor][0] <= targetDayIdx) {
      running += sortedInPeriod[cursor][1];
      cursor++;
    }
    const bal = roundMoney(running, decimals);
    const dayDate = new Date(targetDayIdx * MS_PER_DAY);
    const shortLbl = dayDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    points.push({
      label: shortLbl,
      fullLabel: shortLbl,
      balance: bal,
      deltaFromStart: roundMoney(bal - startBalance, decimals)
    });
  }

  const finalPoint = points[points.length - 1];
  const change = roundMoney(finalPoint.balance - startBalance, decimals);
  const changePct =
    Math.abs(startBalance) > 0 ? Math.round((change / Math.abs(startBalance)) * 1000) / 10 : null;

  let minBalance = startBalance;
  let maxBalance = startBalance;
  for (const pt of points) {
    if (pt.balance < minBalance) minBalance = pt.balance;
    if (pt.balance > maxBalance) maxBalance = pt.balance;
  }

  return {
    points,
    startBalance,
    endBalance: finalPoint.balance,
    change,
    changePct,
    minBalance,
    maxBalance
  };
}

function detectRecurringExpenses(recentGroups, nowMs, decimals = 2) {
  const detected = [];

  for (const group of recentGroups.values()) {
    if (group.entries.length < 2) continue;

    // Deduplicate same-day entries so double-swipes or edits don't create false weekly/daily streaks.
    const sorted = [...group.entries].sort((a, b) => a.ts - b.ts);
    const distinctDayEntries = [];
    for (const item of sorted) {
      const prev = distinctDayEntries[distinctDayEntries.length - 1];
      if (!prev || item.dayIdx !== prev.dayIdx) {
        distinctDayEntries.push({ ...item });
      }
    }
    if (distinctDayEntries.length < 2) continue;

    const gaps = [];
    for (let i = 1; i < distinctDayEntries.length; i++) {
      const diffDays = (distinctDayEntries[i].ts - distinctDayEntries[i - 1].ts) / MS_PER_DAY;
      if (diffDays >= 4) gaps.push(diffDays);
    }
    if (gaps.length === 0) continue;

    const sortedGaps = [...gaps].sort((a, b) => a - b);
    const medianGap = sortedGaps[Math.floor(sortedGaps.length / 2)];

    let cadence = null;
    let intervalDays = 30;
    let monthlyFactor = 1;
    let minGap = 24;
    let maxGap = 36;

    if (medianGap >= 5 && medianGap <= 9.5) {
      cadence = 'Weekly';
      intervalDays = 7;
      monthlyFactor = 4.33;
      minGap = 4;
      maxGap = 10.5;
    } else if (medianGap >= 12 && medianGap <= 17) {
      cadence = 'Biweekly';
      intervalDays = 14;
      monthlyFactor = 2.17;
      minGap = 11;
      maxGap = 18;
    } else if (medianGap >= 25 && medianGap <= 36) {
      cadence = 'Monthly';
      intervalDays = 30;
      monthlyFactor = 1;
      minGap = 23;
      maxGap = 37;
    }

    if (!cadence) continue;

    const consistentGaps = gaps.filter((g) => g >= minGap && g <= maxGap).length;
    if (consistentGaps / gaps.length < 0.6) continue;

    const amounts = distinctDayEntries.map((e) => e.amount).sort((a, b) => a - b);
    const medianAmount = amounts[Math.floor(amounts.length / 2)];
    if (medianAmount <= 0) continue;

    // Subscriptions/bills have stable amounts (allow small utility/FX drift up to 35%).
    const withinTolerance = amounts.every((amt) => Math.abs(amt - medianAmount) / medianAmount <= 0.35);
    if (!withinTolerance) continue;

    const latest = distinctDayEntries[distinctDayEntries.length - 1];
    const nextTs = latest.ts + intervalDays * MS_PER_DAY;
    // Skip stale patterns whose next expected charge already passed by > 25 days.
    if (nowMs - nextTs > 25 * MS_PER_DAY) continue;

    const monthlyEquivalent = roundMoney(latest.amount * monthlyFactor, decimals);
    const daysUntil = Math.round((nextTs - nowMs) / MS_PER_DAY);

    detected.push({
      key: group.key,
      name: group.name,
      icon: group.icon,
      color: group.color,
      cadence,
      occurrences: distinctDayEntries.length,
      lastAmount: roundMoney(latest.amount, decimals),
      monthlyEquivalent,
      lastDateLabel: new Date(latest.ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
      nextDateLabel: new Date(nextTs).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
      daysUntil
    });
  }

  detected.sort((a, b) => b.monthlyEquivalent - a.monthlyEquivalent || b.occurrences - a.occurrences);

  const monthlyCommittedTotal = roundMoney(
    detected.reduce((sum, item) => sum + item.monthlyEquivalent, 0),
    decimals
  );

  return {
    items: detected.slice(0, 8),
    count: detected.length,
    monthlyCommittedTotal
  };
}

function buildCashFlowSankey(totalIncome, totalExpense, netFlow, incomeBreakdown, categoryBreakdown, decimals = 2) {
  const pool = roundMoney(Math.max(totalIncome, totalExpense), decimals);
  if (pool <= 0) {
    return { pool: 0, sources: [], targets: [], surplus: 0, deficit: 0 };
  }

  const sources = [];
  if (totalIncome > 0) {
    const topSources = incomeBreakdown.slice(0, 4);
    let shownIncome = 0;
    for (const src of topSources) {
      shownIncome += src.amount;
      sources.push({
        id: `src-${src.id}`,
        name: src.name,
        icon: src.icon,
        amount: src.amount,
        sharePct: Math.round((src.amount / pool) * 100),
        color: src.color
      });
    }
    const remIncome = roundMoney(Math.max(0, totalIncome - shownIncome), decimals);
    if (remIncome > 0) {
      sources.push({
        id: 'src-other',
        name: 'Other Income',
        icon: 'wallet',
        amount: remIncome,
        sharePct: Math.round((remIncome / pool) * 100),
        color: '#34D399'
      });
    }
  }

  const deficit = netFlow < 0 ? roundMoney(Math.abs(netFlow), decimals) : 0;
  if (deficit > 0) {
    sources.push({
      id: 'src-reserves',
      name: totalIncome > 0 ? 'From Savings' : 'Cash Reserves',
      icon: 'landmark',
      amount: deficit,
      sharePct: Math.round((deficit / pool) * 100),
      color: '#FFB800'
    });
  }

  const targets = [];
  const surplus = netFlow > 0 ? roundMoney(netFlow, decimals) : 0;
  if (surplus > 0) {
    targets.push({
      id: 'tgt-savings',
      name: 'Net Saved',
      icon: 'sprout',
      amount: surplus,
      sharePct: Math.round((surplus / pool) * 100),
      color: '#00E676',
      isSavings: true
    });
  }

  const maxCatTargets = surplus > 0 ? 4 : 5;
  const topCats = categoryBreakdown.slice(0, maxCatTargets);
  let shownSpend = 0;
  for (const cat of topCats) {
    shownSpend += cat.amount;
    targets.push({
      id: `tgt-${cat.id}`,
      name: cat.name,
      icon: cat.icon,
      amount: cat.amount,
      sharePct: Math.round((cat.amount / pool) * 100),
      color: cat.color,
      isSavings: false
    });
  }
  const remSpend = roundMoney(Math.max(0, totalExpense - shownSpend), decimals);
  if (remSpend > 0) {
    targets.push({
      id: 'tgt-other',
      name: 'Other Spend',
      icon: 'package',
      amount: remSpend,
      sharePct: Math.round((remSpend / pool) * 100),
      color: '#94A3B8',
      isSavings: false
    });
  }

  return { pool, sources, targets, surplus, deficit };
}

export function computeAnalytics({
  transactions,
  categories,
  wallets,
  analyticsRange,
  customStartDate,
  customEndDate,
  resolveTxCategory,
  currencyFilter = null,
  homeCurrency = 'INR'
}) {
  const now = new Date();
  const currentMonth = now.getMonth();
  const currentYear = now.getFullYear();
  const daysInCurrentMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
  const monthElapsedPct = Math.round((now.getDate() / daysInCurrentMonth) * 100);
  const remainingDaysInMonth = Math.max(1, daysInCurrentMonth - now.getDate() + 1);

  const activeWindow = resolvePeriodWindow(analyticsRange, customStartDate, customEndDate, now);
  const windowStartMs = activeWindow.start ? activeWindow.start.getTime() : null;
  const windowEndMs = activeWindow.end.getTime();

  const previousWindow = resolvePreviousPeriodWindow(analyticsRange, activeWindow, now);
  const prevStartMs = previousWindow ? previousWindow.start.getTime() : null;
  const prevEndMs = previousWindow ? previousWindow.end.getTime() : null;
  const prevStartDayIdx = previousWindow ? utcDayIndex(previousWindow.start) : null;

  const baseHomeCurrency = normalizeCurrencyCode(homeCurrency, 'INR');
  const categoryById = new Map(categories.map((item) => [item.id, item]));
  const walletById = new Map(wallets.map((item) => [item.id, item]));
  const walletCurrencyById = new Map(
    wallets.map((item) => [item.id, normalizeCurrencyCode(item?.currency, baseHomeCurrency)])
  );
  const getWalletCurrency = (wallet) => normalizeCurrencyCode(wallet?.currency, baseHomeCurrency);
  const getTxCurrency = (tx) => normalizeCurrencyCode(tx?.currency || walletCurrencyById.get(tx?.wallet_id), baseHomeCurrency);

  // Discover all currencies present across wallets and period activity without converting/mixing values.
  const currencyTotalsMap = new Map();
  const ensureCurrencyEntry = (code) => {
    const norm = normalizeCurrencyCode(code, baseHomeCurrency);
    let entry = currencyTotalsMap.get(norm);
    if (!entry) {
      const meta = getCurrencyMeta(norm);
      entry = {
        code: norm,
        symbol: meta.symbol,
        flag: meta.flag,
        name: meta.name,
        decimals: meta.decimals,
        balance: 0,
        spend: 0,
        income: 0
      };
      currencyTotalsMap.set(norm, entry);
    }
    return entry;
  };

  for (const w of wallets) {
    const entry = ensureCurrencyEntry(getWalletCurrency(w));
    entry.balance = roundMoney(entry.balance + (Number(w?.balance) || 0), entry.decimals);
  }

  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    if (!tx?.created_at) continue;
    const ts = Date.parse(tx.created_at);
    if (isNaN(ts)) continue;
    if (windowStartMs !== null && (ts < windowStartMs || ts > windowEndMs)) continue;
    const code = getTxCurrency(tx);
    const entry = ensureCurrencyEntry(code);
    if (tx.type === 'expense') {
      entry.spend = roundMoney(entry.spend + getPersonalExpenseAmount(tx, entry.decimals), entry.decimals);
    } else if (tx.type === 'income' && !isSettlementTx(tx)) {
      entry.income = roundMoney(entry.income + (Number(tx.amount) || 0), entry.decimals);
    }
  }

  if (currencyTotalsMap.size === 0) {
    ensureCurrencyEntry(baseHomeCurrency);
  }

  const availableCurrencies = Array.from(currencyTotalsMap.values()).sort((a, b) => {
    if (a.code === baseHomeCurrency && b.code !== baseHomeCurrency) return -1;
    if (b.code === baseHomeCurrency && a.code !== baseHomeCurrency) return 1;
    return (b.spend + b.income + Math.abs(b.balance)) - (a.spend + a.income + Math.abs(a.balance)) || a.code.localeCompare(b.code);
  });

  const normalizedFilter = currencyFilter ? normalizeCurrencyCode(currencyFilter, baseHomeCurrency) : null;
  const activeCurrency =
    normalizedFilter && currencyTotalsMap.has(normalizedFilter)
      ? normalizedFilter
      : availableCurrencies.find((c) => c.code === baseHomeCurrency && (c.spend > 0 || c.income > 0 || wallets.some((w) => getWalletCurrency(w) === c.code)))?.code ||
        availableCurrencies.find((c) => c.spend > 0 || c.income > 0)?.code ||
        availableCurrencies[0]?.code ||
        baseHomeCurrency;

  const activeCurrencyMeta = getCurrencyMeta(activeCurrency);
  const activeDecimals = activeCurrencyMeta.decimals;
  const homeDecimals = getCurrencyMeta(baseHomeCurrency).decimals;
  const currencyFilteredWallets = wallets.filter((w) => getWalletCurrency(w) === activeCurrency);

  const filteredTx = [];
  const currentMonthCatTotals = {};
  const homeMonthCatTotals = {};
  const expenseEntries = [];
  const prevCategoryTotals = {};
  const prevDailyAmtByDayIdx = new Map();
  const allDailyByDayIdx = new Map();
  const netDeltaByDayIdx = new Map();
  const recurringGroups = new Map();
  const nowMs = now.getTime();
  const recurringWindowStartMs = nowMs - 190 * MS_PER_DAY;
  const periodDailyInfo = new Map();
  const periodDailyAmtByIdx = new Map();
  const activeDayIdxSet = new Set();

  let currentMonthTotalExpense = 0;
  let minFilteredTs = Infinity;
  let maxFilteredTs = -Infinity;
  let prevPeriodExpense = previousWindow ? 0 : null;
  let prevPeriodIncome = previousWindow ? 0 : null;

  let totalExpense = 0;
  let grossOutflow = 0;
  let totalIncome = 0;
  let totalSettledInPeriod = 0;
  let owedCreatedInPeriod = 0;
  let shortcutCount = 0;
  let shortcutExpenseAmount = 0;
  let appExpenseAmount = 0;
  let appCount = 0;
  let expenseCount = 0;
  let transferCount = 0;
  let transferVolume = 0;

  const categoryTotals = {};
  const categoryCounts = {};
  const categoryTopTx = {};
  const incomeCatTotals = {};
  const incomeCatCounts = {};
  const walletTotals = {};
  const walletFlows = {};
  const merchantMap = new Map();
  const expenseList = [];
  const expenseAmounts = [];
  const incomeEntries = [];
  const weekdayTotals = Array(7).fill(0);
  const weekdayCounts = Array(7).fill(0);

  const ensureWalletFlow = (walletId) => {
    if (!walletFlows[walletId]) {
      walletFlows[walletId] = { outflow: 0, personalSpend: 0, regularInflow: 0, settlementInflow: 0, transferIn: 0, transferOut: 0 };
    }
    return walletFlows[walletId];
  };

  for (const w of currencyFilteredWallets) {
    ensureWalletFlow(w.id);
  }

  const timeOfDayMap = {
    morning: { id: 'morning', label: 'Morning', sub: '6am–12pm', icon: 'sunrise', amount: 0, count: 0, color: '#FFB800' },
    afternoon: { id: 'afternoon', label: 'Afternoon', sub: '12pm–5pm', icon: 'sun', amount: 0, count: 0, color: '#FF7A2F' },
    evening: { id: 'evening', label: 'Evening', sub: '5pm–10pm', icon: 'sunset', amount: 0, count: 0, color: '#FF5470' },
    night: { id: 'night', label: 'Late Night', sub: '10pm–6am', icon: 'moon', amount: 0, count: 0, color: '#A78BFA' }
  };

  const microCut = activeCurrencyMeta.decimals === 0 ? 1000 : activeCurrency === 'INR' ? 100 : 15;
  const midCut = activeCurrencyMeta.decimals === 0 ? 5000 : activeCurrency === 'INR' ? 500 : 75;
  const microLabel = formatCurrencyAmount(microCut, activeCurrency, { maximumFractionDigits: 0 });
  const midLabel = formatCurrencyAmount(midCut, activeCurrency, { maximumFractionDigits: 0 });
  const ticketBuckets = {
    micro: { label: `Micro (< ${microLabel})`, count: 0, amount: 0, color: '#22D38A' },
    medium: { label: `Mid (${microLabel}–${midLabel})`, count: 0, amount: 0, color: '#FFB800' },
    large: { label: `Big (> ${midLabel})`, count: 0, amount: 0, color: '#FF5470' }
  };

  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    if (!tx?.created_at) continue;
    const txDate = new Date(tx.created_at);
    const ts = txDate.getTime();
    if (isNaN(ts)) continue;

    const txCurrency = getTxCurrency(tx);
    const destCurrency = tx.type === 'transfer' && tx.to_wallet_id
      ? normalizeCurrencyCode(walletCurrencyById.get(tx.to_wallet_id), baseHomeCurrency)
      : txCurrency;
    const isTransferInCurrency = tx.type === 'transfer' && (txCurrency === activeCurrency || destCurrency === activeCurrency);

    const isExpense = tx.type === 'expense';
    const personalAmount = isExpense ? getPersonalExpenseAmount(tx) : 0;
    const rawAmount = Number(tx.amount) || 0;
    const dayIdx = utcDayIndex(txDate);

    let resolvedResult = null;
    const getResolved = () => {
      if (!resolvedResult) resolvedResult = resolveTxCategory(tx);
      return resolvedResult;
    };

    // Keep Settings monthly budget totals updated for Home Currency regardless of selected Insights currency.
    if (isExpense && personalAmount > 0 && txCurrency === baseHomeCurrency && txDate.getMonth() === currentMonth && txDate.getFullYear() === currentYear) {
      const cat = getResolved().category;
      const key = cat?.id || tx.category_id;
      if (key) homeMonthCatTotals[key] = roundMoney((homeMonthCatTotals[key] || 0) + personalAmount, homeDecimals);
    }

    if (txCurrency !== activeCurrency && !isTransferInCurrency) continue;

    // Accumulate net wallet delta per dayIdx in activeCurrency for Balance Trajectory reconstruction.
    if (tx.type === 'transfer') {
      let txNet = 0;
      if (txCurrency === activeCurrency) txNet -= rawAmount;
      if (destCurrency === activeCurrency) txNet += getTransferReceiveAmount(tx);
      if (txNet !== 0) netDeltaByDayIdx.set(dayIdx, (netDeltaByDayIdx.get(dayIdx) || 0) + txNet);
    } else if (tx.type === 'income' && txCurrency === activeCurrency) {
      netDeltaByDayIdx.set(dayIdx, (netDeltaByDayIdx.get(dayIdx) || 0) + rawAmount);
    } else if (isExpense && txCurrency === activeCurrency) {
      netDeltaByDayIdx.set(dayIdx, (netDeltaByDayIdx.get(dayIdx) || 0) - rawAmount);
    }

    // Track 35-day heatmap across entire transaction dataset (for active currency)
    if (isExpense && personalAmount > 0 && txCurrency === activeCurrency) {
      let allBucket = allDailyByDayIdx.get(dayIdx);
      if (!allBucket) {
        allBucket = { amount: 0, count: 0 };
        allDailyByDayIdx.set(dayIdx, allBucket);
      }
      allBucket.amount += personalAmount;
      allBucket.count += 1;

      if (ts >= recurringWindowStartMs && ts <= nowMs) {
        const { category, cleanNote } = getResolved();
        const trimmed = String(cleanNote || '').trim();
        if (trimmed.length >= 2) {
          const rKey = `${trimmed.toLowerCase().replace(/\s+/g, ' ')}::${category?.id || 'none'}`;
          let rec = recurringGroups.get(rKey);
          if (!rec) {
            rec = {
              key: rKey,
              name: trimmed,
              icon: category?.icon || 'repeat',
              color: getCategoryAccentColor(category, recurringGroups.size),
              entries: []
            };
            recurringGroups.set(rKey, rec);
          }
          rec.entries.push({ ts, dayIdx, amount: personalAmount });
        }
      }
    }

    // Previous period aggregation (totals + per-category + cumulative pace)
    if (previousWindow && ts >= prevStartMs && ts <= prevEndMs && txCurrency === activeCurrency) {
      if (isExpense) {
        prevPeriodExpense += personalAmount;
        if (personalAmount > 0) {
          prevDailyAmtByDayIdx.set(dayIdx, (prevDailyAmtByDayIdx.get(dayIdx) || 0) + personalAmount);
          const cat = getResolved().category;
          const catKey = cat && categoryById.has(cat.id) ? cat.id : 'uncategorized';
          prevCategoryTotals[catKey] = (prevCategoryTotals[catKey] || 0) + personalAmount;
        }
      } else if (tx.type === 'income' && !isSettlementTx(tx)) {
        prevPeriodIncome += rawAmount;
      }
    }

    // Track current-month category totals independently of range selection for budget guardrails.
    if (isExpense && personalAmount > 0 && txCurrency === activeCurrency && txDate.getMonth() === currentMonth && txDate.getFullYear() === currentYear) {
      currentMonthTotalExpense += personalAmount;
      const cat = getResolved().category;
      const key = cat?.id || tx.category_id;
      if (key) currentMonthCatTotals[key] = roundMoney((currentMonthCatTotals[key] || 0) + personalAmount, activeDecimals);
    }

    // Active period filter
    if (windowStartMs !== null && (ts < windowStartMs || ts > windowEndMs)) continue;

    filteredTx.push(tx);
    if (ts < minFilteredTs) minFilteredTs = ts;
    if (ts > maxFilteredTs) maxFilteredTs = ts;

    if (tx.source === 'shortcut') shortcutCount++;
    else appCount++;

    if (tx.type === 'transfer') {
      transferCount++;
      const receiveAmt = getTransferReceiveAmount(tx);
      if (txCurrency === activeCurrency) {
        transferVolume += rawAmount;
        if (tx.wallet_id) ensureWalletFlow(tx.wallet_id).transferOut += rawAmount;
      }
      if (destCurrency === activeCurrency) {
        if (txCurrency !== activeCurrency) transferVolume += receiveAmt;
        if (tx.to_wallet_id) ensureWalletFlow(tx.to_wallet_id).transferIn += receiveAmt;
      }
      continue;
    }

    if (tx.type === 'income') {
      if (isSettlementTx(tx)) {
        totalSettledInPeriod += rawAmount;
        if (tx.wallet_id) ensureWalletFlow(tx.wallet_id).settlementInflow += rawAmount;
      } else {
        totalIncome += rawAmount;
        incomeEntries.push({ ts, amount: rawAmount });
        if (tx.wallet_id) ensureWalletFlow(tx.wallet_id).regularInflow += rawAmount;
        const { category } = getResolved();
        const incKey = category && categoryById.has(category.id) ? category.id : 'uncategorized_income';
        incomeCatTotals[incKey] = (incomeCatTotals[incKey] || 0) + rawAmount;
        incomeCatCounts[incKey] = (incomeCatCounts[incKey] || 0) + 1;
      }
      continue;
    }

    if (!isExpense) continue;

    grossOutflow += rawAmount;
    if (tx.wallet_id) ensureWalletFlow(tx.wallet_id).outflow += rawAmount;

    if (isSplitExpense(tx)) {
      owedCreatedInPeriod += roundMoney(Math.max(0, rawAmount - personalAmount), activeDecimals);
    }

    // Exclude 100%-reimbursable expenses (my_share === 0) from personal spend averages and active spend days.
    if (personalAmount <= 0) continue;

    if (tx.source === 'shortcut') shortcutExpenseAmount += personalAmount;
    else appExpenseAmount += personalAmount;

    if (tx.wallet_id) ensureWalletFlow(tx.wallet_id).personalSpend += personalAmount;

    totalExpense += personalAmount;
    expenseCount++;
    expenseList.push(tx);
    expenseAmounts.push(personalAmount);
    expenseEntries.push({ ts, personalAmount });

    activeDayIdxSet.add(dayIdx);
    periodDailyAmtByIdx.set(dayIdx, (periodDailyAmtByIdx.get(dayIdx) || 0) + personalAmount);
    let dayBucket = periodDailyInfo.get(dayIdx);
    if (!dayBucket) {
      dayBucket = {
        dayIdx,
        ts,
        amount: 0,
        count: 0
      };
      periodDailyInfo.set(dayIdx, dayBucket);
    }
    dayBucket.amount += personalAmount;
    dayBucket.count += 1;

    const weekday = txDate.getDay();
    weekdayTotals[weekday] += personalAmount;
    weekdayCounts[weekday]++;

    const hour = txDate.getHours();
    const slotKey =
      hour >= 6 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : hour >= 17 && hour < 22 ? 'evening' : 'night';
    timeOfDayMap[slotKey].amount += personalAmount;
    timeOfDayMap[slotKey].count++;

    const tierKey = personalAmount < microCut ? 'micro' : personalAmount <= midCut ? 'medium' : 'large';
    ticketBuckets[tierKey].count++;
    ticketBuckets[tierKey].amount += personalAmount;

    const { category, cleanNote } = getResolved();
    const categoryKey = category && categoryById.has(category.id) ? category.id : 'uncategorized';
    categoryTotals[categoryKey] = (categoryTotals[categoryKey] || 0) + personalAmount;
    categoryCounts[categoryKey] = (categoryCounts[categoryKey] || 0) + 1;
    if (!categoryTopTx[categoryKey]) categoryTopTx[categoryKey] = [];
    categoryTopTx[categoryKey].push(tx);

    if (tx.wallet_id) walletTotals[tx.wallet_id] = (walletTotals[tx.wallet_id] || 0) + personalAmount;

    // Merchant / Note aggregation
    const trimmedNote = String(cleanNote || '').trim();
    if (trimmedNote) {
      const mKey = trimmedNote.toLowerCase();
      let merchant = merchantMap.get(mKey);
      if (!merchant) {
        merchant = {
          key: mKey,
          name: trimmedNote,
          amount: 0,
          count: 0,
          categoryIcon: category?.icon || 'arrow-up-right',
          lastTs: ts
        };
        merchantMap.set(mKey, merchant);
      }
      merchant.amount += personalAmount;
      merchant.count += 1;
      if (ts > merchant.lastTs) {
        merchant.lastTs = ts;
        merchant.name = trimmedNote;
      }
    }
  }

  let effectiveDays = activeWindow.daysCount;
  let periodStartDate = activeWindow.start;
  let periodEndDate = activeWindow.end;

  if (!effectiveDays) {
    if (minFilteredTs !== Infinity) {
      periodStartDate = startOfDay(new Date(minFilteredTs));
      periodEndDate = endOfDay(new Date(Math.max(maxFilteredTs, now.getTime())));
      effectiveDays = Math.max(1, Math.round((periodEndDate.getTime() - periodStartDate.getTime()) / MS_PER_DAY));
    } else {
      effectiveDays = 1;
      periodStartDate = startOfDay(now);
      periodEndDate = endOfDay(now);
    }
  }

  const startDayIdx = utcDayIndex(periodStartDate);
  const streakEndDate = periodEndDate.getTime() > now.getTime() ? endOfDay(now) : periodEndDate;
  const endDayIdx = utcDayIndex(streakEndDate);
  if (analyticsRange === 'custom' && periodEndDate.getTime() > now.getTime()) {
    effectiveDays = Math.max(1, endDayIdx - startDayIdx + 1);
  }

  totalExpense = roundMoney(totalExpense, activeDecimals);
  grossOutflow = roundMoney(grossOutflow, activeDecimals);
  totalIncome = roundMoney(totalIncome, activeDecimals);
  totalSettledInPeriod = roundMoney(totalSettledInPeriod, activeDecimals);
  owedCreatedInPeriod = roundMoney(owedCreatedInPeriod, activeDecimals);
  transferVolume = roundMoney(transferVolume, activeDecimals);
  currentMonthTotalExpense = roundMoney(currentMonthTotalExpense, activeDecimals);

  let expenseDeltaPct = null;
  let incomeDeltaPct = null;
  let netFlowDelta = null;
  if (previousWindow) {
    if (prevPeriodExpense > 0) expenseDeltaPct = Math.round(((totalExpense - prevPeriodExpense) / prevPeriodExpense) * 100);
    if (prevPeriodIncome > 0) incomeDeltaPct = Math.round(((totalIncome - prevPeriodIncome) / prevPeriodIncome) * 100);
    prevPeriodExpense = roundMoney(prevPeriodExpense, activeDecimals);
    prevPeriodIncome = roundMoney(prevPeriodIncome, activeDecimals);
    netFlowDelta = roundMoney((totalIncome - totalExpense) - (prevPeriodIncome - prevPeriodExpense), activeDecimals);
  }

  const dailyAvgExpense = totalExpense / Math.max(1, effectiveDays);
  const projectedMonthSpend = Math.round(dailyAvgExpense * daysInCurrentMonth);
  const savingsRate = totalIncome > 0 ? Math.round(((totalIncome - totalExpense) / totalIncome) * 100) : null;

  const totalLiquidBalance = roundMoney(
    currencyFilteredWallets.reduce((sum, w) => sum + (Number(w?.balance) || 0), 0),
    activeDecimals
  );
  const cashRunwayDays = dailyAvgExpense > 0 && totalLiquidBalance > 0 ? Math.round(totalLiquidBalance / dailyAvgExpense) : null;

  const sortedAmounts = [...expenseAmounts].sort((a, b) => a - b);
  const avgTicket = expenseCount > 0 ? Math.round(totalExpense / expenseCount) : 0;
  let medianTicket = 0;
  let p90Ticket = 0;
  let paretoTop20PctShare = 0;
  if (sortedAmounts.length > 0) {
    const mid = Math.floor(sortedAmounts.length / 2);
    medianTicket = Math.round(
      sortedAmounts.length % 2 === 1 ? sortedAmounts[mid] : (sortedAmounts[mid - 1] + sortedAmounts[mid]) / 2
    );
    p90Ticket = Math.round(sortedAmounts[Math.min(sortedAmounts.length - 1, Math.floor(sortedAmounts.length * 0.9))]);
    if (totalExpense > 0) {
      const topCount = Math.max(1, Math.ceil(sortedAmounts.length * 0.2));
      let topSum = 0;
      for (let idx = sortedAmounts.length - topCount; idx < sortedAmounts.length; idx++) {
        topSum += sortedAmounts[idx];
      }
      paretoTop20PctShare = Math.min(100, Math.round((topSum / totalExpense) * 100));
    }
  }

  const activeSpendDays = activeDayIdxSet.size;
  const elapsedSpanDays = endDayIdx < startDayIdx ? 0 : effectiveDays;
  const noSpendDays = Math.max(0, elapsedSpanDays - activeSpendDays);
  const noSpendPct = Math.round((noSpendDays / Math.max(1, effectiveDays)) * 100);
  const { longestNoSpendStreak, currentNoSpendStreak } = computeZeroSpendStreaks(activeDayIdxSet, startDayIdx, endDayIdx);

  let peakSingleDay = null;
  for (const dayInfo of periodDailyInfo.values()) {
    if (!peakSingleDay || dayInfo.amount > peakSingleDay.amount) {
      peakSingleDay = dayInfo;
    }
  }
  if (peakSingleDay) {
    peakSingleDay = {
      dayIdx: peakSingleDay.dayIdx,
      dateLabel: new Date(peakSingleDay.ts).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }),
      amount: roundMoney(peakSingleDay.amount),
      count: peakSingleDay.count
    };
  }

  const trendBars = buildTrendBars(expenseEntries, periodStartDate, periodEndDate, effectiveDays, now);
  const dualTrendBars = buildDualTrendBars(
    expenseEntries,
    incomeEntries,
    periodStartDate,
    periodEndDate,
    effectiveDays,
    now,
    activeDecimals
  );
  const maxTrendSpend = Math.max(...trendBars.map((bar) => bar.amount), 1);
  const maxDualTrendVal = Math.max(...dualTrendBars.map((bar) => Math.max(bar.spend, bar.income)), 1);
  const trendAvg = trendBars.reduce((sum, bar) => sum + bar.amount, 0) / Math.max(1, trendBars.length);

  const balanceTrajectory = buildBalanceTrajectory(
    netDeltaByDayIdx,
    totalLiquidBalance,
    startDayIdx,
    endDayIdx,
    activeDecimals
  );
  const recurringSummary = detectRecurringExpenses(recurringGroups, nowMs, activeDecimals);

  const totalDaysInScope = analyticsRange === 'month' ? daysInCurrentMonth : Math.max(1, endDayIdx - startDayIdx + 1);
  const paceSeries = buildPaceSeries(
    periodDailyAmtByIdx,
    prevDailyAmtByDayIdx,
    startDayIdx,
    endDayIdx,
    prevStartDayIdx,
    totalDaysInScope
  );
  const calendarHeatmap = buildCalendarHeatmap(allDailyByDayIdx, now);

  const maxDowSpend = Math.max(...weekdayTotals, 1);
  const dowBreakdown = WEEKDAY_ORDER.map((dayNum) => ({
    dayNum,
    label: WEEKDAY_LABELS[dayNum],
    amount: roundMoney(weekdayTotals[dayNum]),
    count: weekdayCounts[dayNum],
    pctOfMax: Math.round((weekdayTotals[dayNum] / maxDowSpend) * 100),
    sharePct: totalExpense > 0 ? Math.round((weekdayTotals[dayNum] / totalExpense) * 100) : 0
  }));
  const peakDow = [...dowBreakdown].sort((a, b) => b.amount - a.amount)[0] || null;

  const weekdayAmount = weekdayTotals[1] + weekdayTotals[2] + weekdayTotals[3] + weekdayTotals[4] + weekdayTotals[5];
  const weekdayCount = weekdayCounts[1] + weekdayCounts[2] + weekdayCounts[3] + weekdayCounts[4] + weekdayCounts[5];
  const weekendAmount = weekdayTotals[0] + weekdayTotals[6];
  const weekendCount = weekdayCounts[0] + weekdayCounts[6];
  const spanDaysForDow = Math.max(0, endDayIdx - startDayIdx + 1);
  const fullWeeksForDow = Math.floor(spanDaysForDow / 7);
  const remDaysForDow = spanDaysForDow % 7;
  let actualWeekdays = fullWeeksForDow * 5;
  let actualWeekendDays = fullWeeksForDow * 2;
  const startDowForAvg = periodStartDate.getDay();
  for (let r = 0; r < remDaysForDow; r++) {
    const dow = (startDowForAvg + r) % 7;
    if (dow === 0 || dow === 6) actualWeekendDays += 1;
    else actualWeekdays += 1;
  }
  const weekdayDailyAvg = actualWeekdays > 0 ? roundMoney(weekdayAmount / actualWeekdays) : 0;
  const weekendDailyAvg = actualWeekendDays > 0 ? roundMoney(weekendAmount / actualWeekendDays) : 0;
  const weekendVsWeekday = {
    weekdayAmount: roundMoney(weekdayAmount),
    weekdayCount,
    weekdayDailyAvg,
    weekendAmount: roundMoney(weekendAmount),
    weekendCount,
    weekendDailyAvg,
    weekendRatio: weekdayDailyAvg > 0 ? +(weekendDailyAvg / weekdayDailyAvg).toFixed(1) : null
  };

  const timeOfDayBreakdown = Object.values(timeOfDayMap).map((slot) => ({
    ...slot,
    amount: roundMoney(slot.amount),
    pct: totalExpense > 0 ? Math.round((slot.amount / totalExpense) * 100) : 0
  }));
  const peakTimeSlot = [...timeOfDayBreakdown].sort((a, b) => b.amount - a.amount)[0] || null;

  const categoryBreakdown = Object.keys(categoryTotals)
    .map((categoryId, index) => {
      const cat = categoryById.get(categoryId);
      const amount = roundMoney(categoryTotals[categoryId], activeDecimals);
      const prevAmount = roundMoney(prevCategoryTotals[categoryId] || 0, activeDecimals);
      const count = categoryCounts[categoryId] || 0;
      const budget = Number(cat?.monthly_budget) || 0;
      const currentSpent = roundMoney(currentMonthCatTotals[categoryId] || 0, activeDecimals);
      const topItems = [...(categoryTopTx[categoryId] || [])]
        .sort((a, b) => getPersonalExpenseAmount(b) - getPersonalExpenseAmount(a))
        .slice(0, 4);
      return {
        id: categoryId,
        name: cat?.name || 'Other',
        icon: cat?.icon || 'arrow-up-right',
        amount,
        prevAmount,
        deltaAmount: previousWindow ? roundMoney(amount - prevAmount, activeDecimals) : null,
        deltaPct: previousWindow && prevAmount > 0 ? Math.round(((amount - prevAmount) / prevAmount) * 100) : null,
        count,
        avgTicket: count > 0 ? Math.round(amount / count) : 0,
        pct: totalExpense > 0 ? Math.round((amount / totalExpense) * 100) : 0,
        exactShare: totalExpense > 0 ? amount / totalExpense : 0,
        budget: activeCurrency === baseHomeCurrency ? budget : 0,
        budgetPct: activeCurrency === baseHomeCurrency && budget > 0 ? Math.round((currentSpent / budget) * 100) : null,
        color: getCategoryAccentColor(cat, index),
        topItems
      };
    })
    .sort((a, b) => b.amount - a.amount);

  const isHomeCurrencyActive = activeCurrency === baseHomeCurrency;
  const budgetedCategories = isHomeCurrencyActive
    ? categories
        .filter((cat) => cat.type === 'expense' && Number(cat.monthly_budget) > 0)
        .map((cat, index) => {
          const spent = roundMoney(currentMonthCatTotals[cat.id] || 0, activeDecimals);
          const limit = Number(cat.monthly_budget);
          const remaining = Math.max(0, roundMoney(limit - spent, activeDecimals));
          const pct = Math.round((spent / limit) * 100);
          const paceStatus =
            pct > 100 ? 'over' : pct > monthElapsedPct + 15 ? 'fast' : pct >= 80 ? 'watch' : 'on_track';
          return {
            id: cat.id,
            name: cat.name,
            icon: cat.icon || 'arrow-up-right',
            spent,
            limit,
            remaining,
            overBy: Math.max(0, roundMoney(spent - limit, activeDecimals)),
            pct,
            safeDailyLimit: roundMoney(remaining / remainingDaysInMonth, activeDecimals),
            paceStatus,
            color: getCategoryAccentColor(cat, index)
          };
        })
        .sort((a, b) => b.pct - a.pct)
    : [];

  const totalBudgetLimit = roundMoney(budgetedCategories.reduce((sum, item) => sum + item.limit, 0), activeDecimals);
  const totalBudgetSpent = roundMoney(budgetedCategories.reduce((sum, item) => sum + item.spent, 0), activeDecimals);
  const currentMonthSafeDaily =
    totalBudgetLimit > 0 ? roundMoney(Math.max(0, totalBudgetLimit - totalBudgetSpent) / remainingDaysInMonth, activeDecimals) : null;

  const walletBreakdown = Object.keys(walletTotals)
    .map((accountId, index) => {
      const account = walletById.get(accountId);
      const amount = roundMoney(walletTotals[accountId], activeDecimals);
      return {
        id: accountId,
        name: account?.name || 'Account',
        icon: account?.icon || 'credit-card',
        color: account?.color || WALLET_COLORS[index % WALLET_COLORS.length],
        amount,
        pct: totalExpense > 0 ? Math.round((amount / totalExpense) * 100) : 0
      };
    })
    .sort((a, b) => b.amount - a.amount);

  const walletCashflow = Object.entries(walletFlows)
    .map(([accountId, flow], index) => {
      const account = walletById.get(accountId);
      const totalIn = roundMoney(flow.regularInflow + flow.settlementInflow + flow.transferIn, activeDecimals);
      const totalOut = roundMoney(flow.outflow + flow.transferOut, activeDecimals);
      return {
        id: accountId,
        name: account?.name || 'Account',
        icon: account?.icon || 'credit-card',
        color: account?.color || WALLET_COLORS[index % WALLET_COLORS.length],
        outflow: roundMoney(flow.outflow, activeDecimals),
        personalSpend: roundMoney(flow.personalSpend, activeDecimals),
        inflow: roundMoney(flow.regularInflow + flow.settlementInflow, activeDecimals),
        transferNet: roundMoney(flow.transferIn - flow.transferOut, activeDecimals),
        net: roundMoney(totalIn - totalOut, activeDecimals),
        expenseSharePct: totalExpense > 0 ? Math.round((flow.personalSpend / totalExpense) * 100) : 0
      };
    })
    .filter((w) => w.outflow > 0 || w.inflow > 0 || w.transferNet !== 0)
    .sort((a, b) => b.personalSpend - a.personalSpend || b.inflow - a.inflow);

  const incomeBreakdown = Object.keys(incomeCatTotals)
    .map((categoryId, index) => {
      const cat = categoryById.get(categoryId);
      const amount = roundMoney(incomeCatTotals[categoryId], activeDecimals);
      return {
        id: categoryId,
        name: cat?.name || 'Other Income',
        icon: cat?.icon || 'wallet',
        amount,
        count: incomeCatCounts[categoryId] || 0,
        pct: totalIncome > 0 ? Math.round((amount / totalIncome) * 100) : 0,
        color: getCategoryAccentColor(cat, index)
      };
    })
    .sort((a, b) => b.amount - a.amount);

  const topMerchants = Array.from(merchantMap.values())
    .sort((a, b) => b.amount - a.amount || b.count - a.count)
    .slice(0, 6)
    .map((m) => ({
      ...m,
      amount: roundMoney(m.amount),
      avgTicket: Math.round(m.amount / Math.max(1, m.count)),
      sharePct: totalExpense > 0 ? Math.round((m.amount / totalExpense) * 100) : 0
    }));

  const cashFlowSankey = buildCashFlowSankey(
    totalIncome,
    totalExpense,
    roundMoney(totalIncome - totalExpense, activeDecimals),
    incomeBreakdown,
    categoryBreakdown,
    activeDecimals
  );

  const categoryMovers = previousWindow
    ? {
        surges: categoryBreakdown
          .filter((c) => (c.deltaAmount || 0) > 0 && c.prevAmount > 0)
          .sort((a, b) => b.deltaAmount - a.deltaAmount)
          .slice(0, 3),
        drops: categoryBreakdown
          .filter((c) => (c.deltaAmount || 0) < 0 && c.prevAmount > 0)
          .sort((a, b) => a.deltaAmount - b.deltaAmount)
          .slice(0, 3)
      }
    : { surges: [], drops: [] };

  const smartInsights = [];
  if (longestNoSpendStreak >= 2) {
    smartInsights.push({
      icon: 'flame',
      title: `${longestNoSpendStreak}-Day Zero-Spend Streak`,
      detail:
        currentNoSpendStreak > 0
          ? `Active streak: ${currentNoSpendStreak} ${currentNoSpendStreak === 1 ? 'day' : 'days'} without spending.`
          : `Best streak in this period across ${noSpendDays} zero-spend days (${noSpendPct}%).`
    });
  } else if (noSpendDays > 0 && effectiveDays >= 3) {
    smartInsights.push({
      icon: 'shield-check',
      title: `${noSpendDays} Zero-Spend ${noSpendDays === 1 ? 'Day' : 'Days'}`,
      detail: `${noSpendPct}% of this ${effectiveDays}-day period recorded zero expenses.`
    });
  }
  if (weekendVsWeekday.weekendRatio && weekendVsWeekday.weekendRatio >= 1.35 && weekendCount >= 2) {
    smartInsights.push({
      icon: 'party-popper',
      title: `Weekend Surge (${weekendVsWeekday.weekendRatio}×)`,
      detail: `Weekend daily spend averages ${weekendVsWeekday.weekendRatio}× higher than Mon–Fri.`
    });
  }
  const fastBudget = budgetedCategories.find((b) => b.paceStatus === 'over' || b.paceStatus === 'fast');
  if (fastBudget) {
    smartInsights.push({
      icon: fastBudget.icon,
      title:
        fastBudget.paceStatus === 'over'
          ? `Over Limit: ${fastBudget.name}`
          : `Fast Burn: ${fastBudget.name}`,
      detail: `Used ${fastBudget.pct}% of monthly limit (${monthElapsedPct}% through the month).`
    });
  }
  if (categoryBreakdown[0] && totalExpense > 0) {
    const deltaNote =
      categoryBreakdown[0].deltaPct !== null
        ? ` (${categoryBreakdown[0].deltaPct > 0 ? '+' : ''}${categoryBreakdown[0].deltaPct}% vs prev)`
        : '';
    smartInsights.push({
      icon: categoryBreakdown[0].icon,
      title: `Top Category: ${categoryBreakdown[0].name}`,
      detail: `${categoryBreakdown[0].pct}% of expenditure in this period${deltaNote}.`
    });
  }
  if (paretoTop20PctShare >= 55 && expenseCount >= 5) {
    smartInsights.push({
      icon: 'scale',
      title: `Concentrated Spend (${paretoTop20PctShare}%)`,
      detail: `Your largest purchases drive ${paretoTop20PctShare}% of total spend.`
    });
  }
  if (peakTimeSlot && peakTimeSlot.amount > 0) {
    smartInsights.push({
      icon: peakTimeSlot.icon,
      title: `Peak Window: ${peakTimeSlot.label}`,
      detail: `${peakTimeSlot.pct}% of expenditure occurred during ${peakTimeSlot.sub}.`
    });
  }

  return {
    activeCurrency,
    availableCurrencies,
    homeCurrency: baseHomeCurrency,
    windowLabel: activeWindow.label,
    effectiveDays,
    daysInCurrentMonth,
    monthElapsedPct,
    remainingDaysInMonth,
    filteredTx,
    totalExpense,
    grossOutflow,
    totalIncome,
    totalSettledInPeriod,
    owedCreatedInPeriod,
    netFlow: roundMoney(totalIncome - totalExpense, activeDecimals),
    netFlowDelta,
    prevPeriodExpense,
    prevPeriodIncome,
    expenseDeltaPct,
    incomeDeltaPct,
    savingsRate,
    dailyAvgExpense,
    projectedMonthSpend,
    currentMonthTotalExpense,
    totalLiquidBalance,
    cashRunwayDays,
    currentMonthSafeDaily,
    avgTicket,
    medianTicket,
    p90Ticket,
    paretoTop20PctShare,
    activeSpendDays,
    noSpendDays,
    noSpendPct,
    longestNoSpendStreak,
    currentNoSpendStreak,
    peakSingleDay,
    expenseCount,
    totalTxCount: filteredTx.length,
    transferCount,
    transferVolume,
    shortcutCount,
    appCount,
    shortcutPct: filteredTx.length > 0 ? Math.round((shortcutCount / filteredTx.length) * 100) : 0,
    sourceBreakdown: {
      app: { count: appCount, amount: roundMoney(appExpenseAmount) },
      shortcut: { count: shortcutCount, amount: roundMoney(shortcutExpenseAmount) }
    },
    trendBars,
    maxTrendSpend,
    trendAvg,
    dualTrendBars,
    maxDualTrendVal,
    balanceTrajectory,
    cashFlowSankey,
    recurringSummary,
    categoryMovers,
    paceSeries,
    calendarHeatmap,
    dowBreakdown,
    peakDow,
    weekendVsWeekday,
    timeOfDayBreakdown,
    peakTimeSlot,
    ticketBuckets,
    categoryBreakdown,
    incomeBreakdown,
    topMerchants,
    currentMonthCatTotals,
    homeMonthCatTotals,
    budgetedCategories,
    totalBudgetLimit,
    totalBudgetSpent,
    walletBreakdown,
    walletCashflow,
    topExpenses: [...expenseList]
      .sort((a, b) => getPersonalExpenseAmount(b) - getPersonalExpenseAmount(a))
      .slice(0, 5),
    smartInsights
  };
}