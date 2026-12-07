import React, { useMemo, useState } from 'react';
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
import { formatDayGroupLabel, getCategoryAccentColor, getPersonalExpenseAmount, isSplitExpense } from '../analytics';
import { playQuickChip } from '../sounds';
import { CurrencySearchPanel, EmptyState, ProgressBar, SegmentedControl, SelectionChip } from './Controls';

const RANGE_PRESETS = [
  { id: 'week', label: '7D' },
  { id: 'month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: 'all', label: 'All' },
  { id: 'custom', label: '📅 Custom' }
];

const INSIGHTS_SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'breakdown', label: 'Breakdown' },
  { id: 'habits', label: 'Habits' }
];

const WEEKDAY_SHORT_HEADERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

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
  onExportCsv
}) {
  const [activeSection, setActiveSection] = useState('overview');
  const [selectedWeekday, setSelectedWeekday] = useState(null);
  const [selectedTimeSlotId, setSelectedTimeSlotId] = useState(null);
  const [selectedPaceIdx, setSelectedPaceIdx] = useState(null);
  const [selectedHeatmapIdx, setSelectedHeatmapIdx] = useState(null);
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
      return {
        ...entry,
        convertedBalance,
        convertedSpend,
        convertedIncome
      };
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
      if (value >= 100000) return `${(value / 100000).toFixed(1)}L`;
      if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
      return String(Math.round(value));
    }
    if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
    if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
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
          const pending = curEntry ? curEntry.amount : availableCurrencies.length <= 1 ? person.pendingOwed : 0;
          return { ...person, activePending: pending };
        })
        .filter((p) => p.activePending > 0),
    [splitSummary, activeCurrency, availableCurrencies.length]
  );

  const barCount = analyticsData.trendBars?.length || 0;
  const activeBarIdx =
    selectedBarIdx === null || selectedBarIdx >= barCount
      ? Math.max(0, barCount - 1)
      : Math.max(0, selectedBarIdx);
  const selectedDayBar = analyticsData.trendBars?.[activeBarIdx] || analyticsData.trendBars?.[barCount - 1];

  const activeCategory =
    analyticsData.categoryBreakdown.find((c) => c.id === selectedDonutCatId) ||
    analyticsData.categoryBreakdown[0] ||
    null;

  const activeWeekday =
    analyticsData.dowBreakdown.find((d) => d.dayNum === selectedWeekday) ||
    analyticsData.peakDow ||
    analyticsData.dowBreakdown[0] ||
    null;

  const activeTimeSlot =
    analyticsData.timeOfDayBreakdown.find((slot) => slot.id === selectedTimeSlotId) ||
    analyticsData.peakTimeSlot ||
    analyticsData.timeOfDayBreakdown[0] ||
    null;

  const donutRadius = 44;
  const donutCircumference = 2 * Math.PI * donutRadius;
  const donutSlices = useMemo(
    () => computeNormalizedDonutSlices(analyticsData.categoryBreakdown, donutCircumference),
    [analyticsData.categoryBreakdown, donutCircumference]
  );

  // Cumulative Spend Pace SVG coordinates
  const pacePoints = analyticsData.paceSeries || [];
  const activePaceIdx =
    selectedPaceIdx === null || selectedPaceIdx >= pacePoints.length
      ? Math.max(0, pacePoints.length - 1)
      : Math.max(0, selectedPaceIdx);
  const selectedPacePoint = pacePoints[activePaceIdx] || null;
  const showBudgetLine =
    analyticsRange === 'month' && activeCurrency === homeCurrencyMeta.code && analyticsData.totalBudgetLimit > 0;

  const paceGeometry = useMemo(() => {
    if (pacePoints.length < 2) return null;
    const width = 280;
    const height = 86;
    const padX = 8;
    const padY = 10;
    const maxVal = Math.max(
      1,
      ...pacePoints.map((p) => Math.max(p.currentCum || 0, p.prevCum || 0)),
      showBudgetLine ? analyticsData.totalBudgetLimit : 0
    );
    const toX = (i) => padX + (i / Math.max(1, pacePoints.length - 1)) * (width - padX * 2);
    const toY = (val) => height - padY - (Math.max(0, val) / maxVal) * (height - padY * 2);

    const curCoords = pacePoints.map((p, i) => ({ x: toX(i), y: toY(p.currentCum), point: p }));
    const curLine = curCoords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const curArea = `${padX},${height - padY} ${curLine} ${curCoords[curCoords.length - 1].x.toFixed(1)},${height - padY}`;

    const hasPrev = pacePoints.some((p) => p.prevCum !== null);
    const prevLine = hasPrev
      ? pacePoints.map((p, i) => `${toX(i).toFixed(1)},${toY(p.prevCum || 0).toFixed(1)}`).join(' ')
      : null;

    const budgetY = showBudgetLine ? toY(analyticsData.totalBudgetLimit) : null;

    return { width, height, padX, padY, curCoords, curLine, curArea, prevLine, budgetY };
  }, [pacePoints, showBudgetLine, analyticsData.totalBudgetLimit]);

  const heatmapCells = analyticsData.calendarHeatmap || [];
  const defaultHeatmapIdx = useMemo(() => {
    for (let i = heatmapCells.length - 1; i >= 0; i--) {
      if (heatmapCells[i]?.isToday) return i;
    }
    return Math.max(0, heatmapCells.length - 1);
  }, [heatmapCells]);
  const activeHeatmapIdx =
    selectedHeatmapIdx !== null && heatmapCells[selectedHeatmapIdx] && !heatmapCells[selectedHeatmapIdx].isFuture
      ? selectedHeatmapIdx
      : defaultHeatmapIdx;
  const activeHeatmapCell = heatmapCells[activeHeatmapIdx] || null;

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

  const tierEntries = Object.values(analyticsData.ticketBuckets);
  const tierTotalAmount = tierEntries.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const maxTimeSlotAmount = Math.max(...analyticsData.timeOfDayBreakdown.map((s) => s.amount), 1);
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
            (analyticsData.totalSettledInPeriod /
              (analyticsData.totalSettledInPeriod + activeCurrencyPendingOwed)) *
              100
          )
        )
      : activeCurrencyPendingOwed > 0
      ? 0
      : 100;

  const hasActivity = analyticsData.filteredTx.length > 0;
  const scrollPaddingClass = 'pb-[calc(86px+var(--v-dock-bottom,10px))] lg:pb-6';
  const subtleWellClass = theme.well;

  const getHeatmapClass = (cell) => {
    if (cell.isFuture) return 'opacity-20 border border-dashed border-current/20';
    if (cell.level === 0) return `${subtleWellClass}`;
    if (cell.level === 1) return theme.heatmapLevel1;
    if (cell.level === 2) return theme.heatmapLevel2;
    if (cell.level === 3) return theme.heatmapLevel3;
    return theme.heatmapLevel4;
  };

  return (
    <div className={`flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden ${tabTransitionClass}`}>
      {/* Control Strip */}
      <div className="space-y-2 shrink-0">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center md:items-start lg:items-center gap-2 lg:flex-1 lg:min-w-0">
            <div className="flex-1 min-w-0 flex gap-1.5 overflow-x-auto touch-pan-x overscroll-x-contain no-scrollbar px-0.5 py-1.5 md:flex-wrap md:overflow-visible md:px-0 md:py-0.5">
              {RANGE_PRESETS.map((preset) => (
                <SelectionChip
                  key={preset.id}
                  theme={theme}
                  active={analyticsRange === preset.id}
                  onClick={() => {
                    if (analyticsRange !== preset.id) playQuickChip();
                    setAnalyticsRange(preset.id);
                    setSelectedBarIdx(null);
                    setSelectedPaceIdx(null);
                  }}
                >
                  {preset.label}
                </SelectionChip>
              ))}
            </div>

            <button
              type="button"
              onClick={onExportCsv}
              aria-label="Export filtered period to CSV"
              title="Export filtered period to CSV"
              className={`px-3.5 py-1.5 rounded-full text-[11px] font-display font-bold flex items-center gap-1 shrink-0 tactile-press ${theme.pillActive}`}
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3" />
              </svg>
              CSV
            </button>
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
                      setSelectedPaceIdx(null);
                    }}
                  >
                    <span>{entry.flag}</span>
                    <span>{entry.code}</span>
                    <span className="opacity-75 tabular-nums">{formatAmount(entry.balance, { maximumFractionDigits: 0 }, entry.code)}</span>
                  </SelectionChip>
                ))}
              </div>
            ) : (
              <span className={`text-[11px] font-display font-bold px-1 ${theme.textMuted}`}>
                {activeCurrencyMeta.flag} {activeCurrencyMeta.code}
              </span>
            )}

            <div className="flex items-center gap-1.5 flex-wrap ml-auto">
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
                <span>💱</span>
                <span>Convert</span>
                <span className="opacity-65 text-[10px]">{showConverter ? '▲' : '▼'}</span>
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
                  <span className="shrink-0">{homeCurrencyMeta.flag}</span>
                  <span className="truncate">
                    Total ({homeCurrencyMeta.code}): ≈ {formatAmount(homeCurrencyTotals.holdings, { maximumFractionDigits: 0 }, homeCurrencyMeta.code)}
                  </span>
                  <span className="shrink-0 opacity-65 text-[10px]">{showHomeBreakdown ? '▲' : '▼'}</span>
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
                          ⇄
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
                          <span>{item.meta.flag}</span>
                          <span>{item.meta.code}</span>
                          <span className="opacity-65 text-[10px]">{isPickingThis ? '▲' : '▾'}</span>
                        </button>
                        <div className="min-w-0 flex-1 flex items-center justify-end gap-1">
                          <span className={`text-xs font-display font-bold shrink-0 ${theme.textMuted}`}>
                            {item.meta.symbol}
                          </span>
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={item.label}
                            placeholder="0"
                            value={item.value}
                            onFocus={() => {
                              if (converterEditSide !== item.side) {
                                setConverterEditSide(item.side);
                                setConverterRawAmount(item.value);
                              }
                            }}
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
                    className={`px-2.5 py-1 rounded-full text-[10.5px] font-display font-bold tabular-nums ${theme.well} ${theme.textSecondary}`}
                  >
                    {entry.flag} {formatAmount(entry.balance, { maximumFractionDigits: 0 }, entry.code)}
                    {entry.code !== homeCurrencyMeta.code
                      ? ` ≈ ${formatAmount(entry.convertedBalance, { maximumFractionDigits: 0 }, homeCurrencyMeta.code)}`
                      : ''}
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
                  className={`w-full min-w-0 rounded-2xl px-2.5 sm:px-3 py-2 text-[16px] leading-snug font-sans font-bold focus:outline-none ${theme.input}`}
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
              icon="📊"
              title={`No activity in ${analyticsData.windowLabel}`}
              subtitle="Log an expense or income from the Keypad, or switch to a wider timeframe."
            />
          ) : (
            <div className="space-y-3 md:space-y-0 md:grid md:grid-cols-2 md:gap-4 md:items-stretch xl:grid-cols-12">
              {/* Hero Cashflow Card */}
              <div className={`p-4 rounded-3xl space-y-3.5 md:flex md:flex-col md:justify-between xl:col-span-5 ${theme.heroCard}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-display font-bold uppercase tracking-wider ${subtleWellClass} ${theme.textSecondary}`}>
                    {analyticsData.windowLabel} · {analyticsData.effectiveDays}{' '}
                    {analyticsData.effectiveDays === 1 ? 'Day' : 'Days'}
                  </span>
                  {analyticsData.expenseDeltaPct !== null && (
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-display font-bold border ${theme.badgeBorder} ${
                        analyticsData.expenseDeltaPct <= 0 ? theme.incomeBadge : theme.expenseBadge
                      }`}
                    >
                      {analyticsData.expenseDeltaPct === 0
                        ? '• 0% vs prev'
                        : `${analyticsData.expenseDeltaPct > 0 ? '▲ +' : '▼ '}${analyticsData.expenseDeltaPct}% vs prev`}
                    </span>
                  )}
                </div>

                {/* Uncluttered Primary Total + Daily Rate */}
                <div className="flex items-end justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className={`text-[10.5px] font-display font-bold uppercase tracking-wider ${theme.textMuted}`}>
                        Total Spent
                      </p>
                      {analyticsData.owedCreatedInPeriod > 0 && (
                        <span className={`text-[10px] font-semibold ${theme.textMuted}`}>
                          · personal share
                        </span>
                      )}
                      {activeCurrencyPendingOwed > 0 && (
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-full font-display font-bold tabular-nums border ${theme.transferSoft} ${theme.transferSoftBorder}`}
                        >
                          🤝 {formatAmount(activeCurrencyPendingOwed)} owed
                        </span>
                      )}
                    </div>
                    <p className={`text-[28px] leading-tight font-display font-bold tabular-nums truncate ${theme.textPrimary}`}>
                      {formatAmount(analyticsData.totalExpense)}
                    </p>
                  </div>
                  <div className={`px-3 py-1.5 rounded-2xl text-right shrink-0 ${subtleWellClass}`}>
                    <p className={`text-[10px] font-display font-bold uppercase ${theme.textMuted}`}>Daily Rate</p>
                    <p className={`text-xs font-display font-bold tabular-nums ${theme.textAccent}`}>
                      {formatAmount(analyticsData.dailyAvgExpense)}/d
                    </p>
                  </div>
                </div>

                {/* Tactile 2-Tile Flow Split */}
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
                          {analyticsData.savingsRate >= 0 ? `${analyticsData.savingsRate}% saved` : 'Over income'}
                        </span>
                      )}
                    </div>
                    <p className={`text-sm font-display font-bold tabular-nums mt-0.5 truncate ${theme.incomeText}`}>
                      +{formatAmount(analyticsData.totalIncome, { signed: false })}
                    </p>
                  </div>

                  <div className={`p-2.5 rounded-2xl min-w-0 ${subtleWellClass}`}>
                    <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-0.5">
                      <span className={`text-[10.5px] font-display font-bold uppercase ${theme.textMuted}`}>
                        {analyticsRange === 'month' ? 'Est. Month' : 'Net Flow'}
                      </span>
                      <span className={`text-[10px] font-semibold ${theme.textMuted}`}>
                        {analyticsRange === 'month' ? 'Run rate' : 'Balance delta'}
                      </span>
                    </div>
                    <p
                      className={`text-sm font-display font-bold tabular-nums mt-0.5 truncate ${
                        analyticsRange === 'month'
                          ? theme.textAccent
                          : analyticsData.netFlow >= 0
                          ? theme.incomeText
                          : theme.expenseText
                      }`}
                    >
                      {analyticsRange === 'month' ? (
                        formatAmount(analyticsData.projectedMonthSpend)
                      ) : (
                        <>
                          {analyticsData.netFlow >= 0 ? '+' : '-'}
                          {formatAmount(Math.abs(analyticsData.netFlow))}
                        </>
                      )}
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

                <div className={`pt-2 border-t border-dashed flex items-center justify-between text-[11px] font-semibold ${theme.divider}`}>
                  <span className={`font-display font-bold ${theme.incomeText}`}>
                    {analyticsData.noSpendDays}d no-spend
                  </span>
                  <span className={theme.textSecondary}>
                    {analyticsData.grossOutflow > analyticsData.totalExpense
                      ? `Gross ${formatAmount(analyticsData.grossOutflow)}`
                      : analyticsRange === 'month'
                      ? `Net ${analyticsData.netFlow >= 0 ? '+' : '-'}${formatAmount(Math.abs(analyticsData.netFlow))}`
                      : `Bal ${formatAmount(analyticsData.totalLiquidBalance)}`}
                  </span>
                </div>
              </div>

              {/* Tactile Spending Rhythm */}
              <div className={`p-4 rounded-3xl space-y-3 md:flex md:flex-col md:justify-between xl:col-span-7 ${theme.card}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Spending Rhythm</h4>
                    {selectedDayBar && (
                      <div className="mt-1 flex max-w-full items-center gap-1.5">
                        <span className={`max-w-full truncate px-2.5 py-0.5 rounded-full text-[11px] font-display font-bold tabular-nums ${subtleWellClass} ${theme.textAccent}`}>
                          {selectedDayBar.fullDateLabel} · {formatAmount(selectedDayBar.amount)}
                        </span>
                      </div>
                    )}
                  </div>
                  <span className={`px-2.5 py-1 rounded-full text-[10.5px] font-display font-bold tabular-nums shrink-0 ${subtleWellClass} ${theme.textSecondary}`}>
                    Avg {formatAmount(Math.round(analyticsData.trendAvg))}
                  </span>
                </div>

                <div
                  className="grid gap-1.5 items-end h-32 pt-2"
                  style={{ gridTemplateColumns: `repeat(${analyticsData.trendBars.length}, minmax(0, 1fr))` }}
                >
                  {analyticsData.trendBars.map((bar, index) => {
                    const isSelected = activeBarIdx === index;
                    const fillPct =
                      bar.amount > 0 ? Math.max(14, Math.round((bar.amount / analyticsData.maxTrendSpend) * 100)) : 0;
                    const labelParts = analyticsData.effectiveDays > 7 ? String(bar.label || '').split(' ') : null;

                    return (
                      <button
                        key={index}
                        type="button"
                        aria-pressed={isSelected}
                        aria-label={`${bar.fullDateLabel}: ${formatAmount(bar.amount)}`}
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
                          {bar.amount > 0 ? formatCompactNumber(bar.amount) : ''}
                        </span>

                        <div
                          className={`w-full flex-1 flex items-end justify-center pb-1 border-b border-dashed ${theme.divider}`}
                        >
                          {bar.amount > 0 ? (
                            <div
                              style={{ height: `${fillPct}%` }}
                              className={`w-full max-w-[28px] rounded-t-xl rounded-b-lg transition-all duration-300 spring-ease ${
                                isSelected
                                  ? `${theme.barSelected} -translate-y-0.5`
                                  : bar.isToday
                                  ? `${theme.infoBar} border ${theme.badgeBorder}`
                                  : `${theme.incomeBar} border ${theme.badgeBorder} opacity-90 group-hover:opacity-100`
                              }`}
                            />
                          ) : (
                            <div
                              className={`w-full max-w-[20px] h-1.5 rounded-full transition-colors ${
                                isSelected
                                  ? theme.barEmptySelected
                                  : bar.isToday
                                  ? `${theme.infoBar} opacity-80`
                                  : theme.barEmptyIdle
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
                          {bar.isToday && (
                            <span
                              className={`w-1.5 h-1.5 rounded-full mt-0.5 ${theme.accentDot}`}
                              aria-hidden="true"
                            />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Cumulative Spend Pace Line Chart */}
              {paceGeometry && analyticsData.totalExpense > 0 && (
                <div className={`p-4 rounded-3xl space-y-2.5 xl:col-span-6 ${theme.card}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Cumulative Spend Pace</h4>
                      {selectedPacePoint && (
                        <p className={`text-[11px] font-semibold mt-0.5 tabular-nums ${theme.textSecondary}`}>
                          {selectedPacePoint.label}:{' '}
                          <strong className={`font-display ${theme.textAccent}`}>
                            {formatAmount(selectedPacePoint.currentCum)}
                          </strong>
                          {selectedPacePoint.prevCum !== null && (
                            <span className={theme.textMuted}> · Prev {formatAmount(selectedPacePoint.prevCum)}</span>
                          )}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] font-display font-bold shrink-0">
                      <span className={`px-2 py-0.5 rounded-full ${subtleWellClass} ${theme.textAccent}`}>Now</span>
                      {paceGeometry.prevLine && (
                        <span className={`px-2 py-0.5 rounded-full ${subtleWellClass} ${theme.textMuted}`}>Prev</span>
                      )}
                      {paceGeometry.budgetY !== null && (
                        <span className={`px-2 py-0.5 rounded-full ${theme.transferSoft}`}>Limit</span>
                      )}
                    </div>
                  </div>

                  <svg
                    viewBox={`0 0 ${paceGeometry.width} ${paceGeometry.height}`}
                    className="w-full h-24 overflow-visible"
                    role="img"
                    aria-label="Cumulative spend pace chart"
                  >
                    <defs>
                      <linearGradient id="veloPaceFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={theme.accentHex} stopOpacity="0.28" />
                        <stop offset="100%" stopColor={theme.accentHex} stopOpacity="0.01" />
                      </linearGradient>
                    </defs>

                    {paceGeometry.budgetY !== null && (
                      <line
                        x1={paceGeometry.padX}
                        y1={paceGeometry.budgetY}
                        x2={paceGeometry.width - paceGeometry.padX}
                        y2={paceGeometry.budgetY}
                        stroke={theme.transferHex}
                        strokeWidth="1.5"
                        strokeDasharray="4 3"
                      />
                    )}

                    {paceGeometry.prevLine && (
                      <polyline
                        fill="none"
                        stroke={theme.mutedStrokeHex}
                        strokeWidth="1.8"
                        strokeDasharray="4 3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={paceGeometry.prevLine}
                      />
                    )}

                    <polygon fill="url(#veloPaceFill)" points={paceGeometry.curArea} />

                    <polyline
                      fill="none"
                      stroke={theme.paceLineHex}
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={paceGeometry.curLine}
                    />

                    {paceGeometry.curCoords.map((coord, idx) => {
                      const active = idx === activePaceIdx;
                      return (
                        <g
                          key={idx}
                          className="cursor-pointer"
                          onClick={() => {
                            playQuickChip();
                            setSelectedPaceIdx(idx);
                          }}
                        >
                          <circle cx={coord.x} cy={coord.y} r="10" fill="transparent" />
                          <circle
                            cx={coord.x}
                            cy={coord.y}
                            r={active ? 4.2 : 2.3}
                            fill={active ? theme.accentHex : theme.paceDotHex}
                            stroke={theme.outlineHex}
                            strokeWidth={active ? 1.5 : 1}
                          />
                        </g>
                      );
                    })}
                  </svg>

                  <div className={`flex items-center justify-between text-[10px] font-semibold ${theme.textMuted}`}>
                    <span>{pacePoints[0]?.label}</span>
                    <span>Tap points to inspect pace</span>
                    <span>{pacePoints[pacePoints.length - 1]?.label}</span>
                  </div>
                </div>
              )}

              {/* Financial Runway, Forecast & Streaks Card */}
              <div
                className={`p-4 rounded-3xl space-y-3 ${
                  paceGeometry && analyticsData.totalExpense > 0 ? 'xl:col-span-6' : 'md:col-span-2 xl:col-span-12'
                } ${theme.card}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Runway, Streaks &amp; Flows</h4>
                  {analyticsData.currentMonthSafeDaily !== null && (
                    <span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-display font-bold tabular-nums ${theme.incomeSoft}`}>
                      Safe {formatAmount(analyticsData.currentMonthSafeDaily)}/d
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div className={`p-2.5 rounded-2xl ${subtleWellClass}`}>
                    <p className={`text-[10px] font-display font-bold uppercase ${theme.textMuted}`}>Cash Runway</p>
                    <p className={`text-sm font-display font-bold tabular-nums mt-0.5 ${theme.infoText}`}>
                      {analyticsData.cashRunwayDays !== null ? `${analyticsData.cashRunwayDays} days` : '—'}
                    </p>
                    <p className={`text-[10px] font-medium truncate ${theme.textMuted}`}>
                      Bal {formatAmount(analyticsData.totalLiquidBalance)}
                    </p>
                  </div>

                  <div className={`p-2.5 rounded-2xl ${subtleWellClass}`}>
                    <p className={`text-[10px] font-display font-bold uppercase ${theme.textMuted}`}>No-Spend Streak</p>
                    <p className={`text-sm font-display font-bold tabular-nums mt-0.5 ${theme.incomeText}`}>
                      🔥 {analyticsData.longestNoSpendStreak}d best
                    </p>
                    <p className={`text-[10px] font-medium ${theme.textMuted}`}>
                      {analyticsData.currentNoSpendStreak > 0 ? `${analyticsData.currentNoSpendStreak}d active now` : 'Spent today'}
                    </p>
                  </div>

                  <div className={`p-2.5 rounded-2xl col-span-2 sm:col-span-1 ${subtleWellClass}`}>
                    <p className={`text-[10px] font-display font-bold uppercase ${theme.textMuted}`}>Peak Day</p>
                    <p className={`text-sm font-display font-bold tabular-nums mt-0.5 truncate ${theme.expenseText}`}>
                      {analyticsData.peakSingleDay ? formatAmount(analyticsData.peakSingleDay.amount) : '—'}
                    </p>
                    <p className={`text-[10px] font-medium truncate ${theme.textMuted}`}>
                      {analyticsData.peakSingleDay
                        ? analyticsData.peakSingleDay.dateLabel
                        : 'No expenses'}
                    </p>
                  </div>
                </div>

                {/* Cash Out vs Reimbursements & Transfers Reconciliation */}
                <div className={`pt-2.5 border-t border-dashed grid grid-cols-2 gap-2 text-[11px] font-semibold ${theme.divider}`}>
                  <div className="min-w-0 flex items-center justify-between gap-1">
                    <span className={`truncate ${theme.textMuted}`}>Gross Paid</span>
                    <span className={`shrink-0 font-display font-bold tabular-nums ${theme.textPrimary}`}>
                      {formatAmount(analyticsData.grossOutflow)}
                    </span>
                  </div>
                  <div className="min-w-0 flex items-center justify-between gap-1">
                    <span className={`truncate ${theme.textMuted}`}>Transfers</span>
                    <span className={`shrink-0 font-display font-bold tabular-nums ${theme.transferText}`}>
                      {formatAmount(analyticsData.transferVolume)}
                    </span>
                  </div>
                  {analyticsData.owedCreatedInPeriod > 0 && (
                    <div className="min-w-0 flex items-center justify-between gap-1">
                      <span className={`truncate ${theme.textMuted}`}>Split Owed</span>
                      <span className={`shrink-0 font-display font-bold tabular-nums ${theme.transferText}`}>
                        {formatAmount(analyticsData.owedCreatedInPeriod)}
                      </span>
                    </div>
                  )}
                  {analyticsData.totalSettledInPeriod > 0 && (
                    <div className="min-w-0 flex items-center justify-between gap-1">
                      <span className={`truncate ${theme.textMuted}`}>Reimbursed</span>
                      <span className={`shrink-0 font-display font-bold tabular-nums ${theme.incomeText}`}>
                        +{formatAmount(analyticsData.totalSettledInPeriod, { signed: false })}
                      </span>
                    </div>
                  )}
                  {analyticsData.incomeDeltaPct !== null && (
                    <div className="min-w-0 flex items-center justify-between gap-1">
                      <span className={`truncate ${theme.textMuted}`}>Income vs prev</span>
                      <span
                        className={`shrink-0 font-display font-bold tabular-nums ${
                          analyticsData.incomeDeltaPct >= 0 ? theme.incomeText : theme.expenseText
                        }`}
                      >
                        {analyticsData.incomeDeltaPct > 0 ? '+' : ''}
                        {analyticsData.incomeDeltaPct}%
                      </span>
                    </div>
                  )}
                  {analyticsData.netFlowDelta !== null && (
                    <div className="min-w-0 flex items-center justify-between gap-1">
                      <span className={`truncate ${theme.textMuted}`}>Net vs prev</span>
                      <span
                        className={`shrink-0 font-display font-bold tabular-nums ${
                          analyticsData.netFlowDelta >= 0 ? theme.incomeText : theme.expenseText
                        }`}
                      >
                        {analyticsData.netFlowDelta >= 0 ? '+' : '-'}
                        {formatAmount(Math.abs(analyticsData.netFlowDelta))}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Largest Expenses */}
              {analyticsData.topExpenses.length > 0 && (
                <div
                  className={`p-4 rounded-3xl space-y-2.5 md:col-span-2 ${
                    analyticsData.categoryBreakdown.length > 0 ? 'xl:col-span-7' : 'xl:col-span-12'
                  } ${theme.card}`}
                >
                  <div className="flex items-center justify-between">
                    <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Largest Expenses</h4>
                    <span className={`text-[11px] font-semibold ${theme.textMuted}`}>Tap to edit</span>
                  </div>
                  <div className="space-y-2 md:space-y-0 md:grid md:grid-cols-2 md:gap-2.5">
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
                            <span
                              className={`w-9 h-9 rounded-2xl flex items-center justify-center text-sm shrink-0 ${theme.iconBadge}`}
                              style={{ backgroundColor: getCategoryAccentColor(category, index) }}
                            >
                              {category?.icon || '💸'}
                            </span>
                            <div className="min-w-0">
                              <p className={`text-xs font-display font-bold truncate ${theme.textPrimary}`}>
                                {cleanNote || category?.name || 'Expense'}
                              </p>
                              <p className={`text-[11px] font-semibold truncate ${theme.textMuted}`}>
                                {account?.name || 'Account'} · {formatDayGroupLabel(tx.created_at)}
                                {isSplit ? ` · 🤝 of ${formatAmount(tx.amount)}` : ''}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 pl-2">
                            <span className={`text-xs font-display font-bold tabular-nums ${theme.textPrimary}`}>
                              -{formatAmount(personalAmt, { signed: false })}
                            </span>
                            <span className={`text-sm font-bold opacity-45 ${theme.textMuted}`} aria-hidden="true">›</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {analyticsData.categoryBreakdown.length > 0 && (
                <div
                  className={`hidden xl:flex xl:flex-col p-4 rounded-3xl space-y-3 ${
                    analyticsData.topExpenses.length > 0 ? 'xl:col-span-5' : 'xl:col-span-12'
                  } ${theme.card}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Top Categories</h4>
                    <button
                      type="button"
                      onClick={() => {
                        playQuickChip();
                        setActiveSection('breakdown');
                      }}
                      className={`text-[11px] font-display font-bold tactile-press ${theme.textAccent}`}
                    >
                      Breakdown →
                    </button>
                  </div>
                  <div className="space-y-2.5 flex-1">
                    {analyticsData.categoryBreakdown.slice(0, 5).map((item) => (
                      <div key={item.id} className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-2 tabular-nums">
                          <span className={`min-w-0 flex-1 font-display font-bold truncate flex items-center gap-1.5 ${theme.textPrimary}`}>
                            <span className="shrink-0">{item.icon}</span>
                            <span className="truncate">{item.name}</span>
                          </span>
                          <span className="shrink-0 flex items-center gap-1.5">
                            <span className={`font-display font-bold ${theme.textPrimary}`}>{formatAmount(item.amount)}</span>
                            <span className={`text-[10.5px] font-semibold ${theme.textMuted}`}>({item.pct}%)</span>
                          </span>
                        </div>
                        <div className={`w-full h-1.5 rounded-full overflow-hidden ${theme.trackBg}`}>
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${Math.max(4, item.pct)}%`, backgroundColor: item.color }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: BREAKDOWN */}
      {activeSection === 'breakdown' && (
        <div key="insights-breakdown" className={`flex-1 min-h-0 custom-scroll pt-0.5 space-y-3 animate-tab ${scrollPaddingClass}`}>
          {analyticsData.categoryBreakdown.length === 0 && analyticsData.incomeBreakdown.length === 0 ? (
            <EmptyState
              theme={theme}
              icon="🍩"
              title="No transactions to categorize"
              subtitle={`No activity was logged during ${analyticsData.windowLabel}.`}
            />
          ) : (
            <div className="space-y-3 md:space-y-0 md:grid md:grid-cols-2 md:gap-4 md:items-start xl:grid-cols-12">
              {analyticsData.categoryBreakdown.length > 0 && (
                <div className={`p-4 rounded-3xl space-y-3.5 xl:col-span-6 ${theme.card}`}>
                  <div className="flex items-center justify-between">
                    <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Category Breakdown</h4>
                    <span className={`text-[11px] font-semibold ${theme.textMuted}`}>Tap slice to drill down</span>
                  </div>

                  <div className="flex items-center gap-4 py-1">
                    <div className="relative w-28 h-28 shrink-0 flex items-center justify-center">
                      <svg className="w-28 h-28 -rotate-90" viewBox="0 0 112 112" aria-label="Spending by category chart">
                        <circle cx="56" cy="56" r={donutRadius} fill="none" stroke={theme.wellHex} strokeWidth="15" />
                        {donutSlices.map((item) => {
                          const isFocused = activeCategory?.id === item.id;
                          return (
                            <circle
                              key={item.id}
                              cx="56"
                              cy="56"
                              r={donutRadius}
                              fill="none"
                              stroke={item.color}
                              strokeWidth={isFocused ? '18.5' : '12'}
                              strokeOpacity={isFocused || !activeCategory ? 1 : 0.48}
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
                          <span className="text-lg leading-none">{activeCategory.icon}</span>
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
                              className={`text-[10px] px-1.5 py-0.5 rounded-full font-display font-bold tabular-nums ${
                                activeCategory.deltaPct <= 0 ? theme.incomeSoft : theme.expenseSoft
                              }`}
                            >
                              {activeCategory.deltaPct === 0
                                ? '• 0%'
                                : `${activeCategory.deltaPct > 0 ? '▲ +' : '▼ '}${activeCategory.deltaPct}%`}
                            </span>
                          )}
                        </div>
                        <div className={`text-[11px] font-semibold space-y-1 ${theme.textSecondary}`}>
                          <p>
                            {activeCategory.pct}% of total spend
                            {activeCategory.prevAmount > 0 ? ` · Prev ${formatAmount(activeCategory.prevAmount)}` : ''}
                          </p>
                          {activeCategory.budget > 0 && activeCurrency === homeCurrencyMeta.code && (
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[10.5px] font-display font-bold ${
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

                  {/* Drill-Down Top Items in Selected Category */}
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

                  {/* Tactile Share-Indexed Category Rows */}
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
                            isFocused
                              ? `${theme.cardElevated} ${theme.cardSelectedBorder}`
                              : theme.listRow
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={`w-7 h-7 rounded-2xl flex items-center justify-center text-xs shrink-0 ${theme.iconBadge}`}
                                style={{ backgroundColor: item.color }}
                              >
                                {item.icon}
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

              <div className="space-y-3 md:space-y-4 xl:col-span-6">
                {/* Budget Guardrails & Safe Daily Pacing */}
                {analyticsData.budgetedCategories.length > 0 && activeCurrency === homeCurrencyMeta.code && (
                  <div className={`p-4 rounded-3xl space-y-3 ${theme.card}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Budget Guardrails · This Month</h4>
                        <p className={`text-[10.5px] font-semibold ${theme.textMuted}`}>
                          Month {analyticsData.monthElapsedPct}% elapsed · {analyticsData.remainingDaysInMonth}d left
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
                              <span className={`font-display font-bold truncate ${theme.textPrimary}`}>
                                {item.icon} {item.name}
                              </span>
                              <span className={`text-[10.5px] px-2 py-0.5 rounded-full font-display font-bold shrink-0 ${paceBadgeClass}`}>
                                {paceLabel}
                              </span>
                            </div>
                            <ProgressBar theme={theme} percentage={item.pct} />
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

                {/* Top Merchants / Notes */}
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
                              <span className="shrink-0">{merchant.categoryIcon}</span>
                              <span className="truncate">{merchant.name}</span>
                              <span className={`shrink-0 text-[10.5px] font-semibold ${theme.textMuted}`}>
                                ({merchant.sharePct}%)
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

                {/* Wallet Cashflow Matrix */}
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
                            <span className={`font-display font-bold truncate ${theme.textPrimary}`}>
                              {account.icon} {account.name}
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
                          <ProgressBar theme={theme} percentage={account.expenseSharePct} fillColor={account.color} heightClass="h-2" />
                          <div className={`flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10.5px] font-semibold tabular-nums ${theme.textMuted}`}>
                            <span className={theme.incomeText}>In +{formatAmount(account.inflow, { signed: false })}</span>
                            <span className={theme.expenseText}>Out -{formatAmount(account.outflow, { signed: false })}</span>
                            {account.transferNet !== 0 && (
                              <span className={theme.transferText}>
                                ⇄ {account.transferNet > 0 ? '+' : '-'}{formatAmount(Math.abs(account.transferNet), { signed: false })}
                              </span>
                            )}
                            <span>{account.expenseSharePct}% share</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Income Sources & Split Recovery */}
                {(analyticsData.incomeBreakdown?.length > 0 || hasSplitLedgerActivity) && (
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
                              <span className={`min-w-0 font-display font-bold truncate ${theme.textPrimary}`}>
                                {inc.icon} {inc.name}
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
                          <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>🤝 Split Recovery</h4>
                          <span className={`font-display font-bold tabular-nums ${theme.transferText}`}>
                            {splitRecoveryPct}% recovered
                          </span>
                        </div>
                        <ProgressBar theme={theme} percentage={splitRecoveryPct} fillColor={theme.incomeHex} heightClass="h-2" />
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
                                className={`px-2 py-0.5 rounded-full text-[10px] font-display font-bold tabular-nums border ${theme.transferSoft} ${theme.transferSoftBorder}`}
                              >
                                {person.name} · {formatAmount(person.activePending)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: HABITS */}
      {activeSection === 'habits' && (
        <div key="insights-habits" className={`flex-1 min-h-0 custom-scroll pt-0.5 space-y-3 animate-tab ${scrollPaddingClass}`}>
          {analyticsData.expenseCount === 0 ? (
            <EmptyState
              theme={theme}
              icon="🧭"
              title="No pattern metrics available"
              subtitle="Log expenses during this period to analyze weekday rhythm, time windows, and spend tiers."
            />
          ) : (
            <div className="space-y-3 md:space-y-0 md:grid md:grid-cols-2 md:gap-4 md:items-start">
              {/* Concise Non-Duplicated Habit Metrics */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 md:gap-3 md:col-span-2">
                <div className={`p-3 rounded-3xl min-w-0 flex flex-col justify-between ${theme.card}`}>
                  <span className={`truncate text-[10.5px] font-display font-bold uppercase ${theme.textMuted}`}>🎯 Median</span>
                  <p className={`truncate text-base font-display font-bold tabular-nums mt-1 ${theme.textAccent}`}>
                    {formatAmount(analyticsData.medianTicket)}
                  </p>
                  <span className={`truncate text-[10.5px] font-semibold tabular-nums ${theme.textSecondary}`}>
                    90th %: {formatAmount(analyticsData.p90Ticket)}
                  </span>
                </div>

                <div className={`p-3 rounded-3xl min-w-0 flex flex-col justify-between ${theme.card}`}>
                  <span className={`truncate text-[10.5px] font-display font-bold uppercase ${theme.textMuted}`}>💰 Daily Avg</span>
                  <p className={`truncate text-base font-display font-bold tabular-nums mt-1 ${theme.textPrimary}`}>
                    {formatAmount(analyticsData.dailyAvgExpense)}/d
                  </p>
                  <span className={`truncate text-[10px] font-semibold ${theme.textSecondary}`}>
                    {analyticsData.activeSpendDays} spend days
                  </span>
                </div>

                <div className={`p-3 rounded-3xl min-w-0 flex flex-col justify-between ${theme.card}`}>
                  <span className={`truncate text-[10.5px] font-display font-bold uppercase ${theme.textMuted}`}>🛡️ Zero-Spend</span>
                  <p className={`truncate text-base font-display font-bold tabular-nums mt-1 ${theme.incomeText}`}>
                    {analyticsData.noSpendPct}%
                  </p>
                  <span className={`truncate text-[10.5px] font-semibold ${theme.textSecondary}`}>
                    🔥 {analyticsData.longestNoSpendStreak}d streak
                  </span>
                </div>

                <div className={`flex flex-col justify-between min-w-0 p-3 rounded-3xl ${theme.card}`}>
                  <span className={`truncate text-[10.5px] font-display font-bold uppercase ${theme.textMuted}`}>🏆 Peak Day</span>
                  <p className={`text-base font-display font-bold tabular-nums mt-1 truncate ${theme.transferText}`}>
                    {analyticsData.peakDow?.amount > 0 ? analyticsData.peakDow.label : '—'}
                  </p>
                  <span className={`text-[10px] font-semibold tabular-nums truncate ${theme.textSecondary}`}>
                    {analyticsData.peakDow?.amount > 0
                      ? `${formatAmount(Math.round(analyticsData.peakDow.amount))} (${analyticsData.peakDow.sharePct}%)`
                      : 'No spend yet'}
                  </span>
                </div>
              </div>

              {/* 35-Day Spend Intensity Calendar Heatmap */}
              {heatmapCells.length > 0 && (
                <div className={`p-4 rounded-3xl space-y-2.5 md:col-span-2 ${theme.card}`}>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>5-Week Spend Heatmap</h4>
                      {activeHeatmapCell && (
                        <p className={`text-[11px] font-semibold tabular-nums ${theme.textSecondary}`}>
                          {activeHeatmapCell.dateLabel}:{' '}
                          <strong className={`font-display ${activeHeatmapCell.amount > 0 ? theme.textAccent : theme.incomeText}`}>
                            {activeHeatmapCell.amount > 0 ? formatAmount(activeHeatmapCell.amount) : 'Zero spend'}
                          </strong>
                        </p>
                      )}
                    </div>
                    <div className={`flex items-center gap-1 text-[10px] font-semibold ${theme.textMuted}`}>
                      <span>Less</span>
                      <span className={`w-2.5 h-2.5 rounded-sm ${subtleWellClass}`} />
                      <span className={`w-2.5 h-2.5 rounded-sm ${theme.heatmapLegend1}`} />
                      <span className={`w-2.5 h-2.5 rounded-sm ${theme.heatmapLegend2}`} />
                      <span className={`w-2.5 h-2.5 rounded-sm ${theme.heatmapLegend3}`} />
                      <span className={`w-2.5 h-2.5 rounded-sm ${theme.heatmapLegend4}`} />
                      <span>More</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-7 gap-1.5">
                    {WEEKDAY_SHORT_HEADERS.map((hdr, idx) => (
                      <div key={idx} className={`text-center text-[9.5px] font-display font-bold ${theme.textMuted}`}>
                        {hdr}
                      </div>
                    ))}
                    {heatmapCells.map((cell, idx) => {
                      const isSelected = idx === activeHeatmapIdx;
                      return (
                        <button
                          key={cell.dayIdx}
                          type="button"
                          disabled={cell.isFuture}
                          aria-label={`${cell.dateLabel}: ${formatAmount(cell.amount)}`}
                          aria-pressed={isSelected}
                          onClick={() => {
                            if (cell.isFuture) return;
                            playQuickChip();
                            setSelectedHeatmapIdx(idx);
                          }}
                          className={`h-7 rounded-lg text-[10px] font-display font-bold tabular-nums flex items-center justify-center transition-transform ${
                            getHeatmapClass(cell)
                          } ${
                            isSelected ? `ring-2 ring-offset-1 ${theme.swatchRing} scale-105` : ''
                          } ${cell.isFuture ? 'cursor-default' : 'cursor-pointer tactile-press'} ${
                            cell.level < 3 ? theme.textSecondary : ''
                          }`}
                        >
                          {cell.dayNum}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Tactile Weekday Equalizer + Weekend vs Weekday Ratio */}
              <div className={`p-4 rounded-3xl space-y-3 ${theme.card}`}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Weekday Rhythm</h4>
                    <p className={`text-[11px] font-semibold ${theme.textMuted}`}>Tap a day to inspect</p>
                  </div>
                  {analyticsData.weekendVsWeekday?.weekendRatio !== null && (
                    <span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-display font-bold border ${theme.transferBadge} ${theme.badgeBorder}`}>
                      Wknd {analyticsData.weekendVsWeekday.weekendRatio}×
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-7 gap-1.5 pt-1 items-end h-28">
                  {analyticsData.dowBreakdown.map((day) => {
                    const isPeak = analyticsData.peakDow?.dayNum === day.dayNum && day.amount > 0;
                    const isSelected = activeWeekday?.dayNum === day.dayNum;
                    const barHeight = day.amount > 0 ? Math.max(16, day.pctOfMax) : 0;

                    return (
                      <button
                        key={day.dayNum}
                        type="button"
                        aria-pressed={isSelected}
                        aria-label={`${day.label}: ${formatAmount(day.amount)} (${day.sharePct}%)`}
                        onClick={() => {
                          playQuickChip();
                          setSelectedWeekday(day.dayNum);
                        }}
                        className="flex flex-col items-center justify-end h-full gap-1.5 min-w-0 cursor-pointer"
                      >
                        <span
                          className={`h-3 flex items-center text-[9.5px] font-display font-bold tabular-nums leading-none ${
                            isSelected ? theme.textAccent : theme.textMuted
                          }`}
                        >
                          {day.amount > 0 ? formatCompactNumber(day.amount) : ''}
                        </span>

                        <div
                          className={`w-full max-w-[24px] flex-1 rounded-full p-0.5 flex items-end overflow-hidden transition-all ${
                            isSelected ? theme.eqTrackSelected : subtleWellClass
                          }`}
                        >
                          {barHeight > 0 && (
                            <div
                              style={{ height: `${barHeight}%` }}
                              className={`w-full rounded-full transition-all duration-300 spring-ease ${
                                isSelected
                                  ? theme.eqBarSelected
                                  : isPeak
                                  ? theme.expenseBar
                                  : theme.eqBarNormal
                              }`}
                            />
                          )}
                        </div>

                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-display font-bold leading-none transition-colors border ${
                            isSelected
                              ? `${theme.accentBadge} ${theme.badgeBorder}`
                              : `border-transparent ${theme.textSecondary}`
                          }`}
                        >
                          {day.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-1.5">
                  {activeWeekday && (
                    <div className={`px-3 py-2 rounded-2xl flex items-center justify-between text-[11px] font-semibold ${subtleWellClass}`}>
                      <span className={`font-display font-bold ${theme.textPrimary}`}>
                        {activeWeekday.label}:{' '}
                        <span className={theme.textAccent}>{formatAmount(Math.round(activeWeekday.amount))}</span>
                      </span>
                      <span className={`tabular-nums ${theme.textSecondary}`}>
                        {activeWeekday.sharePct}% of total spend
                      </span>
                    </div>
                  )}
                  <div className={`px-1 flex items-center justify-between text-[10.5px] font-semibold tabular-nums ${theme.textMuted}`}>
                    <span>Mon–Fri avg: {formatAmount(analyticsData.weekendVsWeekday.weekdayDailyAvg)}/d</span>
                    <span>Sat–Sun avg: {formatAmount(analyticsData.weekendVsWeekday.weekendDailyAvg)}/d</span>
                  </div>
                </div>
              </div>

              {/* Time Windows */}
              <div className={`p-4 rounded-3xl space-y-3 ${theme.card}`}>
                <div className="flex items-center justify-between">
                  <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Time-of-Day Rhythm</h4>
                  <span className={`text-[11px] font-semibold ${theme.textMuted}`}>Tap window to inspect</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {analyticsData.timeOfDayBreakdown.map((slot) => {
                    const isSelected = activeTimeSlot?.id === slot.id;
                    const barWidthPct = slot.amount > 0 ? Math.max(8, Math.round((slot.amount / maxTimeSlotAmount) * 100)) : 0;

                    return (
                      <button
                        key={slot.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => {
                          playQuickChip();
                          setSelectedTimeSlotId(slot.id);
                        }}
                        className={`min-w-0 p-2.5 rounded-2xl space-y-2 text-left transition-all tactile-press ${
                          isSelected
                            ? `${theme.cardElevated} ${theme.cardSelectedBorder}`
                            : subtleWellClass
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-7 h-7 rounded-2xl flex items-center justify-center text-xs shrink-0 ${theme.iconBadge}`}
                              style={{ backgroundColor: slot.color }}
                            >
                              {slot.icon}
                            </span>
                            <div className="min-w-0">
                              <p className={`text-[11px] font-display font-bold truncate ${theme.textPrimary}`}>{slot.label}</p>
                              <p className={`text-[10px] font-semibold ${theme.textMuted}`}>{slot.sub}</p>
                            </div>
                          </div>
                          <div className="text-right shrink-0 tabular-nums">
                            <p className={`text-[11px] font-display font-bold ${theme.textAccent}`}>{slot.pct}%</p>
                            <p className={`text-[10px] font-semibold ${theme.textMuted}`}>
                              {formatAmount(Math.round(slot.amount))}
                            </p>
                          </div>
                        </div>
                        <div className={`w-full h-1.5 rounded-full overflow-hidden ${theme.trackBg}`}>
                          <div
                            className="h-full rounded-full transition-all duration-500 spring-ease"
                            style={{ width: `${barWidthPct}%`, backgroundColor: slot.color }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>

                {activeTimeSlot && (
                  <div className={`px-3 py-2 rounded-2xl flex items-center justify-between text-[11px] font-semibold ${subtleWellClass}`}>
                    <span className={`font-display font-bold ${theme.textPrimary}`}>
                      {activeTimeSlot.icon} {activeTimeSlot.label}
                    </span>
                    <span className={`tabular-nums ${theme.textAccent} font-display font-bold`}>
                      {formatAmount(Math.round(activeTimeSlot.amount))} · {activeTimeSlot.pct}%
                    </span>
                  </div>
                )}
              </div>

              {/* Spend Distribution by Money */}
              <div
                className={`p-4 rounded-3xl space-y-2.5 ${
                  analyticsData.smartInsights.length === 0 ? 'md:col-span-2' : ''
                } ${theme.card}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Spend Tiers</h4>
                  <span className={`text-[11px] font-semibold tabular-nums ${theme.textMuted}`}>
                    Top tier share: {analyticsData.paretoTop20PctShare}%
                  </span>
                </div>

                {tierTotalAmount > 0 && (
                  <div className={`w-full h-2.5 rounded-full overflow-hidden flex p-0.5 gap-0.5 ${theme.trackBg}`}>
                    {tierEntries
                      .filter((tier) => tier.amount > 0)
                      .map((tier) => (
                        <div
                          key={tier.label}
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            flexGrow: Math.max(0.01, tier.amount),
                            flexBasis: 0,
                            minWidth: '10px',
                            backgroundColor: tier.color
                          }}
                        />
                      ))}
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  {tierEntries.map((tier) => {
                    const tierTextClass = tier.label.startsWith('Micro')
                      ? theme.incomeText
                      : tier.label.startsWith('Mid')
                      ? theme.transferText
                      : theme.expenseText;
                    const tierSharePct =
                      tierTotalAmount > 0 ? Math.round(((Number(tier.amount) || 0) / tierTotalAmount) * 100) : 0;
                    return (
                      <div key={tier.label} className={`p-2.5 rounded-2xl min-w-0 text-center space-y-0.5 ${subtleWellClass}`}>
                        <p className={`truncate text-[10px] font-display font-bold ${theme.textSecondary}`}>{tier.label}</p>
                        <p className={`text-sm font-display font-bold tabular-nums ${theme.textPrimary}`}>
                          {tierSharePct}%
                        </p>
                        <p className={`truncate text-[11px] font-display font-bold tabular-nums ${tierTextClass}`}>
                          {formatAmount(Math.round(tier.amount))}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {analyticsData.smartInsights.length > 0 && (
                <div className={`p-4 rounded-3xl space-y-2.5 ${theme.card}`}>
                  <h4 className={`text-xs font-display font-bold ${theme.textPrimary}`}>Key Highlights</h4>
                  <div className="space-y-2">
                    {analyticsData.smartInsights.map((insight, index) => (
                      <div key={index} className={`p-2.5 rounded-2xl flex items-center gap-2.5 ${subtleWellClass}`}>
                        <span
                          className={`w-8 h-8 rounded-2xl flex items-center justify-center text-sm shrink-0 ${theme.accentBadge} ${theme.iconBadge}`}
                        >
                          {insight.icon}
                        </span>
                        <div className="min-w-0">
                          <p className={`text-xs font-display font-bold truncate ${theme.textPrimary}`}>{insight.title}</p>
                          <p className={`text-[11px] font-medium leading-snug ${theme.textSecondary}`}>{insight.detail}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}