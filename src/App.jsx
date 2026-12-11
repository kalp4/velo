import React, { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from './supabaseClient';
import {
  applyChanges,
  getCachedRpcCapability,
  insertTransactionSorted,
  isMissingRpcError,
  newEntryId,
  resetRpcCapabilityCache,
  sendOutboxOp,
  setCachedRpcCapability,
  sortTransactionsDesc,
  walletChanges
} from './ledger';
import {
  applyOutboxOverlay,
  compactOutboxOps,
  computeNextBackoffMs,
  createOutboxOp,
  getOutboxOpToken,
  getPendingEntitySets,
  getSoonestPendingWakeupMs,
  isPermanentSyncError,
  pickNextReadyOp,
  readUserOutbox,
  reconcileCachedWorkspace,
  writeUserOutbox
} from './outbox';
import {
  CUSTOM_THEMES_KEY,
  DEFAULT_ACCOUNTS_TEMPLATE,
  DEFAULT_CATEGORIES_TEMPLATE,
  NAV_TABS,
  OFFLINE_QUEUE_KEY,
  PRIVACY_KEY,
  SAVED_ACCOUNTS_KEY,
  SEEDED_KEY_PREFIX,
  SHARED_ICLOUD_SHORTCUT_URL,
  SOUND_KEY,
  SURFACE_STYLE_KEY,
  SYNC_CHANNEL_NAME,
  SYNC_OUTBOX_KEY,
  SYNC_WATERMARK_KEY_PREFIX,
  THEME_KEY,
  THEME_MODE_KEY,
  THEME_UPDATED_AT_KEY
} from './constants';
import {
  applyThemeToDocument,
  buildCloudThemePayload,
  getThemeTokens,
  loadCustomThemes,
  loadInitialThemePreferences,
  mergeCloudThemePayload,
  resolveThemeDefinition,
  sanitizeCustomTheme,
  saveCustomThemes,
  synthesizeFullPalette
} from './themes';
import {
  CURRENCY_PREFS_KEY,
  DEFAULT_RATES_USD,
  buildCloudCurrencyPayload,
  convertCurrencyAmount,
  enrichAccountsWithCurrency,
  fetchLatestFxRates,
  formatCurrencyAmount,
  getCurrencyMeta,
  loadCachedFxRates,
  loadCurrencyPrefs,
  mergeCloudCurrencyPayload,
  normalizeCurrencyCode,
  roundForCurrency,
  saveCurrencyPrefs
} from './currencies';
import {
  allocatePersonSettlement,
  cleanCategoryString,
  computeAnalytics,
  computeClearedMyShare,
  computeSplitShareFromPreset,
  computeSplitSummary,
  createDayGroupFormatter,
  findMatchingCategoryObj,
  formatDayGroupLabel,
  formatDisplayAmount,
  formatNoteWithSplitTag,
  formatTransferNote,
  getInitialSyncSession,
  getPersonalExpenseAmount,
  getTransferReceiveAmount,
  hasOAuthParamsInUrl,
  isSettlementTx,
  parseNoteTags,
  parseShortcutCategoryTag,
  roundMoney
} from './analytics';
import {
  clearFullWorkspaceIdb,
  clearHotCachedWorkspace,
  readFullWorkspaceIdb,
  readHotCachedWorkspace,
  writeFullWorkspaceIdb,
  writeHotCachedWorkspace
} from './storage';
import {
  playCopy,
  playDelete,
  playError,
  playKeyDelete,
  playKeyTap,
  playModalOpen,
  playQuickChip,
  playSuccess,
  playTabSwitch,
  playUndo,
  setSoundEnabled,
  unlockAudio
} from './sounds';
import { Moon, Sun } from 'lucide-react';
import { CurrencyBadge } from './components/AppIcon';
import { BrandLogo, NavIcon } from './components/Controls';
import { AuthScreen } from './components/AuthScreen';
import { KeypadTab } from './components/KeypadTab';

const AccountsTab = lazy(() => import('./components/AccountsTab').then((m) => ({ default: m.AccountsTab })));
const InsightsTab = lazy(() => import('./components/InsightsTab').then((m) => ({ default: m.InsightsTab })));
const SettingsTab = lazy(() => import('./components/SettingsTab').then((m) => ({ default: m.SettingsTab })));
const ThemesTab = lazy(() => import('./components/ThemesTab').then((m) => ({ default: m.ThemesTab })));
const AccountModal = lazy(() => import('./components/Modals').then((m) => ({ default: m.AccountModal })));
const CategoryModal = lazy(() => import('./components/Modals').then((m) => ({ default: m.CategoryModal })));
const TransactionModal = lazy(() => import('./components/Modals').then((m) => ({ default: m.TransactionModal })));
const StatementModal = lazy(() => import('./components/StatementModal').then((m) => ({ default: m.StatementModal })));

const FOCUS_REFETCH_COOLDOWN_MS = 180000;
const FULL_SYNC_INTERVAL_MS = 30 * 60000;
const AUTH_USER_REFRESH_COOLDOWN_MS = 15 * 60000;
const SW_UPDATE_COOLDOWN_MS = 15000;
const COLD_BOOT_PAGE_SIZE = 400;
const WARM_HEAD_SIZE = 250;
const TX_PAGE_SIZE = 1000;
const TX_MAX_ROWS = 25000;
const UNDO_SYNC_DELAY_MS = 4200;
const ACTIVITY_PAGE_STEP = 80;
const MAX_QUICK_ADD_AMOUNT = 99999999.99;
const DEFAULT_SPLIT_CONFIG = {
  enabled: false,
  mode: 'fraction',
  divisor: 2,
  isCustomN: false,
  customShare: '',
  splitWith: ''
};

let lastSwUpdateCheckAt = 0;

function checkForServiceWorkerUpdate() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  if (!navigator.onLine) return;

  const nowMs = Date.now();
  if (nowMs - lastSwUpdateCheckAt < SW_UPDATE_COOLDOWN_MS) return;
  lastSwUpdateCheckAt = nowMs;

  navigator.serviceWorker
    .getRegistration()
    .then((registration) => registration?.update())
    .catch(() => {});
}

function formatLocalDate(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-');
}

function getTodayDateString() {
  return formatLocalDate(new Date());
}

function buildIsoTimestampForDate(dateStr, referenceIso = null) {
  if (!dateStr || (!referenceIso && dateStr === getTodayDateString())) {
    return new Date().toISOString();
  }
  const ref = referenceIso ? new Date(referenceIso) : new Date();
  const validRef = !isNaN(ref.getTime()) ? ref : new Date();
  const [year, month, day] = dateStr.split('-').map(Number);
  if (!year || !month || !day) return new Date().toISOString();
  return new Date(year, month - 1, day, validRef.getHours(), validRef.getMinutes(), validRef.getSeconds(), 0).toISOString();
}

function mergeTransactionsHeadWithOlder(headTxs, existingTxs) {
  const head = Array.isArray(headTxs) ? headTxs : [];
  const existing = Array.isArray(existingTxs) ? existingTxs : [];
  if (existing.length === 0) return sortTransactionsDesc(head);

  const headIds = new Set(head.map((tx) => tx?.id).filter(Boolean));
  let oldestHeadTs = Infinity;
  for (const tx of head) {
    const ts = tx?.created_at ? Date.parse(tx.created_at) : NaN;
    if (Number.isFinite(ts) && ts < oldestHeadTs) oldestHeadTs = ts;
  }

  const keptOlder = [];
  for (const tx of existing) {
    if (!tx?.id || headIds.has(tx.id) || tx.pendingSync) continue;
    const ts = tx?.created_at ? Date.parse(tx.created_at) : NaN;
    if (head.length === 0 || !Number.isFinite(oldestHeadTs) || (Number.isFinite(ts) && ts < oldestHeadTs)) {
      keptOlder.push(tx);
    }
  }
  return sortTransactionsDesc([...head, ...keptOlder]);
}

function readSyncWatermark(uid) {
  if (!uid) return '';
  try { return localStorage.getItem(`${SYNC_WATERMARK_KEY_PREFIX}${uid}`) || ''; } catch { return ''; }
}

function writeSyncWatermark(uid, digestObj) {
  if (!uid || !digestObj) return;
  try { localStorage.setItem(`${SYNC_WATERMARK_KEY_PREFIX}${uid}`, JSON.stringify(digestObj)); } catch {}
}

function mergeSavedProfileList(profiles, user) {
  if (!user?.id || !user?.email) return profiles;
  const meta = user.user_metadata || {};
  const entry = {
    id: user.id,
    email: user.email,
    name: meta.full_name || meta.name || user.email.split('@')[0],
    avatar: meta.avatar_url || meta.picture || ''
  };
  const updated = [entry, ...profiles.filter((item) => item.email.toLowerCase() !== entry.email.toLowerCase())].slice(0, 5);
  try {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(updated));
  } catch {}
  return updated;
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, errorMessage: String(error?.message || error || 'Unexpected application error') };
  }

  componentDidCatch(error, errorInfo) {
    console.error('Tolv Render Error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-full w-full bg-[var(--v-canvas)] text-[var(--v-text-secondary)] flex flex-col items-center justify-center p-6 max-w-md mx-auto text-center space-y-4 overflow-hidden">
          <p className="text-base font-display font-bold text-[var(--v-text-primary)]">Application Error</p>
          <p className="text-xs text-[var(--v-expense-text)] bg-[var(--v-surface)] border border-[var(--v-border)] p-3 rounded-2xl font-mono break-all shadow-sm">
            {this.state.errorMessage}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-5 py-2.5 rounded-full bg-[var(--v-accent)] text-[var(--v-on-accent)] border border-[var(--v-border)] shadow-sm text-xs font-bold tactile-press"
          >
            Reload Application
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

let isSafeToReloadForSw = () => true;
let swReloadWaiter = null;

function notifySwReloadReady() {
  if (typeof swReloadWaiter === 'function' && isSafeToReloadForSw()) {
    swReloadWaiter();
  }
}

function WorkspaceApp({ session, isAuthChecking, isLoggingIn, setIsLoggingIn, loginError, setLoginError }) {
  const userId = session?.user?.id;
  const cachedWorkspace = useMemo(() => {
    const cache = readHotCachedWorkspace();
    return userId && cache?.userId === userId ? cache : null;
  }, [userId]);

  const [savedProfiles, setSavedProfiles] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(SAVED_ACCOUNTS_KEY) || '[]');
      const cleaned = Array.isArray(stored) ? stored.filter((item) => typeof item?.email === 'string') : [];
      return session?.user ? mergeSavedProfileList(cleaned, session.user) : cleaned;
    } catch {
      return [];
    }
  });

  const [outbox, setOutboxState] = useState(() => {
    try {
      return readUserOutbox(userId);
    } catch {
      return [];
    }
  });
  const outboxRef = useRef(outbox);
  outboxRef.current = outbox;

  const outboxActiveOpIdRef = useRef(null);
  const outboxWakeTimerRef = useRef(null);
  const syncInFlightRef = useRef(false);
  const flushingOutboxRef = useRef(null);
  const backfillInFlightRef = useRef(false);
  const dataVersionRef = useRef(0);
  const committedEpochRef = useRef(0);
  const hasServerSyncRef = useRef(false);
  const mountedRef = useRef(true);
  const isSubmittingTxRef = useRef(false);
  const seedingDoneRef = useRef(false);
  const lastFetchAtRef = useRef(0);
  const lastFullSyncAtRef = useRef(0);
  const lastAuthCheckAtRef = useRef(0);
  const lastKnownDateRef = useRef(getTodayDateString());
  const copiedTimerRef = useRef(null);
  const signOutConfirmTimerRef = useRef(null);
  const tabIdRef = useRef(newEntryId());
  const syncChannelRef = useRef(null);
  const serverTxsRef = useRef(
    Array.isArray(cachedWorkspace?.transactions)
      ? cachedWorkspace.transactions.filter((tx) => !tx?.pendingSync && !String(tx?.id || '').startsWith('temp-'))
      : []
  );
  const serverTxCountRef = useRef(serverTxsRef.current.length);
  const serverWalletsRef = useRef(Array.isArray(cachedWorkspace?.wallets) ? cachedWorkspace.wallets : []);

  const [isRotatingToken, setIsRotatingToken] = useState(false);
  const [pendingSignOutConfirm, setPendingSignOutConfirm] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [dbError, setDbError] = useState('');
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  const broadcastSyncEvent = useCallback(
    (type, extra = {}) => {
      try {
        syncChannelRef.current?.postMessage({
          type,
          userId,
          senderId: tabIdRef.current,
          ts: Date.now(),
          ...extra
        });
      } catch {}
    },
    [userId]
  );

  const mutateOutbox = useCallback(
    (transform) => {
      const nextUserOps = transform(readUserOutbox(userId));
      writeUserOutbox(userId, nextUserOps);
      outboxRef.current = nextUserOps;
      setOutboxState(nextUserOps);
      return nextUserOps;
    },
    [userId]
  );

  const [customThemes, setCustomThemes] = useState(() => loadCustomThemes());
  const [initialThemePrefs] = useState(() => loadInitialThemePreferences(customThemes));
  const [themePref, setThemePref] = useState(initialThemePrefs.family);
  const [themeMode, setThemeMode] = useState(initialThemePrefs.mode);
  const [surfaceStyle, setSurfaceStyle] = useState(() => {
    try { return localStorage.getItem(SURFACE_STYLE_KEY) === 'flat' ? 'flat' : 'tactile'; } catch { return 'tactile'; }
  });
  const [themeSyncStatus, setThemeSyncStatus] = useState(() =>
    typeof navigator !== 'undefined' && navigator.onLine ? 'local' : 'offline'
  );
  const themeUpdatedAtRef = useRef((() => {
    try { return localStorage.getItem(THEME_UPDATED_AT_KEY) || ''; } catch { return ''; }
  })());
  const cloudThemeSyncTimerRef = useRef(null);
  const userSettingsHasThemePrefsRef = useRef(false);
  const activeTabRef = useRef('pad');
  const [previewState, setPreviewState] = useState(null);
  const [privacyMode, setPrivacyMode] = useState(true);
  const [soundEnabled, setSoundEnabledState] = useState(() => {
    try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; }
  });
  const [systemPrefersDark, setSystemPrefersDark] = useState(() =>
    window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)').matches : true
  );

  useEffect(() => {
    setSoundEnabled(soundEnabled);
    if (!soundEnabled || typeof window === 'undefined') return undefined;
    const warmUp = () => unlockAudio();
    window.addEventListener('pointerdown', warmUp, { passive: true, once: true });
    window.addEventListener('keydown', warmUp, { passive: true, once: true });
    return () => {
      window.removeEventListener('pointerdown', warmUp);
      window.removeEventListener('keydown', warmUp);
    };
  }, [soundEnabled]);

  useEffect(() => {
    try { localStorage.setItem(SURFACE_STYLE_KEY, surfaceStyle); } catch {}
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.surfaceStyle = surfaceStyle;
    }
  }, [surfaceStyle]);

  useEffect(() => {
    const hideBalances = () => {
      setPrivacyMode(true);
      try { localStorage.setItem(PRIVACY_KEY, 'on'); } catch {}
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hideBalances();
    };
    const onWindowBlur = () => {
      // Avoid locking when native OS color picker opens inside Theme Studio
      if (activeTabRef.current !== 'themes') hideBalances();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', hideBalances);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', hideBalances);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, []);

  const themeSnapshotRef = useRef({
    family: themePref,
    mode: themeMode,
    surfaceStyle,
    customThemes,
    updatedAt: themeUpdatedAtRef.current
  });
  themeSnapshotRef.current = {
    family: themePref,
    mode: themeMode,
    surfaceStyle,
    customThemes,
    updatedAt: themeUpdatedAtRef.current
  };

  const scheduleCloudThemePushRef = useRef(null);

  const pushThemePrefsNow = useCallback(
    async (overrideSnapshot = null, { queueOnFailure = true } = {}) => {
      if (!userId) return false;
      const snapshot = overrideSnapshot || themeSnapshotRef.current;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (mountedRef.current) setThemeSyncStatus('offline');
        if (queueOnFailure) scheduleCloudThemePushRef.current?.(snapshot, { immediateQueue: true });
        return false;
      }
      const payload = buildCloudThemePayload(snapshot);
      if (mountedRef.current) setThemeSyncStatus('syncing');
      try {
        const tasks = [supabase.auth.updateUser({ data: { Tolv_theme_prefs: payload } })];
        if (userSettingsHasThemePrefsRef.current) {
          tasks.push(
            supabase
              .from('user_settings')
              .update({ theme_prefs: payload })
              .eq('user_id', userId)
          );
        }
        const [authRes] = await Promise.all(tasks);
        if (authRes?.error) throw authRes.error;
        if (mountedRef.current) setThemeSyncStatus('synced');
        return true;
      } catch (err) {
        if (queueOnFailure) {
          scheduleCloudThemePushRef.current?.(snapshot, { immediateQueue: true });
          return false;
        }
        if (mountedRef.current) setThemeSyncStatus('local');
        throw err;
      }
    },
    [userId]
  );

  const scheduleCloudThemePush = useCallback(
    (partialOverride = {}, { immediateQueue = false } = {}) => {
      const nowIso = partialOverride.updatedAt || new Date().toISOString();
      themeUpdatedAtRef.current = nowIso;
      try { localStorage.setItem(THEME_UPDATED_AT_KEY, nowIso); } catch {}
      const nextSnapshot = {
        ...themeSnapshotRef.current,
        ...partialOverride,
        updatedAt: nowIso
      };
      themeSnapshotRef.current = nextSnapshot;
      if (!userId) return;

      const enqueueThemeOp = () => {
        const op = createOutboxOp({
          userId,
          action: 'sync_theme_prefs',
          entityId: 'theme_prefs',
          snapshot: nextSnapshot
        });
        mutateOutbox((ops) => compactOutboxOps(ops, op, { activeOpId: outboxActiveOpIdRef.current }));
        broadcastSyncEvent('outbox_updated');
        if (typeof navigator !== 'undefined' && navigator.onLine) {
          setThemeSyncStatus('syncing');
          clearTimeout(outboxWakeTimerRef.current);
          outboxWakeTimerRef.current = setTimeout(() => {
            flushOutboxRef.current?.();
          }, 0);
        } else {
          setThemeSyncStatus('offline');
        }
      };

      if (immediateQueue || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        clearTimeout(cloudThemeSyncTimerRef.current);
        enqueueThemeOp();
        return;
      }
      setThemeSyncStatus('syncing');
      clearTimeout(cloudThemeSyncTimerRef.current);
      cloudThemeSyncTimerRef.current = setTimeout(enqueueThemeOp, 850);
    },
    [userId, mutateOutbox, broadcastSyncEvent]
  );
  scheduleCloudThemePushRef.current = scheduleCloudThemePush;

  const handleSetThemeMode = useCallback(
    (nextMode) => {
      if (nextMode !== 'dark' && nextMode !== 'light' && nextMode !== 'system') return;
      setThemeMode(nextMode);
      scheduleCloudThemePush({ mode: nextMode });
    },
    [scheduleCloudThemePush]
  );

  const handleSelectTheme = useCallback(
    (nextFamily, nextMode = null) => {
      setPreviewState(null);
      setThemePref(nextFamily);
      const validMode = nextMode === 'dark' || nextMode === 'light' || nextMode === 'system' ? nextMode : null;
      if (validMode) setThemeMode(validMode);
      scheduleCloudThemePush({
        family: nextFamily,
        ...(validMode ? { mode: validMode } : {})
      });
    },
    [scheduleCloudThemePush]
  );

  const handleChangeSurfaceStyle = useCallback(
    (nextStyle) => {
      const normalized = nextStyle === 'flat' ? 'flat' : 'tactile';
      setSurfaceStyle(normalized);
      scheduleCloudThemePush({ surfaceStyle: normalized });
    },
    [scheduleCloudThemePush]
  );

  useEffect(() => {
    if (!window.matchMedia) return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event) => setSystemPrefersDark(event.matches);
    mediaQuery.addEventListener('change', onChange);
    return () => mediaQuery.removeEventListener('change', onChange);
  }, []);

  const activeThemeDef = useMemo(() => {
    if (previewState) {
      const variant = previewState.activeVariant === 'light' ? 'light' : 'dark';
      const darkPalette = synthesizeFullPalette(previewState.dark);
      const lightPalette = synthesizeFullPalette(previewState.light);
      return {
        id: 'custom-preview',
        family: 'preview',
        pref: 'preview',
        mode: variant,
        resolvedMode: variant,
        name: 'Custom Preview',
        shortName: 'Preview',
        displayName: `Custom Preview · ${variant === 'dark' ? 'Dark' : 'Light'}`,
        isCustom: true,
        palette: variant === 'light' ? lightPalette : darkPalette,
        darkPalette,
        lightPalette
      };
    }
    return resolveThemeDefinition(themePref, themeMode, systemPrefersDark, customThemes);
  }, [previewState, themePref, themeMode, systemPrefersDark, customThemes]);

  const isDark = activeThemeDef.palette.isDark;
  const theme = useMemo(() => getThemeTokens(activeThemeDef), [activeThemeDef]);

  useEffect(() => {
    try {
      localStorage.setItem(THEME_KEY, themePref);
      localStorage.setItem(THEME_MODE_KEY, themeMode);
    } catch {}
    applyThemeToDocument(activeThemeDef);
  }, [themePref, themeMode, activeThemeDef]);

  // Navigation Dock & Scrubbing State
  const [activeTab, setActiveTab] = useState('pad');
  activeTabRef.current = activeTab;
  const [tabDirection, setTabDirection] = useState('right');
  const [isDockExpanded, setIsDockExpanded] = useState(false);
  const [scrubProgress, setScrubProgress] = useState(null);
  const navBarRef = useRef(null);
  const navInnerRef = useRef(null);
  const dockTimerRef = useRef(null);
  const navPointerDownRef = useRef(false);
  const navStartXRef = useRef(0);
  const navScrubbingRef = useRef(false);

  // Snap iOS Safari visual/layout viewport back to (0, 0) after software keyboard dismissal so fixed bars stay aligned.
  useEffect(() => {
    const snapViewport = () => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (window.scrollX !== 0 || window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
    };
    const onFocusOut = () => setTimeout(snapViewport, 60);
    window.addEventListener('focusout', onFocusOut);
    window.visualViewport?.addEventListener('resize', snapViewport);
    return () => {
      window.removeEventListener('focusout', onFocusOut);
      window.visualViewport?.removeEventListener('resize', snapViewport);
    };
  }, []);

  // Domain & Multi-Currency Data
  const [settings, setSettings] = useState(cachedWorkspace?.settings || { currency: '₹', shortcut_token: '' });
  const [initialCurrencyPrefs] = useState(() =>
    loadCurrencyPrefs(normalizeCurrencyCode(cachedWorkspace?.settings?.currency || 'INR'))
  );
  const [homeCurrency, setHomeCurrency] = useState(initialCurrencyPrefs.homeCurrency);
  const [walletCurrencies, setWalletCurrencies] = useState(initialCurrencyPrefs.walletCurrencies);
  const currencyUpdatedAtRef = useRef(initialCurrencyPrefs.updatedAt || '');
  const cloudCurrencySyncTimerRef = useRef(null);
  const walletsHasCurrencyColumnRef = useRef(false);
  const txHasToAmountColumnRef = useRef(false);
  const [fxRatesState, setFxRatesState] = useState(() => loadCachedFxRates());

  const flushOutboxRef = useRef(null);
  const [initialLedger] = useState(() =>
    reconcileCachedWorkspace(cachedWorkspace, outbox)
  );
  const [rawAccounts, setAccounts] = useState(initialLedger.wallets);
  const accounts = useMemo(
    () => enrichAccountsWithCurrency(rawAccounts, walletCurrencies, homeCurrency),
    [rawAccounts, walletCurrencies, homeCurrency]
  );
  const [categories, setCategories] = useState(initialLedger.categories);
  const [transactions, setTransactions] = useState(initialLedger.transactions);

  const currencySnapshotRef = useRef({
    homeCurrency,
    walletCurrencies,
    updatedAt: currencyUpdatedAtRef.current
  });
  currencySnapshotRef.current = {
    homeCurrency,
    walletCurrencies,
    updatedAt: currencyUpdatedAtRef.current
  };

  useEffect(() => {
    let cancelled = false;
    const syncRatesIfStale = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const current = loadCachedFxRates();
      if (current.isFresh) return;
      fetchLatestFxRates().then((next) => {
        if (!cancelled && mountedRef.current && next?.rates) setFxRatesState(next);
      });
    };

    syncRatesIfStale();
    const onFocusOrOnline = () => syncRatesIfStale();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') syncRatesIfStale();
    };
    window.addEventListener('online', onFocusOrOnline);
    window.addEventListener('focus', onFocusOrOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      window.removeEventListener('online', onFocusOrOnline);
      window.removeEventListener('focus', onFocusOrOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const scheduleCloudCurrencyPushRef = useRef(null);

  const pushCurrencyPrefsNow = useCallback(
    async (overrideSnapshot = null, { queueOnFailure = true } = {}) => {
      if (!userId) return false;
      const snap = overrideSnapshot || currencySnapshotRef.current;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (queueOnFailure) scheduleCloudCurrencyPushRef.current?.(snap, { immediateQueue: true });
        return false;
      }
      const payload = buildCloudCurrencyPayload(snap);
      try {
        const tasks = [supabase.auth.updateUser({ data: { Tolv_currency_prefs: payload } })];
        if (snap.homeCurrency) {
          tasks.push(
            supabase.from('user_settings').update({ currency: snap.homeCurrency }).eq('user_id', userId)
          );
        }
        const [authRes] = await Promise.all(tasks);
        if (authRes?.error) throw authRes.error;
        return true;
      } catch (err) {
        if (queueOnFailure) {
          scheduleCloudCurrencyPushRef.current?.(snap, { immediateQueue: true });
          return false;
        }
        throw err;
      }
    },
    [userId]
  );

  const scheduleCloudCurrencyPush = useCallback(
    (partialOverride = {}, { immediateQueue = false } = {}) => {
      const nowIso = partialOverride.updatedAt || new Date().toISOString();
      currencyUpdatedAtRef.current = nowIso;
      const nextSnapshot = {
        ...currencySnapshotRef.current,
        ...partialOverride,
        updatedAt: nowIso
      };
      currencySnapshotRef.current = nextSnapshot;
      saveCurrencyPrefs(nextSnapshot);
      if (!userId) return;

      const enqueueCurrOp = () => {
        const op = createOutboxOp({
          userId,
          action: 'sync_currency_prefs',
          entityId: 'currency_prefs',
          snapshot: nextSnapshot
        });
        mutateOutbox((ops) => compactOutboxOps(ops, op, { activeOpId: outboxActiveOpIdRef.current }));
        broadcastSyncEvent('outbox_updated');
        if (typeof navigator !== 'undefined' && navigator.onLine) {
          clearTimeout(outboxWakeTimerRef.current);
          outboxWakeTimerRef.current = setTimeout(() => {
            flushOutboxRef.current?.();
          }, 0);
        }
      };

      if (immediateQueue || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        clearTimeout(cloudCurrencySyncTimerRef.current);
        enqueueCurrOp();
        return;
      }
      clearTimeout(cloudCurrencySyncTimerRef.current);
      cloudCurrencySyncTimerRef.current = setTimeout(enqueueCurrOp, 650);
    },
    [userId, mutateOutbox, broadcastSyncEvent]
  );
  scheduleCloudCurrencyPushRef.current = scheduleCloudCurrencyPush;

  const handleChangeHomeCurrency = useCallback(
    (nextCode) => {
      const normalized = normalizeCurrencyCode(nextCode, homeCurrency);
      if (normalized === homeCurrency) return;
      setHomeCurrency(normalized);
      setSettings((prev) => ({ ...prev, currency: normalized }));
      scheduleCloudCurrencyPush({ homeCurrency: normalized });
    },
    [homeCurrency, scheduleCloudCurrencyPush]
  );

  // Keypad State
  const [entryType, setEntryType] = useState('expense');
  const [amountStr, setAmountStr] = useState('0');
  const [transferReceiveAmount, setTransferReceiveAmount] = useState('');
  const [entryDate, setEntryDate] = useState(() => getTodayDateString());
  const [selectedAccountId, setSelectedAccountId] = useState(cachedWorkspace?.wallets?.[0]?.id || '');
  const [destinationAccountId, setDestinationAccountId] = useState(cachedWorkspace?.wallets?.[1]?.id || '');
  const [selectedCategoryId, setSelectedCategoryId] = useState(
    cachedWorkspace?.categories?.find((c) => c.type === 'expense')?.id || ''
  );
  const [note, setNote] = useState('');
  const [splitConfig, setSplitConfig] = useState(DEFAULT_SPLIT_CONFIG);
  const [isAmountAnimating, setIsAmountAnimating] = useState(false);
  const amountAnimTimerRef = useRef(null);
  const noteInputRef = useRef(null);

  // Accounts Filter & Insights Preferences
  const [activityAccountFilter, setActivityAccountFilter] = useState('all');
  const [activityTypeFilter, setActivityTypeFilter] = useState('all');
  const [activitySplitOnly, setActivitySplitOnly] = useState(false);
  const [activityPersonFilter, setActivityPersonFilter] = useState('all');
  const [activitySearch, setActivitySearch] = useState('');
  const [activityLimit, setActivityLimit] = useState(ACTIVITY_PAGE_STEP);
  const [settingsSection, setSettingsSection] = useState('shortcut');
  const [analyticsRange, setAnalyticsRange] = useState('week');
  const [analyticsCurrency, setAnalyticsCurrency] = useState(null);
  const [customStartDate, setCustomStartDate] = useState(() => {
    const first = new Date();
    first.setDate(1);
    return formatLocalDate(first);
  });
  const [customEndDate, setCustomEndDate] = useState(() => getTodayDateString());
  const [selectedBarIdx, setSelectedBarIdx] = useState(null);
  const [selectedDonutCatId, setSelectedDonutCatId] = useState(null);

  // Toast, Modal Drafts, and Delete Confirmation State
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);
  const [accountDraft, setAccountDraft] = useState(null);
  const [categoryDraft, setCategoryDraft] = useState(null);
  const [editingTransaction, setEditingTransaction] = useState(null);
  const [statementDraft, setStatementDraft] = useState(null);
  const [pendingDeleteId, setPendingDeleteId] = useState(null);
  const deleteTimerRef = useRef(null);
  const [copiedField, setCopiedField] = useState('');
  const latestSnapshotRef = useRef(null);
  const sessionUserRef = useRef(session?.user || null);
  sessionUserRef.current = session?.user || null;
  const activeAccountsRef = useRef(accounts);
  activeAccountsRef.current = accounts;
  const activeCategoriesRef = useRef(categories);
  activeCategoriesRef.current = categories;
  const activeTransactionsRef = useRef(transactions);
  activeTransactionsRef.current = transactions;
  const hasOpenModalRef = useRef(false);
  hasOpenModalRef.current = Boolean(
    accountDraft || categoryDraft || editingTransaction || statementDraft || isRotatingToken
  );

  useEffect(() => {
    isSafeToReloadForSw = () => {
      if (hasOpenModalRef.current || isSubmittingTxRef.current || outboxActiveOpIdRef.current !== null) return false;
      const activeTag = typeof document !== 'undefined' ? document.activeElement?.tagName : '';
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return false;
      return true;
    };
    return () => {
      isSafeToReloadForSw = () => true;
    };
  }, []);

  useEffect(() => {
    if (!accountDraft && !categoryDraft && !editingTransaction && !statementDraft && !isRotatingToken) {
      notifySwReloadReady();
    }
  }, [accountDraft, categoryDraft, editingTransaction, statementDraft, isRotatingToken]);

  const accountById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const effectiveDestinationAccountId = useMemo(() => {
    if (destinationAccountId && destinationAccountId !== selectedAccountId && accountById.has(destinationAccountId)) {
      return destinationAccountId;
    }
    return accounts.find((a) => a.id !== selectedAccountId)?.id || '';
  }, [destinationAccountId, selectedAccountId, accounts, accountById]);

  const effectiveSelectedCategoryId = useMemo(() => {
    if (entryType === 'transfer') return '';
    if (categories.some((c) => c.id === selectedCategoryId && c.type === entryType)) return selectedCategoryId;
    return categories.find((c) => c.type === entryType)?.id || '';
  }, [categories, entryType, selectedCategoryId]);

  useEffect(() => {
    mountedRef.current = true;
    const handleStorageSync = (event) => {
      if (event.key === THEME_KEY) {
        setThemePref(event.newValue || 'default');
        return;
      }
      if (event.key === THEME_MODE_KEY) {
        setThemeMode(event.newValue || 'dark');
        return;
      }
      if (event.key === SURFACE_STYLE_KEY) {
        setSurfaceStyle(event.newValue === 'flat' ? 'flat' : 'tactile');
        return;
      }
      if (event.key === THEME_UPDATED_AT_KEY) {
        themeUpdatedAtRef.current = event.newValue || '';
        return;
      }
      if (event.key === CUSTOM_THEMES_KEY) {
        setCustomThemes(loadCustomThemes());
        return;
      }
      if (event.key === CURRENCY_PREFS_KEY) {
        const nextPrefs = loadCurrencyPrefs();
        setHomeCurrency(nextPrefs.homeCurrency);
        setWalletCurrencies(nextPrefs.walletCurrencies);
        currencyUpdatedAtRef.current = nextPrefs.updatedAt || '';
        return;
      }
      if (event.key !== SYNC_OUTBOX_KEY && event.key !== OFFLINE_QUEUE_KEY) return;
      try {
        const nextOps = readUserOutbox(userId);
        outboxRef.current = nextOps;
        setOutboxState(nextOps);
      } catch {}
    };

    const syncFromSiblingTab = () => {
      if (!userId || !mountedRef.current) return;
      const nextOps = readUserOutbox(userId);
      outboxRef.current = nextOps;
      setOutboxState(nextOps);
      const hot = readHotCachedWorkspace();
      if (hot?.userId === userId && Array.isArray(hot.transactions)) {
        const reconciled = reconcileCachedWorkspace(hot, nextOps);
        setAccounts(reconciled.wallets);
        if (Array.isArray(reconciled.categories)) setCategories(reconciled.categories);
        if (hot.settings) setSettings(hot.settings);
        setTransactions(reconciled.transactions);
      }
    };

    let channel = null;
    if (typeof BroadcastChannel !== 'undefined' && userId) {
      try {
        channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
        syncChannelRef.current = channel;
        channel.onmessage = (event) => {
          const msg = event?.data;
          if (!msg || msg.userId !== userId || msg.senderId === tabIdRef.current) return;
          if (msg.type === 'outbox_updated' || msg.type === 'workspace_synced') {
            syncFromSiblingTab();
          }
        };
      } catch {
        syncChannelRef.current = null;
      }
    }

    window.addEventListener('storage', handleStorageSync);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('storage', handleStorageSync);
      if (channel) {
        try { channel.close(); } catch {}
        if (syncChannelRef.current === channel) syncChannelRef.current = null;
      }
      clearTimeout(toastTimerRef.current);
      clearTimeout(amountAnimTimerRef.current);
      clearTimeout(dockTimerRef.current);
      clearTimeout(deleteTimerRef.current);
      clearTimeout(copiedTimerRef.current);
      clearTimeout(signOutConfirmTimerRef.current);
      clearTimeout(cloudThemeSyncTimerRef.current);
      clearTimeout(cloudCurrencySyncTimerRef.current);
      clearTimeout(outboxWakeTimerRef.current);
    };
  }, [userId]);

  // Hydrate full ledger history asynchronously from IndexedDB while preserving any early user mutations.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    readFullWorkspaceIdb(userId).then((idbCache) => {
      if (cancelled || !mountedRef.current || !idbCache) return;
      if (hasServerSyncRef.current && lastFullSyncAtRef.current > 0) return;
      if (!Array.isArray(idbCache.transactions) || idbCache.transactions.length <= activeTransactionsRef.current.length) return;
      const liveOpsForIdb = readUserOutbox(userId);
      const deletedTxIds = new Set(liveOpsForIdb.filter((op) => op.action === 'delete_tx').map((op) => op.txId));
      const deletedWalletIds = new Set(liveOpsForIdb.filter((op) => op.action === 'delete_wallet').map((op) => op.walletId));
      const filteredIdbTxs = idbCache.transactions.filter(
        (tx) => !deletedTxIds.has(tx?.id) && !deletedWalletIds.has(tx?.wallet_id)
      );
      const mergedTx = mergeTransactionsHeadWithOlder(activeTransactionsRef.current, filteredIdbTxs);
      const reconciled = reconcileCachedWorkspace(
        {
          ...idbCache,
          wallets: activeAccountsRef.current.length > 0 ? activeAccountsRef.current : idbCache.wallets,
          categories: activeCategoriesRef.current.length > 0 ? activeCategoriesRef.current : idbCache.categories,
          transactions: mergedTx,
          appliedOutboxTokens: outboxRef.current.map((op) => getOutboxOpToken(op))
        },
        readUserOutbox(userId)
      );
      setAccounts(reconciled.wallets);
      if (Array.isArray(reconciled.categories) && reconciled.categories.length > 0) setCategories(reconciled.categories);
      if (idbCache.settings) setSettings(idbCache.settings);
      setTransactions(reconciled.transactions);
      serverTxsRef.current = reconciled.transactions.filter((tx) => !tx?.pendingSync);
      serverTxCountRef.current = Math.max(serverTxCountRef.current, serverTxsRef.current.length);
    });
    return () => { cancelled = true; };
  }, [userId]);

  useEffect(() => {
    if (!session?.user?.id) return;
    const snapshot = {
      userId: session.user.id,
      userEmail: session.user.email || '',
      userMetadata: session.user.user_metadata || {},
      settings,
      wallets: accounts,
      categories,
      transactions,
      appliedOutboxTokens: outbox.map((op) => getOutboxOpToken(op))
    };
    latestSnapshotRef.current = snapshot;
    let idleHandle = null;
    const persistTimer = setTimeout(() => {
      writeHotCachedWorkspace(snapshot);
      if (typeof requestIdleCallback === 'function') {
        idleHandle = requestIdleCallback(() => writeFullWorkspaceIdb(snapshot), { timeout: 1200 });
      } else {
        writeFullWorkspaceIdb(snapshot);
      }
    }, 220);
    return () => {
      clearTimeout(persistTimer);
      if (idleHandle !== null && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(idleHandle);
      }
    };
  }, [session?.user?.id, session?.user?.email, session?.user?.user_metadata, settings, accounts, categories, transactions, outbox]);

  // Flush hot local cache & pending debounced preference timers when tab backgrounds.
  useEffect(() => {
    if (!userId) return undefined;
    const flushLocalState = () => {
      if (latestSnapshotRef.current) writeHotCachedWorkspace(latestSnapshotRef.current);
      if (cloudThemeSyncTimerRef.current) {
        clearTimeout(cloudThemeSyncTimerRef.current);
        cloudThemeSyncTimerRef.current = null;
        scheduleCloudThemePushRef.current?.(themeSnapshotRef.current, { immediateQueue: true });
      }
      if (cloudCurrencySyncTimerRef.current) {
        clearTimeout(cloudCurrencySyncTimerRef.current);
        cloudCurrencySyncTimerRef.current = null;
        scheduleCloudCurrencyPushRef.current?.(currencySnapshotRef.current, { immediateQueue: true });
      }
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') flushLocalState();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', flushLocalState);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', flushLocalState);
    };
  }, [userId]);

  const showToast = useCallback((message, onUndo = null, durationMs = 2200) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message: String(message), onUndo });
    toastTimerRef.current = setTimeout(() => setToast(null), onUndo ? 4000 : durationMs);
  }, []);

  const confirmOrRunDelete = (targetId, operation) => {
    if (pendingDeleteId !== targetId) {
      playQuickChip();
      setPendingDeleteId(targetId);
      clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = setTimeout(() => {
        setPendingDeleteId((prev) => (prev === targetId ? null : prev));
      }, 3000);
      return;
    }
    clearTimeout(deleteTimerRef.current);
    setPendingDeleteId(null);
    return Promise.resolve(operation()).catch((error) => {
      playError();
      showToast(error?.message || 'Unable to delete item. Please retry.');
      return false;
    });
  };

  const withUserLedgerLock = useCallback(
    (task) => (navigator.locks?.request ? navigator.locks.request(`tapx-sync-${userId}`, task) : task()),
    [userId]
  );

  const scheduleOutboxDrain = useCallback(
    (delayMs = 0) => {
      clearTimeout(outboxWakeTimerRef.current);
      if (!userId || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
      outboxWakeTimerRef.current = setTimeout(() => {
        flushOutboxRef.current?.();
      }, Math.max(0, delayMs));
    },
    [userId]
  );

  const flushOutbox = useCallback(
    ({ ignoreBackoff = false, bypassUndoBuffer = false } = {}) => {
      if (flushingOutboxRef.current) return flushingOutboxRef.current;
      if (!userId || (typeof navigator !== 'undefined' && !navigator.onLine)) return Promise.resolve();
      const initialOps = readUserOutbox(userId);
      if (initialOps.length === 0) return Promise.resolve();

      if (ignoreBackoff) {
        mutateOutbox((ops) =>
          ops.map((op) => ({
            ...op,
            nextAttemptAt: 0,
            permanentError: false,
            ...(bypassUndoBuffer ? { notBefore: 0 } : {})
          }))
        );
      }

      const drain = async () => {
        const attemptedOpIds = new Set();
        const blockedWalletIds = new Set();
        const blockedEntityIds = new Set();
        let firstError = null;

        while (mountedRef.current && (typeof navigator === 'undefined' || navigator.onLine)) {
          const opsSnapshot = readUserOutbox(userId);
          const nextOp = pickNextReadyOp(opsSnapshot, {
            now: Date.now(),
            attemptedOpIds,
            blockedWalletIds,
            blockedEntityIds
          });
          if (!nextOp) break;

          attemptedOpIds.add(nextOp.opId);
          outboxActiveOpIdRef.current = nextOp.opId;
          try {
            await sendOutboxOp(
              supabase,
              nextOp,
              (checkpointed) =>
                mutateOutbox((items) =>
                  items.map((item) => (item.opId === nextOp.opId ? { ...item, ...checkpointed } : item))
                ),
              {
                syncThemePrefs: (snap) => pushThemePrefsNow(snap, { queueOnFailure: false }),
                syncCurrencyPrefs: (snap) => pushCurrencyPrefsNow(snap, { queueOnFailure: false })
              }
            );

            const remainingOps = mutateOutbox((items) => items.filter((item) => item.opId !== nextOp.opId));
            committedEpochRef.current += 1;
            dataVersionRef.current += 1;

            const { pendingTxIds, pendingWalletIds, pendingCategoryIds } = getPendingEntitySets(remainingOps);
            setTransactions((prev) =>
              prev.map((tx) => (tx.pendingSync && !pendingTxIds.has(tx.id) ? { ...tx, pendingSync: false } : tx))
            );
            setAccounts((prev) =>
              prev.map((w) => (w.pendingSync && !pendingWalletIds.has(w.id) ? { ...w, pendingSync: false } : w))
            );
            setCategories((prev) =>
              prev.map((c) => (c.pendingSync && !pendingCategoryIds.has(c.id) ? { ...c, pendingSync: false } : c))
            );
            setEditingTransaction((prev) =>
              prev && prev.pendingSync && !pendingTxIds.has(prev.id) ? { ...prev, pendingSync: false } : prev
            );

            if (nextOp.action === 'sync_theme_prefs' && !remainingOps.some((o) => o.action === 'sync_theme_prefs')) {
              if (mountedRef.current) setThemeSyncStatus('synced');
            }
            if (!remainingOps.some((o) => o.permanentError) && mountedRef.current) {
              setDbError('');
            }
            broadcastSyncEvent('outbox_updated');
          } catch (error) {
            firstError ||= error;
            const permanent = isPermanentSyncError(error);
            const nextRetry = (nextOp.retryCount || 0) + 1;
            const backoffMs = computeNextBackoffMs(nextOp.retryCount || 0);
            mutateOutbox((items) =>
              items.map((item) =>
                item.opId === nextOp.opId
                  ? {
                      ...item,
                      retryCount: nextRetry,
                      nextAttemptAt: permanent ? 0 : Date.now() + backoffMs,
                      lastError: String(error?.message || 'Sync failed'),
                      permanentError: permanent
                    }
                  : item
              )
            );
            if (nextOp.action === 'insert_tx') {
              for (const [wid] of walletChanges(nextOp.payload || {})) blockedWalletIds.add(wid);
              if (nextOp.payload?.id) blockedEntityIds.add(nextOp.payload.id);
            } else if (nextOp.action === 'update_tx' || nextOp.action === 'delete_tx') {
              const deltaList = nextOp.action === 'update_tx' ? nextOp.balanceDeltas : nextOp.reversalDeltas;
              for (const [wid] of deltaList || []) blockedWalletIds.add(wid);
              if (nextOp.txId) blockedEntityIds.add(nextOp.txId);
            } else if (nextOp.action === 'patch_tx_shares') {
              for (const u of nextOp.updates || []) if (u?.txId) blockedEntityIds.add(u.txId);
            } else if (nextOp.action === 'upsert_wallet' || nextOp.action === 'delete_wallet') {
              blockedWalletIds.add(nextOp.walletId);
              blockedEntityIds.add(nextOp.walletId);
            } else if (nextOp.action === 'upsert_category' || nextOp.action === 'delete_category') {
              blockedEntityIds.add(nextOp.categoryId);
            }
            if (permanent && mountedRef.current) {
              setDbError(String(error?.message || 'Unable to sync pending change'));
            }
          } finally {
            outboxActiveOpIdRef.current = null;
          }
        }

        const leftover = readUserOutbox(userId);
        const wakeupMs = getSoonestPendingWakeupMs(leftover);
        if (wakeupMs !== null && mountedRef.current && (typeof navigator === 'undefined' || navigator.onLine)) {
          scheduleOutboxDrain(wakeupMs);
        }

        if (firstError) throw firstError;
      };

      const syncWork = withUserLedgerLock(drain);
      flushingOutboxRef.current = syncWork.finally(() => {
        outboxActiveOpIdRef.current = null;
        flushingOutboxRef.current = null;
        notifySwReloadReady();
      });
      return flushingOutboxRef.current;
    },
    [userId, mutateOutbox, withUserLedgerLock, pushThemePrefsNow, pushCurrencyPrefsNow, broadcastSyncEvent, scheduleOutboxDrain]
  );
  flushOutboxRef.current = flushOutbox;

  const enqueueOutboxOp = useCallback(
    (opInput, { wakeDelayMs = null } = {}) => {
      const op = createOutboxOp({ userId, ...opInput });
      mutateOutbox((ops) => compactOutboxOps(ops, op, { activeOpId: outboxActiveOpIdRef.current }));
      dataVersionRef.current += 1;
      broadcastSyncEvent('outbox_updated');
      const delay = wakeDelayMs !== null ? wakeDelayMs : op.notBefore ? Math.max(0, op.notBefore - Date.now()) : 0;
      scheduleOutboxDrain(delay);
      return op;
    },
    [userId, mutateOutbox, broadcastSyncEvent, scheduleOutboxDrain]
  );

  const reconcileShortcutNotes = useCallback((rows, activeCategories) => {
    const fallbackCategoryId = activeCategories[0]?.id;
    const shortcutReconciliations = [];
    const mapped = rows.map((tx) => {
      const { cleanNote, tagCategoryName } = parseShortcutCategoryTag(tx.note);
      if (tagCategoryName) {
        const matched = findMatchingCategoryObj(tagCategoryName, activeCategories);
        const nextCatId = matched ? matched.id : tx.category_id;
        if (nextCatId !== tx.category_id || cleanNote !== tx.note) {
          shortcutReconciliations.push({ id: tx.id, category_id: nextCatId, note: cleanNote });
          return { ...tx, category_id: nextCatId, note: cleanNote };
        }
      } else if (tx.source === 'shortcut' && tx.category_id === fallbackCategoryId && cleanNote) {
        const inferred = findMatchingCategoryObj(cleanNote, activeCategories);
        if (inferred && inferred.id !== fallbackCategoryId) {
          const strippedNote = cleanCategoryString(cleanNote) === cleanCategoryString(inferred.name) ? '' : cleanNote;
          shortcutReconciliations.push({ id: tx.id, category_id: inferred.id, note: strippedNote });
          return { ...tx, category_id: inferred.id, note: strippedNote };
        }
      }
      return tx;
    });

    if (shortcutReconciliations.length > 0) {
      (async () => {
        for (let i = 0; i < shortcutReconciliations.length; i += 5) {
          const chunk = shortcutReconciliations.slice(i, i + 5);
          await Promise.all(
            chunk.map((u) =>
              supabase.from('transactions').update({ category_id: u.category_id, note: u.note }).eq('id', u.id)
            )
          );
        }
      })().catch(() => {});
    }
    return mapped;
  }, []);

  const backfillOlderPagesInBackground = useCallback(
    async (uid, startOffset, initialCommittedEpoch, activeCategories, { fullReconcile = false } = {}) => {
      if (backfillInFlightRef.current) return;
      backfillInFlightRef.current = true;
      try {
        let olderRows = [];
        for (let offset = startOffset; offset < TX_MAX_ROWS; offset += TX_PAGE_SIZE) {
          if (!mountedRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
          const txRes = await supabase
            .from('transactions')
            .select('*')
            .eq('user_id', uid)
            .order('created_at', { ascending: false })
            .range(offset, offset + TX_PAGE_SIZE - 1);
          if (txRes.error) return;
          const batch = Array.isArray(txRes.data) ? txRes.data : [];
          if (batch.length > 0) {
            olderRows = olderRows.concat(reconcileShortcutNotes(batch, activeCategories));
          }
          if (batch.length < TX_PAGE_SIZE) break;
        }

        if (!mountedRef.current || committedEpochRef.current !== initialCommittedEpoch) return;

        const baseServerTxs = fullReconcile
          ? sortTransactionsDesc([...serverTxsRef.current.slice(0, startOffset), ...olderRows])
          : mergeTransactionsHeadWithOlder(serverTxsRef.current, olderRows);
        serverTxsRef.current = baseServerTxs;
        serverTxCountRef.current = baseServerTxs.length;
        lastFullSyncAtRef.current = Date.now();

        const currentOutbox = readUserOutbox(uid);
        const overlaid = applyOutboxOverlay(
          {
            wallets: serverWalletsRef.current,
            categories: activeCategories,
            transactions: baseServerTxs
          },
          currentOutbox
        );
        dataVersionRef.current += 1;
        setAccounts(overlaid.wallets);
        setTransactions(overlaid.transactions);
        broadcastSyncEvent('workspace_synced');
      } finally {
        backfillInFlightRef.current = false;
      }
    },
    [reconcileShortcutNotes, broadcastSyncEvent]
  );

  const fetchWorkspaceData = useCallback(
    async (uid, { force = false, recheckCapabilities = false } = {}) => {
      if (!uid || syncInFlightRef.current) return false;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        return false;
      }

      const nowMs = Date.now();
      if (!force && nowMs - lastFetchAtRef.current < FOCUS_REFETCH_COOLDOWN_MS) return false;

      if (recheckCapabilities) resetRpcCapabilityCache();
      syncInFlightRef.current = true;
      setIsSyncing(true);
      if (force) setDbError('');

      try {
        let queueSyncError = null;
        const currentOps = readUserOutbox(uid);
        if (force && currentOps.length > 0) {
          try {
            await flushOutbox({ ignoreBackoff: true });
          } catch (error) {
            queueSyncError = error;
          }
        } else if (flushingOutboxRef.current) {
          try {
            await flushingOutboxRef.current;
          } catch {}
        } else if (currentOps.some((op) => !op.permanentError && (!op.notBefore || Date.now() >= op.notBefore))) {
          scheduleOutboxDrain(0);
        }
        if (!mountedRef.current) return false;

        // Tiny ~200-byte change digest check avoids downloading rows when nothing changed on Supabase.
        const postFlushOps = readUserOutbox(uid);
        const canCheckDigest =
          hasServerSyncRef.current &&
          postFlushOps.length === 0 &&
          getCachedRpcCapability('get_workspace_sync_digest') !== false;

        if (canCheckDigest) {
          const digestRes = await supabase.rpc('get_workspace_sync_digest');
          if (!digestRes.error && digestRes.data) {
            setCachedRpcCapability('get_workspace_sync_digest', true);
            const savedWatermark = readSyncWatermark(uid);
            const incomingWatermark = JSON.stringify(digestRes.data);
            if (savedWatermark && savedWatermark === incomingWatermark) {
              lastFetchAtRef.current = Date.now();
              return true;
            }
          } else if (isMissingRpcError(digestRes.error)) {
            setCachedRpcCapability('get_workspace_sync_digest', false);
          }
        }

        const committedEpochBefore = committedEpochRef.current;
        const isWarmRefresh = hasServerSyncRef.current && serverTxsRef.current.length > 0;
        const needFullReconcile =
          !isWarmRefresh ||
          Date.now() - lastFullSyncAtRef.current > FULL_SYNC_INTERVAL_MS;
        const headLimit = isWarmRefresh ? WARM_HEAD_SIZE : COLD_BOOT_PAGE_SIZE;

        const needAuthUser =
          force ||
          !lastAuthCheckAtRef.current ||
          Date.now() - lastAuthCheckAtRef.current > AUTH_USER_REFRESH_COOLDOWN_MS ||
          !userSettingsHasThemePrefsRef.current;

        const [settingsRes, accountsRes, categoriesRes, headTxRes, authUserRes] = await Promise.all([
          supabase.from('user_settings').select('*').eq('user_id', uid).maybeSingle(),
          supabase.from('wallets').select('*').eq('user_id', uid).order('created_at', { ascending: true }),
          supabase.from('categories').select('*').eq('user_id', uid).order('created_at', { ascending: true }),
          supabase
            .from('transactions')
            .select('*', { count: 'exact' })
            .eq('user_id', uid)
            .order('created_at', { ascending: false })
            .range(0, headLimit - 1),
          needAuthUser
            ? supabase.auth.getUser().catch(() => ({ data: { user: sessionUserRef.current } }))
            : Promise.resolve({ data: { user: sessionUserRef.current } })
        ]);

        if (settingsRes.error) throw settingsRes.error;
        if (accountsRes.error) throw accountsRes.error;
        if (categoriesRes.error) throw categoriesRes.error;
        if (headTxRes.error) throw headTxRes.error;
        if (needAuthUser && authUserRes?.data?.user) lastAuthCheckAtRef.current = Date.now();

        let userSettings = settingsRes.data;
        if (!userSettings) {
          const { data: created, error: insertError } = await supabase
            .from('user_settings')
            .upsert([{ user_id: uid, currency: '₹' }], { onConflict: 'user_id', ignoreDuplicates: true })
            .select()
            .maybeSingle();
          if (insertError) throw insertError;
          if (created) {
            userSettings = created;
          } else {
            const { data: existing } = await supabase
              .from('user_settings')
              .select('*')
              .eq('user_id', uid)
              .maybeSingle();
            userSettings = existing;
          }
        }

        let fetchedTx = Array.isArray(headTxRes.data) ? headTxRes.data : [];
        const totalServerCount =
          typeof headTxRes.count === 'number' && headTxRes.count >= fetchedTx.length
            ? headTxRes.count
            : fetchedTx.length;

        let fetchedAccounts = Array.isArray(accountsRes.data) ? accountsRes.data : [];
        let fetchedCategories = Array.isArray(categoriesRes.data) ? categoriesRes.data : [];

        const seededKey = `${SEEDED_KEY_PREFIX}${uid}`;
        const alreadySeeded = (() => {
          try { return localStorage.getItem(seededKey) === '1'; } catch { return false; }
        })();

        if (!mountedRef.current) return false;
        if (!seedingDoneRef.current) {
          if (!alreadySeeded && fetchedAccounts.length === 0 && totalServerCount === 0) {
            const { data: seededAccounts, error } = await supabase
              .from('wallets')
              .insert(DEFAULT_ACCOUNTS_TEMPLATE.map((item) => ({ ...item, user_id: uid })))
              .select();
            if (error) throw error;
            if (Array.isArray(seededAccounts) && seededAccounts.length > 0) fetchedAccounts = seededAccounts;
          }

          if (!alreadySeeded && fetchedCategories.length === 0 && totalServerCount === 0) {
            const { data: seededCats, error } = await supabase
              .from('categories')
              .insert(DEFAULT_CATEGORIES_TEMPLATE.map((item) => ({ ...item, user_id: uid })))
              .select();
            if (error) throw error;
            if (Array.isArray(seededCats) && seededCats.length > 0) fetchedCategories = seededCats;
          }

          if (fetchedAccounts.length > 0 || fetchedCategories.length > 0 || totalServerCount > 0) {
            seedingDoneRef.current = true;
            try { localStorage.setItem(seededKey, '1'); } catch {}
          }
        }

        fetchedTx = reconcileShortcutNotes(fetchedTx, fetchedCategories);

        if (!mountedRef.current) return false;
        // If an outbox write committed concurrently mid-fetch, schedule a quick re-pull instead of merging a stale snapshot.
        if (committedEpochRef.current !== committedEpochBefore || flushingOutboxRef.current) {
          setTimeout(() => {
            if (mountedRef.current) fetchWorkspaceData(uid, { force: true });
          }, 150);
          return false;
        }

        if (userSettings) {
          setSettings({ currency: userSettings.currency || '₹', shortcut_token: userSettings.shortcut_token || '' });
          userSettingsHasThemePrefsRef.current = Object.prototype.hasOwnProperty.call(userSettings, 'theme_prefs');
        }
        walletsHasCurrencyColumnRef.current = fetchedAccounts.some((w) =>
          Object.prototype.hasOwnProperty.call(w, 'currency')
        );
        txHasToAmountColumnRef.current = fetchedTx.some((tx) =>
          Object.prototype.hasOwnProperty.call(tx, 'to_amount')
        );

        const authRemoteCurrency = authUserRes?.data?.user?.user_metadata?.Tolv_currency_prefs;
        const dbWalletCurrMap = {};
        fetchedAccounts.forEach((w) => {
          if (w?.id && w?.currency) dbWalletCurrMap[w.id] = normalizeCurrencyCode(w.currency, 'INR');
        });
        const mergedRemoteCurrency =
          authRemoteCurrency && typeof authRemoteCurrency === 'object'
            ? {
                ...authRemoteCurrency,
                homeCurrency: normalizeCurrencyCode(
                  authRemoteCurrency.homeCurrency || userSettings?.currency || 'INR',
                  'INR'
                ),
                walletCurrencies: {
                  ...(authRemoteCurrency.walletCurrencies || {}),
                  ...dbWalletCurrMap
                }
              }
            : userSettings?.currency || Object.keys(dbWalletCurrMap).length > 0
            ? {
                homeCurrency: normalizeCurrencyCode(userSettings?.currency || 'INR', 'INR'),
                walletCurrencies: dbWalletCurrMap,
                updatedAt: currencySnapshotRef.current.updatedAt || ''
              }
            : null;

        if (mergedRemoteCurrency) {
          const mergedCurrPrefs = mergeCloudCurrencyPayload(currencySnapshotRef.current, mergedRemoteCurrency);
          if (mergedCurrPrefs.changed) {
            setHomeCurrency(mergedCurrPrefs.homeCurrency);
            setWalletCurrencies(mergedCurrPrefs.walletCurrencies);
            currencyUpdatedAtRef.current = mergedCurrPrefs.updatedAt || '';
            saveCurrencyPrefs(mergedCurrPrefs);
          }
          if (mergedCurrPrefs.needsPush) {
            pushCurrencyPrefsNow(mergedCurrPrefs);
          }
        }

        const authRemotePrefs = authUserRes?.data?.user?.user_metadata?.Tolv_theme_prefs;
        const dbRemotePrefs = userSettings?.theme_prefs;
        const authTs = Date.parse(authRemotePrefs?.updatedAt || '') || 0;
        const dbTs = Date.parse(dbRemotePrefs?.updatedAt || '') || 0;
        const remoteThemePayload =
          authRemotePrefs && dbRemotePrefs
            ? authTs >= dbTs
              ? authRemotePrefs
              : dbRemotePrefs
            : authRemotePrefs || dbRemotePrefs || null;

        if (remoteThemePayload && typeof remoteThemePayload === 'object') {
          const mergedPrefs = mergeCloudThemePayload(themeSnapshotRef.current, remoteThemePayload);
          if (mergedPrefs.changed) {
            const persistedCustom = saveCustomThemes(mergedPrefs.customThemes);
            setCustomThemes(persistedCustom);
            setThemePref(mergedPrefs.family);
            setThemeMode(mergedPrefs.mode);
            setSurfaceStyle(mergedPrefs.surfaceStyle);
            if (mergedPrefs.updatedAt) {
              themeUpdatedAtRef.current = mergedPrefs.updatedAt;
              try { localStorage.setItem(THEME_UPDATED_AT_KEY, mergedPrefs.updatedAt); } catch {}
            }
          }
          if (mergedPrefs.needsPush) {
            pushThemePrefsNow(mergedPrefs);
          } else {
            setThemeSyncStatus('synced');
          }
        } else {
          const snap = themeSnapshotRef.current;
          const hasLocalPrefs =
            snap.customThemes.length > 0 ||
            snap.family !== 'default' ||
            snap.mode !== 'dark' ||
            snap.surfaceStyle === 'flat';
          if (hasLocalPrefs) {
            const nowIso = snap.updatedAt || new Date().toISOString();
            themeUpdatedAtRef.current = nowIso;
            try { localStorage.setItem(THEME_UPDATED_AT_KEY, nowIso); } catch {}
            pushThemePrefsNow({ ...snap, updatedAt: nowIso });
          } else {
            setThemeSyncStatus('synced');
          }
        }

        const mergedServerTxs =
          totalServerCount <= fetchedTx.length
            ? sortTransactionsDesc(fetchedTx)
            : mergeTransactionsHeadWithOlder(fetchedTx, serverTxsRef.current);

        const prevCount = serverTxCountRef.current;
        const countShrankUnexpectedly = totalServerCount < prevCount && totalServerCount > fetchedTx.length;
        serverWalletsRef.current = fetchedAccounts;
        serverTxsRef.current = mergedServerTxs;
        serverTxCountRef.current = totalServerCount;

        if (totalServerCount <= fetchedTx.length) {
          lastFullSyncAtRef.current = Date.now();
        }

        const latestOutbox = readUserOutbox(uid);
        const overlaid = applyOutboxOverlay(
          {
            wallets: fetchedAccounts,
            categories: fetchedCategories,
            transactions: mergedServerTxs
          },
          latestOutbox
        );

        hasServerSyncRef.current = true;
        dataVersionRef.current += 1;
        lastFetchAtRef.current = Date.now();
        setAccounts(overlaid.wallets);
        setCategories(overlaid.categories);
        setTransactions(overlaid.transactions);
        setSelectedAccountId((prev) =>
          prev && overlaid.wallets.some((w) => w.id === prev) ? prev : overlaid.wallets[0]?.id || ''
        );
        setDestinationAccountId((prev) =>
          prev && overlaid.wallets.some((w) => w.id === prev)
            ? prev
            : overlaid.wallets[1]?.id || overlaid.wallets[0]?.id || ''
        );
        broadcastSyncEvent('workspace_synced');

        // Stream remaining history pages quietly in background when needed without blocking initial render.
        if (totalServerCount > fetchedTx.length && (needFullReconcile || countShrankUnexpectedly || mergedServerTxs.length < totalServerCount)) {
          backfillOlderPagesInBackground(uid, fetchedTx.length, committedEpochRef.current, overlaid.categories, {
            fullReconcile: countShrankUnexpectedly || needFullReconcile
          });
        } else if (latestOutbox.length === 0 && getCachedRpcCapability('get_workspace_sync_digest') === true) {
          supabase
            .rpc('get_workspace_sync_digest')
            .then(({ data }) => {
              if (data) writeSyncWatermark(uid, data);
            })
            .catch(() => {});
        }

        if (queueSyncError) throw queueSyncError;
        return latestOutbox.length === 0;
      } catch (error) {
        setDbError(String(error?.message || 'Database connection failed'));
        return false;
      } finally {
        syncInFlightRef.current = false;
        setIsSyncing(false);
      }
    },
    [
      flushOutbox,
      scheduleOutboxDrain,
      reconcileShortcutNotes,
      backfillOlderPagesInBackground,
      pushThemePrefsNow,
      pushCurrencyPrefsNow,
      broadcastSyncEvent
    ]
  );

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      if (userId) {
        flushOutbox({ ignoreBackoff: true }).catch(() => {});
        fetchWorkspaceData(userId, { force: true });
      }
    };
    const onOffline = () => {
      setIsOnline(false);
      setThemeSyncStatus('offline');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [userId, flushOutbox, fetchWorkspaceData]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      if (readUserOutbox(userId).length > 0 && navigator.onLine) {
        scheduleOutboxDrain(0);
      }
      fetchWorkspaceData(userId, { force: true });
    });
    return () => { cancelled = true; };
  }, [userId, scheduleOutboxDrain, fetchWorkspaceData]);

  useEffect(() => {
    if (!userId) return;
    const syncRolloverDate = () => {
      const currentToday = getTodayDateString();
      if (currentToday !== lastKnownDateRef.current) {
        const previousToday = lastKnownDateRef.current;
        lastKnownDateRef.current = currentToday;
        setEntryDate((prev) => (prev === previousToday ? currentToday : prev));
      }
    };
    const onResume = () => {
      if (document.visibilityState !== 'visible') return;
      syncRolloverDate();
      if (readUserOutbox(userId).length > 0 && navigator.onLine) {
        scheduleOutboxDrain(0);
      }
      fetchWorkspaceData(userId);
    };
    const rolloverTimer = setInterval(() => {
      if (document.visibilityState === 'visible') syncRolloverDate();
    }, 60000);
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      clearInterval(rolloverTimer);
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [userId, scheduleOutboxDrain, fetchWorkspaceData]);

  // Navigation Handlers
  const expandDockBriefly = useCallback((durationMs = 280) => {
    setIsDockExpanded(true);
    clearTimeout(dockTimerRef.current);
    dockTimerRef.current = setTimeout(() => {
      if (!navPointerDownRef.current) setIsDockExpanded(false);
    }, durationMs);
  }, []);

  const selectTab = (nextTabId) => {
    if (nextTabId === activeTab) return;
    if (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement) {
      document.activeElement.blur();
    }
    setPreviewState(null);
    expandDockBriefly(260);
    playTabSwitch();
    if (activeTab === 'themes' && nextTabId === 'settings') {
      setTabDirection('left');
    } else {
      const effectiveCurrent = activeTab === 'themes' ? 'settings' : activeTab;
      const prevIdx = NAV_TABS.findIndex((t) => t.id === effectiveCurrent);
      const nextIdx = NAV_TABS.findIndex((t) => t.id === nextTabId);
      setTabDirection(nextIdx >= prevIdx ? 'right' : 'left');
    }
    setActiveTab(nextTabId);
  };

  const openThemesTab = () => {
    if (activeTab === 'themes') return;
    if (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement) {
      document.activeElement.blur();
    }
    setPendingDeleteId(null);
    playTabSwitch();
    setTabDirection('right');
    setActiveTab('themes');
  };

  const handleSaveCustomTheme = useCallback(
    (draftTheme, nextMode = null) => {
      const currentList = themeSnapshotRef.current.customThemes || customThemes;
      const customId =
        draftTheme.id ||
        `custom-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now()}`;
      const nextEntry = sanitizeCustomTheme(
        {
          id: customId,
          name: draftTheme.name,
          dark: draftTheme.dark,
          light: draftTheme.light,
          updatedAt: new Date().toISOString()
        },
        currentList.length + 1
      );
      const exists = currentList.some((item) => item.id === nextEntry.id);
      const nextList = exists
        ? currentList.map((item) => (item.id === nextEntry.id ? nextEntry : item))
        : [nextEntry, ...currentList];
      const savedList = saveCustomThemes(nextList);
      setCustomThemes(savedList);
      const nextFamily = `custom:${nextEntry.id}`;
      setThemePref(nextFamily);
      const validMode = nextMode === 'dark' || nextMode === 'light' || nextMode === 'system' ? nextMode : null;
      if (validMode) setThemeMode(validMode);
      scheduleCloudThemePush({
        customThemes: savedList,
        family: nextFamily,
        ...(validMode ? { mode: validMode } : {})
      });
      return nextEntry;
    },
    [customThemes, scheduleCloudThemePush]
  );

  const resolveDockSlotIndex = useCallback((clientX) => {
    const trackEl = navInnerRef.current || navBarRef.current;
    if (!trackEl) return 0;
    const rect = trackEl.getBoundingClientRect();
    const slotWidth = Math.max(1, rect.width / 4);
    return Math.max(0, Math.min(3, (clientX - rect.left - slotWidth / 2) / slotWidth));
  }, []);

  const onDockPointerDown = (event) => {
    navPointerDownRef.current = true;
    navScrubbingRef.current = false;
    navStartXRef.current = event.clientX;
    clearTimeout(dockTimerRef.current);
    setIsDockExpanded(true);
  };

  const onDockPointerMove = (event) => {
    if (!navPointerDownRef.current) return;
    if (!navScrubbingRef.current && Math.abs(event.clientX - navStartXRef.current) > 10) {
      navScrubbingRef.current = true;
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
    }
    if (!navScrubbingRef.current) return;

    const index = resolveDockSlotIndex(event.clientX);
    setScrubProgress(index);
    const nearest = Math.round(index);
    const targetTab = NAV_TABS[nearest]?.id;
    if (targetTab && targetTab !== activeTab) {
      setPreviewState(null);
      playTabSwitch();
      if (activeTab === 'themes' && targetTab === 'settings') {
        setTabDirection('left');
      } else {
        const effectiveCurrent = activeTab === 'themes' ? 'settings' : activeTab;
        const prevIdx = NAV_TABS.findIndex((t) => t.id === effectiveCurrent);
        setTabDirection(nearest >= prevIdx ? 'right' : 'left');
      }
      setActiveTab(targetTab);
    }
  };

  const onDockPointerEnd = (event) => {
    if (!navPointerDownRef.current) return;
    navPointerDownRef.current = false;
    if (navScrubbingRef.current && event.type !== 'pointercancel') {
      const targetTab = NAV_TABS[Math.round(resolveDockSlotIndex(event.clientX))]?.id;
      if (targetTab) selectTab(targetTab);
    }
    navScrubbingRef.current = false;
    setScrubProgress(null);
    clearTimeout(dockTimerRef.current);
    dockTimerRef.current = setTimeout(() => setIsDockExpanded(false), 220);
  };

  // Authentication Handlers
  const handleGoogleLogin = async (loginHintEmail = '') => {
    playQuickChip();
    setLoginError('');
    setIsLoggingIn(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
          queryParams: { access_type: 'offline', ...(loginHintEmail ? { login_hint: loginHintEmail } : { prompt: 'select_account' }) }
        }
      });
      if (error) throw error;
    } catch {
      setIsLoggingIn(false);
      playError();
      setLoginError('Unable to initiate Google sign-in. Verify connectivity and retry.');
    }
  };

  const handleRemoveSavedProfile = (emailToRemove, event) => {
    event.stopPropagation();
    playDelete();
    setSavedProfiles((prev) => {
      const updated = prev.filter((item) => item.email.toLowerCase() !== emailToRemove.toLowerCase());
      try { localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(updated)); } catch {}
      return updated;
    });
  };

  const handleSignOut = async () => {
    const currentOutbox = readUserOutbox(userId);
    if (currentOutbox.length > 0) {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        showToast(`Syncing ${currentOutbox.length} pending change${currentOutbox.length === 1 ? '' : 's'}…`);
        try {
          await flushOutbox({ ignoreBackoff: true, bypassUndoBuffer: true });
        } catch {}
      }
      const remaining = readUserOutbox(userId);
      if (remaining.length > 0 && !pendingSignOutConfirm) {
        playQuickChip();
        setPendingSignOutConfirm(true);
        clearTimeout(signOutConfirmTimerRef.current);
        signOutConfirmTimerRef.current = setTimeout(() => setPendingSignOutConfirm(false), 5000);
        showToast(
          `${remaining.length} change${remaining.length === 1 ? '' : 's'} not synced yet. Tap Sign Out again to leave anyway.`,
          null,
          4500
        );
        return;
      }
    }
    clearTimeout(signOutConfirmTimerRef.current);
    setPendingSignOutConfirm(false);
    playDelete();
    const { error } = await supabase.auth.signOut();
    if (error) showToast('Sign-out failed. Please retry when online.');
  };

  // Transaction Entry Handlers
  const pulseAmountDisplay = useCallback(() => {
    setIsAmountAnimating(true);
    clearTimeout(amountAnimTimerRef.current);
    amountAnimTimerRef.current = setTimeout(() => setIsAmountAnimating(false), 120);
  }, []);

  const handleDigitPress = (digit) => {
    if (noteInputRef.current && document.activeElement === noteInputRef.current) noteInputRef.current.blur();
    pulseAmountDisplay();

    const activeAccount = accountById.get(selectedAccountId) || accounts[0] || null;
    const activeCurr = normalizeCurrencyCode(activeAccount?.currency || homeCurrency, homeCurrency);
    const maxDecimals = getCurrencyMeta(activeCurr).decimals;

    if (digit === 'CLEAR') {
      playKeyDelete();
      setAmountStr('0');
      return;
    }
    if (digit === 'DEL') {
      playKeyDelete();
      setAmountStr((prev) => (prev.length > 1 ? prev.slice(0, -1) : '0'));
      return;
    }

    if (digit === '.') {
      if (maxDecimals === 0) {
        playError();
        return;
      }
      playKeyTap(digit);
      setAmountStr((prev) => (prev.includes('.') ? prev : `${prev}.`));
      return;
    }

    playKeyTap(digit);
    setAmountStr((prev) => {
      if (prev === '0') return digit;
      if (prev.includes('.') && prev.split('.')[1].length >= maxDecimals) return prev;
      if (prev.replace('.', '').length >= 8) return prev;
      return prev + digit;
    });
  };

  const handleQuickAddAmount = (delta) => {
    if (noteInputRef.current && document.activeElement === noteInputRef.current) noteInputRef.current.blur();
    playQuickChip();
    pulseAmountDisplay();
    const activeAccount = accountById.get(selectedAccountId) || accounts[0] || null;
    const activeCurr = normalizeCurrencyCode(activeAccount?.currency || homeCurrency, homeCurrency);
    setAmountStr((prev) =>
      String(Math.min(MAX_QUICK_ADD_AMOUNT, Math.max(0, roundForCurrency((parseFloat(prev) || 0) + delta, activeCurr))))
    );
  };

  const handleSelectKeypadAccount = useCallback(
    (nextId) => {
      setSelectedAccountId(nextId);
      const nextAcct = accountById.get(nextId);
      if (!nextAcct) return;
      const nextCurr = normalizeCurrencyCode(nextAcct.currency || homeCurrency, homeCurrency);
      const nextDecimals = getCurrencyMeta(nextCurr).decimals;
      setAmountStr((prev) => {
        if (!prev || prev === '0' || !prev.includes('.')) return prev;
        const frac = prev.split('.')[1] || '';
        if (frac.length <= nextDecimals) return prev;
        const rounded = roundForCurrency(parseFloat(prev) || 0, nextCurr);
        return String(rounded);
      });
    },
    [accountById, homeCurrency]
  );

  const handleApplyPreset = useCallback(
    (preset) => {
      if (!preset) return;
      playQuickChip();
      pulseAmountDisplay();
      setAmountStr(String(preset.amount));
      setNote(preset.note || '');
      if (preset.categoryId && categories.some((c) => c.id === preset.categoryId)) setSelectedCategoryId(preset.categoryId);
      if (preset.walletId && accounts.some((a) => a.id === preset.walletId)) setSelectedAccountId(preset.walletId);
    },
    [categories, accounts, pulseAmountDisplay]
  );

  const handleSwapTransferAccounts = () => {
    if (!selectedAccountId || !effectiveDestinationAccountId || selectedAccountId === effectiveDestinationAccountId) return;
    playQuickChip();
    const prevSource = selectedAccountId;
    handleSelectKeypadAccount(effectiveDestinationAccountId);
    setDestinationAccountId(prevSource);
    setTransferReceiveAmount('');
  };

  const handleEntryTypeChange = useCallback((nextType) => {
    setEntryType(nextType);
    if (nextType !== 'expense') setSplitConfig(DEFAULT_SPLIT_CONFIG);
    if (nextType !== 'transfer') setTransferReceiveAmount('');
  }, []);

  const submitTransaction = async () => {
    if (isSubmittingTxRef.current) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (!selectedAccountId) {
      playError();
      showToast('Create an account first.');
      setAccountDraft({ mode: 'create' });
      return;
    }
    if (entryType === 'transfer' && (!effectiveDestinationAccountId || effectiveDestinationAccountId === selectedAccountId)) {
      playError();
      showToast('Select two distinct accounts.');
      return;
    }

    const sourceAccountObj = accountById.get(selectedAccountId);
    const destAccountObj = accountById.get(effectiveDestinationAccountId);
    const txCurrency = normalizeCurrencyCode(sourceAccountObj?.currency || homeCurrency, homeCurrency);
    const destCurrency = destAccountObj
      ? normalizeCurrencyCode(destAccountObj.currency || homeCurrency, txCurrency)
      : txCurrency;
    const numericAmount = roundForCurrency(parseFloat(amountStr), txCurrency);
    if (!numericAmount || numericAmount <= 0) {
      playError();
      showToast('Enter an amount greater than 0.');
      return;
    }
    const isCrossCurrencyTransfer =
      entryType === 'transfer' && Boolean(destAccountObj) && txCurrency !== destCurrency;

    let receiveAmt = numericAmount;
    if (isCrossCurrencyTransfer) {
      const manualVal = parseFloat(transferReceiveAmount);
      receiveAmt = Number.isFinite(manualVal) && manualVal > 0
        ? roundForCurrency(manualVal, destCurrency)
        : convertCurrencyAmount(numericAmount, txCurrency, destCurrency, fxRatesState?.rates || DEFAULT_RATES_USD);
      if (!receiveAmt || receiveAmt <= 0) {
        playError();
        showToast('Enter a valid receive amount.');
        return;
      }
    }

    let splitCheck = { isSplit: false, myShare: numericAmount, owed: 0, invalid: false };
    if (entryType === 'expense' && splitConfig.enabled) {
      splitCheck = computeSplitShareFromPreset(numericAmount, splitConfig, txCurrency);
      if (splitCheck.invalid) {
        playError();
        showToast(`Enter your share (< ${formatCurrencyAmount(numericAmount, txCurrency)}).`);
        return;
      }
    }

    isSubmittingTxRef.current = true;
    const id = newEntryId();
    const trimmedNote = note.trim();
    const baseNote = isCrossCurrencyTransfer
      ? formatTransferNote(trimmedNote, receiveAmt)
      : trimmedNote;
    const formattedNote = splitCheck.isSplit
      ? formatNoteWithSplitTag(baseNote, splitConfig.splitWith)
      : baseNote;
    const insertPayload = {
      id,
      user_id: userId,
      wallet_id: selectedAccountId,
      to_wallet_id: entryType === 'transfer' ? effectiveDestinationAccountId : null,
      category_id: entryType === 'transfer' ? null : effectiveSelectedCategoryId || null,
      type: entryType,
      amount: numericAmount,
      ...(isCrossCurrencyTransfer && txHasToAmountColumnRef.current ? { to_amount: receiveAmt } : {}),
      ...(splitCheck.isSplit ? { my_share: splitCheck.myShare } : {}),
      note: formattedNote,
      source: 'app',
      created_at: buildIsoTimestampForDate(entryDate)
    };

    try {
      enqueueOutboxOp({
        action: 'insert_tx',
        entityId: id,
        payload: insertPayload
      });
    } catch {
      isSubmittingTxRef.current = false;
      showToast('Device storage is unavailable. Transaction remains on the keypad.');
      return;
    }

    dataVersionRef.current++;
    setTransactions((prev) => insertTransactionSorted(prev, { ...insertPayload, pendingSync: true }));
    setAccounts((prev) => applyChanges(prev, new Map(walletChanges(insertPayload))));

    const backdated = entryDate && entryDate !== getTodayDateString();
    setAmountStr('0');
    setTransferReceiveAmount('');
    setNote('');
    setEntryDate(getTodayDateString());
    setSplitConfig(DEFAULT_SPLIT_CONFIG);
    playSuccess(entryType);
    isSubmittingTxRef.current = false;

    if (!navigator.onLine) {
      showToast('Saved offline · Queued for sync');
      return;
    }

    const prefix = entryType === 'income' ? '+' : entryType === 'expense' ? '-' : '⇄ ';
    const dayTag = backdated ? ` (${formatDayGroupLabel(insertPayload.created_at)})` : '';
    const amountBanner = isCrossCurrencyTransfer
      ? `${prefix}${formatCurrencyAmount(numericAmount, txCurrency, { signed: false })} → ${formatCurrencyAmount(receiveAmt, destCurrency, { signed: false })}`
      : `${prefix}${formatCurrencyAmount(numericAmount, txCurrency, { signed: false })}`;
    const splitTag = splitCheck.isSplit
      ? ` · Mine ${formatCurrencyAmount(splitCheck.myShare, txCurrency)}`
      : ' logged';
    showToast(`${amountBanner}${splitTag}${dayTag}`);
  };

  const deleteTransaction = async (id) => {
    const target = transactions.find((tx) => tx.id === id);
    if (!target) return;

    const reversalDeltas = new Map(walletChanges(target).map(([k, v]) => [k, -v]));
    const nonZeroReversal = Array.from(reversalDeltas.entries()).filter(([, d]) => roundMoney(d, 3) !== 0);
    const linkedSettlementIds = transactions.filter((tx) => tx.split_parent_id === id).map((tx) => tx.id);

    const prevOps = readUserOutbox(userId);
    const unSyncedInsertOp = prevOps.find(
      (op) =>
        op.action === 'insert_tx' &&
        op.payload?.id === id &&
        op.opId !== outboxActiveOpIdRef.current &&
        !op.balancesBefore &&
        !(op.appliedWallets && op.appliedWallets.length > 0)
    );

    let queuedDeleteOp = null;
    try {
      queuedDeleteOp = enqueueOutboxOp(
        {
          action: 'delete_tx',
          entityId: id,
          txId: id,
          walletId: target.wallet_id,
          reversalDeltas: nonZeroReversal,
          notBefore: Date.now() + UNDO_SYNC_DELAY_MS
        },
        { wakeDelayMs: UNDO_SYNC_DELAY_MS }
      );
    } catch {
      playError();
      showToast('Device storage is unavailable.');
      return;
    }

    dataVersionRef.current += 1;
    setTransactions((prev) =>
      prev
        .filter((tx) => tx.id !== id)
        .map((tx) => (tx.split_parent_id === id ? { ...tx, split_parent_id: null } : tx))
    );
    setAccounts((prev) => applyChanges(prev, reversalDeltas));
    setEditingTransaction(null);
    playDelete();

    let undone = false;
    showToast('Transaction deleted', () => {
      if (undone) return;
      undone = true;
      setToast(null);

      const linkedSet = new Set(linkedSettlementIds);
      const restoreLocalState = (restoredTx, markPending) => {
        dataVersionRef.current += 1;
        setTransactions((prev) => {
          const relinked = linkedSet.size
            ? prev.map((tx) => (linkedSet.has(tx.id) ? { ...tx, split_parent_id: restoredTx.id } : tx))
            : prev;
          return insertTransactionSorted(relinked, { ...restoredTx, pendingSync: markPending });
        });
        setAccounts((prev) => applyChanges(prev, new Map(walletChanges(restoredTx))));
        playUndo();
        showToast(navigator.onLine ? 'Transaction restored' : 'Transaction restored offline');
      };

      const liveOps = readUserOutbox(userId);
      const pendingDeleteOp = liveOps.find(
        (op) => op.opId === queuedDeleteOp.opId && op.opId !== outboxActiveOpIdRef.current
      );
      if (pendingDeleteOp) {
        const restoredCompactedUpdate = pendingDeleteOp.compactedUpdateOp
          ? { ...pendingDeleteOp.compactedUpdateOp, nextAttemptAt: 0, retryCount: 0 }
          : null;
        const nextOps = mutateOutbox((ops) => {
          const withoutDelete = ops.filter((op) => op.opId !== queuedDeleteOp.opId);
          return restoredCompactedUpdate ? [...withoutDelete, restoredCompactedUpdate] : withoutDelete;
        });
        const { pendingTxIds } = getPendingEntitySets(nextOps);
        restoreLocalState(target, pendingTxIds.has(target.id));
        broadcastSyncEvent('outbox_updated');
        scheduleOutboxDrain(0);
        return;
      }

      if (unSyncedInsertOp) {
        try {
          if (linkedSet.size > 0) {
            mutateOutbox((ops) =>
              ops.map((op) =>
                op.action === 'insert_tx' && linkedSet.has(op.payload?.id) && !op.payload.split_parent_id
                  ? { ...op, payload: { ...op.payload, split_parent_id: unSyncedInsertOp.payload.id } }
                  : op
              )
            );
          }
          enqueueOutboxOp({
            action: 'insert_tx',
            entityId: unSyncedInsertOp.payload.id,
            payload: unSyncedInsertOp.payload,
            ...(linkedSettlementIds.length > 0 ? { relinkSettlementIds: [...linkedSettlementIds] } : {})
          });
          restoreLocalState(target, true);
        } catch {
          showToast('Unable to restore transaction: device storage unavailable.');
        }
        return;
      }

      const { pendingSync: _pending, id: _oldId, ...rawFields } = target;
      if (!txHasToAmountColumnRef.current) delete rawFields.to_amount;
      const restoredPayload = { ...rawFields, id: newEntryId() };
      try {
        enqueueOutboxOp({
          action: 'insert_tx',
          entityId: restoredPayload.id,
          payload: restoredPayload,
          ...(linkedSettlementIds.length > 0 ? { relinkSettlementIds: [...linkedSettlementIds] } : {})
        });
        restoreLocalState(restoredPayload, true);
      } catch {
        showToast('Unable to restore transaction: device storage unavailable.');
      }
    });
  };

  const openEditTransactionModal = (tx) => {
    playModalOpen();
    setPendingDeleteId(null);
    setEditingTransaction(tx);
  };

  const splitSummary = useMemo(
    () => computeSplitSummary(transactions, accounts, homeCurrency),
    [transactions, accounts, homeCurrency]
  );

  const updateSplitShares = (updates, { delayMs = 0 } = {}) => {
    const validUpdates = updates.filter((u) => u?.tx);
    if (validUpdates.length === 0) return { applied: [], opId: null };

    const shareOp = enqueueOutboxOp(
      {
        action: 'patch_tx_shares',
        entityId: `shares-${validUpdates[0].tx.id}`,
        ...(delayMs > 0 ? { notBefore: Date.now() + delayMs } : {}),
        updates: validUpdates.map((u) => ({
          txId: u.tx.id,
          nextMyShare: u.nextMyShare
        }))
      },
      delayMs > 0 ? { wakeDelayMs: delayMs } : undefined
    );

    const byId = new Map(validUpdates.map((u) => [u.tx.id, u.nextMyShare]));
    dataVersionRef.current += 1;
    setTransactions((prev) =>
      prev.map((tx) => (byId.has(tx.id) ? { ...tx, my_share: byId.get(tx.id), pendingSync: true } : tx))
    );
    setEditingTransaction((prev) =>
      prev && byId.has(prev.id) ? { ...prev, my_share: byId.get(prev.id), pendingSync: true } : prev
    );

    return { applied: validUpdates, opId: shareOp.opId };
  };

  const clearSplitExpenses = async (targetEntries, { label = '', currencyCode = null } = {}) => {
    const computed = targetEntries
      .map(({ tx, settledAmount = 0, currency = homeCurrency }) => {
        const res = computeClearedMyShare(tx, settledAmount, currency);
        return {
          tx,
          prevMyShare: tx.my_share,
          currency: normalizeCurrencyCode(currency, homeCurrency),
          ...res
        };
      })
      .filter((item) => item.absorbedAmount > 0 || item.nextMyShare !== Number(item.tx.my_share));

    if (computed.length === 0) {
      playError();
      showToast('Nothing pending to clear.');
      return false;
    }

    const { applied, opId: delayedShareOpId } = updateSplitShares(computed, { delayMs: UNDO_SYNC_DELAY_MS });
    if (applied.length === 0) return false;

    const primaryCurr = currencyCode
      ? normalizeCurrencyCode(currencyCode, homeCurrency)
      : computed[0].currency;
    const sameCurrencyTotal = computed.every((item) => item.currency === primaryCurr);
    const totalAbsorbed = roundForCurrency(
      computed.reduce((sum, item) => sum + (item.currency === primaryCurr ? item.absorbedAmount : 0), 0),
      primaryCurr
    );

    playSuccess('save');
    const banner =
      computed.length === 1
        ? computed[0].settled > 0
          ? `✓ Cleared · Mine ${formatCurrencyAmount(computed[0].nextMyShare, computed[0].currency)}`
          : `✓ Cleared · Added ${formatCurrencyAmount(computed[0].absorbedAmount, computed[0].currency)} to your spend`
        : sameCurrencyTotal
        ? `✓ Cleared ${label || 'splits'} · Mine +${formatCurrencyAmount(totalAbsorbed, primaryCurr, { signed: false })}`
        : `✓ Cleared ${label || 'splits'}`;

    let undone = false;
    showToast(banner, () => {
      if (undone) return;
      undone = true;
      setToast(null);

      const liveOps = readUserOutbox(userId);
      const pendingPatch = delayedShareOpId
        ? liveOps.find((op) => op.opId === delayedShareOpId && op.opId !== outboxActiveOpIdRef.current)
        : null;
      const cancelledIds = new Set();
      if (pendingPatch) {
        (pendingPatch.updates || []).forEach((u) => cancelledIds.add(u.txId));
        mutateOutbox((ops) => ops.filter((op) => op.opId !== delayedShareOpId));
        broadcastSyncEvent('outbox_updated');
      }

      const fallbackRestore = applied.filter((item) => !cancelledIds.has(item.tx.id));
      if (cancelledIds.size > 0) {
        const nextOps = readUserOutbox(userId);
        const { pendingTxIds } = getPendingEntitySets(nextOps);
        const prevById = new Map(
          applied.filter((i) => cancelledIds.has(i.tx.id)).map((i) => [i.tx.id, i.prevMyShare])
        );
        dataVersionRef.current += 1;
        setTransactions((prev) =>
          prev.map((tx) =>
            prevById.has(tx.id)
              ? { ...tx, my_share: prevById.get(tx.id), pendingSync: pendingTxIds.has(tx.id) }
              : tx
          )
        );
        setEditingTransaction((prev) =>
          prev && prevById.has(prev.id)
            ? { ...prev, my_share: prevById.get(prev.id), pendingSync: pendingTxIds.has(prev.id) }
            : prev
        );
        scheduleOutboxDrain(0);
      }
      if (fallbackRestore.length > 0) {
        updateSplitShares(
          fallbackRestore.map((item) => ({
            tx: { ...item.tx, my_share: item.nextMyShare },
            nextMyShare: item.prevMyShare
          }))
        );
      }
      playUndo();
      showToast('Split clear undone');
    });

    return true;
  };

  const clearSingleSplit = async (parentTx) => {
    const splitInfo = splitSummary.splitInfoById.get(parentTx.id);
    if (!splitInfo || splitInfo.pendingOwed <= 0) {
      playError();
      showToast('Split is already settled.');
      return false;
    }
    return clearSplitExpenses([
      { tx: parentTx, settledAmount: splitInfo.settledAmount, currency: splitInfo.currency }
    ]);
  };

  const clearPersonSplits = async (personBalance, targetCurrency = null) => {
    const currencies = targetCurrency
      ? [normalizeCurrencyCode(targetCurrency, homeCurrency)]
      : (personBalance?.pendingByCurrency || []).map((c) => c.currency);
    const scopedIds = new Set();
    currencies.forEach((code) => {
      (personBalance?.pendingTxIdsByCurrency?.[code] || []).forEach((id) => scopedIds.add(id));
    });
    if (scopedIds.size === 0) {
      (personBalance?.pendingTxIds || []).forEach((id) => scopedIds.add(id));
    }

    const entries = transactions
      .filter((tx) => scopedIds.has(tx.id))
      .map((tx) => {
        const info = splitSummary.splitInfoById.get(tx.id);
        if (!info || info.pendingOwed <= 0) return null;
        return { tx, settledAmount: info.settledAmount, currency: info.currency };
      })
      .filter(Boolean);

    if (entries.length === 0) {
      playError();
      showToast('Nothing pending to clear.');
      return false;
    }

    return clearSplitExpenses(entries, {
      label: personBalance?.name || '',
      currencyCode: currencies[0] || personBalance?.currency || homeCurrency
    });
  };

  const recordSettlement = async (parentTx, draft) => {
    const splitInfo = splitSummary.splitInfoById.get(parentTx.id);
    const pendingOwed = splitInfo?.pendingOwed || 0;
    const splitCurrency = splitInfo?.currency || normalizeCurrencyCode(
      accountById.get(parentTx.wallet_id)?.currency || homeCurrency,
      homeCurrency
    );
    const targetCurrency = normalizeCurrencyCode(
      accountById.get(draft.walletId)?.currency || splitCurrency,
      splitCurrency
    );
    const settleAmount = roundForCurrency(parseFloat(draft.amount), splitCurrency);
    const clearRemaining = Boolean(draft.clearRemaining);

    if (!settleAmount || settleAmount <= 0) {
      playError();
      showToast('Enter a payback amount greater than 0.');
      return false;
    }
    if (settleAmount > pendingOwed) {
      playError();
      showToast(`Payback cannot exceed ${formatCurrencyAmount(pendingOwed, splitCurrency)} pending.`);
      return false;
    }
    if (!draft.walletId) {
      playError();
      showToast('Select an account for payback.');
      return false;
    }
    if (targetCurrency !== splitCurrency) {
      playError();
      showToast(`Select a ${splitCurrency} account for payback.`);
      return false;
    }

    const clearedPreview = clearRemaining
      ? computeClearedMyShare(parentTx, (splitInfo?.settledAmount || 0) + settleAmount, splitCurrency)
      : null;
    const shouldUpdateShare = Boolean(clearRemaining && clearedPreview && clearedPreview.absorbedAmount > 0);

    const id = newEntryId();
    const { cleanNote: parentNote, splitWith: parentSplitWith } = parseNoteTags(parentTx.note);
    const paybackTitle = [parentSplitWith, parentNote].filter(Boolean).join(' · ');
    const insertPayload = {
      id,
      user_id: userId,
      wallet_id: draft.walletId,
      to_wallet_id: null,
      category_id: null,
      type: 'income',
      amount: settleAmount,
      note: paybackTitle ? `Payback · ${paybackTitle}` : 'Split Payback',
      source: 'app',
      split_parent_id: parentTx.id,
      created_at: buildIsoTimestampForDate(draft.date)
    };

    let nextOps;
    try {
      nextOps = mutateOutbox((ops) => {
        let next = ops;
        if (shouldUpdateShare) {
          next = compactOutboxOps(
            next,
            createOutboxOp({
              userId,
              action: 'patch_tx_shares',
              entityId: parentTx.id,
              updates: [{ txId: parentTx.id, nextMyShare: clearedPreview.nextMyShare }]
            }),
            { activeOpId: outboxActiveOpIdRef.current }
          );
        }
        next = compactOutboxOps(
          next,
          createOutboxOp({
            userId,
            action: 'insert_tx',
            entityId: id,
            payload: insertPayload
          }),
          { activeOpId: outboxActiveOpIdRef.current }
        );
        return next;
      });
    } catch {
      showToast('Device storage is unavailable.');
      return false;
    }

    const { pendingTxIds } = getPendingEntitySets(nextOps);
    dataVersionRef.current++;
    setTransactions((prev) => {
      const updated = shouldUpdateShare
        ? prev.map((tx) =>
            tx.id === parentTx.id
              ? { ...tx, my_share: clearedPreview.nextMyShare, pendingSync: pendingTxIds.has(tx.id) }
              : tx
          )
        : prev;
      return insertTransactionSorted(updated, { ...insertPayload, pendingSync: true });
    });
    if (shouldUpdateShare) {
      setEditingTransaction((prev) =>
        prev && prev.id === parentTx.id
          ? { ...prev, my_share: clearedPreview.nextMyShare, pendingSync: pendingTxIds.has(prev.id) }
          : prev
      );
    }
    setAccounts((prev) => applyChanges(prev, new Map(walletChanges(insertPayload))));
    broadcastSyncEvent('outbox_updated');
    scheduleOutboxDrain(0);
    playSuccess('income');
    showToast(
      shouldUpdateShare
        ? `✓ +${formatCurrencyAmount(settleAmount, targetCurrency, { signed: false })} · Cleared (Mine ${formatCurrencyAmount(clearedPreview.nextMyShare, splitCurrency)})`
        : navigator.onLine
        ? `+${formatCurrencyAmount(settleAmount, targetCurrency, { signed: false })} settled`
        : `+${formatCurrencyAmount(settleAmount, targetCurrency, { signed: false })} settled offline`
    );
    return true;
  };

  const settlePersonSplits = async (personBalance, targetWalletId, options = {}) => {
    const { amount: rawAmount = null, date = null, clearRemaining = false } = options || {};
    const walletId = targetWalletId || accounts[0]?.id;
    if (!walletId) {
      playError();
      showToast('Select an account for payback.');
      return false;
    }
    const targetWalletCurr = normalizeCurrencyCode(
      accountById.get(walletId)?.currency || personBalance?.currency || homeCurrency,
      homeCurrency
    );
    const scopedPendingIds = personBalance?.pendingTxIdsByCurrency?.[targetWalletCurr] || [];
    const pendingIdSet = new Set(scopedPendingIds);
    if (pendingIdSet.size === 0) {
      playError();
      showToast('Nothing pending to settle.');
      return false;
    }

    const pendingParents = transactions.filter((tx) => pendingIdSet.has(tx.id));
    const pendingWithInfo = pendingParents
      .map((tx) => {
        const info = splitSummary.splitInfoById.get(tx.id);
        if (!info || info.pendingOwed <= 0) return null;
        return { tx, pendingOwed: info.pendingOwed, settledAmount: info.settledAmount };
      })
      .filter(Boolean);

    const totalPendingInCurr = roundForCurrency(
      pendingWithInfo.reduce((sum, item) => sum + item.pendingOwed, 0),
      targetWalletCurr
    );
    if (totalPendingInCurr <= 0) {
      playError();
      showToast('Nothing pending to settle.');
      return false;
    }

    const parsedRequested = rawAmount !== null && rawAmount !== undefined && String(rawAmount).trim() !== ''
      ? roundForCurrency(parseFloat(rawAmount), targetWalletCurr)
      : totalPendingInCurr;

    if (clearRemaining && parsedRequested === 0) {
      return clearPersonSplits(personBalance, targetWalletCurr);
    }

    if (!parsedRequested || parsedRequested <= 0) {
      playError();
      showToast('Enter a payback amount greater than 0.');
      return false;
    }
    if (parsedRequested > totalPendingInCurr) {
      playError();
      showToast(`Payback cannot exceed ${formatCurrencyAmount(totalPendingInCurr, targetWalletCurr)} pending.`);
      return false;
    }

    const allocationPlan = allocatePersonSettlement(pendingWithInfo, parsedRequested, targetWalletCurr);
    const shareUpdates = clearRemaining
      ? allocationPlan.allocations
          .filter((item) => item.absorbedIfCleared > 0)
          .map((item) => ({ tx: item.tx, nextMyShare: item.nextMyShareIfCleared, absorbed: item.absorbedIfCleared }))
      : [];

    const createdAtBase = buildIsoTimestampForDate(date || getTodayDateString());
    const entries = allocationPlan.allocations
      .filter((item) => item.paybackAmount > 0)
      .map((item, idx) => {
        const id = newEntryId();
        const { cleanNote: pNote } = parseNoteTags(item.tx.note);
        const timestampMs = Date.parse(createdAtBase) + idx;
        return {
          id,
          user_id: userId,
          wallet_id: walletId,
          to_wallet_id: null,
          category_id: null,
          type: 'income',
          amount: item.paybackAmount,
          note: pNote ? `Payback · ${personBalance.name} · ${pNote}` : `Payback · ${personBalance.name}`,
          source: 'app',
          split_parent_id: item.tx.id,
          created_at: Number.isFinite(timestampMs) ? new Date(timestampMs).toISOString() : createdAtBase
        };
      });

    if (entries.length === 0 && shareUpdates.length === 0) return false;

    let nextOps;
    try {
      nextOps = mutateOutbox((ops) => {
        let next = ops;
        if (shareUpdates.length > 0) {
          next = compactOutboxOps(
            next,
            createOutboxOp({
              userId,
              action: 'patch_tx_shares',
              entityId: `settle-shares-${Date.now()}`,
              updates: shareUpdates.map((u) => ({ txId: u.tx.id, nextMyShare: u.nextMyShare }))
            }),
            { activeOpId: outboxActiveOpIdRef.current }
          );
        }
        for (const payload of entries) {
          next = compactOutboxOps(
            next,
            createOutboxOp({
              userId,
              action: 'insert_tx',
              entityId: payload.id,
              payload
            }),
            { activeOpId: outboxActiveOpIdRef.current }
          );
        }
        return next;
      });
    } catch {
      showToast('Device storage is unavailable.');
      return false;
    }

    const totalSettled = roundForCurrency(
      entries.reduce((sum, entry) => sum + entry.amount, 0),
      targetWalletCurr
    );
    const totalAbsorbed = roundForCurrency(
      shareUpdates.reduce((sum, item) => sum + item.absorbed, 0),
      targetWalletCurr
    );
    const { pendingTxIds } = getPendingEntitySets(nextOps);
    const shareById = new Map(shareUpdates.map((u) => [u.tx.id, u.nextMyShare]));

    dataVersionRef.current++;
    setTransactions((prev) => {
      let next = shareById.size > 0
        ? prev.map((tx) =>
            shareById.has(tx.id)
              ? { ...tx, my_share: shareById.get(tx.id), pendingSync: pendingTxIds.has(tx.id) }
              : tx
          )
        : prev;
      for (const entry of entries) {
        next = insertTransactionSorted(next, { ...entry, pendingSync: true });
      }
      return next;
    });
    if (totalSettled > 0) {
      setAccounts((prev) => applyChanges(prev, new Map([[walletId, totalSettled]])));
    }
    broadcastSyncEvent('outbox_updated');
    scheduleOutboxDrain(0);
    playSuccess('income');
    showToast(
      shareUpdates.length > 0
        ? `✓ +${formatCurrencyAmount(totalSettled, targetWalletCurr, { signed: false })} · Cleared ${personBalance.name} (Mine +${formatCurrencyAmount(totalAbsorbed, targetWalletCurr, { signed: false })})`
        : navigator.onLine
        ? `+${formatCurrencyAmount(totalSettled, targetWalletCurr, { signed: false })} settled from ${personBalance.name}`
        : `+${formatCurrencyAmount(totalSettled, targetWalletCurr, { signed: false })} settled offline`
    );
    return true;
  };

  const saveEditedTransaction = async (originalTx, draft) => {
    const nextAccountId = draft.walletId || originalTx.wallet_id;
    const nextDestId = originalTx.type === 'transfer' ? draft.toWalletId : null;
    if (originalTx.type === 'transfer' && (!nextDestId || nextAccountId === nextDestId)) {
      playError();
      showToast('Select two distinct accounts.');
      return;
    }

    const srcWallet = accountById.get(nextAccountId);
    const destWallet = nextDestId ? accountById.get(nextDestId) : null;
    const srcCurr = normalizeCurrencyCode(srcWallet?.currency || homeCurrency, homeCurrency);
    const destCurr = destWallet ? normalizeCurrencyCode(destWallet.currency || homeCurrency, srcCurr) : srcCurr;
    const newAmount = roundForCurrency(parseFloat(draft.amount), srcCurr);
    if (!newAmount || newAmount <= 0) {
      playError();
      showToast('Enter a valid amount greater than 0.');
      return;
    }
    const isCrossTransfer = originalTx.type === 'transfer' && Boolean(destWallet) && srcCurr !== destCurr;

    let nextReceiveAmt = null;
    if (isCrossTransfer) {
      const rawRecv = parseFloat(draft.receiveAmount);
      nextReceiveAmt = Number.isFinite(rawRecv) && rawRecv > 0
        ? roundForCurrency(rawRecv, destCurr)
        : convertCurrencyAmount(newAmount, srcCurr, destCurr, fxRatesState?.rates || DEFAULT_RATES_USD);
    }

    if (isSettlementTx(originalTx)) {
      const parentTx = transactions.find((tx) => tx.id === originalTx.split_parent_id);
      if (parentTx) {
        const parentInfo = splitSummary.splitInfoById.get(parentTx.id);
        const parentCurr =
          parentInfo?.currency ||
          normalizeCurrencyCode(accountById.get(parentTx.wallet_id)?.currency || homeCurrency, homeCurrency);
        if (srcCurr !== parentCurr) {
          playError();
          showToast(`Payback account must use ${parentCurr}.`);
          return;
        }
        const maxAllowed = roundForCurrency((parentInfo?.pendingOwed || 0) + (Number(originalTx.amount) || 0), parentCurr);
        if (newAmount > maxAllowed) {
          playError();
          showToast(`Payback cannot exceed ${formatCurrencyAmount(maxAllowed, parentCurr)} remaining.`);
          return;
        }
      }
    }

    const splitInfo = splitSummary.splitInfoById.get(originalTx.id);
    const settledAmount = splitInfo?.settledAmount || 0;
    const nextMyShare =
      originalTx.type === 'expense' && draft.myShare !== null && draft.myShare !== undefined
        ? roundForCurrency(draft.myShare, srcCurr)
        : null;

    if (originalTx.type === 'expense') {
      const origSplitCurr =
        splitInfo?.currency ||
        normalizeCurrencyCode(accountById.get(originalTx.wallet_id)?.currency || homeCurrency, homeCurrency);
      if (settledAmount > 0 && srcCurr !== origSplitCurr) {
        playError();
        showToast(`Account currency must match ${origSplitCurr} for settled splits.`);
        return;
      }
      if (draft.myShare !== null && draft.myShare !== undefined) {
        if (!Number.isFinite(draft.myShare) || nextMyShare < 0 || nextMyShare >= newAmount) {
          playError();
          showToast(`Enter your share (< ${formatCurrencyAmount(newAmount, srcCurr)}).`);
          return;
        }
        if (roundForCurrency(newAmount - nextMyShare, srcCurr) < settledAmount) {
          playError();
          showToast(
            `Owed amount cannot be less than ${formatCurrencyAmount(settledAmount, srcCurr)} settled.`
          );
          return;
        }
      } else if (settledAmount > 0) {
        playError();
        showToast('Delete linked paybacks before removing split.');
        return;
      }
    }

    const origDate = originalTx.created_at ? new Date(originalTx.created_at) : new Date();
    const origDateStr = !isNaN(origDate.getTime()) ? formatLocalDate(origDate) : '';
    const nextCreatedAt =
      draft.date && draft.date !== origDateStr
        ? buildIsoTimestampForDate(draft.date, originalTx.created_at)
        : originalTx.created_at;

    const shouldIncludeMyShare =
      originalTx.type === 'expense' && (nextMyShare !== null || (originalTx.my_share !== undefined && originalTx.my_share !== null));
    const nextSplitWith = originalTx.type === 'expense' && nextMyShare !== null ? draft.splitWith || '' : '';

    const nextNote =
      originalTx.type === 'transfer'
        ? formatTransferNote(draft.note, isCrossTransfer ? nextReceiveAmt : null)
        : formatNoteWithSplitTag(draft.note, nextSplitWith);

    const updatedFields = {
      amount: newAmount,
      note: nextNote,
      wallet_id: nextAccountId,
      to_wallet_id: nextDestId,
      ...(txHasToAmountColumnRef.current ? { to_amount: isCrossTransfer ? nextReceiveAmt : null } : {}),
      category_id: originalTx.type === 'transfer' || isSettlementTx(originalTx) ? null : draft.categoryId || null,
      ...(shouldIncludeMyShare ? { my_share: nextMyShare } : {}),
      created_at: nextCreatedAt
    };

    const nextTx = {
      ...originalTx,
      ...updatedFields,
      ...(txHasToAmountColumnRef.current ? { to_amount: isCrossTransfer ? nextReceiveAmt : null } : {}),
      pendingSync: true
    };
    const balanceDeltas = new Map(walletChanges(originalTx).map(([id, amount]) => [id, -amount]));
    for (const [id, amount] of walletChanges(nextTx)) {
      balanceDeltas.set(id, roundMoney((balanceDeltas.get(id) || 0) + amount, 3));
    }
    const nonZeroDeltas = Array.from(balanceDeltas.entries()).filter(([, d]) => roundMoney(d, 3) !== 0);

    try {
      enqueueOutboxOp({
        action: 'update_tx',
        entityId: originalTx.id,
        txId: originalTx.id,
        walletId: originalTx.wallet_id,
        fields: updatedFields,
        balanceDeltas: nonZeroDeltas
      });
    } catch {
      playError();
      showToast('Device storage is unavailable.');
      return;
    }

    setAccounts((prev) => applyChanges(prev, balanceDeltas));
    setTransactions((prev) => sortTransactionsDesc(prev.map((tx) => (tx.id === originalTx.id ? nextTx : tx))));
    setEditingTransaction(null);
    playSuccess('save');
    showToast(navigator.onLine ? 'Transaction updated' : 'Updated locally · Queued for sync');
  };

  // Account & Category Mutations
  const saveAccount = async (fields, accountId) => {
    const { currency: rawCurrency, ...baseFields } = fields || {};
    const nextCurrency = normalizeCurrencyCode(rawCurrency || homeCurrency, homeCurrency);
    const dbFields = { ...baseFields, currency: nextCurrency };
    const isNew = !accountId;
    const targetId = accountId || newEntryId();
    const existingAccount = accountId ? accounts.find((a) => a.id === accountId) : null;
    const nowIso = new Date().toISOString();

    const nextWallet = isNew
      ? {
          id: targetId,
          user_id: userId,
          balance: 0,
          ...baseFields,
          currency: nextCurrency,
          created_at: nowIso,
          pendingSync: true
        }
      : {
          ...existingAccount,
          ...baseFields,
          balance: baseFields.balance !== undefined ? baseFields.balance : existingAccount?.balance ?? 0,
          currency: nextCurrency,
          pendingSync: true
        };

    try {
      enqueueOutboxOp({
        action: 'upsert_wallet',
        entityId: targetId,
        walletId: targetId,
        isNew,
        fields: isNew ? { ...dbFields, user_id: userId } : dbFields
      });
    } catch {
      playError();
      showToast('Device storage is unavailable.');
      return false;
    }

    const nextCurrenciesMap = {
      ...(currencySnapshotRef.current.walletCurrencies || {}),
      [targetId]: nextCurrency
    };
    setWalletCurrencies(nextCurrenciesMap);
    scheduleCloudCurrencyPush({ walletCurrencies: nextCurrenciesMap });

    setAccounts((prev) =>
      isNew ? [...prev, nextWallet] : prev.map((item) => (item.id === targetId ? nextWallet : item))
    );
    setSelectedAccountId((prev) => prev || targetId);
    setAccountDraft(null);
    playSuccess('save');
    showToast(isNew ? 'Account created' : 'Account updated');
    return true;
  };

  const deleteAccount = async (id) => {
    try {
      enqueueOutboxOp({
        action: 'delete_wallet',
        entityId: id,
        walletId: id
      });
    } catch {
      playError();
      showToast('Device storage is unavailable.');
      return false;
    }
    playDelete();

    const remaining = accounts.filter((a) => a.id !== id);
    setAccounts(remaining);
    if (currencySnapshotRef.current.walletCurrencies?.[id]) {
      const nextMap = { ...currencySnapshotRef.current.walletCurrencies };
      delete nextMap[id];
      setWalletCurrencies(nextMap);
      scheduleCloudCurrencyPush({ walletCurrencies: nextMap });
    }
    setTransactions((prev) =>
      prev.filter((tx) => tx.wallet_id !== id).map((tx) => (tx.to_wallet_id === id ? { ...tx, to_wallet_id: null } : tx))
    );

    const nextSelected = selectedAccountId === id ? remaining[0]?.id || '' : selectedAccountId;
    if (selectedAccountId === id) setSelectedAccountId(nextSelected);
    if (destinationAccountId === id) {
      setDestinationAccountId((remaining.find((a) => a.id !== nextSelected) || remaining[0])?.id || '');
    }
    if (activityAccountFilter === id) setActivityAccountFilter('all');
    if (accountDraft?.account?.id === id) setAccountDraft(null);
    showToast('Account deleted');
    return true;
  };

  const saveCategory = async (fields, categoryId) => {
    const isNew = !categoryId;
    const targetId = categoryId || newEntryId();
    const existingCategory = categoryId ? categories.find((c) => c.id === categoryId) : null;
    const nowIso = new Date().toISOString();

    const nextCategory = isNew
      ? {
          id: targetId,
          user_id: userId,
          ...fields,
          created_at: nowIso,
          pendingSync: true
        }
      : {
          ...existingCategory,
          ...fields,
          pendingSync: true
        };

    try {
      enqueueOutboxOp({
        action: 'upsert_category',
        entityId: targetId,
        categoryId: targetId,
        isNew,
        fields: isNew ? { ...fields, user_id: userId } : fields
      });
    } catch {
      playError();
      showToast('Device storage is unavailable.');
      return false;
    }

    setCategories((prev) =>
      isNew ? [...prev, nextCategory] : prev.map((item) => (item.id === targetId ? nextCategory : item))
    );
    setCategoryDraft(null);
    playSuccess('save');
    showToast(isNew ? 'Category created' : 'Category updated');
    return true;
  };

  const deleteCategory = async (id) => {
    try {
      enqueueOutboxOp({
        action: 'delete_category',
        entityId: id,
        categoryId: id
      });
    } catch {
      playError();
      showToast('Device storage is unavailable.');
      return false;
    }
    playDelete();

    setCategories((prev) => prev.filter((c) => c.id !== id));
    setTransactions((prev) => prev.map((tx) => (tx.category_id === id ? { ...tx, category_id: null } : tx)));
    if (categoryDraft?.category?.id === id) setCategoryDraft(null);
    showToast('Category deleted');
    return true;
  };

  const regenerateShortcutToken = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      playError();
      showToast('Connect to the internet to rotate your Shortcut token.');
      return;
    }
    setIsRotatingToken(true);
    try {
      const token = Array.from(crypto.getRandomValues(new Uint8Array(16)))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
      const { error } = await supabase
        .from('user_settings')
        .update({ shortcut_token: token })
        .eq('user_id', userId)
        .select('user_id')
        .single();
      if (error) throw error;
      setSettings((prev) => ({ ...prev, shortcut_token: token }));
      playSuccess('save');
      showToast('Security token rotated');
    } catch (err) {
      playError();
      showToast(err?.message || 'Unable to rotate token. Please retry.');
    } finally {
      setIsRotatingToken(false);
    }
  };

  const copyToClipboard = async (text, fieldKey) => {
    try {
      await navigator.clipboard.writeText(text || '');
      playCopy();
      setCopiedField(fieldKey);
      showToast('Copied to clipboard');
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopiedField(''), 2000);
    } catch {
      playError();
      showToast('Clipboard access blocked. Copy manually.');
    }
  };

  const shortcutEndpointUrl = settings?.shortcut_token
    ? `${window.location.origin}/api/shortcut?token=${encodeURIComponent(settings.shortcut_token)}`
    : '';

  const installAppleShortcut = async () => {
    try {
      await navigator.clipboard.writeText(shortcutEndpointUrl);
      playCopy();
      showToast('Endpoint copied · Opening Shortcuts');
    } catch {
      showToast('Opening Shortcuts · Copy URL above if needed');
    }
    setTimeout(() => { window.location.href = SHARED_ICLOUD_SHORTCUT_URL; }, 450);
  };

  // Derived Ledger Projections
  const homeCurrencyMeta = useMemo(() => getCurrencyMeta(homeCurrency), [homeCurrency]);
  const totalsByCurrency = useMemo(() => {
    const map = new Map();
    const rates = fxRatesState?.rates || DEFAULT_RATES_USD;
    accounts.forEach((account) => {
      const code = normalizeCurrencyCode(account?.currency || homeCurrency, homeCurrency);
      map.set(code, roundForCurrency((map.get(code) || 0) + (Number(account?.balance) || 0), code));
    });
    if (map.size === 0) map.set(homeCurrency, 0);
    return Array.from(map.entries())
      .map(([code, amount]) => ({
        code,
        amount,
        convertedHome: convertCurrencyAmount(amount, code, homeCurrencyMeta.code, rates),
        ...getCurrencyMeta(code)
      }))
      .sort((a, b) =>
        a.code === homeCurrencyMeta.code
          ? -1
          : b.code === homeCurrencyMeta.code
          ? 1
          : Math.abs(b.convertedHome) - Math.abs(a.convertedHome) || a.code.localeCompare(b.code)
      );
  }, [accounts, homeCurrency, homeCurrencyMeta.code, fxRatesState?.rates]);

  const hasMultiCurrencyBalances = totalsByCurrency.length > 1;
  const combinedHomeBalance = useMemo(() => {
    if (!hasMultiCurrencyBalances) return totalsByCurrency[0]?.amount || 0;
    return roundForCurrency(
      totalsByCurrency.reduce((sum, entry) => sum + entry.convertedHome, 0),
      homeCurrencyMeta.code
    );
  }, [hasMultiCurrencyBalances, totalsByCurrency, homeCurrencyMeta.code]);

  const primaryBalanceEntry = totalsByCurrency[0] || {
    code: homeCurrency,
    amount: 0,
    ...homeCurrencyMeta
  };
  const secondaryBalanceEntries = hasMultiCurrencyBalances ? totalsByCurrency : [];
  const selectedAccount = useMemo(
    () => accountById.get(selectedAccountId) || accounts[0] || null,
    [accountById, accounts, selectedAccountId]
  );
  const filteredCategories = useMemo(
    () => categories.filter((c) => c?.type === (entryType === 'income' ? 'income' : 'expense')),
    [categories, entryType]
  );

  const resolveTxCategory = useCallback(
    (tx) => {
      const { cleanNote, tagCategoryName, splitWith } = parseNoteTags(tx?.note);
      if (tagCategoryName) {
        const matched = findMatchingCategoryObj(tagCategoryName, categories);
        if (matched) return { category: matched, cleanNote, splitWith };
      }
      return { category: categoryById.get(tx?.category_id) || null, cleanNote, splitWith };
    },
    [categories, categoryById]
  );

  const recurringPresets = useMemo(() => {
    if (entryType === 'transfer') return [];
    const frequencyMap = new Map();
    transactions.slice(0, 120).forEach((tx, index) => {
      if (tx.type !== entryType || isSettlementTx(tx)) return;
      const amount = Number(tx.amount) || 0;
      if (amount <= 0) return;
      const sourceAcct = accountById.get(tx.wallet_id);
      const currency = normalizeCurrencyCode(tx.currency || sourceAcct?.currency || homeCurrency, homeCurrency);
      const { category, cleanNote } = resolveTxCategory(tx);
      const label = cleanNote || category?.name || '';
      if (!label) return;

      const key = `${category?.id || 'none'}|${currency}|${label.toLowerCase()}|${amount}`;
      const recencyWeight = Math.max(0, 1 - index / 120);
      const existing = frequencyMap.get(key);
      if (existing) {
        existing.score += 1.4 + recencyWeight;
      } else {
        frequencyMap.set(key, {
          key,
          label,
          note: cleanNote || '',
          amount,
          currency,
          icon: category?.icon || (entryType === 'income' ? 'arrow-down-left' : 'arrow-up-right'),
          categoryId: category?.id || tx.category_id || '',
          walletId: tx.wallet_id || '',
          score: 1 + recencyWeight
        });
      }
    });
    return Array.from(frequencyMap.values()).sort((a, b) => b.score - a.score).slice(0, 4);
  }, [transactions, entryType, accountById, homeCurrency, resolveTxCategory]);

  const deferredSearch = useDeferredValue(activitySearch);

  const matchingTransactions = useMemo(() => {
    const query = deferredSearch.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (
        activityAccountFilter !== 'all' &&
        tx.wallet_id !== activityAccountFilter &&
        tx.to_wallet_id !== activityAccountFilter
      ) {
        return false;
      }
      if (activityTypeFilter !== 'all' && tx.type !== activityTypeFilter) return false;
      if (activitySplitOnly) {
        const info = splitSummary.splitInfoById.get(tx.id);
        if (!info || info.pendingOwed <= 0) return false;
      }
      if (activityPersonFilter !== 'all') {
        const splitInfo = splitSummary.splitInfoById.get(tx.id);
        const splitPersonKey =
          splitInfo?.personKey || (splitInfo?.splitWith ? splitInfo.splitWith.trim().toLowerCase() : '');
        const parentPerson = tx.split_parent_id
          ? splitSummary.parentPersonByTxId?.get(tx.split_parent_id)
          : null;
        const settlementPersonKey =
          typeof parentPerson === 'string'
            ? parentPerson.trim().toLowerCase()
            : parentPerson?.key || (parentPerson?.name ? parentPerson.name.trim().toLowerCase() : '');
        if (splitPersonKey !== activityPersonFilter && settlementPersonKey !== activityPersonFilter) {
          return false;
        }
      }
      if (!query) return true;
      const source = accountById.get(tx.wallet_id);
      const dest = accountById.get(tx.to_wallet_id);
      const { category, cleanNote, splitWith } = resolveTxCategory(tx);
      return [cleanNote, splitWith, source?.name, dest?.name, category?.name, String(tx.amount || '')]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(query);
    });
  }, [
    transactions,
    activityAccountFilter,
    activityTypeFilter,
    activitySplitOnly,
    activityPersonFilter,
    deferredSearch,
    accountById,
    resolveTxCategory,
    splitSummary
  ]);

  const matchingSummary = useMemo(() => {
    const isAccountScoped = activityAccountFilter !== 'all';
    const byCurr = new Map();
    const ensureCurr = (code) => {
      if (!byCurr.has(code)) byCurr.set(code, { currency: code, inflow: 0, outflow: 0, net: 0 });
      return byCurr.get(code);
    };
    matchingTransactions.forEach((tx) => {
      const srcAcct = accountById.get(tx.wallet_id);
      const destAcct = accountById.get(tx.to_wallet_id);
      const code = normalizeCurrencyCode(tx.currency || srcAcct?.currency || homeCurrency, homeCurrency);
      const amt = Number(tx.amount) || 0;
      if (isAccountScoped) {
        if (tx.type === 'income') {
          if (tx.wallet_id === activityAccountFilter) {
            const entry = ensureCurr(code);
            entry.inflow = roundForCurrency(entry.inflow + amt, code);
          }
        } else if (tx.type === 'expense') {
          if (tx.wallet_id === activityAccountFilter) {
            const entry = ensureCurr(code);
            entry.outflow = roundForCurrency(entry.outflow + amt, code);
          }
        } else if (tx.type === 'transfer') {
          if (tx.wallet_id === activityAccountFilter) {
            const entry = ensureCurr(code);
            entry.outflow = roundForCurrency(entry.outflow + amt, code);
          }
          if (tx.to_wallet_id === activityAccountFilter) {
            const destCode = normalizeCurrencyCode(destAcct?.currency || code, code);
            const entry = ensureCurr(destCode);
            entry.inflow = roundForCurrency(entry.inflow + getTransferReceiveAmount(tx), destCode);
          }
        }
        return;
      }
      if (tx.type === 'income' && !isSettlementTx(tx)) {
        const entry = ensureCurr(code);
        entry.inflow = roundForCurrency(entry.inflow + amt, code);
      } else if (tx.type === 'expense') {
        const entry = ensureCurr(code);
        entry.outflow = roundForCurrency(entry.outflow + getPersonalExpenseAmount(tx, getCurrencyMeta(code).decimals), code);
      }
    });
    const byCurrency = Array.from(byCurr.values()).map((c) => ({
      ...c,
      net: roundForCurrency(c.inflow - c.outflow, c.currency)
    }));
    const first = byCurrency[0] || {
      currency:
        isAccountScoped
          ? normalizeCurrencyCode(accountById.get(activityAccountFilter)?.currency || homeCurrency, homeCurrency)
          : homeCurrency,
      inflow: 0,
      outflow: 0,
      net: 0
    };
    return {
      inflow: first.inflow,
      outflow: first.outflow,
      net: first.net,
      currency: first.currency,
      byCurrency,
      isAccountScoped,
      count: matchingTransactions.length
    };
  }, [matchingTransactions, accountById, activityAccountFilter, homeCurrency]);

  const groupedTransactions = useMemo(() => {
    const formatDayLabel = createDayGroupFormatter();
    const isAccountScoped = activityAccountFilter !== 'all';
    const scopedCurrency = isAccountScoped
      ? normalizeCurrencyCode(accountById.get(activityAccountFilter)?.currency || homeCurrency, homeCurrency)
      : homeCurrency;
    const groups = [];
    const byLabel = new Map();
    matchingTransactions.slice(0, activityLimit).forEach((tx) => {
      const label = formatDayLabel(tx.created_at);
      if (!byLabel.has(label)) {
        const entry = { label, items: [], netSpend: 0, fallbackCurrency: scopedCurrency, _netMap: new Map() };
        byLabel.set(label, entry);
        groups.push(entry);
      }
      const target = byLabel.get(label);
      target.items.push(tx);
      const srcAcct = accountById.get(tx.wallet_id);
      const destAcct = accountById.get(tx.to_wallet_id);
      const code = normalizeCurrencyCode(tx.currency || srcAcct?.currency || homeCurrency, homeCurrency);
      const amt = Number(tx.amount) || 0;
      if (tx.type === 'expense') {
        target.netSpend = roundForCurrency(target.netSpend - amt, code);
        target._netMap.set(code, roundForCurrency((target._netMap.get(code) || 0) - amt, code));
      } else if (tx.type === 'income') {
        target.netSpend = roundForCurrency(target.netSpend + amt, code);
        target._netMap.set(code, roundForCurrency((target._netMap.get(code) || 0) + amt, code));
      } else if (tx.type === 'transfer' && isAccountScoped) {
        if (tx.wallet_id === activityAccountFilter) {
          target.netSpend = roundForCurrency(target.netSpend - amt, code);
          target._netMap.set(code, roundForCurrency((target._netMap.get(code) || 0) - amt, code));
        }
        if (tx.to_wallet_id === activityAccountFilter) {
          const destCode = normalizeCurrencyCode(destAcct?.currency || code, code);
          const recv = getTransferReceiveAmount(tx);
          target.netSpend = roundForCurrency(target.netSpend + recv, destCode);
          target._netMap.set(destCode, roundForCurrency((target._netMap.get(destCode) || 0) + recv, destCode));
        }
      }
    });
    return groups.map(({ _netMap, ...rest }) => ({
      ...rest,
      netByCurrency: Array.from(_netMap.entries()).map(([currency, net]) => ({ currency, net }))
    }));
  }, [matchingTransactions, activityLimit, activityAccountFilter, accountById, homeCurrency]);

  const analyticsData = useMemo(
    () =>
      computeAnalytics({
        transactions,
        categories,
        wallets: accounts,
        analyticsRange,
        customStartDate,
        customEndDate,
        resolveTxCategory,
        currencyFilter: analyticsCurrency,
        homeCurrency
      }),
    [
      transactions,
      categories,
      accounts,
      analyticsRange,
      customStartDate,
      customEndDate,
      resolveTxCategory,
      analyticsCurrency,
      homeCurrency
    ]
  );

  const openStatementModal = useCallback(
    (opts = {}) => {
      if (accounts.length === 0) {
        playError();
        showToast('Add an account before generating a statement.');
        return;
      }
      playModalOpen();
      setStatementDraft({
        initialRange: opts.initialRange || analyticsRange || 'month',
        initialCustomStart: opts.initialCustomStart ?? customStartDate ?? '',
        initialCustomEnd: opts.initialCustomEnd ?? customEndDate ?? '',
        initialAccountIds:
          Array.isArray(opts.initialAccountIds) && opts.initialAccountIds.length > 0
            ? opts.initialAccountIds
            : null
      });
    },
    [accounts.length, analyticsRange, customStartDate, customEndDate, showToast]
  );

  const currencySymbol = getCurrencyMeta(homeCurrency).symbol;
  const activeKeypadCurrency = normalizeCurrencyCode(selectedAccount?.currency || homeCurrency, homeCurrency);
  const activeKeypadSymbolLen = getCurrencyMeta(activeKeypadCurrency).symbol.length;
  const formattedDisplayAmount = useMemo(
    () => formatDisplayAmount(amountStr, activeKeypadCurrency),
    [amountStr, activeKeypadCurrency]
  );
  const amountFontSizeClass = useMemo(() => {
    const length = formattedDisplayAmount.length + Math.max(0, activeKeypadSymbolLen - 1);
    return length > 14
      ? 'text-[22px]'
      : length > 11
      ? 'text-[26px]'
      : length > 9
      ? 'text-[30px]'
      : length > 7
      ? 'text-[34px]'
      : 'text-[42px]';
  }, [formattedDisplayAmount, activeKeypadSymbolLen]);

  if ((isAuthChecking && !session) || (isLoggingIn && !session)) {
    return (
      <div className={`h-full w-full ${theme.bg} ${theme.appFrame} lg:border-x-0 lg:shadow-none flex flex-col items-center justify-center gap-4 p-6 max-w-md md:max-w-4xl lg:max-w-none mx-auto overflow-hidden`}>
        <BrandLogo className="w-20 h-20 animate-bounce" />
        <div
          className={`w-6 h-6 rounded-full border-[3px] border-t-transparent animate-spin ${theme.spinnerBorder}`}
        />
      </div>
    );
  }

  if (!session) {
    return (
      <AuthScreen
        theme={theme}
        loginError={loginError}
        savedAccounts={savedProfiles}
        onGoogleLogin={handleGoogleLogin}
        onRemoveSavedAccount={handleRemoveSavedProfile}
      />
    );
  }

  const navActiveTab = activeTab === 'themes' ? 'settings' : activeTab;
  const activeTabIndex = Math.max(0, NAV_TABS.findIndex((t) => t.id === navActiveTab));
  const visualLensIndex = scrubProgress !== null ? scrubProgress : activeTabIndex;
  const tabTransitionClass = tabDirection === 'right' ? 'animate-tab-right' : 'animate-tab-left';
  const hasOpenModal = Boolean(accountDraft || categoryDraft || editingTransaction || statementDraft);

  const formattedTotalBalance = hasMultiCurrencyBalances
    ? privacyMode
      ? `≈ ${homeCurrencyMeta.symbol}•••••`
      : `≈ ${formatCurrencyAmount(combinedHomeBalance, homeCurrencyMeta.code, {
          minimumFractionDigits: homeCurrencyMeta.decimals
        })}`
    : privacyMode
    ? `${primaryBalanceEntry.symbol}•••••`
    : formatCurrencyAmount(primaryBalanceEntry.amount, primaryBalanceEntry.code, {
        minimumFractionDigits: primaryBalanceEntry.decimals
      });

  const renderSecondaryCurrencyStrip = (extraClass = '') =>
    secondaryBalanceEntries.length > 0 && (
      <div className={`flex flex-wrap items-center gap-1 ${extraClass}`}>
        {secondaryBalanceEntries.map((entry) => (
          <span
            key={entry.code}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-display font-bold tabular-nums ${theme.well} ${theme.textSecondary}`}
          >
            <CurrencyBadge code={entry.code} variant="code" size="xs" theme={theme} />
            <span>
              {privacyMode
                ? `${entry.symbol}••••`
                : formatCurrencyAmount(entry.amount, entry.code, { minimumFractionDigits: entry.decimals })}
            </span>
          </span>
        ))}
      </div>
    );

  const syncStatusNode = !isOnline ? (
    <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border flex items-center gap-1 ${theme.transferBadge} ${theme.badgeBorder}`}>
      <span className="w-1.5 h-1.5 rounded-full bg-current" />
      Offline{outbox.length > 0 ? ` · ${outbox.length}` : ''}
    </span>
  ) : outbox.length > 0 ? (
    <button
      type="button"
      onClick={() => {
        flushOutbox({ ignoreBackoff: true, bypassUndoBuffer: true }).catch(() => {});
        fetchWorkspaceData(userId, { force: true });
      }}
      className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border flex items-center gap-1 ${theme.infoBadge} ${theme.badgeBorder}`}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-current animate-ping" />
      {isSyncing ? 'Syncing' : 'Pending'} {outbox.length}
    </button>
  ) : (
    <span
      role="status"
      aria-label={isSyncing ? 'Syncing with cloud' : 'Connected and synced'}
      title={isSyncing ? 'Syncing with cloud' : 'Connected and synced'}
      className={`w-2.5 h-2.5 rounded-full border transition-colors duration-300 ${theme.badgeBorder} ${
        isSyncing ? `${theme.transferBar} animate-pulse` : theme.incomeBar
      }`}
    />
  );

  const renderPrivacyToggle = () => (
    <button
      type="button"
      onClick={() => {
        playQuickChip();
        setPrivacyMode((prev) => {
          const next = !prev;
          try { localStorage.setItem(PRIVACY_KEY, next ? 'on' : 'off'); } catch {}
          return next;
        });
      }}
      aria-label={privacyMode ? 'Show balances' : 'Hide balances'}
      aria-pressed={privacyMode}
      title={privacyMode ? 'Show balances' : 'Hide balances'}
      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 tactile-press ${theme.pillIdle}`}
    >
      {privacyMode ? (
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 0 0 1.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.451 10.451 0 0 1 12 4.5c4.756 0 8.773 3.162 10.065 7.498a10.522 10.522 0 0 1-4.293 5.774M6.228 6.228 3 3m3.228 3.228 3.65 3.65m7.894 7.894L21 21m-3.228-3.228-3.65-3.65m0 0a3 3 0 1 0-4.243-4.243m4.242 4.242L9.88 9.88" />
        </svg>
      ) : (
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178Z" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
        </svg>
      )}
    </button>
  );

  const desktopTabMeta = {
    pad: { title: 'Keypad', subtitle: 'Type digits on your keyboard · Enter to save' },
    wallets: { title: 'Accounts', subtitle: `${accounts.length} wallets · ${matchingTransactions.length} entries` },
    analytics: { title: 'Insights', subtitle: analyticsData.windowLabel },
    settings: { title: 'Settings', subtitle: 'iOS Shortcut setup, categories & preferences' },
    themes: { title: 'Theme Studio', subtitle: 'Select curated palettes or design your own custom theme' }
  }[activeTab] || { title: 'Tolv', subtitle: '' };

  return (
    <div
      className={`h-full w-full ${theme.bg} ${theme.appFrame} lg:border-x-0 lg:shadow-none app-safe-top flex flex-col max-w-md md:max-w-4xl md:px-3 lg:px-0 lg:max-w-none lg:flex-row mx-auto overflow-hidden overscroll-x-none relative select-none`}
    >
      {/* Desktop & iPad Landscape Left Sidebar Rail */}
      <aside
        aria-label="Workspace sidebar"
        className={`hidden lg:flex lg:flex-col lg:w-[244px] xl:w-[268px] shrink-0 border-r px-5 pt-4 gap-4 overflow-y-auto custom-scroll ${theme.divider} ${theme.bg}`}
        style={{
          paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 20px)'
        }}
      >
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo className="w-10 h-10" />
            <div className="min-w-0">
              <span className={`block text-xl font-display font-bold tracking-tight leading-none ${theme.textPrimary}`}>
                Tolv
              </span>
              <span className={`block text-[10.5px] font-semibold mt-0.5 ${theme.textMuted}`}>
                Multi-Wallet Ledger
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              playQuickChip();
              handleSetThemeMode(isDark ? 'light' : 'dark');
            }}
            aria-label={`Switch ${theme.name} to ${isDark ? 'Light' : 'Dark'} mode`}
            title={`Switch ${theme.name} to ${isDark ? 'Light' : 'Dark'} mode`}
            className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 tactile-press ${theme.pillIdle}`}
          >
            {isDark ? <Sun className="w-4 h-4" aria-hidden="true" /> : <Moon className="w-4 h-4" aria-hidden="true" />}
          </button>
        </div>

        <div className={`p-3.5 rounded-3xl space-y-2.5 ${theme.card}`}>
          <div className="flex items-center justify-between gap-2">
            <span className={`text-[10.5px] font-display font-semibold uppercase tracking-[0.08em] ${theme.textMuted}`}>
              Total Balance
            </span>
            {syncStatusNode}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className={`text-[24px] leading-tight font-display font-bold tracking-tight tabular-nums truncate ${theme.textPrimary}`}>
              {formattedTotalBalance}
            </span>
            {renderPrivacyToggle()}
          </div>
          {renderSecondaryCurrencyStrip()}
          <button
            type="button"
            onClick={() => {
              playModalOpen();
              setPendingDeleteId(null);
              setAccountDraft({ mode: 'create' });
            }}
            aria-label="Add new account"
            className={`w-full py-2 rounded-full text-xs font-display font-semibold tactile-press ${theme.pillActive}`}
          >
            + New Account
          </button>
        </div>

        <nav
          role="tablist"
          aria-label="Desktop navigation"
          aria-orientation="vertical"
          className="flex-1 space-y-1"
        >
          {NAV_TABS.map((tab) => {
            const active = navActiveTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => selectTab(tab.id)}
                className={`w-full px-3.5 py-2.5 rounded-2xl text-sm font-display flex items-center gap-3 transition-all tactile-press ${
                  active
                    ? theme.pillActive
                    : `${theme.textSecondary} border border-transparent ${theme.sidebarTabHover}`
                }`}
              >
                <NavIcon id={tab.id} active={active} isDark={isDark} lensColor={active ? theme.lensBgHex : ''} />
                <span className={active ? 'font-extrabold' : 'font-semibold'}>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <div className={`p-3 rounded-2xl flex items-center justify-between gap-2 ${theme.well}`}>
          <div className="min-w-0">
            <p className={`text-[10px] font-display font-bold uppercase tracking-wider ${theme.textMuted}`}>
              Signed In
            </p>
            <p className={`text-[11px] font-semibold truncate ${theme.textPrimary}`}>
              {session?.user?.email}
            </p>
          </div>
          <button
            type="button"
            disabled={isSyncing}
            onClick={async () => {
              if (!navigator.onLine) return showToast('Offline · Reconnect to sync');
              if (await fetchWorkspaceData(userId, { force: true })) {
                playSuccess('save');
                showToast('Synchronized');
              }
            }}
            className={`px-2.5 py-1 rounded-full text-[11px] font-display font-bold shrink-0 tactile-press ${theme.pillIdle}`}
          >
            {isSyncing ? '…' : 'Sync'}
          </button>
        </div>
      </aside>

      {/* Right Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden relative">
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className={`fixed lg:absolute left-1/2 -translate-x-1/2 top-[calc(env(safe-area-inset-top,0px)+88px)] md:top-[calc(env(safe-area-inset-top,0px)+106px)] lg:top-3 z-[60] max-w-[calc(100vw-2rem)] px-4 py-2 rounded-full text-xs font-display font-bold flex items-center gap-3 animate-tab ${theme.toastBg}`}
          >
            <span className="min-w-0 flex-1 truncate">{toast.message}</span>
            {toast.onUndo && (
              <button
                type="button"
                onClick={toast.onUndo}
                className={`px-2.5 py-0.5 rounded-full font-bold text-[11px] shrink-0 tactile-press ${theme.toastUndoBtn}`}
              >
                Undo
              </button>
            )}
          </div>
        )}

        {dbError && (
          <div role="alert" className={`relative z-10 mx-5 lg:mx-7 xl:mx-9 mt-1 lg:mt-4 p-2.5 rounded-2xl text-xs font-bold flex items-center justify-between shrink-0 ${theme.warningBanner}`}>
            <span className="truncate">{dbError}</span>
            <button type="button" onClick={() => fetchWorkspaceData(userId, { force: true })} className="ml-2 underline font-extrabold shrink-0">
              Retry
            </button>
          </div>
        )}

        {/* Mobile & iPad Portrait Header */}
        <header className={`relative z-20 px-5 pt-1 pb-2 flex items-center justify-between gap-2 shrink-0 lg:hidden ${theme.bg}`}>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className={`text-[10.5px] font-display font-semibold uppercase tracking-[0.08em] ${theme.textMuted}`}>
                Total Balance
              </span>
              {syncStatusNode}
            </div>

            <div className="flex items-center gap-2 min-w-0 mt-0.5">
              <span className={`text-[26px] sm:text-[30px] leading-tight font-display font-bold tracking-tight tabular-nums truncate ${theme.textPrimary}`}>
                {formattedTotalBalance}
              </span>
              {renderPrivacyToggle()}
            </div>
            {renderSecondaryCurrencyStrip('mt-0.5')}
          </div>

          <button
            type="button"
            onClick={() => {
              playModalOpen();
              setPendingDeleteId(null);
              setAccountDraft({ mode: 'create' });
            }}
            aria-label="Add new account"
            className={`px-3.5 py-2 rounded-full text-xs font-display font-semibold shrink-0 tactile-press ${theme.pillActive}`}
          >
            + Account
          </button>
        </header>

        {/* Desktop & iPad Landscape Compact Workspace Header */}
        <header className="hidden lg:flex items-center justify-between gap-3 px-7 xl:px-9 pt-3.5 pb-3 shrink-0">
          <div className="min-w-0">
            <h1 className={`text-xl font-display font-bold tracking-tight leading-none ${theme.textPrimary}`}>
              {desktopTabMeta.title}
            </h1>
            <p className={`text-xs font-medium mt-1 ${theme.textMuted}`}>
              {desktopTabMeta.subtitle}
            </p>
          </div>
          {activeTab !== 'settings' && activeTab !== 'themes' && (
            <button
              type="button"
              onClick={() => {
                playModalOpen();
                setPendingDeleteId(null);
                setAccountDraft({ mode: 'create' });
              }}
              className={`px-3.5 py-1.5 rounded-full text-xs font-display font-bold shrink-0 tactile-press ${theme.pillIdle}`}
            >
              + New Account
            </button>
          )}
        </header>

        <main className="relative z-10 flex-1 min-h-0 flex flex-col overflow-hidden overscroll-x-none px-5 lg:px-7 xl:px-9">
          {activeTab === 'pad' && (
            <KeypadTab
              key="tab-pad"
              theme={theme}
              tabTransitionClass={tabTransitionClass}
              privacyMode={privacyMode}
              entryType={entryType}
              setEntryType={handleEntryTypeChange}
              entryDate={entryDate}
              setEntryDate={setEntryDate}
              todayDateStr={getTodayDateString()}
              setSelectedCategoryId={setSelectedCategoryId}
              amountStr={amountStr}
              formattedDisplayAmount={formattedDisplayAmount}
              amountFontSizeClass={amountFontSizeClass}
              isAmountAnimating={isAmountAnimating}
              currencySymbol={currencySymbol}
              homeCurrency={homeCurrency}
              fxRates={fxRatesState.rates}
              transferReceiveAmount={transferReceiveAmount}
              setTransferReceiveAmount={setTransferReceiveAmount}
              note={note}
              setNote={setNote}
              noteInputRef={noteInputRef}
              recurringPresets={recurringPresets}
              onApplyPreset={handleApplyPreset}
              selectedAccount={selectedAccount}
              accounts={accounts}
              selectedAccountId={selectedAccountId}
              setSelectedAccountId={handleSelectKeypadAccount}
              destinationAccountId={effectiveDestinationAccountId}
              setDestinationAccountId={setDestinationAccountId}
              filteredCategories={filteredCategories}
              selectedCategoryId={effectiveSelectedCategoryId}
              onDigitPress={handleDigitPress}
              onQuickAddAmount={handleQuickAddAmount}
              onSwapTransferAccounts={handleSwapTransferAccounts}
              onSubmitTransaction={submitTransaction}
              splitConfig={splitConfig}
              setSplitConfig={setSplitConfig}
              recentTransactions={transactions.slice(0, 12)}
              resolveTxCategory={resolveTxCategory}
              onOpenEditTransaction={openEditTransactionModal}
              hasOpenModal={hasOpenModal}
              splitSummary={splitSummary}
              analyticsData={analyticsData}
              onSelectTab={selectTab}
              onOpenNewAccount={() => {
                playModalOpen();
                setPendingDeleteId(null);
                setAccountDraft({ mode: 'create' });
              }}
              onOpenNewCategory={(type) => {
                playModalOpen();
                setPendingDeleteId(null);
                setCategoryDraft({ mode: 'create', defaultType: type });
              }}
            />
          )}

          {activeTab === 'wallets' && (
            <Suspense
              fallback={
                <div className="flex-1 flex items-center justify-center">
                  <div className={`w-6 h-6 rounded-full border-[3px] border-t-transparent animate-spin ${theme.spinnerBorder}`} />
                </div>
              }
            >
              <AccountsTab
                key="tab-wallets"
                theme={theme}
                isDark={isDark}
                privacyMode={privacyMode}
                tabTransitionClass={tabTransitionClass}
                accounts={accounts}
                homeCurrency={homeCurrency}
                currencySymbol={currencySymbol}
                activityAccountFilter={activityAccountFilter}
                setActivityAccountFilter={(next) => { setActivityLimit(ACTIVITY_PAGE_STEP); setActivityAccountFilter(next); }}
                activitySearch={activitySearch}
                setActivitySearch={(next) => { setActivityLimit(ACTIVITY_PAGE_STEP); setActivitySearch(next); }}
                activityTypeFilter={activityTypeFilter}
                setActivityTypeFilter={(next) => { setActivityLimit(ACTIVITY_PAGE_STEP); setActivityTypeFilter(next); }}
                activitySplitOnly={activitySplitOnly}
                setActivitySplitOnly={(next) => { setActivityLimit(ACTIVITY_PAGE_STEP); setActivitySplitOnly(next); }}
                activityPersonFilter={activityPersonFilter}
                setActivityPersonFilter={(next) => { setActivityLimit(ACTIVITY_PAGE_STEP); setActivityPersonFilter(next); }}
                onSettlePersonSplits={settlePersonSplits}
                onClearPersonSplits={clearPersonSplits}
                splitSummary={splitSummary}
                matchingSummary={matchingSummary}
                groupedTransactions={groupedTransactions}
                visibleCount={Math.min(activityLimit, matchingTransactions.length)}
                totalMatchedCount={matchingTransactions.length}
                hasMore={matchingTransactions.length > activityLimit}
                onLoadMore={() => setActivityLimit((count) => count + ACTIVITY_PAGE_STEP)}
                resolveTxCategory={resolveTxCategory}
                onOpenEditAccount={(account) => {
                  playModalOpen();
                  setPendingDeleteId(null);
                  setAccountDraft({ mode: 'edit', account });
                }}
                onOpenNewAccount={() => {
                  playModalOpen();
                  setPendingDeleteId(null);
                  setAccountDraft({ mode: 'create' });
                }}
                onOpenEditTransaction={openEditTransactionModal}
                onOpenStatement={() =>
                  openStatementModal({
                    initialAccountIds:
                      activityAccountFilter !== 'all' ? [activityAccountFilter] : null
                  })
                }
              />
            </Suspense>
          )}

          {activeTab === 'analytics' && (
            <Suspense
              fallback={
                <div className="flex-1 flex items-center justify-center">
                  <div className={`w-6 h-6 rounded-full border-[3px] border-t-transparent animate-spin ${theme.spinnerBorder}`} />
                </div>
              }
            >
              <InsightsTab
                key="tab-analytics"
                theme={theme}
                isDark={isDark}
                privacyMode={privacyMode}
                tabTransitionClass={tabTransitionClass}
                analyticsRange={analyticsRange}
                setAnalyticsRange={setAnalyticsRange}
                customStartDate={customStartDate}
                setCustomStartDate={setCustomStartDate}
                customEndDate={customEndDate}
                setCustomEndDate={setCustomEndDate}
                analyticsData={analyticsData}
                splitSummary={splitSummary}
                homeCurrency={homeCurrency}
                onSelectCurrency={setAnalyticsCurrency}
                fxRates={fxRatesState.rates}
                fxRatesUpdatedAt={fxRatesState.updatedAt}
                selectedDonutCatId={selectedDonutCatId}
                setSelectedDonutCatId={setSelectedDonutCatId}
                selectedBarIdx={selectedBarIdx}
                setSelectedBarIdx={setSelectedBarIdx}
                accounts={accounts}
                resolveTxCategory={resolveTxCategory}
                onOpenEditTransaction={openEditTransactionModal}
                onOpenStatement={() => {
                  const currencyAccts =
                    analyticsData.availableCurrencies?.length > 1 && analyticsData.activeCurrency
                      ? accounts
                          .filter(
                            (a) =>
                              normalizeCurrencyCode(a.currency || homeCurrency, homeCurrency) ===
                              analyticsData.activeCurrency
                          )
                          .map((a) => a.id)
                      : null;
                  openStatementModal({
                    initialRange: analyticsRange,
                    initialCustomStart: customStartDate,
                    initialCustomEnd: customEndDate,
                    initialAccountIds: currencyAccts
                  });
                }}
              />
            </Suspense>
          )}

          {activeTab === 'settings' && (
            <Suspense
              fallback={
                <div className="flex-1 flex items-center justify-center">
                  <div className={`w-6 h-6 rounded-full border-[3px] border-t-transparent animate-spin ${theme.spinnerBorder}`} />
                </div>
              }
            >
              <SettingsTab
                key="tab-settings"
                theme={theme}
                privacyMode={privacyMode}
                tabTransitionClass={tabTransitionClass}
                themePref={themePref}
                themeMode={themeMode}
                setThemeMode={handleSetThemeMode}
                onOpenThemesTab={openThemesTab}
                homeCurrency={homeCurrency}
                onChangeHomeCurrency={handleChangeHomeCurrency}
                quickCurrencyCodes={accounts.map((a) => a.currency)}
                extraCurrencyCodes={Object.keys(fxRatesState.rates || {})}
                soundEnabled={soundEnabled}
                onToggleSound={(enabled) => {
                  setSoundEnabled(enabled);
                  setSoundEnabledState(enabled);
                  if (enabled) playSuccess('save');
                }}
                settingsSection={settingsSection}
                setSettingsSection={setSettingsSection}
                shortcutEndpointUrl={shortcutEndpointUrl}
                copyToClipboard={copyToClipboard}
                copiedField={copiedField}
                onInstallShortcut={installAppleShortcut}
                settings={settings}
                onRegenerateToken={regenerateShortcutToken}
                isRotatingToken={isRotatingToken}
                categories={categories}
                currentMonthSpendByCat={analyticsData.homeMonthCatTotals || analyticsData.currentMonthCatTotals}
                currencySymbol={currencySymbol}
                onOpenNewCategory={() => {
                  playModalOpen();
                  setPendingDeleteId(null);
                  setCategoryDraft({ mode: 'create', defaultType: 'expense' });
                }}
                onOpenEditCategory={(category) => {
                  playModalOpen();
                  setPendingDeleteId(null);
                  setCategoryDraft({ mode: 'edit', category });
                }}
                onDeleteCategory={(id) => confirmOrRunDelete(id, () => deleteCategory(id))}
                pendingDeleteId={pendingDeleteId}
                session={session}
                isSyncing={isSyncing}
                pendingSyncCount={outbox.length}
                pendingSignOutConfirm={pendingSignOutConfirm}
                onSync={async () => {
                  if (!navigator.onLine) return showToast('Offline · Reconnect to sync');
                  flushOutbox({ ignoreBackoff: true, bypassUndoBuffer: true }).catch(() => {});
                  if (await fetchWorkspaceData(userId, { force: true })) {
                    playSuccess('save');
                    showToast('Synchronized');
                  }
                }}
                onSignOut={handleSignOut}
              />
            </Suspense>
          )}

          {activeTab === 'themes' && (
            <Suspense
              fallback={
                <div className="flex-1 flex items-center justify-center">
                  <div className={`w-6 h-6 rounded-full border-[3px] border-t-transparent animate-spin ${theme.spinnerBorder}`} />
                </div>
              }
            >
              <ThemesTab
                key="tab-themes"
                theme={theme}
                tabTransitionClass={tabTransitionClass}
                themePref={themePref}
                themeMode={themeMode}
                setThemeMode={handleSetThemeMode}
                surfaceStyle={surfaceStyle}
                onChangeSurfaceStyle={handleChangeSurfaceStyle}
                themeSyncStatus={themeSyncStatus}
                systemPrefersDark={systemPrefersDark}
                customThemes={customThemes}
                onSelectTheme={handleSelectTheme}
                onSaveCustomTheme={handleSaveCustomTheme}
                onDeleteCustomTheme={(customId) =>
                  confirmOrRunDelete(customId, async () => {
                    const currentList = themeSnapshotRef.current.customThemes || customThemes;
                    const savedList = saveCustomThemes(currentList.filter((item) => item.id !== customId));
                    setCustomThemes(savedList);
                    const nextFamily = themePref === `custom:${customId}` ? 'default' : themePref;
                    if (nextFamily !== themePref) {
                      setThemePref(nextFamily);
                    }
                    scheduleCloudThemePush({ customThemes: savedList, family: nextFamily });
                    playDelete();
                    showToast('Custom theme deleted');
                    return true;
                  })
                }
                pendingDeleteId={pendingDeleteId}
                onPreviewTheme={setPreviewState}
                onBackToSettings={() => selectTab('settings')}
                showToast={showToast}
                copyToClipboard={copyToClipboard}
              />
            </Suspense>
          )}
        </main>
      </div>

      <Suspense fallback={null}>
        {accountDraft && (
          <AccountModal
            key={accountDraft.account?.id || 'new-account'}
            theme={theme}
            account={accountDraft.account || null}
            homeCurrency={homeCurrency}
            extraCurrencyCodes={Object.keys(fxRatesState.rates || {})}
            pendingDeleteId={pendingDeleteId}
            busy={false}
            onSave={saveAccount}
            onDelete={(id) => confirmOrRunDelete(id, () => deleteAccount(id))}
            onClose={() => { setPendingDeleteId(null); setAccountDraft(null); }}
          />
        )}

        {categoryDraft && (
          <CategoryModal
            key={categoryDraft.category?.id || `new-cat-${categoryDraft.defaultType || 'expense'}`}
            theme={theme}
            category={categoryDraft.category || null}
            defaultType={categoryDraft.defaultType || 'expense'}
            pendingDeleteId={pendingDeleteId}
            busy={false}
            onSave={saveCategory}
            onDelete={(id) => confirmOrRunDelete(id, () => deleteCategory(id))}
            onClose={() => { setPendingDeleteId(null); setCategoryDraft(null); }}
          />
        )}

        {editingTransaction && (
          <TransactionModal
            key={editingTransaction.id}
            theme={theme}
            transaction={editingTransaction}
            homeCurrency={homeCurrency}
            fxRates={fxRatesState.rates}
            currencySymbol={currencySymbol}
            wallets={accounts}
            categories={categories}
            splitSummary={splitSummary}
            allTransactions={transactions}
            pendingDeleteId={pendingDeleteId}
            busy={false}
            onSave={saveEditedTransaction}
            onRecordSettlement={recordSettlement}
            onClearSplit={clearSingleSplit}
            onSelectTransaction={(nextTx) => {
              playModalOpen();
              setPendingDeleteId(null);
              setEditingTransaction(nextTx);
            }}
            onDelete={(id) => confirmOrRunDelete(id, () => deleteTransaction(id))}
            onClose={() => { setPendingDeleteId(null); setEditingTransaction(null); }}
          />
        )}

        {statementDraft && (
          <StatementModal
            key="statement-modal"
            theme={theme}
            accounts={accounts}
            transactions={transactions}
            categories={categories}
            homeCurrency={homeCurrency}
            resolveTxCategory={resolveTxCategory}
            ownerEmail={session?.user?.email || ''}
            initialRange={statementDraft.initialRange}
            initialCustomStart={statementDraft.initialCustomStart}
            initialCustomEnd={statementDraft.initialCustomEnd}
            initialAccountIds={statementDraft.initialAccountIds}
            showToast={showToast}
            onClose={() => setStatementDraft(null)}
          />
        )}
      </Suspense>

      {/* Smooth bottom fade for content passing behind the floating dock */}
      <div
        aria-hidden="true"
        className={`lg:hidden pointer-events-none absolute inset-x-0 bottom-0 z-30 ${theme.dockScrim}`}
        style={{ height: 'calc(80px + var(--v-dock-bottom, 10px))' }}
      />

      {/* Prevent clicks/taps on scrolled items obscured behind or beneath the navigation dock */}
      <div
        aria-hidden="true"
        onClick={(e) => e.stopPropagation()}
        className="lg:hidden pointer-events-auto absolute inset-x-0 bottom-0 z-[35]"
        style={{ height: 'calc(64px + var(--v-dock-bottom, 10px))' }}
      />

      {/* Floating Bottom Navigation Dock */}
      <div
        className="lg:hidden absolute inset-x-0 z-40 flex justify-center pointer-events-none px-4"
        style={{ bottom: 'var(--v-dock-bottom, 10px)' }}
      >
        <nav
          ref={navBarRef}
          role="tablist"
          aria-label="Primary navigation"
          onPointerDown={onDockPointerDown}
          onPointerMove={onDockPointerMove}
          onPointerUp={onDockPointerEnd}
          onPointerCancel={onDockPointerEnd}
          className={`pointer-events-auto relative flex items-stretch w-full max-w-[388px] h-[58px] p-[5px] rounded-full touch-none transition-transform duration-200 ease-out ${
            scrubProgress !== null ? 'scale-[1.02]' : 'scale-100'
          } ${theme.dockBar}`}
        >
          <div ref={navInnerRef} className="relative grid grid-cols-4 items-center w-full h-full">
            <div
              aria-hidden="true"
              className={`absolute left-0 w-1/4 rounded-full pointer-events-none z-20 ${theme.dockLens}`}
              style={{
                top: 'var(--v-lens-top-offset, 1px)',
                bottom: 'var(--v-lens-bottom-offset, 2px)',
                transition:
                  scrubProgress !== null
                    ? 'transform 110ms cubic-bezier(0.34, 1.56, 0.64, 1)'
                    : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
                transform: `translate3d(${visualLensIndex * 100}%, 0, 0) scale3d(${
                  scrubProgress !== null ? 1.04 : 1.0
                }, ${scrubProgress !== null ? 1.05 : 1.0}, 1)`
              }}
            />

            {NAV_TABS.map((tab, index) => {
              const active = navActiveTab === tab.id;
              const proximity = Math.max(0, 1 - Math.abs(visualLensIndex - index));
              const scale = 0.94 + proximity * 0.06 + (active && scrubProgress !== null ? 0.02 : 0);

              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={tab.label}
                  onClick={() => selectTab(tab.id)}
                  className={`relative z-30 h-full flex flex-col items-center justify-center rounded-full transition-colors duration-200 ${
                    active ? theme.dockTextActive : theme.dockTextIdle
                  }`}
                  style={{ paddingBottom: 'var(--v-dock-content-pb, 2px)' }}
                >
                  <div
                    className="flex flex-col items-center justify-center gap-[2px]"
                    style={{
                      transition:
                        scrubProgress !== null
                          ? 'transform 110ms cubic-bezier(0.34, 1.56, 0.64, 1)'
                          : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
                      transform: `scale3d(${scale.toFixed(3)}, ${scale.toFixed(3)}, 1)`
                    }}
                  >
                    <NavIcon id={tab.id} active={active} isDark={isDark} lensColor={active ? theme.lensBgHex : ''} />
                    <span className={`text-[10.5px] font-display leading-none tracking-tight ${active ? 'font-extrabold' : 'font-medium'}`}>
                      {tab.label}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}

function SessionGate() {
  const [session, setSession] = useState(() =>
    hasOAuthParamsInUrl() ? null : getInitialSyncSession(readHotCachedWorkspace())
  );
  const [isAuthChecking, setIsAuthChecking] = useState(!session);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState('');
  const activeUidRef = useRef(session?.user?.id || null);
  activeUidRef.current = session?.user?.id || null;

  useEffect(() => {
    let isMounted = true;
    let resolvedViaEvent = false;
    let pendingOAuthCallback = hasOAuthParamsInUrl();

    const completeAuth = (nextSession) => {
      if (nextSession) pendingOAuthCallback = false;
      setSession(nextSession);
      setIsAuthChecking(false);
      setIsLoggingIn(false);
      setLoginError(!nextSession && pendingOAuthCallback ? 'Sign-in was interrupted. Please try again.' : '');
    };

    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted) return;
      if (nextSession || event === 'SIGNED_OUT') {
        resolvedViaEvent = true;
        if (event === 'SIGNED_OUT') {
          pendingOAuthCallback = false;
          clearHotCachedWorkspace();
          if (activeUidRef.current) clearFullWorkspaceIdb(activeUidRef.current);
        }
        completeAuth(nextSession);
      }
    });

    supabase.auth
      .getSession()
      .then(({ data: sessionData, error }) => {
        if (!isMounted || resolvedViaEvent) return;
        const isTransientAuthError =
          Boolean(error) &&
          (error.name === 'AuthRetryableFetchError' || error.status === 0 || error.status >= 500);
        if (!sessionData?.session && !pendingOAuthCallback && (!navigator.onLine || isTransientAuthError)) {
          setIsAuthChecking(false);
          return;
        }
        if (!sessionData?.session) {
          clearHotCachedWorkspace();
          if (activeUidRef.current) clearFullWorkspaceIdb(activeUidRef.current);
        }
        completeAuth(sessionData?.session || null);
      })
      .catch(() => {
        if (!isMounted || resolvedViaEvent) return;
        setIsAuthChecking(false);
        setIsLoggingIn(false);
        if (pendingOAuthCallback) setLoginError('Sign-in was interrupted. Please try again.');
      });

    let didSwReload = false;
    let swReloadPending = false;
    let swReloadTimer = null;
    const hadSwController = typeof navigator !== 'undefined' && 'serviceWorker' in navigator && Boolean(navigator.serviceWorker.controller);
    const attemptSwReload = () => {
      if (!swReloadPending || didSwReload) return;
      if (isSafeToReloadForSw() || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
        didSwReload = true;
        swReloadPending = false;
        clearInterval(swReloadTimer);
        swReloadWaiter = null;
        window.location.reload();
      }
    };
    const onControllerChange = () => {
      if (!hadSwController || didSwReload) return;
      swReloadPending = true;
      swReloadWaiter = attemptSwReload;
      if (isSafeToReloadForSw()) {
        attemptSwReload();
        return;
      }
      clearInterval(swReloadTimer);
      swReloadTimer = setInterval(attemptSwReload, 1500);
    };
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    }

    const onResume = () => {
      if (document.visibilityState === 'visible') checkForServiceWorkerUpdate();
      else attemptSwReload();
    };
    const onPageShow = () => {
      setIsLoggingIn(false);
      checkForServiceWorkerUpdate();
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      isMounted = false;
      clearInterval(swReloadTimer);
      swReloadWaiter = null;
      data.subscription.unsubscribe();
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      }
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);

  return (
    <WorkspaceApp
      key={session?.user?.id || 'signed-out'}
      session={session}
      isAuthChecking={isAuthChecking}
      isLoggingIn={isLoggingIn}
      setIsLoggingIn={setIsLoggingIn}
      loginError={loginError}
      setLoginError={setLoginError}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SessionGate />
    </ErrorBoundary>
  );
}