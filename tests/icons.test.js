import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ACCOUNTS_TEMPLATE,
  DEFAULT_CATEGORIES_TEMPLATE
} from '../src/constants.js';
import {
  ICON_CATALOG,
  ICON_GROUPS,
  LEGACY_EMOJI_TO_ICON_ID,
  SYSTEM_ICON_KEYS,
  isKnownIconValue,
  normalizeLegacyEmoji,
  resolveIconKey
} from '../src/iconCatalog.js';
import { ICON_COMPONENTS, ICON_DATA_MAP, renderIconSvgHtml } from '../src/iconRegistry.js';
import { buildStatementHtml, buildStatementModel } from '../src/statement.js';

test('ICON_CATALOG has unique keys mapped cleanly to Lucide components and SVG node data', () => {
  assert.ok(ICON_CATALOG.length >= 100);
  const seen = new Set();

  for (const entry of ICON_CATALOG) {
    assert.equal(seen.has(entry.icon), false, `Duplicate catalog icon key: ${entry.icon}`);
    seen.add(entry.icon);
    assert.ok(ICON_GROUPS.includes(entry.group), `Unknown icon group "${entry.group}" for ${entry.icon}`);
    assert.ok(entry.label && entry.label.trim().length > 0, `Missing label for ${entry.icon}`);
    assert.ok(entry.tags && entry.tags.trim().length > 0, `Missing tags for ${entry.icon}`);
    assert.ok(ICON_COMPONENTS[entry.icon], `Missing React icon component for catalog key: ${entry.icon}`);
    assert.ok(ICON_DATA_MAP[entry.icon]?.node?.length > 0, `Missing __iconData SVG nodes for catalog key: ${entry.icon}`);
  }

  for (const sysKey of SYSTEM_ICON_KEYS) {
    assert.ok(ICON_COMPONENTS[sysKey], `Missing React icon component for system key: ${sysKey}`);
    assert.ok(ICON_DATA_MAP[sysKey]?.node?.length > 0, `Missing __iconData SVG nodes for system key: ${sysKey}`);
  }
});

test('default account and category templates use built-in Lucide icon keys', () => {
  for (const acct of DEFAULT_ACCOUNTS_TEMPLATE) {
    const resolved = resolveIconKey(acct.icon, '');
    assert.ok(resolved && ICON_COMPONENTS[resolved], `Invalid default account icon: ${acct.icon}`);
  }
  for (const cat of DEFAULT_CATEGORIES_TEMPLATE) {
    const resolved = resolveIconKey(cat.icon, '');
    assert.ok(resolved && ICON_COMPONENTS[resolved], `Invalid default category icon: ${cat.icon}`);
  }
});

test('resolveIconKey maps legacy emojis (with or without FE0F), aliases, and preserves unknown custom emojis', () => {
  assert.equal(normalizeLegacyEmoji('🛍️'), '🛍');
  assert.equal(resolveIconKey('utensils'), 'utensils');
  assert.equal(resolveIconKey('  CREDIT-CARD '), 'credit-card');
  assert.equal(resolveIconKey('bar-chart-3'), 'chart-column');
  assert.equal(resolveIconKey('music'), 'eighth-notes');
  assert.equal(resolveIconKey('🍔'), 'utensils');
  assert.equal(resolveIconKey('🛍️'), 'shopping-bag');
  assert.equal(resolveIconKey('🛍'), 'shopping-bag');
  assert.equal(resolveIconKey('✈️'), 'plane');
  assert.equal(resolveIconKey('🛡'), 'shield-check');
  assert.equal(resolveIconKey('💸'), 'arrow-up-right');
  assert.equal(resolveIconKey(''), 'circle-dollar-sign');
  assert.equal(resolveIconKey('', 'wallet'), 'wallet');
  assert.equal(resolveIconKey('🦊'), null);
  assert.equal(isKnownIconValue('🏦'), true);
  assert.equal(isKnownIconValue('landmark'), true);
  assert.equal(isKnownIconValue('🦊'), false);
  assert.equal(isKnownIconValue(''), false);

  for (const [emoji, targetKey] of Object.entries(LEGACY_EMOJI_TO_ICON_ID)) {
    assert.ok(
      ICON_COMPONENTS[targetKey] && ICON_DATA_MAP[targetKey],
      `Legacy emoji ${emoji} maps to missing icon key ${targetKey}`
    );
  }
});

test('renderIconSvgHtml outputs valid SVG paths and escapes untrusted custom strings', () => {
  const burgerSvg = renderIconSvgHtml('🍔', { size: 13 });
  assert.ok(burgerSvg.startsWith('<svg '));
  assert.ok(burgerSvg.includes('width="13"'));
  assert.ok(burgerSvg.includes('<path '));

  const keySvg = renderIconSvgHtml('handshake', { size: 16 });
  assert.ok(keySvg.startsWith('<svg '));
  assert.ok(keySvg.includes('viewBox="0 0 24 24"'));

  const escaped = renderIconSvgHtml('🧪<script>alert(1)</script>');
  assert.ok(escaped.startsWith('<span class="vs-inline-emoji"'));
  assert.equal(escaped.includes('<script>'), false);
  assert.ok(escaped.includes('&lt;script&gt;'));

  assert.equal(renderIconSvgHtml('', { fallback: '' }), '');
});

test('statement HTML renders inline Lucide SVGs for modern keys and legacy emojis without leaking key names', () => {
  const accounts = [
    { id: 'w-1', name: 'Checking', type: 'Bank', balance: 900, currency: 'USD', color: '#004EEB', icon: 'landmark' }
  ];
  const categories = [{ id: 'c-1', name: 'Dining', icon: '🍔' }];
  const txs = [
    { id: 't-1', type: 'expense', wallet_id: 'w-1', category_id: 'c-1', amount: 45, note: 'Lunch', created_at: '2026-12-08T12:00:00Z' }
  ];

  const model = buildStatementModel({
    transactions: txs,
    accounts,
    selectedAccountIds: ['w-1'],
    categories,
    rangeKey: 'month',
    homeCurrency: 'USD',
    resolveTxCategory: (row) => ({
      category: categories.find((c) => c.id === row.category_id) || null,
      cleanNote: row.note || '',
      splitWith: ''
    }),
    now: new Date('2026-12-15T12:00:00Z')
  });

  const html = buildStatementHtml(model);
  assert.ok(html.includes('class="vs-inline-icon"'));
  assert.equal(html.includes('>landmark<'), false);
});
