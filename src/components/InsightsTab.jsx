import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Calendar,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Handshake,
  TrendingDown,
  TrendingUp
} from 'lucide-react';
import { getContrastInkColor } from '../constants';
import {
  convertCurrencyAmount,
  DEFAULT_RATES_USD,
  formatCurrencyAmount,
  getCurrencyMeta,
  getExchangeRate,
  normalizeCurrencyCode,
  roundForCurrency
} from '../currencies';
import {
  formatDayGroupLabel,
  getCategoryAccentColor,
  getCurrencyBucketAmount,
  getPersonalExpenseAmount,
  isSplitExpense
} from '../analytics';
import { playQuickChip } from '../sounds';
import { AppIcon, CurrencyBadge } from './AppIcon';
import { CurrencySearchPanel, EmptyState, SegmentedControl, SelectionChip, StatementDownloadButton } from './Controls';

const RANGE_PRESETS = [
  { id: 'week', label: '7D' },
  { id: 'month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: 'all', label: 'All' },
  {
    id: 'custom',
    label: (
      <span className="inline-flex items-center gap-1">
        <Calendar className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span>Custom</span>
      </span>
    )
  }
];

const INSIGHTS_SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'spending', label: 'Spending' },
  { id: 'cashflow', label: 'Cash Flow' }
];

const TREND_MODE_OPTIONS = [
  { id: 'dual', label: 'In vs Out' },
  { id: 'spend', label: 'Spend' }
];

function computeNormalizedDonutSlices(breakdown, circumference) {
  const count = breakdown.length;
  if (count === 0) return [];
  if (count === 1) {
    return [{ ...breakdown[0], strokeLength: circumference, dashOffset: 0 }];
  }

  const gap = 3.5;
  const availableArc = Math.max(count * 4, circumference - count * gap);
  const minArc = Math.min(4.5, availableArc / count);
  const rawArcs = breakdown.map((item) => Math.max(minArc, item.exactShare * availableArc));
  const rawTotal = rawArcs.reduce((sum, len) => sum + len, 0);
  const scale = rawTotal > 0 ? availableArc / rawTotal : 1;

  let cumulativeOffset = 0;
  return breakdown.map((item, index) => {
    const strokeLength = rawArcs[index] * scale;
    const slice = { ...item, strokeLength, dashOffset: -cumulativeOffset };
    cumulativeOffset += strokeLength + gap;
    return slice;
  });
}

function buildSmoothSvgPaths(coords, baselineY, minY, maxY) {
  if (!coords || coords.length === 0) return { linePath: '', areaPath: '' };
  if (coords.length === 1) {
    const p = coords[0];
    return {
      linePath: `M ${p.x.toFixed(1)},${p.y.toFixed(1)}`,
      areaPath: `M ${p.x.toFixed(1)},${baselineY.toFixed(1)} L ${p.x.toFixed(1)},${p.y.toFixed(1)} L ${p.x.toFixed(1)},${baselineY.toFixed(1)} Z`
    };
  }

  const clampY = (y) => Math.max(minY, Math.min(maxY, y));
  let linePath = `M ${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)}`;

  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];

    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = clampY(p2.y - (p3.y - p1.y) / 6);

    linePath += ` C ${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }

  const first = coords[0];
  const last = coords[coords.length - 1];
  const areaPath = `${linePath} L ${last.x.toFixed(1)},${baselineY.toFixed(1)} L ${first.x.toFixed(1)},${baselineY.toFixed(1)} Z`;
  return { linePath, areaPath };
}

function BudgetVelocityBar({ theme, percentage, markerPct, status }) {
  const fillClass =
    status === 'over'
      ? theme.expenseBar
      : status === 'fast' || status === 'watch'
      ? theme.transferBar
      : theme.incomeBar;
  const clampedMarker = markerPct > 0 && markerPct < 100 ? markerPct : null;

  return (
    <div className={`relative w-full h-3 rounded-full overflow-visible p-0.5 ${theme.trackBg}`}>
      <div className="w-full h-full rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 spring-ease ${fillClass}`}
          style={{ width: `${percentage > 0 ? Math.min(100, Math.max(5, percentage)) : 0}%` }}
        />
      </div>
      {clampedMarker !== null && (
        <div
          aria-hidden="true"
          title={`Month elapsed: ${clampedMarker}%`}
          className="pointer-events-none absolute -top-0.5 -bottom-0.5 w-[2px] rounded-full z-10"
          style={{
            left: `calc(${clampedMarker}% - 1px)`,
            backgroundColor: theme.textPrimaryHex,
            boxShadow: `0 0 0 1px ${theme.outlineHex}`
          }}
        />
      )}
    </div>
  );
}

export function InsightsTab({
  theme,
  isDark,
  privacyMode,
  tabTransitionClass,
  analyticsRange,
  setAnalyticsRange,
  customStartDate,
  setCustomStartDate,
  customEndDate,
  setCustomEndDate,
  analyticsData,
  splitSummary,
  homeCurrency = 'INR',
  onSelectCurrency = null,
  fxRates = null,
  fxRatesUpdatedAt = '',
  selectedDonutCatId,
  setSelectedDonutCatId,
  selectedBarIdx,
  setSelectedBarIdx,
  accounts,
  resolveTxCategory,
  onOpenEditTransaction,
  onOpenStatement
}) {
  const [activeSection, setActiveSection] = useState('overview');
  const [trendMode, setTrendMode] = useState('dual');
  const [selectedBalanceIdx, setSelectedBalanceIdx] = useState(null);
  const [focusedSankeyId, setFocusedSankeyId] = useState(null);
  const [showHomeBreakdown, setShowHomeBreakdown] = useState(false);
  const [showConverter, setShowConverter] = useState(false);

  const accountById = useMemo(() => new Map(accounts.map((item) => [item.id, item])), [accounts]);
  const activeCurrency = analyticsData?.activeCurrency || homeCurrency || 'INR';
  const activeCurrencyMeta = getCurrencyMeta(activeCurrency);
  const homeCurrencyMeta = getCurrencyMeta(homeCurrency);
  const availableCurrencies = analyticsData?.availableCurrencies || [];
  const hasMultipleCurrencies = availableCurrencies.length > 1 || activeCurrency !== homeCurrencyMeta.code;
  const effectiveRates = fxRates || DEFAULT_RATES_USD;

  const [converterFrom, setConverterFrom] = useState(() => {
    const startActive = normalizeCurrencyCode(analyticsData?.activeCurrency || homeCurrency, 'INR');
    const startHome = normalizeCurrencyCode(homeCurrency, 'INR');
    if (startActive !== startHome) return startActive;
    return startHome === 'USD' ? 'EUR' : 'USD';
  });
  const [converterTo, setConverterTo] = useState(() => normalizeCurrencyCode(homeCurrency, 'INR'));
  const [converterEditSide, setConverterEditSide] = useState('from');
  const [converterRawAmount, setConverterRawAmount] = useState('100');
  const [converterPickerSide, setConverterPickerSide] = useState(null);

  const converterFromMeta = getCurrencyMeta(converterFrom);
  const converterToMeta = getCurrencyMeta(converterTo);
  const converterQuickRate = getExchangeRate(converterFrom, converterTo, effectiveRates);
  const converterInverseRate = getExchangeRate(converterTo, converterFrom, effectiveRates);

  const sanitizeConverterInput = (raw) => {
    const cleaned = String(raw || '').replace(/[^0-9.]/g, '');
    const dotIdx = cleaned.indexOf('.');
    return dotIdx === -1
      ? cleaned
      : `${cleaned.slice(0, dotIdx + 1)}${cleaned.slice(dotIdx + 1).replace(/\./g, '')}`;
  };

  const converterNumericInput = parseFloat(converterRawAmount) || 0;
  const converterFromDisplay =
    converterEditSide === 'from'
      ? converterRawAmount
      : converterRawAmount === ''
      ? ''
      : String(convertCurrencyAmount(converterNumericInput, converterTo, converterFrom, effectiveRates));
  const converterToDisplay =
    converterEditSide === 'to'
      ? converterRawAmount
      : converterRawAmount === ''
      ? ''
      : String(convertCurrencyAmount(converterNumericInput, converterFrom, converterTo, effectiveRates));

  const formatUnitFx = (rate, targetCode) => {
    const meta = getCurrencyMeta(targetCode);
    const digits = rate >= 100 ? 2 : rate >= 1 ? 4 : 6;
    const formatted = Number(rate || 0).toLocaleString(meta.locale, {
      minimumFractionDigits: 0,
      maximumFractionDigits: digits
    });
    const needsSpace = /[A-Za-z0-9\u0600-\u06FF]$/.test(meta.symbol);
    return `${needsSpace ? `${meta.symbol} ` : meta.symbol}${formatted}`;
  };

  const handleSelectConverterCurrency = (pickedCode) => {
    const nextCode = normalizeCurrencyCode(pickedCode, converterTo);
    if (converterPickerSide === 'from') {
      if (nextCode === converterTo) setConverterTo(converterFrom);
      setConverterFrom(nextCode);
    } else if (converterPickerSide === 'to') {
      if (nextCode === converterFrom) setConverterFrom(converterTo);
      setConverterTo(nextCode);
    }
    setConverterPickerSide(null);
  };

  const handleSwapConverter = () => {
    playQuickChip();
    setConverterFrom(converterTo);
    setConverterTo(converterFrom);
    setConverterPickerSide(null);
  };

  const formatAmount = (value, options = { maximumFractionDigits: 0 }, code = activeCurrency) => {
    const symbol = getCurrencyMeta(code).symbol;
    return privacyMode ? `${symbol}••••` : formatCurrencyAmount(value, code, options);
  };

  const homeCurrencyTotals = useMemo(() => {
    if (!availableCurrencies.length) {
      return { holdings: 0, periodSpend: 0, periodIncome: 0, perCurrency: [] };
    }
    let holdings = 0;
    let periodSpend = 0;
    let periodIncome = 0;
    const perCurrency = availableCurrencies.map((entry) => {
      const convertedBalance = convertCurrencyAmount(entry.balance, entry.code, homeCurrencyMeta.code, effectiveRates);
      const convertedSpend = convertCurrencyAmount(entry.spend, entry.code, homeCurrencyMeta.code, effectiveRates);
      const convertedIncome = convertCurrencyAmount(entry.income, entry.code, homeCurrencyMeta.code, effectiveRates);
      holdings += convertedBalance;
      periodSpend += convertedSpend;
      periodIncome += convertedIncome;
      return { ...entry, convertedBalance, convertedSpend, convertedIncome };
    });
    return {
      holdings: roundForCurrency(holdings, homeCurrencyMeta.code),
      periodSpend: roundForCurrency(periodSpend, homeCurrencyMeta.code),
      periodIncome: roundForCurrency(periodIncome, homeCurrencyMeta.code),
      perCurrency
    };
  }, [availableCurrencies, homeCurrencyMeta.code, effectiveRates]);

  const formatCompactNumber = (value) => {
    if (privacyMode) return '••';
    if (activeCurrency === 'INR') {
      if (Math.abs(value) >= 100000) return `${(value / 100000).toFixed(1)}L`;
      if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(1)}k`;
      return String(Math.round(value));
    }
    if (Math.abs(value) >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
    if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(1)}k`;
    return String(Math.round(value));
  };

  const activeCurrencyPendingOwed = useMemo(() => {
    const entry = (splitSummary?.pendingByCurrency || []).find((c) => c.currency === activeCurrency);
    if (entry) return entry.amount;
    return availableCurrencies.length <= 1 ? splitSummary?.totalPendingOwed || 0 : 0;
  }, [splitSummary, activeCurrency, availableCurrencies.length]);

  const activeCurrencyPersonSplits = useMemo(
    () =>
      (splitSummary?.personBalances || [])
        .map((person) => {
          const curEntry = (person.pendingByCurrency || []).find((c) => c.currency === activeCurrency);
          const pending = curEntry
            ? getCurrencyBucketAmount(curEntry)
            : availableCurrencies.length <= 1
            ? person.pendingOwed
            : 0;
          return { ...person, activePending: pending };
        })
        .filter((p) => p.activePending > 0),
    [splitSummary, activeCurrency, availableCurrencies.length]
  );

  const dualBars = analyticsData.dualTrendBars || [];
  const barCount = dualBars.length;
  const activeBarIdx =
    selectedBarIdx === null || selectedBarIdx >= barCount ? Math.max(0, barCount - 1) : Math.max(0, selectedBarIdx);
  const selectedDualBar = dualBars[activeBarIdx] || dualBars[barCount - 1] || null;
  const maxTrendBarScale =
    trendMode === 'dual'
      ? Math.max(1, analyticsData.maxDualTrendVal || analyticsData.maxTrendSpend || 1)
      : Math.max(1, analyticsData.maxTrendSpend || 1);

  const trajectory = analyticsData.balanceTrajectory || {
    points: [],
    startBalance: analyticsData.totalLiquidBalance || 0,
    endBalance: analyticsData.totalLiquidBalance || 0,
    change: 0,
    changePct: null,
    minBalance: 0,
    maxBalance: 0
  };
  const balancePts = trajectory.points || [];
  const activeBalanceIdx =
    selectedBalanceIdx === null || selectedBalanceIdx >= balancePts.length
      ? Math.max(0, balancePts.length - 1)
      : Math.max(0, selectedBalanceIdx);
  const selectedBalancePt = balancePts[activeBalanceIdx] || null;

  const balanceGeometry = useMemo(() => {
    if (balancePts.length < 2) return null;
    const width = 320;
    const height = 104;
    const padX = 10;
    const padTop = 14;
    const padBottom = 14;
    const rawMin = trajectory.minBalance;
    const rawMax = trajectory.maxBalance;
    const span = Math.max(1, rawMax - rawMin);
    const minVal = rawMin - span * 0.12;
    const maxVal = rawMax + span * 0.12;
    const range = Math.max(1, maxVal - minVal);

    const toX = (i) => padX + (i / Math.max(1, balancePts.length - 1)) * (width - padX * 2);
    const toY = (val) => height - padBottom - ((val - minVal) / range) * (height - padTop - padBottom);

    const coords = balancePts.map((pt, i) => ({ x: toX(i), y: toY(pt.balance), pt }));
    const { linePath, areaPath } = buildSmoothSvgPaths(coords, height - padBottom, padTop, height - padBottom);
    const startRefY = toY(trajectory.startBalance);

    return { width, height, padX, padTop, padBottom, coords, linePath, areaPath, startRefY };
  }, [balancePts, trajectory.minBalance, trajectory.maxBalance, trajectory.startBalance]);

  const sankey = analyticsData.cashFlowSankey || { pool: 0, sources: [], targets: [], surplus: 0, deficit: 0 };
  const focusedSankeyNode = useMemo(() => {
    if (!focusedSankeyId) return null;
    return (
      sankey.sources.find((s) => s.id === focusedSankeyId) ||
      sankey.targets.find((t) => t.id === focusedSankeyId) ||
      null
    );
  }, [focusedSankeyId, sankey.sources, sankey.targets]);

  const sankeyGeometry = useMemo(() => {
    if (!sankey.pool || (!sankey.sources.length && !sankey.targets.length)) return null;
    const width = 160;
    const height = 210;
    const padY = 12;
    const usableH = height - padY * 2;
    const midX = width / 2;

    const layoutStack = (items) => {
      if (!items.length) return [];
      const minFrac = Math.min(0.08, 0.45 / items.length);
      const rawWeights = items.map((item) => Math.max(minFrac, item.amount / sankey.pool));
      const totalWeight = rawWeights.reduce((s, w) => s + w, 0) || 1;
      const gap = items.length > 1 ? 5 : 0;
      const netH = usableH - gap * (items.length - 1);
      let cursorY = padY;
      return items.map((item, idx) => {
        const h = Math.max(10, (rawWeights[idx] / totalWeight) * netH);
        const y0 = cursorY;
        const y1 = cursorY + h;
        cursorY = y1 + gap;
        return { ...item, y0, y1, ym: (y0 + y1) / 2, h };
      });
    };

    const leftNodes = layoutStack(sankey.sources);
    const rightNodes = layoutStack(sankey.targets);

    let hubLeftCursor = padY;
    const totalLeftH = leftNodes.reduce((s, n) => s + n.h, 0) || usableH;
    const leftRibbons = leftNodes.map((n) => {
      const hubH = (n.h / totalLeftH) * usableH;
      const hy0 = hubLeftCursor;
      const hy1 = hy0 + hubH;
      hubLeftCursor = hy1;
      const d = [
        `M 4,${n.y0.toFixed(1)}`,
        `C ${midX * 0.5},${n.y0.toFixed(1)} ${midX * 0.5},${hy0.toFixed(1)} ${midX - 4},${hy0.toFixed(1)}`,
        `L ${midX - 4},${hy1.toFixed(1)}`,
        `C ${midX * 0.5},${hy1.toFixed(1)} ${midX * 0.5},${n.y1.toFixed(1)} 4,${n.y1.toFixed(1)}`,
        'Z'
      ].join(' ');
      return { ...n, d };
    });

    let hubRightCursor = padY;
    const totalRightH = rightNodes.reduce((s, n) => s + n.h, 0) || usableH;
    const rightRibbons = rightNodes.map((n) => {
      const hubH = (n.h / totalRightH) * usableH;
      const hy0 = hubRightCursor;
      const hy1 = hy0 + hubH;
      hubRightCursor = hy1;
      const c1 = midX + (width - midX) * 0.5;
      const d = [
        `M ${midX + 4},${hy0.toFixed(1)}`,
        `C ${c1.toFixed(1)},${hy0.toFixed(1)} ${c1.toFixed(1)},${n.y0.toFixed(1)} ${width - 4},${n.y0.toFixed(1)}`,
        `L ${width - 4},${n.y1.toFixed(1)}`,
        `C ${c1.toFixed(1)},${n.y1.toFixed(1)} ${c1.toFixed(1)},${hy1.toFixed(1)} ${midX + 4},${hy1.toFixed(1)}`,
        'Z'
      ].join(' ');
      return { ...n, d };
    });

    return { width, height, padY, usableH, midX, leftRibbons, rightRibbons };
  }, [sankey]);

  const activeCategory =
    analyticsData.categoryBreakdown.find((c) => c.id === selectedDonutCatId) ||
    analyticsData.categoryBreakdown[0] ||
    null;

  const donutRadius = 52;
  const donutCircumference = 2 * Math.PI * donutRadius;
  const donutSlices = useMemo(
    () => computeNormalizedDonutSlices(analyticsData.categoryBreakdown, donutCircumference),
    [analyticsData.categoryBreakdown, donutCircumference]
  );

  const totalFlowVolume = analyticsData.totalIncome + analyticsData.totalExpense;
  const incomeFlowWidthPct =
    totalFlowVolume > 0 && analyticsData.totalIncome > 0
      ? Math.min(92, Math.max(8, Math.round((analyticsData.totalIncome / totalFlowVolume) * 100)))
      : 0;
  const expenseFlowWidthPct =
    totalFlowVolume > 0 && analyticsData.totalExpense > 0
      ? analyticsData.totalIncome > 0
        ? Math.max(8, 100 - incomeFlowWidthPct)
        : 100
      : 0;

  const maxMerchantAmount = Math.max(...(analyticsData.topMerchants || []).map((m) => m.amount), 1);

  const hasSplitLedgerActivity =
    activeCurrencyPendingOwed > 0 || analyticsData.owedCreatedInPeriod > 0 || analyticsData.totalSettledInPeriod > 0;
  const splitRecoveryPct =
    analyticsData.owedCreatedInPeriod > 0
      ? Math.min(100, Math.round((analyticsData.totalSettledInPeriod / analyticsData.owedCreatedInPeriod) * 100))
      : analyticsData.totalSettledInPeriod > 0 && activeCurrencyPendingOwed > 0
      ? Math.min(
          100,
          Math.round(
            (analyticsData.totalSettledInPeriod / (analyticsData.totalSettledInPeriod + activeCurrencyPendingOwed)) * 100
          )
        )
      : activeCurrencyPendingOwed > 0
      ? 0
      : 100;

  const recurring = analyticsData.recurringSummary || { items: [], count: 0, monthlyCommittedTotal: 0 };
  const movers = analyticsData.categoryMovers || { surges: [], drops: [] };
  const hasMovers = movers.surges.length > 0 || movers.drops.length > 0;

  const hasActivity = analyticsData.filteredTx.length > 0;
  const scrollPaddingClass = 'pb-[calc(86px+var(--v-dock-bottom,10px))] lg:pb-6';
  const subtleWellClass = theme.well;

  return (
    <div className={`flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden ${tabTransitionClass}`}>
      {/* Control Strip */}
      <div className="space-y-2 shrink-0">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="lg:flex-1 lg:min-w-0 flex gap-1.5 overflow-x-auto touch-pan-x overscroll-x-contain no-scrollbar px-0.5 py-1.5 md:flex-wrap md:overflow-visible md:px-0 md:py-0.5">
            {RANGE_PRESETS.map((preset) => (
              <SelectionChip
                key={preset.id}
                theme={theme}
                active={analyticsRange === preset.id}
                onClick={() => {
                  if (analyticsRange !== preset.id) playQuickChip();
                  setAnalyticsRange(preset.id);
                  setSelectedBarIdx(null);
                  setSelectedBalanceIdx(null);
                }}
              >
                {preset.label}
              </SelectionChip>
            ))}
          </div>

          <div className="lg:w-[310px] xl:w-[340px] shrink-0">
            <SegmentedControl
              theme={theme}
              ariaLabel="Insights sections"
              options={INSIGHTS_SECTIONS}
              value={activeSection}
              onChange={setActiveSection}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            {availableCurrencies.length > 1 ? (
              <div className="flex items-center gap-1.5 overflow-x-auto touch-pan-x overscroll-x-contain no-scrollbar px-0.5 pt-0.5 pb-1.5">
                {availableCurrencies.map((entry) => (
                  <SelectionChip
                    key={entry.code}
                    theme={theme}
                    active={activeCurrency === entry.code}
                    onClick={() => {
                      playQuickChip();
                      onSelectCurrency?.(entry.code);
                      setSelectedDonutCatId(null);
                      setSelectedBarIdx(null);
                      setSelectedBalanceIdx(null);
                      setFocusedSankeyId(null);
                    }}
                  >
                    <CurrencyBadge
                      code={entry.code}
                      symbol={entry.symbol}
                      variant="symbol"
                      active={activeCurrency === entry.code}
                      size="xs"
                      theme={theme}
                    />
                    <span>{entry.code}</span>
                    <span className="opacity-75 tabular-nums">{formatAmount(entry.balance, { maximumFractionDigits: 0 }, entry.code)}</span>
                  </SelectionChip>
                ))}
              </div>
            ) : (
              <span className={`inline-flex items-center gap-1.5 text-[11px] font-display font-bold px-1 ${theme.textMuted}`}>
                <CurrencyBadge
                  code={activeCurrencyMeta.code}
                  symbol={activeCurrencyMeta.symbol}
                  variant="symbol"
                  size="xs"
                  theme={theme}
                />
                <span>{activeCurrencyMeta.code}</span>
              </span>
            )}

            <div className="flex items-center gap-1.5 flex-wrap ml-auto">
              {onOpenStatement && <StatementDownloadButton theme={theme} onClick={onOpenStatement} />}
              <button
                type="button"
                aria-expanded={showConverter}
                onClick={() => {
                  playQuickChip();
                  setShowConverter((prev) => {
                    const next = !prev;
                    if (next) setShowHomeBreakdown(false);
                    return next;
                  });
                  setConverterPickerSide(null);
                }}
                className={`px-3 py-1 rounded-full text-[11px] font-display font-bold tabular-nums flex items-center gap-1.5 shrink-0 border tactile-press ${
                  showConverter ? theme.pillActive : `${theme.pillIdle} ${theme.badgeBorder}`
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Convert</span>
                {showConverter ? (
                  <ChevronUp className="w-3 h-3 opacity-65 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3 h-3 opacity-65 shrink-0" aria-hidden="true" />
                )}
              </button>

              {(availableCurrencies.length > 1 || hasMultipleCurrencies) && (
                <button
                  type="button"
                  aria-expanded={showHomeBreakdown}
                  onClick={() => {
                    playQuickChip();
                    setShowHomeBreakdown((prev) => {
                      const next = !prev;
                      if (next) {
                        setShowConverter(false);
                        setConverterPickerSide(null);
                      }
                      return next;
                    });
                  }}
                  className={`max-w-full min-w-0 px-3 py-1 rounded-full text-[11px] font-display font-bold tabular-nums flex items-center gap-1.5 shrink-0 border tactile-press ${
                    showHomeBreakdown ? theme.pillActive : `${theme.pillIdle} ${theme.badgeBorder}`
                  }`}
                >
                  <CurrencyBadge
                    code={homeCurrencyMeta.code}
                    symbol={homeCurrencyMeta.symbol}
                    variant="symbol"
                    active={showHomeBreakdown}
                    size="xs"
                    theme={theme}
                  />
                  <span className="truncate">
                    Total ({homeCurrencyMeta.code}): ≈ {formatAmount(homeCurrencyTotals.holdings, { maximumFractionDigits: 0 }, homeCurrencyMeta.code)}
                  </span>
                  {showHomeBreakdown ? (
                    <ChevronUp className="w-3 h-3 opacity-65 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-3 h-3 opacity-65 shrink-0" aria-hidden="true" />
                  )}
                </button>
              )}
            </div>
          </div>

          {showConverter && (
            <div className={`p-3 rounded-2xl space-y-2.5 max-h-[55dvh] overflow-y-auto custom-scroll animate-tab ${theme.cardSubtle}`}>
              <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
                <span className={`font-display font-bold tabular-nums ${theme.textPrimary}`}>
                  1 {converterFromMeta.code} = {formatUnitFx(converterQuickRate, converterTo)}
                  <span className={`ml-2 font-semibold ${theme.textMuted}`}>
                    · 1 {converterToMeta.code} = {formatUnitFx(converterInverseRate, converterFrom)}
                  </span>
                </span>
                {fxRatesUpdatedAt && !Number.isNaN(Date.parse(fxRatesUpdatedAt)) && (
                  <span className={`text-[10px] font-medium ${theme.textMuted}`}>
                    Rates · {new Date(fxRatesUpdatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                  </span>
                )}
              </div>

              <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2">
                {[
                  { side: 'from', meta: converterFromMeta, value: converterFromDisplay, label: 'Convert from amount' },
                  { side: 'to', meta: converterToMeta, value: converterToDisplay, label: 'Convert to amount' }
                ].map((item, idx) => {
                  const isPickingThis = converterPickerSide === item.side;
                  return (
                    <React.Fragment key={item.side}>
                      {idx === 1 && (
                        <button
                          type="button"
                          onClick={handleSwapConverter}
                          aria-label="Swap currencies"
                          title="Swap currencies"
                          className={`self-center w-8 h-8 rounded-full flex items-center justify-center text-xs font-display font-bold shrink-0 border tactile-press ${theme.pillIdle} ${theme.badgeBorder}`}
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        </button>
                      )}
                      <div className={`flex-1 min-w-0 p-1.5 pl-2 pr-3 rounded-2xl flex items-center gap-2 ${theme.input}`}>
                        <button
                          type="button"
                          aria-expanded={isPickingThis}
                          onClick={() => {
                            playQuickChip();
                            setConverterPickerSide((prev) => (prev === item.side ? null : item.side));
                          }}
                          className={`px-2.5 py-1 rounded-xl text-xs font-display font-bold flex items-center gap-1.5 shrink-0 tactile-press ${
                            isPickingThis ? theme.pillActive : theme.pillIdle
                          }`}
                        >
                          <CurrencyBadge
                            code={item.meta.code}
                            symbol={item.meta.symbol}
                            variant="symbol"
                            active={isPickingThis}
                            size="xs"
                            theme={theme}
                          />
                          <span>{item.meta.code}</span>
                          {isPickingThis ? (
                            <ChevronUp className="w-3 h-3 opacity-70 shrink-0" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-3 h-3 opacity-70 shrink-0" aria-hidden="true" />
                          )}
                        </button>

                        <div className="flex-1 min-w-0 flex items-center justify-end gap-1">
                          <span className={`text-xs font-display font-bold shrink-0 ${theme.textMuted}`}>
                            {item.meta.symbol}
                          </span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={item.label}
                            placeholder="0"
                            value={item.value}
                            onChange={(e) => {
                              setConverterEditSide(item.side);
                              setConverterRawAmount(sanitizeConverterInput(e.target.value));
                            }}
                            className={`min-w-0 w-full text-right bg-transparent text-[16px] md:text-sm leading-snug font-display font-bold tabular-nums focus:outline-none ${theme.textPrimary}`}
                          />
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 overflow-x-auto touch-pan-x no-scrollbar px-0.5 py-1">
                  {[1, 10, 100, 1000, 5000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        playQuickChip();
                        setConverterEditSide('from');
                        setConverterRawAmount(String(preset));
                      }}
                      className={`px-2.5 py-1 rounded-full text-[10.5px] font-display font-bold tabular-nums shrink-0 tactile-press ${
                        converterEditSide === 'from' && Number(converterRawAmount) === preset
                          ? theme.pillActive
                          : theme.pillIdle
                      }`}
                    >
                      {preset.toLocaleString('en-US')}
                    </button>
                  ))}
                </div>
                <span className={`text-[10.5px] font-semibold truncate ${theme.textMuted}`}>
                  {converterFromMeta.name} → {converterToMeta.name}
                </span>
              </div>

              {converterPickerSide && (
                <CurrencySearchPanel
                  theme={theme}
                  activeCode={converterPickerSide === 'from' ? converterFrom : converterTo}
                  onSelect={handleSelectConverterCurrency}
                  maxHeightClass="max-h-48"
                  trailingAction={
                    <button
                      type="button"
                      onClick={() => {
                        playQuickChip();
                        setConverterPickerSide(null);
                      }}
                      className={`px-3 py-1.5 rounded-full text-xs font-display font-bold shrink-0 tactile-press ${theme.pillActive}`}
                    >
                      Done
                    </button>
                  }
                />
              )}
            </div>
          )}

          {showHomeBreakdown && (availableCurrencies.length > 1 || hasMultipleCurrencies) && (
            <div className={`p-3 rounded-2xl space-y-2 max-h-[45dvh] overflow-y-auto custom-scroll animate-tab ${theme.cardSubtle}`}>
              <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
                <span className={`font-display font-bold ${theme.textPrimary}`}>
                  Combined Portfolio in {homeCurrencyMeta.name} ({homeCurrencyMeta.code})
                  {fxRatesUpdatedAt && !Number.isNaN(Date.parse(fxRatesUpdatedAt)) && (
                    <span className={`ml-1.5 text-[10px] font-medium ${theme.textMuted}`}>
                      · Rates {new Date(fxRatesUpdatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                    </span>
                  )}
                </span>
                <div className="flex items-center gap-3 tabular-nums font-display font-bold">
                  <span className={theme.expenseText}>
                    Period Spend: ≈ {formatAmount(homeCurrencyTotals.periodSpend, { maximumFractionDigits: 0 }, homeCurrencyMeta.code)}
                  </span>
                  <span className={theme.incomeText}>
                    Holdings: ≈ {formatAmount(homeCurrencyTotals.holdings, { maximumFractionDigits: 0 }, homeCurrencyMeta.code)}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {homeCurrencyTotals.perCurrency.map((entry) => (
                  <span
                    key={entry.code}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-display font-bold tabular-nums ${theme.well} ${theme.textSecondary}`}
                  >
                    <CurrencyBadge code={entry.code} variant="code" size="xs" theme={theme} />
                    <span>
                      {formatAmount(entry.balance, { maximumFractionDigits: 0 }, entry.code)}
                      {entry.code !== homeCurrencyMeta.code
                        ? ` ≈ ${formatAmount(entry.convertedBalance, { maximumFractionDigits: 0 }, homeCurrencyMeta.code)}`
                        : ''}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {analyticsRange === 'custom' && (
          <div className={`p-3 rounded-3xl grid grid-cols-1 sm:grid-cols-2 lg:max-w-md gap-2.5 animate-tab ${theme.card}`}>
            {[
              { label: 'From Date', value: customStartDate, onChange: setCustomStartDate },
              { label: 'To Date', value: customEndDate, onChange: setCustomEndDate }
            ].map((field) => (
              <div key={field.label} className="space-y-1 min-w-0">
                <label className={`block truncate text-[10.5px] font-display font-bold uppercase px-1 ${theme.textMuted}`}>
                  {field.label}
                </label>
                <input
                  type="date"
                  value={field.value}
                  onChange={(e) => field.onChange(e.target.value)}
                  className={`w-full min-w-0 h-11 rounded-2xl px-3.5 py-2 text-[16px] leading-snug font-sans font-bold focus:outline-none ${theme.input}`}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* SECTION 1: OVERVIEW */}
      {activeSection === 'overview' && (
        <div key="insights-overview" className={`flex-1 min-h-0 custom-scroll pt-0.5 space-y-3 animate-tab ${scrollPaddingClass}`}>
          {!hasActivity ? (
            <EmptyState
              theme={theme}
              icon="chart-column"
              title={`No activity in ${analyticsData.windowLabel}`}
              subtitle="Log an expense or income from the Keypad, or switch to a wider timeframe."
            />
          ) : (
            <div className="space-y-3 md:space-y-0 md:grid md:grid-cols-2 md:gap-4 md:items-stretch xl:grid-cols-12">
              {/* Executive Flow Summary Card */}
              <div className={`p-4 rounded-3xl space-y-3 md:flex md:flex-col md:justify-between xl:col-span-5 ${theme.heroCard}`}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-display font-bold uppercase tracking-wider ${subtleWellClass} ${theme.textSecondary}`}>
                    {analyticsData.windowLabel}
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {analyticsData.currentMonthSafeDaily !== null && (
                      <span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-display font-bold tabular-nums border ${theme.badgeBorder} ${theme.accentBadge}`}>
                        Safe {formatAmount(analyticsData.currentMonthSafeDaily)}/d
                      </span>
                    )}
                    {analyticsData.expenseDeltaPct !== null && (
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-display font-bold inline-flex items-center gap-1 border ${theme.badgeBorder} ${
                          analyticsData.expenseDeltaPct <= 0 ? theme.incomeBadge : theme.expenseBadge
                        }`}
                      >
                        {analyticsData.expenseDeltaPct === 0 ? (
                          '• 0% vs prev'
                        ) : (
                          <>
                            {analyticsData.expenseDeltaPct > 0 ? (
                              <TrendingUp className="w-3 h-3 shrink-0" aria-hidden="true" />
                            ) : (
                              <TrendingDown className="w-3 h-3 shrink-0" aria-hidden="true" />
                            )}
                            <span>
                              {analyticsData.expenseDeltaPct > 0 ? `+${analyticsData.expenseDeltaPct}` : analyticsData.expenseDeltaPct}% vs prev
                            </span>
                          </>
                        )}
                      </span>
                    )}
                  </div>
                </div>

                {/* Primary Total Spent + Daily Avg */}
                <div className="flex items-end justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className={`text-[10.5px] font-display font-bold uppercase tracking-wider ${theme.textMuted}`}>
                        Total Spent
                      </p>
                      {analyticsData.owedCreatedInPeriod > 0 && (
                        <span className={`text-[10px] font-semibold ${theme.textMuted}`}>
                          · my share
                        </span>
                      )}
                      {activeCurrencyPendingOwed > 0 && (
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-full font-display font-bold inline-flex items-center gap-1 tabular-nums border ${theme.transferBadge} ${theme.badgeBorder}`}
                        >
                          <Handshake className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>{formatAmount(activeCurrencyPendingOwed)} owed</span>
                        </span>
                      )}
                    </div>
                    <p className={`text-[30px] leading-tight font-display font-bold tabular-nums truncate ${theme.textPrimary}`}>
                      {formatAmount(analyticsData.totalExpense)}
                    </p>
                  </div>
                  <div className={`px-3 py-1.5 rounded-2xl text-right shrink-0 ${subtleWellClass}`}>
                    <p className={`text-[10px] font-display font-bold uppercase ${theme.textMuted}`}>Daily Avg</p>
                    <p className={`text-xs font-display font-bold tabular-nums ${theme.textAccent}`}>
                      {formatAmount(analyticsData.dailyAvgExpense)}/d
                    </p>
                  </div>
                </div>

                {/* Income & Net Flow */}
                <div className="grid grid-cols-2 gap-2">
                  <div className={`p-2.5 rounded-2xl min-w-0 ${subtleWellClass}`}>
                    <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-0.5">
                      <span className={`text-[10.5px] font-display font-bold uppercase ${theme.textMuted}`}>Income</span>
                      {analyticsData.savingsRate !== null && (
                        <span
                          className={`text-[10px] font-display font-bold ${
                            analyticsData.savingsRate >= 0 ? theme.incomeText : theme.expenseText
                          }`}
                        >
                          {analyticsData.savingsRate >= 0 ? `${analyticsData.savingsRate}% saved` : 'Over'}
                        </span>
                      )}
                    </div>
                    <p className={`text-sm font-display font-bold tabular-nums mt-0.5 truncate ${theme.incomeText}`}>
                      +{formatAmount(analyticsData.totalIncome, { signed: false })}
                    </p>
                  </div>

                  <div className={`p-2.5 rounded-2xl min-w-0 ${subtleWellClass}`}>
                    <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-0.5">
                      <span className={`text-[10.5px] font-display font-bold uppercase ${theme.textMuted}`}>Net Flow</span>
                      {analyticsRange === 'month' && (
                        <span className={`text-[10px] font-semibold ${theme.textMuted}`}>
                          Est {formatCompactNumber(analyticsData.projectedMonthSpend)}
                        </span>
                      )}
                    </div>
                    <p
                      className={`text-sm font-display font-bold tabular-nums mt-0.5 truncate ${
                        analyticsData.netFlow >= 0 ? theme.incomeText : theme.expenseText
                      }`}
                    >
                      {analyticsData.netFlow >= 0 ? '+' : '-'}
                      {formatAmount(Math.abs(analyticsData.netFlow), { signed: false })}
                    </p>
                  </div>
                </div>

                {/* Ratio Split Track */}
                <div className={`w-full h-3 rounded-full overflow-hidden flex p-0.5 gap-0.5 ${theme.trackBg}`}>
                  {incomeFlowWidthPct > 0 && (
                    <div
                      className={`h-full transition-all duration-500 ${theme.incomeBar} ${
                        expenseFlowWidthPct > 0 ? 'rounded-l-full' : 'rounded-full'
                      }`}
                      style={{ width: `${incomeFlowWidthPct}%` }}
                    />
                  )}
                  {expenseFlowWidthPct > 0 && (
                    <div
                      className={`h-full transition-all duration-500 ${theme.expenseBar} ${
                        incomeFlowWidthPct > 0 ? 'rounded-r-full' : 'rounded-full'
                      }`}
                      style={{ width: `${expenseFlowWidthPct}%` }}
                    />
                  )}
                </div>
              </div>

              {/* Liquid Balance Trajectory Card */}
              <div className={`p-4 rounded-3xl space-y-2.5 md:flex md:flex-col md:justify-between xl:col-span-7 ${theme.card}`}>
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Balance Trajectory</h4>
                      {trajectory.changePct !== null && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-display font-bold inline-flex items-center gap-1 tabular-nums border ${theme.badgeBorder} ${
                            trajectory.change >= 0 ? theme.incomeBadge : theme.expenseBadge
                          }`}
                        >
                          {trajectory.change >= 0 ? (
                            <TrendingUp className="w-3 h-3 shrink-0" aria-hidden="true" />
                          ) : (
                            <TrendingDown className="w-3 h-3 shrink-0" aria-hidden="true" />
                          )}
                          <span>
                            {trajectory.change >= 0 ? '+' : ''}
                            {trajectory.changePct}%
                          </span>
                        </span>
                      )}
                    </div>
                    <p className={`text-[11px] font-semibold mt-0.5 tabular-nums ${theme.textSecondary}`}>
                      {selectedBalancePt ? (
                        <>
                          {selectedBalancePt.fullLabel}:{' '}
                          <strong className={`font-display ${theme.textAccent}`}>
                            {formatAmount(selectedBalancePt.balance)}
                          </strong>
                          {selectedBalancePt.deltaFromStart !== 0 && (
                            <span className={selectedBalancePt.deltaFromStart > 0 ? theme.incomeText : theme.expenseText}>
                              {' '}
                              ({selectedBalancePt.deltaFromStart > 0 ? '+' : '-'}
                              {formatAmount(Math.abs(selectedBalancePt.deltaFromStart), { signed: false })})
                            </span>
                          )}
                        </>
                      ) : (
                        <>Now: {formatAmount(trajectory.endBalance)}</>
                      )}
                    </p>
                  </div>
                  <div className={`px-2.5 py-1 rounded-2xl text-right shrink-0 ${subtleWellClass}`}>
                    <p className={`text-[9.5px] font-display font-bold uppercase ${theme.textMuted}`}>Change</p>
                    <p
                      className={`text-xs font-display font-bold tabular-nums ${
                        trajectory.change >= 0 ? theme.incomeText : theme.expenseText
                      }`}
                    >
                      {trajectory.change >= 0 ? '+' : '-'}
                      {formatAmount(Math.abs(trajectory.change), { signed: false })}
                    </p>
                  </div>
                </div>

                {balanceGeometry ? (
                  <>
                    <svg
                      viewBox={`0 0 ${balanceGeometry.width} ${balanceGeometry.height}`}
                      className="w-full h-28 overflow-visible"
                      role="img"
                      aria-label="Liquid balance trajectory chart"
                    >
                      <defs>
                        <linearGradient id="veloBalanceGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop
                            offset="0%"
                            stopColor={trajectory.change >= 0 ? theme.incomeHex : theme.expenseHex}
                            stopOpacity="0.34"
                          />
                          <stop
                            offset="100%"
                            stopColor={trajectory.change >= 0 ? theme.incomeHex : theme.expenseHex}
                            stopOpacity="0.01"
                          />
                        </linearGradient>
                      </defs>

                      <line
                        x1={balanceGeometry.padX}
                        y1={balanceGeometry.startRefY}
                        x2={balanceGeometry.width - balanceGeometry.padX}
                        y2={balanceGeometry.startRefY}
                        stroke={theme.mutedStrokeHex}
                        strokeWidth="1.2"
                        strokeDasharray="3 3"
                        opacity="0.65"
                      />

                      <path fill="url(#veloBalanceGrad)" d={balanceGeometry.areaPath} />
                      <path
                        fill="none"
                        stroke={trajectory.change >= 0 ? theme.incomeHex : theme.expenseHex}
                        strokeWidth="2.6"
                        strokeLinecap="round"
                        d={balanceGeometry.linePath}
                      />

                      {balanceGeometry.coords[activeBalanceIdx] && (
                        <line
                          x1={balanceGeometry.coords[activeBalanceIdx].x}
                          y1={balanceGeometry.padTop}
                          x2={balanceGeometry.coords[activeBalanceIdx].x}
                          y2={balanceGeometry.height - balanceGeometry.padBottom}
                          stroke={theme.accentHex}
                          strokeWidth="1.2"
                          strokeDasharray="2.5 2.5"
                        />
                      )}

                      {balanceGeometry.coords.map((coord, idx) => {
                        const isActive = idx === activeBalanceIdx;
                        return (
                          <g
                            key={idx}
                            className="cursor-pointer"
                            onClick={() => {
                              playQuickChip();
                              setSelectedBalanceIdx(idx);
                            }}
                          >
                            <circle cx={coord.x} cy={coord.y} r="10" fill="transparent" />
                            <circle
                              cx={coord.x}
                              cy={coord.y}
                              r={isActive ? 4.4 : 2.1}
                              fill={
                                isActive
                                  ? theme.accentHex
                                  : trajectory.change >= 0
                                  ? theme.incomeHex
                                  : theme.expenseHex
                              }
                              stroke={theme.outlineHex}
                              strokeWidth={isActive ? 1.6 : 0.8}
                            />
                          </g>
                        );
                      })}
                    </svg>
                    <div className={`flex items-center justify-between text-[10px] font-semibold tabular-nums ${theme.textMuted}`}>
                      <span>Start {formatAmount(trajectory.startBalance)}</span>
                      <span>Tap points to scrub</span>
                      <span>End {formatAmount(trajectory.endBalance)}</span>
                    </div>
                  </>
                ) : (
                  <p className={`text-xs font-medium py-6 text-center ${theme.textMuted}`}>
                    Current balance: {formatAmount(trajectory.endBalance)}
                  </p>
                )}
              </div>

              {/* Income vs Spend Comparison Bars */}
              <div className={`p-4 rounded-3xl space-y-2.5 xl:col-span-6 ${theme.card}`}>
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>
                      {trendMode === 'dual' ? 'Income vs Spend' : 'Spend Trend'}
                    </h4>
                    {selectedDualBar && (
                      <div className="mt-1 flex max-w-full items-center gap-1.5 flex-wrap">
                        <span className={`max-w-full truncate px-2.5 py-0.5 rounded-full text-[11px] font-display font-bold tabular-nums ${subtleWellClass} ${theme.textAccent}`}>
                          {selectedDualBar.fullDateLabel} ·{' '}
                          {trendMode === 'dual'
                            ? `In +${formatAmount(selectedDualBar.income, { signed: false })} · Out -${formatAmount(selectedDualBar.spend, { signed: false })}`
                            : formatAmount(selectedDualBar.spend)}
                        </span>
                      </div>
                    )}
                  </div>
                  <SegmentedControl
                    theme={theme}
                    variant="compact"
                    soundMode="chip"
                    ariaLabel="Trend chart mode"
                    options={TREND_MODE_OPTIONS}
                    value={trendMode}
                    onChange={setTrendMode}
                  />
                </div>

                <div
                  className="grid gap-1.5 items-end h-32 pt-2"
                  style={{ gridTemplateColumns: `repeat(${Math.max(1, dualBars.length)}, minmax(0, 1fr))` }}
                >
                  {dualBars.map((bar, index) => {
                    const isSelected = activeBarIdx === index;
                    const spendPct =
                      bar.spend > 0 ? Math.max(12, Math.round((bar.spend / maxTrendBarScale) * 100)) : 0;
                    const incomePct =
                      bar.income > 0 ? Math.max(12, Math.round((bar.income / maxTrendBarScale) * 100)) : 0;
                    const labelParts = analyticsData.effectiveDays > 7 ? String(bar.label || '').split(' ') : null;

                    return (
                      <button
                        key={index}
                        type="button"
                        aria-pressed={isSelected}
                        aria-label={`${bar.fullDateLabel}: Spend ${formatAmount(bar.spend)}, Income ${formatAmount(bar.income)}`}
                        onClick={() => {
                          playQuickChip();
                          setSelectedBarIdx(index);
                        }}
                        className="group flex flex-col items-center justify-end h-full gap-1.5 min-w-0 cursor-pointer"
                      >
                        <span
                          className={`h-3.5 flex items-center justify-center text-[10px] font-display font-bold tabular-nums leading-none ${
                            isSelected ? theme.textAccent : theme.textMuted
                          }`}
                        >
                          {trendMode === 'dual'
                            ? bar.income > 0 || bar.spend > 0
                              ? `${bar.net >= 0 ? '+' : '-'}${formatCompactNumber(Math.abs(bar.net))}`
                              : ''
                            : bar.spend > 0
                            ? formatCompactNumber(bar.spend)
                            : ''}
                        </span>

                        <div
                          className={`w-full flex-1 flex items-end justify-center gap-0.5 pb-1 border-b border-dashed ${theme.divider}`}
                        >
                          {trendMode === 'dual' ? (
                            bar.income > 0 || bar.spend > 0 ? (
                              <>
                                <div
                                  style={{ height: `${Math.max(incomePct, bar.income > 0 ? 12 : 4)}%` }}
                                  className={`w-[42%] max-w-[14px] rounded-t-lg rounded-b-sm transition-all duration-300 ${
                                    bar.income > 0
                                      ? `${theme.incomeBar} border ${theme.badgeBorder} ${isSelected ? 'opacity-100 -translate-y-0.5' : 'opacity-85 group-hover:opacity-100'}`
                                      : `${theme.barEmptyIdle} opacity-35`
                                  }`}
                                />
                                <div
                                  style={{ height: `${Math.max(spendPct, bar.spend > 0 ? 12 : 4)}%` }}
                                  className={`w-[42%] max-w-[14px] rounded-t-lg rounded-b-sm transition-all duration-300 ${
                                    bar.spend > 0
                                      ? `${isSelected ? `${theme.barSelected} -translate-y-0.5` : `${theme.expenseBar} border ${theme.badgeBorder} opacity-90 group-hover:opacity-100`}`
                                      : `${theme.barEmptyIdle} opacity-35`
                                  }`}
                                />
                              </>
                            ) : (
                              <div
                                className={`w-full max-w-[20px] h-1.5 rounded-full ${
                                  isSelected ? theme.barEmptySelected : bar.isToday ? `${theme.infoBar} opacity-80` : theme.barEmptyIdle
                                }`}
                              />
                            )
                          ) : bar.spend > 0 ? (
                            <div
                              style={{ height: `${spendPct}%` }}
                              className={`w-full max-w-[28px] rounded-t-xl rounded-b-lg transition-all duration-300 spring-ease ${
                                isSelected
                                  ? `${theme.barSelected} -translate-y-0.5`
                                  : bar.isToday
                                  ? `${theme.infoBar} border ${theme.badgeBorder}`
                                  : `${theme.expenseBar} border ${theme.badgeBorder} opacity-90 group-hover:opacity-100`
                              }`}
                            />
                          ) : (
                            <div
                              className={`w-full max-w-[20px] h-1.5 rounded-full ${
                                isSelected ? theme.barEmptySelected : bar.isToday ? `${theme.infoBar} opacity-80` : theme.barEmptyIdle
                              }`}
                            />
                          )}
                        </div>

                        <div
                          className={`flex flex-col items-center justify-start leading-none pt-0.5 ${
                            analyticsData.effectiveDays > 7 ? 'h-[30px]' : 'h-[22px]'
                          }`}
                        >
                          {labelParts && labelParts.length === 2 ? (
                            <>
                              <span
                                className={`text-[10.5px] font-display font-bold tabular-nums ${
                                  isSelected || bar.isToday ? theme.textAccent : theme.textSecondary
                                }`}
                              >
                                {labelParts[0]}
                              </span>
                              <span className={`text-[8.5px] font-semibold uppercase ${theme.textMuted}`}>
                                {labelParts[1]}
                              </span>
                            </>
                          ) : (
                            <span
                              className={`text-[10.5px] font-display font-bold ${
                                isSelected || bar.isToday ? theme.textAccent : theme.textMuted
                              }`}
                            >
                              {bar.label}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Top Categories & Period Shifts */}
              {(analyticsData.categoryBreakdown.length > 0 || hasMovers) && (
                <div className={`p-4 rounded-3xl space-y-3 xl:col-span-6 ${theme.card}`}>
                  <div className="flex items-center justify-between gap-2">
                    <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Top Categories</h4>
                    <button
                      type="button"
                      onClick={() => {
                        playQuickChip();
                        setActiveSection('spending');
                      }}
                      className={`inline-flex items-center gap-1 text-[11px] font-display font-bold tactile-press ${theme.textAccent}`}
                    >
                      <span>All spending</span>
                      <ArrowRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                    </button>
                  </div>

                  {hasMovers && (
                    <div className="flex flex-wrap gap-1.5">
                      {movers.surges.map((cat) => (
                        <button
                          key={`surge-${cat.id}`}
                          type="button"
                          onClick={() => {
                            playQuickChip();
                            setSelectedDonutCatId(cat.id);
                            setActiveSection('spending');
                          }}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-display font-bold flex items-center gap-1.5 tactile-press ${theme.expenseSoft} border ${theme.badgeBorder}`}
                        >
                          <AppIcon icon={cat.icon} className="w-3.5 h-3.5" />
                          <span className="max-w-[110px] truncate">{cat.name}</span>
                          <span className="inline-flex items-center gap-0.5 tabular-nums">
                            <TrendingUp className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>
                              +{formatAmount(cat.deltaAmount, { signed: false })}
                              {cat.deltaPct !== null ? ` (${cat.deltaPct}%)` : ''}
                            </span>
                          </span>
                        </button>
                      ))}
                      {movers.drops.map((cat) => (
                        <button
                          key={`drop-${cat.id}`}
                          type="button"
                          onClick={() => {
                            playQuickChip();
                            setSelectedDonutCatId(cat.id);
                            setActiveSection('spending');
                          }}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-display font-bold flex items-center gap-1.5 tactile-press ${theme.incomeSoft} border ${theme.incomeSoftBorder}`}
                        >
                          <AppIcon icon={cat.icon} className="w-3.5 h-3.5" />
                          <span className="max-w-[110px] truncate">{cat.name}</span>
                          <span className="inline-flex items-center gap-0.5 tabular-nums">
                            <TrendingDown className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>
                              -{formatAmount(Math.abs(cat.deltaAmount), { signed: false })}
                              {cat.deltaPct !== null ? ` (${Math.abs(cat.deltaPct)}%)` : ''}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {analyticsData.categoryBreakdown.length > 0 && (
                    <div className="space-y-2.5">
                      {analyticsData.categoryBreakdown.slice(0, 5).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            playQuickChip();
                            setSelectedDonutCatId(item.id);
                            setActiveSection('spending');
                          }}
                          className="w-full text-left space-y-1 cursor-pointer tactile-press"
                        >
                          <div className="flex items-center justify-between text-xs gap-2 tabular-nums">
                            <span className={`min-w-0 flex-1 font-display font-bold truncate flex items-center gap-1.5 ${theme.textPrimary}`}>
                              <AppIcon icon={item.icon} className="w-3.5 h-3.5" />
                              <span className="truncate">{item.name}</span>
                            </span>
                            <span className="shrink-0 flex items-center gap-1.5">
                              <span className={`font-display font-bold ${theme.textPrimary}`}>{formatAmount(item.amount)}</span>
                              <span className={`text-[10.5px] font-semibold ${theme.textMuted}`}>({item.pct}%)</span>
                            </span>
                          </div>
                          <div className={`w-full h-2 rounded-full overflow-hidden ${theme.trackBg}`}>
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${Math.max(4, item.pct)}%`, backgroundColor: item.color }}
                            />
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: SPENDING (CATEGORIES, BUDGETS, MERCHANTS & LARGEST) */}
      {activeSection === 'spending' && (
        <div key="insights-spending" className={`flex-1 min-h-0 custom-scroll pt-0.5 space-y-3 animate-tab ${scrollPaddingClass}`}>
          {analyticsData.categoryBreakdown.length === 0 && analyticsData.budgetedCategories.length === 0 ? (
            <EmptyState
              theme={theme}
              icon="donut"
              title="No expenses in this period"
              subtitle={`No expenses were logged during ${analyticsData.windowLabel}.`}
            />
          ) : (
            <div className="space-y-3 md:space-y-0 md:grid md:grid-cols-2 md:gap-4 md:items-start xl:grid-cols-12">
              {analyticsData.categoryBreakdown.length > 0 && (
                <div className={`p-4 rounded-3xl space-y-3.5 xl:col-span-6 ${theme.card}`}>
                  <div className="flex items-center justify-between">
                    <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Where It Went</h4>
                    <span className={`text-[11px] font-semibold ${theme.textMuted}`}>Tap bar or ring to inspect</span>
                  </div>

                  {/* Multi-Color Segmented Allocation Bar */}
                  <div className={`w-full h-3.5 rounded-full overflow-hidden flex p-0.5 gap-0.5 ${theme.trackBg}`}>
                    {analyticsData.categoryBreakdown.map((item) => {
                      const isFocused = activeCategory?.id === item.id;
                      return (
                        <button
                          key={`seg-${item.id}`}
                          type="button"
                          aria-label={`Inspect ${item.name} (${item.pct}%)`}
                          onClick={() => {
                            playQuickChip();
                            setSelectedDonutCatId(item.id);
                          }}
                          style={{
                            flexGrow: Math.max(0.02, item.exactShare || item.amount || 1),
                            flexBasis: 0,
                            minWidth: '8px',
                            backgroundColor: item.color,
                            opacity: isFocused || !activeCategory ? 1 : 0.48
                          }}
                          className="h-full rounded-full transition-opacity cursor-pointer"
                        />
                      );
                    })}
                  </div>

                  {/* Interactive Donut + Active Category Detail */}
                  <div className="flex items-center gap-4 py-1">
                    <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
                      <svg className="w-32 h-32 -rotate-90" viewBox="0 0 128 128" aria-label="Spending by category chart">
                        <circle cx="64" cy="64" r={donutRadius} fill="none" stroke={theme.wellHex} strokeWidth="17" />
                        {donutSlices.map((item) => {
                          const isFocused = activeCategory?.id === item.id;
                          return (
                            <circle
                              key={item.id}
                              cx="64"
                              cy="64"
                              r={donutRadius}
                              fill="none"
                              stroke={item.color}
                              strokeWidth={isFocused ? '20' : '13.5'}
                              strokeOpacity={isFocused || !activeCategory ? 1 : 0.45}
                              strokeDasharray={`${item.strokeLength} ${donutCircumference}`}
                              strokeDashoffset={item.dashOffset}
                              strokeLinecap={donutSlices.length > 1 ? 'butt' : 'round'}
                              className="transition-all duration-300 cursor-pointer"
                              onClick={() => {
                                playQuickChip();
                                setSelectedDonutCatId(item.id);
                              }}
                            />
                          );
                        })}
                      </svg>
                      {activeCategory && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
                          <AppIcon icon={activeCategory.icon} className={`w-5 h-5 ${theme.textPrimary}`} />
                          <span className={`text-xs font-display font-bold tabular-nums mt-0.5 ${theme.textPrimary}`}>
                            {activeCategory.pct}%
                          </span>
                        </div>
                      )}
                    </div>

                    {activeCategory && (
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`w-3 h-3 rounded-full border shrink-0 ${theme.badgeBorder}`}
                            style={{ backgroundColor: activeCategory.color }}
                          />
                          <p className={`text-xs font-display font-bold truncate ${theme.textPrimary}`}>{activeCategory.name}</p>
                        </div>
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <p className={`text-xl font-display font-bold tabular-nums leading-tight ${theme.textAccent}`}>
                            {formatAmount(activeCategory.amount)}
                          </p>
                          {activeCategory.deltaPct !== null && (
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded-full font-display font-bold inline-flex items-center gap-0.5 tabular-nums ${
                                activeCategory.deltaPct <= 0 ? theme.incomeSoft : theme.expenseSoft
                              }`}
                            >
                              {activeCategory.deltaPct === 0 ? (
                                '• 0%'
                              ) : (
                                <>
                                  {activeCategory.deltaPct > 0 ? (
                                    <TrendingUp className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                  ) : (
                                    <TrendingDown className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                  )}
                                  <span>{activeCategory.deltaPct > 0 ? `+${activeCategory.deltaPct}` : activeCategory.deltaPct}%</span>
                                </>
                              )}
                            </span>
                          )}
                        </div>
                        <div className={`text-[11px] font-semibold space-y-0.5 ${theme.textSecondary}`}>
                          <p>
                            {activeCategory.count} {activeCategory.count === 1 ? 'entry' : 'entries'} · Avg{' '}
                            {formatAmount(activeCategory.avgTicket)}
                          </p>
                          {activeCategory.prevAmount > 0 && (
                            <p className={theme.textMuted}>Prev period: {formatAmount(activeCategory.prevAmount)}</p>
                          )}
                          {activeCategory.budget > 0 && activeCurrency === homeCurrencyMeta.code && (
                            <span
                              className={`inline-block mt-0.5 px-2 py-0.5 rounded-full text-[10.5px] font-display font-bold ${
                                activeCategory.budgetPct > 100 ? theme.expenseSoft : theme.transferSoft
                              }`}
                            >
                              Limit: {formatAmount(activeCategory.budget)} ({activeCategory.budgetPct}%)
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Top Items in Selected Category */}
                  {activeCategory?.topItems?.length > 0 && (
                    <div className={`p-2.5 rounded-2xl space-y-1.5 ${subtleWellClass}`}>
                      <p className={`text-[10px] font-display font-bold uppercase tracking-wider px-0.5 ${theme.textMuted}`}>
                        Top in {activeCategory.name}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {activeCategory.topItems.map((tx) => {
                          const { cleanNote } = resolveTxCategory(tx);
                          return (
                            <button
                              key={tx.id}
                              type="button"
                              onClick={() => onOpenEditTransaction(tx)}
                              className={`px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-[11px] text-left tactile-press ${theme.listRow}`}
                            >
                              <span className={`font-semibold truncate ${theme.textPrimary}`}>
                                {cleanNote || activeCategory.name}
                              </span>
                              <span className={`font-display font-bold tabular-nums shrink-0 ${theme.textSecondary}`}>
                                {formatAmount(getPersonalExpenseAmount(tx))}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Share-Indexed Category List */}
                  <div className="space-y-2 pt-1">
                    {analyticsData.categoryBreakdown.map((item) => {
                      const isFocused = activeCategory?.id === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={isFocused}
                          onClick={() => {
                            playQuickChip();
                            setSelectedDonutCatId(item.id);
                          }}
                          className={`w-full p-2.5 rounded-2xl space-y-1.5 text-left text-xs transition-all tactile-press ${
                            isFocused ? `${theme.cardElevated} ${theme.cardSelectedBorder}` : theme.listRow
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={`w-7 h-7 rounded-2xl flex items-center justify-center shrink-0 ${theme.iconBadge}`}
                                style={{ backgroundColor: item.color, color: getContrastInkColor(item.color, isDark) }}
                              >
                                <AppIcon icon={item.icon} className="w-3.5 h-3.5" />
                              </span>
                              <span className={`font-display font-bold truncate ${theme.textPrimary}`}>{item.name}</span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                              {item.deltaPct !== null && (
                                <span
                                  className={`text-[10px] font-display font-bold ${
                                    item.deltaPct <= 0 ? theme.incomeText : theme.expenseText
                                  }`}
                                >
                                  {item.deltaPct > 0 ? `+${item.deltaPct}%` : `${item.deltaPct}%`}
                                </span>
                              )}
                              <span className={`font-display font-bold ${theme.textPrimary}`}>{formatAmount(item.amount)}</span>
                              <span
                                className={`text-[10.5px] px-2 py-0.5 rounded-full border font-display font-bold ${theme.badgeBorder}`}
                                style={{ backgroundColor: item.color, color: getContrastInkColor(item.color, isDark) }}
                              >
                                {item.pct}%
                              </span>
                            </div>
                          </div>
                          <div className={`w-full h-1.5 rounded-full overflow-hidden ${theme.trackBg}`}>
                            <div
                              className="h-full rounded-full transition-all duration-500 spring-ease"
                              style={{ width: `${Math.max(4, item.pct)}%`, backgroundColor: item.color }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Right Column: Monthly Budgets + Top Merchants + Largest Expenses */}
              <div className="space-y-3 md:space-y-4 xl:col-span-6">
                {analyticsData.budgetedCategories.length > 0 && activeCurrency === homeCurrencyMeta.code && (
                  <div className={`p-4 rounded-3xl space-y-3 ${theme.card}`}>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Monthly Budgets</h4>
                        <p className={`text-[10.5px] font-semibold ${theme.textMuted}`}>
                          Tick = Today ({analyticsData.monthElapsedPct}% elapsed · {analyticsData.remainingDaysInMonth}d left)
                        </p>
                      </div>
                      <span className={`text-[11px] font-display font-bold tabular-nums shrink-0 ${theme.textAccent}`}>
                        {formatAmount(analyticsData.totalBudgetSpent)} / {formatAmount(analyticsData.totalBudgetLimit)}
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {analyticsData.budgetedCategories.map((item) => {
                        const paceLabel =
                          item.paceStatus === 'over'
                            ? `Over ${formatAmount(item.overBy)}`
                            : item.paceStatus === 'fast'
                            ? `Fast · ${formatAmount(item.safeDailyLimit)}/d`
                            : item.paceStatus === 'watch'
                            ? `Watch · ${formatAmount(item.safeDailyLimit)}/d`
                            : `${formatAmount(item.safeDailyLimit)}/d left`;
                        const paceBadgeClass =
                          item.paceStatus === 'over'
                            ? theme.expenseSoft
                            : item.paceStatus === 'fast' || item.paceStatus === 'watch'
                            ? theme.transferSoft
                            : theme.incomeSoft;

                        return (
                          <div key={item.id} className={`p-2.5 rounded-2xl space-y-1.5 ${subtleWellClass}`}>
                            <div className="flex items-center justify-between text-xs tabular-nums gap-2">
                              <span className={`inline-flex items-center gap-1.5 min-w-0 font-display font-bold truncate ${theme.textPrimary}`}>
                                <AppIcon icon={item.icon} className="w-3.5 h-3.5" />
                                <span className="truncate">{item.name}</span>
                              </span>
                              <span className={`text-[10.5px] px-2 py-0.5 rounded-full font-display font-bold shrink-0 ${paceBadgeClass}`}>
                                {paceLabel}
                              </span>
                            </div>
                            <BudgetVelocityBar
                              theme={theme}
                              percentage={item.pct}
                              markerPct={analyticsData.monthElapsedPct}
                              status={item.paceStatus}
                            />
                            <div className={`flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10.5px] font-semibold tabular-nums ${theme.textMuted}`}>
                              <span>{formatAmount(item.spent)} spent</span>
                              <span>
                                {item.pct}% of {formatAmount(item.limit)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {analyticsData.topMerchants?.length > 0 && (
                  <div className={`p-4 rounded-3xl space-y-2.5 ${theme.card}`}>
                    <div className="flex items-center justify-between">
                      <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Top Merchants &amp; Notes</h4>
                      <span className={`text-[11px] font-semibold ${theme.textMuted}`}>By total spend</span>
                    </div>
                    <div className="space-y-2">
                      {analyticsData.topMerchants.map((merchant) => (
                        <div key={merchant.key} className="space-y-1">
                          <div className="flex items-center justify-between text-xs gap-2 tabular-nums">
                            <span className={`min-w-0 flex-1 font-display font-bold truncate flex items-center gap-1.5 ${theme.textPrimary}`}>
                              <AppIcon icon={merchant.categoryIcon} fallback="receipt" className="w-3.5 h-3.5" />
                              <span className="truncate">{merchant.name}</span>
                              <span className={`shrink-0 text-[10.5px] font-semibold ${theme.textMuted}`}>
                                ({merchant.count}×)
                              </span>
                            </span>
                            <span className={`font-display font-bold shrink-0 ${theme.textPrimary}`}>
                              {formatAmount(merchant.amount)}
                            </span>
                          </div>
                          <div className={`w-full h-1.5 rounded-full overflow-hidden ${theme.trackBg}`}>
                            <div
                              className={`h-full rounded-full ${theme.expenseBar}`}
                              style={{ width: `${Math.max(5, Math.round((merchant.amount / maxMerchantAmount) * 100))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {analyticsData.topExpenses.length > 0 && (
                  <div className={`p-4 rounded-3xl space-y-2.5 ${theme.card}`}>
                    <div className="flex items-center justify-between">
                      <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Largest Expenses</h4>
                      <span className={`text-[11px] font-semibold ${theme.textMuted}`}>Tap to edit</span>
                    </div>
                    <div className="space-y-2">
                      {analyticsData.topExpenses.map((tx, index) => {
                        const account = accountById.get(tx.wallet_id);
                        const { category, cleanNote } = resolveTxCategory(tx);
                        const personalAmt = getPersonalExpenseAmount(tx);
                        const isSplit = isSplitExpense(tx);
                        return (
                          <button
                            key={tx.id}
                            type="button"
                            onClick={() => onOpenEditTransaction(tx)}
                            className={`w-full p-2.5 rounded-2xl flex items-center justify-between text-left cursor-pointer tactile-press ${theme.listRow}`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {(() => {
                                const badgeBg = getCategoryAccentColor(category, index);
                                return (
                                  <span
                                    className={`w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 ${theme.iconBadge}`}
                                    style={{ backgroundColor: badgeBg, color: getContrastInkColor(badgeBg, isDark) }}
                                  >
                                    <AppIcon icon={category?.icon || 'arrow-up-right'} fallback="arrow-up-right" className="w-4 h-4" />
                                  </span>
                                );
                              })()}
                              <div className="min-w-0">
                                <p className={`text-xs font-display font-bold truncate ${theme.textPrimary}`}>
                                  {cleanNote || category?.name || 'Expense'}
                                </p>
                                <p className={`text-[11px] font-semibold truncate flex items-center gap-1 ${theme.textMuted}`}>
                                  <span className="truncate">
                                    {account?.name || 'Account'} · {formatDayGroupLabel(tx.created_at)}
                                  </span>
                                  {isSplit && (
                                    <span className="inline-flex items-center gap-0.5 shrink-0">
                                      <span>·</span>
                                      <Handshake className="w-3 h-3 shrink-0" aria-hidden="true" />
                                      <span>of {formatAmount(tx.amount)}</span>
                                    </span>
                                  )}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0 pl-2">
                              <span className={`text-xs font-display font-bold tabular-nums ${theme.textPrimary}`}>
                                -{formatAmount(personalAmt, { signed: false })}
                              </span>
                              <ChevronRight className={`w-4 h-4 opacity-45 shrink-0 ${theme.textMuted}`} aria-hidden="true" />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: CASH FLOW (SANKEY + RECURRING + WALLETS & SPLITS) */}
      {activeSection === 'cashflow' && (
        <div key="insights-cashflow" className={`flex-1 min-h-0 custom-scroll pt-0.5 space-y-3 animate-tab ${scrollPaddingClass}`}>
          {!hasActivity && recurring.count === 0 ? (
            <EmptyState
              theme={theme}
              icon="waves-horizontal"
              title={`No cash flow in ${analyticsData.windowLabel}`}
              subtitle="Log income, expenses, or transfers to see where your money flows and recurring subscriptions."
            />
          ) : (
            <div className="space-y-3 md:space-y-0 md:grid md:grid-cols-2 md:gap-4 md:items-start xl:grid-cols-12">
              {sankeyGeometry && (
                <div className={`p-4 rounded-3xl space-y-3 md:col-span-2 xl:col-span-12 ${theme.card}`}>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Cash Flow Stream</h4>
                      <p className={`text-[11px] font-semibold flex items-center gap-1.5 ${theme.textMuted}`}>
                        {focusedSankeyNode ? (
                          <>
                            <AppIcon icon={focusedSankeyNode.icon} className="w-3.5 h-3.5" />
                            <span>
                              {focusedSankeyNode.name}: {formatAmount(focusedSankeyNode.amount)} ({focusedSankeyNode.sharePct}% of pool)
                            </span>
                          </>
                        ) : (
                          `Total pool: ${formatAmount(sankey.pool)} · Tap any stream to highlight`
                        )}
                      </p>
                    </div>
                    {sankey.surplus > 0 ? (
                      <span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-display font-bold border ${theme.badgeBorder} ${theme.incomeBadge}`}>
                        Net Saved +{formatAmount(sankey.surplus, { signed: false })}
                      </span>
                    ) : sankey.deficit > 0 ? (
                      <span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-display font-bold border ${theme.badgeBorder} ${theme.transferBadge}`}>
                        Reserve Draw {formatAmount(sankey.deficit)}
                      </span>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-12 items-stretch gap-1.5 sm:gap-2 min-h-[210px]">
                    <div className="col-span-4 flex flex-col justify-between py-1 gap-1.5 min-w-0">
                      {sankey.sources.map((src) => {
                        const isFocused = focusedSankeyId === src.id;
                        return (
                          <button
                            key={src.id}
                            type="button"
                            onClick={() => {
                              playQuickChip();
                              setFocusedSankeyId((prev) => (prev === src.id ? null : src.id));
                            }}
                            className={`px-2 py-1.5 rounded-xl text-left border transition-all min-w-0 tactile-press ${
                              isFocused
                                ? `${theme.cardElevated} ${theme.cardSelectedBorder}`
                                : `${subtleWellClass} border-transparent`
                            }`}
                          >
                            <div className="flex items-center gap-1 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: src.color }}
                                aria-hidden="true"
                              />
                              <span className={`inline-flex items-center gap-1 text-[10.5px] font-display font-bold truncate ${theme.textPrimary}`}>
                                <AppIcon icon={src.icon} className="w-3 h-3" />
                                <span className="truncate">{src.name}</span>
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-1 text-[10px] font-semibold tabular-nums mt-0.5">
                              <span className={theme.textSecondary}>{formatAmount(src.amount)}</span>
                              <span className={theme.textMuted}>{src.sharePct}%</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="col-span-4 flex items-center justify-center min-w-0">
                      <svg
                        viewBox={`0 0 ${sankeyGeometry.width} ${sankeyGeometry.height}`}
                        preserveAspectRatio="none"
                        className="w-full h-full min-h-[210px]"
                        role="img"
                        aria-label="Income to category and savings cash flow diagram"
                      >
                        {sankeyGeometry.leftRibbons.map((ribbon) => {
                          const dim = focusedSankeyId && focusedSankeyId !== ribbon.id;
                          return (
                            <path
                              key={ribbon.id}
                              d={ribbon.d}
                              fill={ribbon.color}
                              fillOpacity={dim ? 0.16 : focusedSankeyId === ribbon.id ? 0.85 : 0.52}
                              className="transition-opacity duration-200 cursor-pointer"
                              onClick={() => {
                                playQuickChip();
                                setFocusedSankeyId((prev) => (prev === ribbon.id ? null : ribbon.id));
                              }}
                            />
                          );
                        })}

                        {sankeyGeometry.rightRibbons.map((ribbon) => {
                          const dim = focusedSankeyId && focusedSankeyId !== ribbon.id;
                          return (
                            <path
                              key={ribbon.id}
                              d={ribbon.d}
                              fill={ribbon.color}
                              fillOpacity={dim ? 0.16 : focusedSankeyId === ribbon.id ? 0.88 : 0.55}
                              className="transition-opacity duration-200 cursor-pointer"
                              onClick={() => {
                                playQuickChip();
                                setFocusedSankeyId((prev) => (prev === ribbon.id ? null : ribbon.id));
                              }}
                            />
                          );
                        })}

                        <rect
                          x={sankeyGeometry.midX - 5}
                          y={sankeyGeometry.padY}
                          width="10"
                          height={sankeyGeometry.usableH}
                          rx="5"
                          fill={theme.accentHex}
                          stroke={theme.outlineHex}
                          strokeWidth="1.5"
                        />
                      </svg>
                    </div>

                    <div className="col-span-4 flex flex-col justify-between py-1 gap-1.5 min-w-0">
                      {sankey.targets.map((tgt) => {
                        const isFocused = focusedSankeyId === tgt.id;
                        return (
                          <button
                            key={tgt.id}
                            type="button"
                            onClick={() => {
                              playQuickChip();
                              setFocusedSankeyId((prev) => (prev === tgt.id ? null : tgt.id));
                            }}
                            className={`px-2 py-1.5 rounded-xl text-left border transition-all min-w-0 tactile-press ${
                              isFocused
                                ? `${theme.cardElevated} ${theme.cardSelectedBorder}`
                                : `${subtleWellClass} border-transparent`
                            }`}
                          >
                            <div className="flex items-center gap-1 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: tgt.color }}
                                aria-hidden="true"
                              />
                              <span className={`inline-flex items-center gap-1 text-[10.5px] font-display font-bold truncate ${tgt.isSavings ? theme.incomeText : theme.textPrimary}`}>
                                <AppIcon icon={tgt.icon} className="w-3 h-3" />
                                <span className="truncate">{tgt.name}</span>
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-1 text-[10px] font-semibold tabular-nums mt-0.5">
                              <span className={tgt.isSavings ? theme.incomeText : theme.textSecondary}>
                                {formatAmount(tgt.amount)}
                              </span>
                              <span className={theme.textMuted}>{tgt.sharePct}%</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Recurring & Subscriptions */}
              <div className={`p-4 rounded-3xl space-y-2.5 xl:col-span-6 ${theme.card}`}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Recurring &amp; Subscriptions</h4>
                    <p className={`text-[11px] font-semibold ${theme.textMuted}`}>
                      Detected repeating payments
                    </p>
                  </div>
                  {recurring.count > 0 && (
                    <span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-display font-bold tabular-nums border ${theme.badgeBorder} ${theme.accentBadge}`}>
                      ~{formatAmount(recurring.monthlyCommittedTotal)}/mo
                    </span>
                  )}
                </div>

                {recurring.count === 0 ? (
                  <div className={`p-3.5 rounded-2xl text-center space-y-1 ${subtleWellClass}`}>
                    <p className={`text-xs font-display font-bold ${theme.textPrimary}`}>No recurring bills spotted yet</p>
                    <p className={`text-[11px] font-medium leading-relaxed ${theme.textMuted}`}>
                      Repeat payments logged with consistent notes (like Spotify, Rent, Gym) across 2+ cycles appear here automatically.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {recurring.items.map((item) => (
                      <div
                        key={item.key}
                        className={`p-2.5 rounded-2xl flex items-center justify-between gap-2 min-w-0 ${subtleWellClass}`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-8 h-8 rounded-2xl flex items-center justify-center shrink-0 ${theme.iconBadge}`}
                            style={{
                              backgroundColor: item.color || theme.accentHex,
                              color: getContrastInkColor(item.color || theme.accentHex, isDark)
                            }}
                          >
                            <AppIcon icon={item.icon} fallback="repeat" className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <p className={`text-xs font-display font-bold truncate ${theme.textPrimary}`}>{item.name}</p>
                            <div className="flex items-center gap-1.5 flex-wrap text-[10px] font-semibold mt-0.5">
                              <span className={`px-1.5 py-0.5 rounded-full ${theme.infoSoft}`}>
                                {item.cadence} · {item.occurrences}×
                              </span>
                              <span className={theme.textMuted}>
                                Next ~{item.nextDateLabel}
                                {item.daysUntil >= 0 && item.daysUntil <= 7 ? ` (in ${item.daysUntil}d)` : ''}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0 tabular-nums">
                          <p className={`text-xs font-display font-bold ${theme.textPrimary}`}>
                            {formatAmount(item.lastAmount)}
                          </p>
                          {item.cadence !== 'Monthly' && (
                            <p className={`text-[10px] font-semibold ${theme.textMuted}`}>
                              ~{formatAmount(item.monthlyEquivalent)}/mo
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Account Cashflow, Income Sources & Splits */}
              <div className="space-y-3 xl:col-span-6">
                {analyticsData.walletCashflow?.length > 0 && (
                  <div className={`p-4 rounded-3xl space-y-2.5 ${theme.card}`}>
                    <div className="flex items-center justify-between">
                      <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Account Cashflow</h4>
                      <span className={`text-[11px] font-semibold ${theme.textMuted}`}>Inflow vs Outflow</span>
                    </div>
                    <div className="space-y-2.5">
                      {analyticsData.walletCashflow.map((account) => (
                        <div key={account.id} className={`p-2.5 rounded-2xl space-y-1.5 ${subtleWellClass}`}>
                          <div className="flex items-center justify-between text-xs tabular-nums gap-2">
                            <span className={`inline-flex items-center gap-1.5 min-w-0 font-display font-bold truncate ${theme.textPrimary}`}>
                              <AppIcon icon={account.icon} fallback="credit-card" className="w-3.5 h-3.5" />
                              <span className="truncate">{account.name}</span>
                            </span>
                            <span
                              className={`font-display font-bold shrink-0 ${
                                account.net >= 0 ? theme.incomeText : theme.expenseText
                              }`}
                            >
                              {account.net >= 0 ? '+' : '-'}
                              {formatAmount(Math.abs(account.net))}
                            </span>
                          </div>
                          <div className={`w-full h-2 rounded-full overflow-hidden ${theme.trackBg}`}>
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${Math.max(4, account.expenseSharePct)}%`, backgroundColor: account.color }}
                            />
                          </div>
                          <div className={`flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10.5px] font-semibold tabular-nums ${theme.textMuted}`}>
                            <span className={theme.incomeText}>In +{formatAmount(account.inflow, { signed: false })}</span>
                            <span className={theme.expenseText}>Out -{formatAmount(account.outflow, { signed: false })}</span>
                            {account.transferNet !== 0 && (
                              <span className={`inline-flex items-center gap-0.5 ${theme.transferText}`}>
                                <ArrowLeftRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>
                                  {account.transferNet > 0 ? '+' : '-'}
                                  {formatAmount(Math.abs(account.transferNet), { signed: false })}
                                </span>
                              </span>
                            )}
                            <span>{account.expenseSharePct}% share</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(analyticsData.incomeBreakdown?.length > 0 || hasSplitLedgerActivity || analyticsData.transferVolume > 0) && (
                  <div className={`p-4 rounded-3xl space-y-3 ${theme.card}`}>
                    {analyticsData.incomeBreakdown?.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Income Sources</h4>
                          <span className={`text-xs font-display font-bold tabular-nums ${theme.incomeText}`}>
                            +{formatAmount(analyticsData.totalIncome, { signed: false })}
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {analyticsData.incomeBreakdown.map((inc) => (
                            <div key={inc.id} className="flex items-center justify-between gap-2 text-xs tabular-nums">
                              <span className={`inline-flex items-center gap-1.5 min-w-0 font-display font-bold truncate ${theme.textPrimary}`}>
                                <AppIcon icon={inc.icon} fallback="wallet" className="w-3.5 h-3.5" />
                                <span className="truncate">{inc.name}</span>
                              </span>
                              <span className={`shrink-0 font-display font-bold ${theme.incomeText}`}>
                                +{formatAmount(inc.amount, { signed: false })} ({inc.pct}%)
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {hasSplitLedgerActivity && (
                      <div className={`${analyticsData.incomeBreakdown?.length > 0 ? `pt-2.5 border-t border-dashed ${theme.divider}` : ''} space-y-1.5`}>
                        <div className="flex items-center justify-between text-xs">
                          <h4 className={`inline-flex items-center gap-1.5 text-xs font-display font-bold ${theme.textPrimary}`}>
                            <Handshake className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Split Recovery</span>
                          </h4>
                          <span className={`font-display font-bold tabular-nums ${theme.transferText}`}>
                            {splitRecoveryPct}% recovered
                          </span>
                        </div>
                        <div className={`w-full h-2.5 rounded-full overflow-hidden p-0.5 ${theme.trackBg}`}>
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${theme.incomeBar}`}
                            style={{ width: `${Math.max(4, splitRecoveryPct)}%` }}
                          />
                        </div>
                        <div className={`flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10.5px] font-semibold tabular-nums ${theme.textMuted}`}>
                          <span>Created: {formatAmount(analyticsData.owedCreatedInPeriod)}</span>
                          <span className={theme.incomeText}>Settled: +{formatAmount(analyticsData.totalSettledInPeriod, { signed: false })}</span>
                          <span className={theme.transferText}>Pending: {formatAmount(activeCurrencyPendingOwed)}</span>
                        </div>
                        {activeCurrencyPersonSplits.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {activeCurrencyPersonSplits.slice(0, 6).map((person) => (
                              <span
                                key={person.key}
                                className={`px-2 py-0.5 rounded-full text-[10px] font-display font-bold tabular-nums border ${theme.transferBadge} ${theme.badgeBorder}`}
                              >
                                {person.name} · {formatAmount(person.activePending)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {analyticsData.transferVolume > 0 && (
                      <div className={`pt-2 border-t border-dashed flex items-center justify-between gap-2 text-[11px] font-semibold ${theme.divider}`}>
                        <span className={theme.textMuted}>Internal Transfers ({analyticsData.transferCount})</span>
                        <span className={`inline-flex items-center gap-1 font-display font-bold tabular-nums ${theme.transferText}`}>
                          <ArrowLeftRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>{formatAmount(analyticsData.transferVolume)}</span>
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
