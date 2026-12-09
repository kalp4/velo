import { resolveIconKey } from '../iconCatalog.js';
import { ICON_COMPONENTS } from '../iconRegistry.js';
import { getCurrencyMeta } from '../currencies.js';

/**
 * Renders a crisp Lucide vector icon from either a modern icon key or a legacy emoji string,
 * falling back cleanly to rendering unknown custom emojis as text when outside the built-in catalog.
 */
export function AppIcon({
  icon,
  fallback = 'circle-dollar-sign',
  className = 'w-4 h-4',
  strokeWidth = 2.15,
  emojiClassName = 'leading-none text-[1em]',
  ...props
}) {
  const key = resolveIconKey(icon, fallback);
  const IconComponent = key ? ICON_COMPONENTS[key] : null;
  if (IconComponent) {
    return (
      <IconComponent
        className={`shrink-0 ${className}`}
        strokeWidth={strokeWidth}
        aria-hidden="true"
        {...props}
      />
    );
  }

  const glyph = String(icon || '').trim();
  if (!glyph) return null;
  return (
    <span className={`inline-flex items-center justify-center shrink-0 select-none ${emojiClassName}`} aria-hidden="true">
      {glyph}
    </span>
  );
}

/**
 * Cross-platform monochrome currency badge replacing OS-dependent emoji flags (e.g. "IN"/"US" on Windows).
 */
export function CurrencyBadge({
  code,
  symbol,
  variant = 'symbol',
  active = false,
  size = 'sm',
  theme = null,
  className = ''
}) {
  const meta = getCurrencyMeta(code);
  const resolvedCode = String(code || meta.code || 'INR').toUpperCase();
  const resolvedSymbol = String(symbol || meta.symbol || resolvedCode).trim();
  const label = variant === 'code' ? resolvedCode : resolvedSymbol;
  const isCompactLabel = label.length >= 3;

  const sizeClasses = size === 'md'
    ? `min-w-[28px] h-6 px-1.5 rounded-lg ${isCompactLabel ? 'text-[10px]' : 'text-[12px]'}`
    : size === 'xs'
      ? `min-w-[18px] h-4 px-1 rounded ${isCompactLabel ? 'text-[9px]' : 'text-[10px]'}`
      : `min-w-[22px] h-5 px-1 rounded-md ${isCompactLabel ? 'text-[9px]' : 'text-[11px]'}`;

  const toneClasses = active
    ? 'bg-current/15 border border-current/25 text-current'
    : theme?.isDark === false
      ? 'bg-black/[0.06] border border-black/[0.08] text-current'
      : 'bg-white/10 border border-white/10 text-current';

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 font-display font-bold leading-none tracking-tight select-none ${sizeClasses} ${toneClasses} ${className}`}
      aria-hidden="true"
    >
      {label}
    </span>
  );
}
