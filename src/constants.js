export {
  CUSTOM_THEMES_KEY,
  SURFACE_STYLE_KEY,
  THEME_KEY,
  THEME_MODE_KEY,
  THEME_PAINT_CACHE_KEY,
  THEME_UPDATED_AT_KEY,
  getContrastInkColor,
  getThemeTokens
} from './themes.js';

export const SHARED_ICLOUD_SHORTCUT_URL =
  'https://www.icloud.com/shortcuts/0fc40c9a95954d928bb3c4fffbbd0262';

export const ACCOUNT_TYPES = ['UPI / Wallet', 'Cash', 'Bank', 'Card', 'Savings'];

export const ACCOUNT_COLORS = [
  '#FF5470',
  '#22D38A',
  '#FFB800',
  '#38BDF8',
  '#A78BFA',
  '#FF7A2F',
  '#C8FF2E',
  '#F472B6',
  '#2DD4BF',
  '#818CF8',
  '#FB923C',
  '#34D399'
];

// Keep named alias for shared analytics module compatibility.
export const WALLET_COLORS = ACCOUNT_COLORS;

export const CHART_COLORS = [
  '#FF5470',
  '#22D38A',
  '#FFB800',
  '#38BDF8',
  '#A78BFA',
  '#FF7A2F',
  '#F472B6',
  '#2DD4BF'
];

export const DEFAULT_ACCOUNTS_TEMPLATE = [
  { name: 'UPI', type: 'UPI / Wallet', balance: 0, color: '#38BDF8', icon: '⚡' },
  { name: 'Cash', type: 'Cash', balance: 0, color: '#22D38A', icon: '💵' }
];

export const DEFAULT_CATEGORIES_TEMPLATE = [
  { name: 'Food & Drinks', type: 'expense', icon: '🍔', color: '#FF5470', monthly_budget: null },
  { name: 'Groceries', type: 'expense', icon: '🛒', color: '#22D38A', monthly_budget: null },
  { name: 'Transport', type: 'expense', icon: '⛽', color: '#FFB800', monthly_budget: null },
  { name: 'Shopping', type: 'expense', icon: '🛍️', color: '#A78BFA', monthly_budget: null },
  { name: 'Entertainment', type: 'expense', icon: '🎬', color: '#F472B6', monthly_budget: null },
  { name: 'Bills & Recharge', type: 'expense', icon: '⚡', color: '#38BDF8', monthly_budget: null },
  { name: 'Health & Fitness', type: 'expense', icon: '💊', color: '#FF7A2F', monthly_budget: null },
  { name: 'Income & Allowance', type: 'income', icon: '💰', color: '#22D38A', monthly_budget: null }
];

export const NAV_TABS = [
  { id: 'pad', label: 'Keypad' },
  { id: 'wallets', label: 'Accounts' },
  { id: 'analytics', label: 'Insights' },
  { id: 'settings', label: 'Settings' }
];

export const CACHE_KEY = 'tapx_local_cache_v4';
export const SOUND_KEY = 'tapx_sound_pref';
export const PRIVACY_KEY = 'tapx_privacy_pref';
export const SEEDED_KEY_PREFIX = 'tapx_seeded_user_';
export const SAVED_ACCOUNTS_KEY = 'tapx_saved_accounts_v1';
export const OFFLINE_QUEUE_KEY = 'tapx_offline_queue_v1';
export const SYNC_OUTBOX_KEY = 'velo_sync_outbox_v2';
export const SYNC_CHANNEL_NAME = 'velo_workspace_sync_v1';
export const SYNC_WATERMARK_KEY_PREFIX = 'velo_sync_watermark_';
export const RPC_CAPABILITY_KEY = 'velo_rpc_capability_v1';

export const ICON_GROUPS = ['All', 'Money', 'Food', 'Travel', 'Shop', 'Fun', 'Health', 'Life'];

export const ICON_CATALOG = [
  // Finance & Banking
  { icon: '💳', group: 'Money', tags: 'card credit debit bank visa mastercard' },
  { icon: '💵', group: 'Money', tags: 'cash dollar bill notes paper money' },
  { icon: '🏦', group: 'Money', tags: 'bank account savings vault' },
  { icon: '⚡', group: 'Money', tags: 'upi instant lightning fast zap electricity' },
  { icon: '🪙', group: 'Money', tags: 'coin change gold token crypto' },
  { icon: '📱', group: 'Money', tags: 'phone mobile wallet gpay phonepe paytm fampay' },
  { icon: '💎', group: 'Money', tags: 'diamond wealth luxury investment gem' },
  { icon: '💰', group: 'Money', tags: 'money bag salary income allowance bonus' },
  { icon: '👛', group: 'Money', tags: 'purse wallet pouch pocket' },
  { icon: '🏧', group: 'Money', tags: 'atm withdraw deposit cash machine' },
  { icon: '💸', group: 'Money', tags: 'flying money expense spend transfer' },
  { icon: '📈', group: 'Money', tags: 'stocks chart invest trading mutual fund' },
  { icon: '📊', group: 'Money', tags: 'analytics portfolio budget graph' },
  { icon: '🧾', group: 'Money', tags: 'receipt bill invoice tax' },
  { icon: '🐖', group: 'Money', tags: 'piggy bank save savings' },
  { icon: '🧧', group: 'Money', tags: 'gift envelope shagun bonus' },
  { icon: '💹', group: 'Money', tags: 'forex currency market profit' },
  { icon: '🔐', group: 'Money', tags: 'safe lock emergency fund fd' },
  { icon: '🪪', group: 'Money', tags: 'id card membership pan aadhar' },
  { icon: '🤝', group: 'Money', tags: 'split lend borrow deal' },

  // Food & Dining
  { icon: '🍔', group: 'Food', tags: 'burger fast food dining restaurant snack' },
  { icon: '🍕', group: 'Food', tags: 'pizza slice cheese party' },
  { icon: '☕', group: 'Food', tags: 'coffee tea cafe chai latte starbucks' },
  { icon: '🛒', group: 'Food', tags: 'groceries supermarket cart blinkit zepto instamart' },
  { icon: '🍟', group: 'Food', tags: 'fries snacks mcdonalds' },
  { icon: '🌮', group: 'Food', tags: 'taco mexican street food' },
  { icon: '🍜', group: 'Food', tags: 'noodles ramen maggi bowl chinese' },
  { icon: '🍱', group: 'Food', tags: 'bento lunch tiffin meal mess' },
  { icon: '🍛', group: 'Food', tags: 'curry rice thali indian dinner' },
  { icon: '🥗', group: 'Food', tags: 'salad healthy diet bowl' },
  { icon: '🥪', group: 'Food', tags: 'sandwich sub breakfast' },
  { icon: '🥐', group: 'Food', tags: 'croissant bakery puff bread' },
  { icon: '🍦', group: 'Food', tags: 'ice cream dessert sweet' },
  { icon: '🍩', group: 'Food', tags: 'donut pastry sweet cake' },
  { icon: '🎂', group: 'Food', tags: 'cake birthday bakery celebration' },
  { icon: '🍫', group: 'Food', tags: 'chocolate candy sweet' },
  { icon: '🧋', group: 'Food', tags: 'boba bubble tea cold coffee shake' },
  { icon: '🥤', group: 'Food', tags: 'soda juice soft drink cola' },
  { icon: '🍺', group: 'Food', tags: 'beer drinks pub bar' },
  { icon: '🍷', group: 'Food', tags: 'wine dine party club' },
  { icon: '🍎', group: 'Food', tags: 'fruits apple vegetables fresh' },
  { icon: '🥛', group: 'Food', tags: 'milk dairy morning' },
  { icon: '🍗', group: 'Food', tags: 'chicken meat protein dinner' },
  { icon: '🍳', group: 'Food', tags: 'eggs breakfast cooking' },

  // Transport & Travel
  { icon: '⛽', group: 'Travel', tags: 'fuel petrol diesel gas station' },
  { icon: '🚕', group: 'Travel', tags: 'cab taxi uber ola auto' },
  { icon: '🛺', group: 'Travel', tags: 'rickshaw auto rapido local' },
  { icon: '🚗', group: 'Travel', tags: 'car drive parking toll' },
  { icon: '🛵', group: 'Travel', tags: 'scooter bike two wheeler activa' },
  { icon: '🏍️', group: 'Travel', tags: 'motorcycle bike ride' },
  { icon: '🚌', group: 'Travel', tags: 'bus brts transit ticket' },
  { icon: '🚇', group: 'Travel', tags: 'metro train subway commute' },
  { icon: '🚆', group: 'Travel', tags: 'train railway irctc ticket' },
  { icon: '✈️', group: 'Travel', tags: 'flight airplane airport trip vacation' },
  { icon: '🏨', group: 'Travel', tags: 'hotel stay resort airbnb booking' },
  { icon: '🏖️', group: 'Travel', tags: 'beach holiday vacation trip' },
  { icon: '⛰️', group: 'Travel', tags: 'mountains trek camping trip' },
  { icon: '🧳', group: 'Travel', tags: 'luggage tour travel bag' },
  { icon: '🚲', group: 'Travel', tags: 'bicycle cycle ride' },
  { icon: '🅿️', group: 'Travel', tags: 'parking toll fastag' },
  { icon: '🛠️', group: 'Travel', tags: 'repair service mechanic garage' },
  { icon: '🗺️', group: 'Travel', tags: 'map tour guide explore' },

  // Retail & Personal Care
  { icon: '🛍️', group: 'Shop', tags: 'shopping bags mall retail amazon flipkart' },
  { icon: '👕', group: 'Shop', tags: 'clothes shirt fashion apparel' },
  { icon: '👟', group: 'Shop', tags: 'shoes sneakers footwear kicks' },
  { icon: '🧥', group: 'Shop', tags: 'jacket hoodie winter wear' },
  { icon: '🕶️', group: 'Shop', tags: 'sunglasses accessories style' },
  { icon: '⌚', group: 'Shop', tags: 'watch smartgadget luxury' },
  { icon: '🎒', group: 'Shop', tags: 'backpack bag college gear' },
  { icon: '💄', group: 'Shop', tags: 'cosmetics skincare beauty grooming' },
  { icon: '💈', group: 'Shop', tags: 'haircut barber salon grooming' },
  { icon: '🎁', group: 'Shop', tags: 'gift present birthday surprise' },
  { icon: '📦', group: 'Shop', tags: 'package parcel delivery courier' },
  { icon: '🏷️', group: 'Shop', tags: 'sale discount deal offer' },
  { icon: '💍', group: 'Shop', tags: 'jewelry ring gold silver' },
  { icon: '🧴', group: 'Shop', tags: 'personal care toiletries lotion' },

  // Media & Recreation
  { icon: '🎬', group: 'Fun', tags: 'movies cinema theatre pvr netflix' },
  { icon: '🎮', group: 'Fun', tags: 'gaming playstation steam xbox valorant' },
  { icon: '🎧', group: 'Fun', tags: 'music spotify apple music audio concert' },
  { icon: '🎟️', group: 'Fun', tags: 'tickets event show bookmyshow standup' },
  { icon: '🍿', group: 'Fun', tags: 'popcorn theatre snacks movie' },
  { icon: '🎲', group: 'Fun', tags: 'board games party hangout club' },
  { icon: '🎳', group: 'Fun', tags: 'bowling arcade turf outing' },
  { icon: '🎸', group: 'Fun', tags: 'instrument guitar music gig' },
  { icon: '🎨', group: 'Fun', tags: 'art craft hobby painting design' },
  { icon: '📷', group: 'Fun', tags: 'camera photography lens film' },
  { icon: '🎉', group: 'Fun', tags: 'party celebration festival club' },
  { icon: '🕹️', group: 'Fun', tags: 'arcade retro game' },
  { icon: '📺', group: 'Fun', tags: 'tv streaming ott youtube premium' },
  { icon: '🎪', group: 'Fun', tags: 'festival fair carnival event' },

  // Health & Sports
  { icon: '💊', group: 'Health', tags: 'medicine pharmacy doctor pills medical' },
  { icon: '🏋️', group: 'Health', tags: 'gym workout fitness weights protein' },
  { icon: '🏥', group: 'Health', tags: 'hospital clinic checkup dentist' },
  { icon: '🩺', group: 'Health', tags: 'doctor consultation health lab' },
  { icon: '🏏', group: 'Health', tags: 'cricket turf box sports match' },
  { icon: '⚽', group: 'Health', tags: 'football soccer turf sports' },
  { icon: '🏸', group: 'Health', tags: 'badminton court racket pickleball' },
  { icon: '🏊', group: 'Health', tags: 'swimming pool club sport' },
  { icon: '🧘', group: 'Health', tags: 'yoga meditation wellness spa' },
  { icon: '🦷', group: 'Health', tags: 'dentist dental care' },
  { icon: '👓', group: 'Health', tags: 'glasses optical lens eye' },
  { icon: '🩹', group: 'Health', tags: 'first aid bandage pharmacy' },

  // Utilities, Education & Home
  { icon: '📚', group: 'Life', tags: 'books education study college school tuition' },
  { icon: '💻', group: 'Life', tags: 'laptop macbook computer coding software' },
  { icon: '🏠', group: 'Life', tags: 'home rent house hostel pg room' },
  { icon: '🌐', group: 'Life', tags: 'internet wifi broadband data recharge' },
  { icon: '💡', group: 'Life', tags: 'electricity utility power bill light' },
  { icon: '🔋', group: 'Life', tags: 'recharge battery powerbank' },
  { icon: '☁️', group: 'Life', tags: 'cloud storage icloud google one subscription' },
  { icon: '🤖', group: 'Life', tags: 'ai chatgpt claude cursor api subscription' },
  { icon: '🎓', group: 'Life', tags: 'college exam fee university coaching' },
  { icon: '✏️', group: 'Life', tags: 'stationery pen notebook printout' },
  { icon: '🐾', group: 'Life', tags: 'pet dog cat food vet' },
  { icon: '🪴', group: 'Life', tags: 'plants garden home decor' },
  { icon: '🧺', group: 'Life', tags: 'laundry cleaning wash dryclean' },
  { icon: '🛋️', group: 'Life', tags: 'furniture room decor appliance' },
  { icon: '🔑', group: 'Life', tags: 'key deposit rent lock' },
  { icon: '❤️', group: 'Life', tags: 'charity donate family love' },
  { icon: '⭐', group: 'Life', tags: 'star favorite special misc' },
  { icon: '🔥', group: 'Life', tags: 'fire hot streak urgent' }
];
