export const ICON_GROUPS = ['All', 'Money', 'Food', 'Travel', 'Shop', 'Fun', 'Health', 'Life'];

export const ICON_CATALOG = [
  // Finance & Banking
  { icon: 'credit-card', group: 'Money', label: 'Card', tags: 'card credit debit bank visa mastercard' },
  { icon: 'banknote', group: 'Money', label: 'Cash', tags: 'cash dollar bill notes paper money rupee' },
  { icon: 'landmark', group: 'Money', label: 'Bank', tags: 'bank account savings vault' },
  { icon: 'zap', group: 'Money', label: 'UPI / Instant', tags: 'upi instant lightning fast zap electricity' },
  { icon: 'qr-code', group: 'Money', label: 'QR Pay', tags: 'upi qr scan pay gpay phonepe paytm' },
  { icon: 'nfc', group: 'Money', label: 'Tap to Pay', tags: 'tap contactless nfc apple pay google pay card' },
  { icon: 'coins', group: 'Money', label: 'Coins', tags: 'coin change gold token crypto' },
  { icon: 'smartphone', group: 'Money', label: 'Mobile Wallet', tags: 'phone mobile wallet gpay phonepe paytm fampay' },
  { icon: 'gem', group: 'Money', label: 'Wealth', tags: 'diamond wealth luxury investment gem' },
  { icon: 'wallet', group: 'Money', label: 'Wallet', tags: 'wallet money bag salary income allowance bonus purse pocket' },
  { icon: 'hand-coins', group: 'Money', label: 'Allowance', tags: 'salary allowance payout cash income lend' },
  { icon: 'circle-dollar-sign', group: 'Money', label: 'Currency', tags: 'money expense spend currency dollar forex' },
  { icon: 'trending-up', group: 'Money', label: 'Investments', tags: 'stocks chart invest trading mutual fund profit' },
  { icon: 'chart-column', group: 'Money', label: 'Budget', tags: 'analytics portfolio budget graph' },
  { icon: 'receipt-text', group: 'Money', label: 'Receipt', tags: 'receipt bill invoice tax' },
  { icon: 'piggy-bank', group: 'Money', label: 'Savings', tags: 'piggy bank save savings' },
  { icon: 'vault', group: 'Money', label: 'Vault / FD', tags: 'vault safe fd fixed deposit reserve' },
  { icon: 'lock-keyhole', group: 'Money', label: 'Emergency Fund', tags: 'safe lock emergency fund security' },
  { icon: 'id-card', group: 'Money', label: 'Membership', tags: 'id card membership pan aadhar' },
  { icon: 'handshake', group: 'Money', label: 'Split', tags: 'split lend borrow deal settle' },

  // Food & Dining
  { icon: 'utensils', group: 'Food', label: 'Dining', tags: 'burger fast food dining restaurant meal lunch dinner' },
  { icon: 'pizza', group: 'Food', label: 'Pizza', tags: 'pizza slice cheese party' },
  { icon: 'coffee', group: 'Food', label: 'Coffee & Tea', tags: 'coffee tea cafe chai latte starbucks' },
  { icon: 'shopping-cart', group: 'Food', label: 'Groceries', tags: 'groceries supermarket cart blinkit zepto instamart' },
  { icon: 'sandwich', group: 'Food', label: 'Snacks & Subs', tags: 'sandwich sub fries burger snacks breakfast' },
  { icon: 'soup', group: 'Food', label: 'Noodles & Bowls', tags: 'noodles ramen maggi bowl soup chinese' },
  { icon: 'utensils-crossed', group: 'Food', label: 'Tiffin & Thali', tags: 'bento lunch tiffin meal mess curry rice thali' },
  { icon: 'salad', group: 'Food', label: 'Salad & Bowl', tags: 'salad healthy diet bowl' },
  { icon: 'croissant', group: 'Food', label: 'Bakery', tags: 'croissant bakery puff bread' },
  { icon: 'ice-cream-cone', group: 'Food', label: 'Ice Cream', tags: 'ice cream dessert sweet' },
  { icon: 'donut', group: 'Food', label: 'Donuts', tags: 'donut pastry sweet snack' },
  { icon: 'cake-slice', group: 'Food', label: 'Cake', tags: 'cake birthday bakery celebration dessert' },
  { icon: 'cookie', group: 'Food', label: 'Sweets & Cookies', tags: 'chocolate candy cookie sweet snack' },
  { icon: 'cup-soda', group: 'Food', label: 'Drinks & Boba', tags: 'boba bubble tea cold coffee shake soda juice cola' },
  { icon: 'beer', group: 'Food', label: 'Pub & Beer', tags: 'beer drinks pub bar' },
  { icon: 'martini', group: 'Food', label: 'Lounge & Wine', tags: 'wine cocktails dine party club' },
  { icon: 'apple', group: 'Food', label: 'Fruits', tags: 'fruits apple fresh produce' },
  { icon: 'carrot', group: 'Food', label: 'Vegetables', tags: 'vegetables veggies produce groceries' },
  { icon: 'milk', group: 'Food', label: 'Dairy', tags: 'milk dairy morning' },
  { icon: 'drumstick', group: 'Food', label: 'Meat & Protein', tags: 'chicken meat protein dinner' },
  { icon: 'fish', group: 'Food', label: 'Seafood', tags: 'fish seafood dinner' },
  { icon: 'egg', group: 'Food', label: 'Breakfast', tags: 'eggs breakfast cooking' },

  // Transport & Travel
  { icon: 'fuel', group: 'Travel', label: 'Fuel', tags: 'fuel petrol diesel gas station' },
  { icon: 'car-taxi-front', group: 'Travel', label: 'Cab & Auto', tags: 'cab taxi uber ola auto rickshaw rapido' },
  { icon: 'car', group: 'Travel', label: 'Car & Toll', tags: 'car drive parking toll' },
  { icon: 'motorbike', group: 'Travel', label: 'Scooter & Moto', tags: 'scooter bike two wheeler activa motorcycle ride' },
  { icon: 'bus', group: 'Travel', label: 'Bus & Transit', tags: 'bus brts transit ticket' },
  { icon: 'tram-front', group: 'Travel', label: 'Metro', tags: 'metro train subway commute' },
  { icon: 'train-front', group: 'Travel', label: 'Railways', tags: 'train railway irctc ticket' },
  { icon: 'plane', group: 'Travel', label: 'Flights', tags: 'flight airplane airport trip vacation' },
  { icon: 'hotel', group: 'Travel', label: 'Hotels & Stays', tags: 'hotel stay resort airbnb booking' },
  { icon: 'umbrella', group: 'Travel', label: 'Beach & Holiday', tags: 'beach holiday vacation trip' },
  { icon: 'mountain', group: 'Travel', label: 'Mountains & Trek', tags: 'mountains trek trip' },
  { icon: 'tent', group: 'Travel', label: 'Camping', tags: 'camping tent outdoor trip' },
  { icon: 'luggage', group: 'Travel', label: 'Luggage', tags: 'luggage tour travel bag' },
  { icon: 'person-cycling', group: 'Travel', label: 'Cycling', tags: 'bicycle bike cycle ride' },
  { icon: 'circle-letter-p', group: 'Travel', label: 'Parking', tags: 'parking toll fastag' },
  { icon: 'wrench', group: 'Travel', label: 'Repair & Service', tags: 'repair service mechanic garage' },
  { icon: 'map', group: 'Travel', label: 'Maps & Tours', tags: 'map tour guide explore' },
  { icon: 'compass', group: 'Travel', label: 'Explore', tags: 'compass explore travel' },

  // Retail & Personal Care
  { icon: 'shopping-bag', group: 'Shop', label: 'Shopping', tags: 'shopping bags mall retail amazon flipkart' },
  { icon: 'shirt', group: 'Shop', label: 'Apparel', tags: 'clothes shirt jacket hoodie winter wear fashion apparel' },
  { icon: 'footprints', group: 'Shop', label: 'Footwear', tags: 'shoes sneakers footwear kicks' },
  { icon: 'glasses', group: 'Shop', label: 'Eyewear', tags: 'sunglasses glasses optical lens accessories style' },
  { icon: 'watch', group: 'Shop', label: 'Watches', tags: 'watch smartwatch gadget luxury' },
  { icon: 'backpack', group: 'Shop', label: 'Backpacks', tags: 'backpack bag college gear' },
  { icon: 'sparkles', group: 'Shop', label: 'Beauty', tags: 'cosmetics skincare beauty grooming' },
  { icon: 'scissors', group: 'Shop', label: 'Salon', tags: 'haircut barber salon grooming' },
  { icon: 'gift', group: 'Shop', label: 'Gifts', tags: 'gift present birthday surprise envelope shagun' },
  { icon: 'package', group: 'Shop', label: 'Packages', tags: 'package parcel delivery courier' },
  { icon: 'tag', group: 'Shop', label: 'Deals', tags: 'sale discount deal offer' },
  { icon: 'badge-percent', group: 'Shop', label: 'Promos', tags: 'promo discount cashback coupon offer' },
  { icon: 'crown', group: 'Shop', label: 'Jewelry & Luxury', tags: 'jewelry ring gold silver luxury' },
  { icon: 'droplets', group: 'Shop', label: 'Personal Care', tags: 'personal care toiletries lotion' },

  // Media & Recreation
  { icon: 'clapperboard', group: 'Fun', label: 'Movies', tags: 'movies cinema theatre pvr netflix' },
  { icon: 'gamepad-2', group: 'Fun', label: 'Gaming', tags: 'gaming playstation steam xbox valorant' },
  { icon: 'headphones', group: 'Fun', label: 'Music', tags: 'music spotify apple music audio concert' },
  { icon: 'ticket', group: 'Fun', label: 'Events & Tickets', tags: 'tickets event show bookmyshow standup' },
  { icon: 'popcorn', group: 'Fun', label: 'Cinema Snacks', tags: 'popcorn theatre snacks movie' },
  { icon: 'dices', group: 'Fun', label: 'Board Games', tags: 'board games party hangout club' },
  { icon: 'trophy', group: 'Fun', label: 'Sports & Turf', tags: 'bowling arcade turf outing sports match' },
  { icon: 'eighth-notes', group: 'Fun', label: 'Gigs & Audio', tags: 'instrument guitar music gig' },
  { icon: 'palette', group: 'Fun', label: 'Art & Design', tags: 'art craft hobby painting design' },
  { icon: 'camera', group: 'Fun', label: 'Photography', tags: 'camera photography lens film' },
  { icon: 'party-popper', group: 'Fun', label: 'Celebrations', tags: 'party celebration festival club' },
  { icon: 'joystick', group: 'Fun', label: 'Arcade', tags: 'arcade retro game' },
  { icon: 'tv', group: 'Fun', label: 'Streaming & TV', tags: 'tv streaming ott youtube premium' },
  { icon: 'drama', group: 'Fun', label: 'Shows & Theatre', tags: 'festival fair carnival event theatre' },

  // Health & Sports
  { icon: 'pill', group: 'Health', label: 'Medicine', tags: 'medicine pharmacy doctor pills medical' },
  { icon: 'dumbbell', group: 'Health', label: 'Gym & Fitness', tags: 'gym workout fitness weights protein' },
  { icon: 'hospital', group: 'Health', label: 'Hospital', tags: 'hospital clinic checkup dentist' },
  { icon: 'stethoscope', group: 'Health', label: 'Doctor', tags: 'doctor consultation health lab' },
  { icon: 'activity', group: 'Health', label: 'Sports & Cardio', tags: 'cricket football soccer badminton turf sport workout' },
  { icon: 'waves-horizontal', group: 'Health', label: 'Swimming', tags: 'swimming pool club sport' },
  { icon: 'heart-pulse', group: 'Health', label: 'Wellness & Yoga', tags: 'yoga meditation wellness spa health' },
  { icon: 'face-slightly-smiling', group: 'Health', label: 'Dental Care', tags: 'dentist dental care' },
  { icon: 'bandage', group: 'Health', label: 'First Aid', tags: 'first aid bandage pharmacy' },
  { icon: 'heart', group: 'Health', label: 'Charity & Family', tags: 'charity donate family love health' },
  { icon: 'shield-check', group: 'Health', label: 'Insurance', tags: 'insurance protection health cover' },

  // Utilities, Education & Home
  { icon: 'book-open', group: 'Life', label: 'Education', tags: 'books education study college school tuition' },
  { icon: 'laptop', group: 'Life', label: 'Tech & Work', tags: 'laptop macbook computer coding software' },
  { icon: 'house', group: 'Life', label: 'Home & Rent', tags: 'home rent house hostel pg room' },
  { icon: 'wifi', group: 'Life', label: 'Internet & Wi-Fi', tags: 'internet wifi broadband data recharge' },
  { icon: 'lightbulb', group: 'Life', label: 'Electricity', tags: 'electricity utility power bill light' },
  { icon: 'battery-charging', group: 'Life', label: 'Recharge & Power', tags: 'recharge battery powerbank' },
  { icon: 'cloud', group: 'Life', label: 'Cloud Storage', tags: 'cloud storage icloud google one subscription' },
  { icon: 'bot', group: 'Life', label: 'AI & Subscriptions', tags: 'ai chatgpt claude cursor api subscription' },
  { icon: 'graduation-cap', group: 'Life', label: 'College & Fees', tags: 'college exam fee university coaching' },
  { icon: 'pencil', group: 'Life', label: 'Stationery', tags: 'stationery pen notebook printout' },
  { icon: 'paw-print', group: 'Life', label: 'Pets', tags: 'pet dog cat food vet' },
  { icon: 'sprout', group: 'Life', label: 'Plants & Savings', tags: 'plants garden home decor savings' },
  { icon: 'washing-machine', group: 'Life', label: 'Laundry', tags: 'laundry cleaning wash dryclean' },
  { icon: 'armchair', group: 'Life', label: 'Furniture', tags: 'furniture room decor appliance' },
  { icon: 'key-round', group: 'Life', label: 'Deposits & Keys', tags: 'key deposit rent lock' },
  { icon: 'plug-zap', group: 'Life', label: 'Utilities', tags: 'utilities power plug bill' },
  { icon: 'star', group: 'Life', label: 'Favorites', tags: 'star favorite special misc' },
  { icon: 'flame', group: 'Life', label: 'Urgent & Streaks', tags: 'fire hot streak urgent' }
];

export const CATALOG_ICON_KEYS = new Set(ICON_CATALOG.map((item) => item.icon));

// Extra UI/analytics icon keys rendered via AppIcon outside ICON_CATALOG.
export const SYSTEM_ICON_KEYS = new Set([
  'arrow-up-right',
  'arrow-down-left',
  'arrow-left-right',
  'repeat',
  'receipt',
  'sunrise',
  'sun',
  'sunset',
  'moon',
  'scale',
  'file-text',
  'calendar',
  'search',
  'volume-2',
  'volume-x',
  'wifi-off',
  'hard-drive',
  'globe'
]);

// Map legacy saved emoji icons (stripped of U+FE0F variation selector) to crisp Lucide icon IDs.
export const LEGACY_EMOJI_TO_ICON_ID = {
  // Money
  '💳': 'credit-card',
  '💵': 'banknote',
  '🏦': 'landmark',
  '⚡': 'zap',
  '🪙': 'coins',
  '📱': 'smartphone',
  '💎': 'gem',
  '💰': 'wallet',
  '👛': 'wallet',
  '🏧': 'landmark',
  '💸': 'arrow-up-right',
  '📈': 'trending-up',
  '📊': 'chart-column',
  '🧾': 'receipt-text',
  '🐖': 'piggy-bank',
  '🧧': 'gift',
  '💹': 'trending-up',
  '🔐': 'lock-keyhole',
  '🪪': 'id-card',
  '🤝': 'handshake',

  // Food
  '🍔': 'utensils',
  '🍕': 'pizza',
  '☕': 'coffee',
  '🛒': 'shopping-cart',
  '🍟': 'sandwich',
  '🌮': 'sandwich',
  '🍜': 'soup',
  '🍱': 'utensils-crossed',
  '🍛': 'utensils-crossed',
  '🥗': 'salad',
  '🥪': 'sandwich',
  '🥐': 'croissant',
  '🍦': 'ice-cream-cone',
  '🍩': 'donut',
  '🎂': 'cake-slice',
  '🍫': 'cookie',
  '🧋': 'cup-soda',
  '🥤': 'cup-soda',
  '🍺': 'beer',
  '🍷': 'martini',
  '🍎': 'apple',
  '🥛': 'milk',
  '🍗': 'drumstick',
  '🍳': 'egg',

  // Travel
  '⛽': 'fuel',
  '🚕': 'car-taxi-front',
  '🛺': 'car-taxi-front',
  '🚗': 'car',
  '🛵': 'motorbike',
  '🏍': 'motorbike',
  '🚌': 'bus',
  '🚇': 'tram-front',
  '🚆': 'train-front',
  '✈': 'plane',
  '🏨': 'hotel',
  '🏖': 'umbrella',
  '⛰': 'mountain',
  '🧳': 'luggage',
  '🚲': 'person-cycling',
  '🅿': 'circle-letter-p',
  '🛠': 'wrench',
  '🗺': 'map',

  // Shop
  '🛍': 'shopping-bag',
  '👕': 'shirt',
  '👟': 'footprints',
  '🧥': 'shirt',
  '🕶': 'glasses',
  '⌚': 'watch',
  '🎒': 'backpack',
  '💄': 'sparkles',
  '💈': 'scissors',
  '🎁': 'gift',
  '📦': 'package',
  '🏷': 'tag',
  '💍': 'crown',
  '🧴': 'droplets',

  // Fun
  '🎬': 'clapperboard',
  '🎮': 'gamepad-2',
  '🎧': 'headphones',
  '🎟': 'ticket',
  '🍿': 'popcorn',
  '🎲': 'dices',
  '🎳': 'trophy',
  '🎸': 'eighth-notes',
  '🎨': 'palette',
  '📷': 'camera',
  '🎉': 'party-popper',
  '🕹': 'joystick',
  '📺': 'tv',
  '🎪': 'drama',

  // Health
  '💊': 'pill',
  '🏋': 'dumbbell',
  '🏥': 'hospital',
  '🩺': 'stethoscope',
  '🏏': 'activity',
  '⚽': 'activity',
  '🏸': 'activity',
  '🏊': 'waves-horizontal',
  '🧘': 'heart-pulse',
  '🦷': 'face-slightly-smiling',
  '👓': 'glasses',
  '🩹': 'bandage',

  // Life & System
  '📚': 'book-open',
  '💻': 'laptop',
  '🏠': 'house',
  '🌐': 'wifi',
  '💡': 'lightbulb',
  '🔋': 'battery-charging',
  '☁': 'cloud',
  '🤖': 'bot',
  '🎓': 'graduation-cap',
  '✏': 'pencil',
  '🐾': 'paw-print',
  '🪴': 'sprout',
  '🧺': 'washing-machine',
  '🛋': 'armchair',
  '🔑': 'key-round',
  '❤': 'heart',
  '⭐': 'star',
  '🔥': 'flame',
  '🌱': 'sprout',
  '🔁': 'repeat',
  '🌅': 'sunrise',
  '☀': 'sun',
  '🌆': 'sunset',
  '🌙': 'moon',
  '🛡': 'shield-check',
  '⚖': 'scale',
  '📄': 'file-text',
  '⇄': 'arrow-left-right'
};

export function normalizeLegacyEmoji(value) {
  return String(value || '')
    .replace(/\uFE0F/g, '')
    .trim();
}

const ICON_KEY_ALIASES = {
  'bar-chart-3': 'chart-column',
  bike: 'person-cycling',
  'circle-parking': 'circle-letter-p',
  music: 'eighth-notes',
  waves: 'waves-horizontal',
  smile: 'face-slightly-smiling'
};

/**
 * Resolves any saved icon string (modern Lucide key or legacy emoji) into a known Lucide icon key,
 * returning `null` for user-entered custom emojis outside the built-in map, or `fallback` when empty.
 */
export function resolveIconKey(rawIcon, fallback = 'circle-dollar-sign') {
  const raw = String(rawIcon || '').trim();
  if (!raw) return fallback;
  const lower = ICON_KEY_ALIASES[raw.toLowerCase()] || raw.toLowerCase();
  if (CATALOG_ICON_KEYS.has(lower) || SYSTEM_ICON_KEYS.has(lower)) return lower;
  const stripped = normalizeLegacyEmoji(raw);
  if (LEGACY_EMOJI_TO_ICON_ID[stripped]) return LEGACY_EMOJI_TO_ICON_ID[stripped];
  return null;
}

export function isKnownIconValue(rawIcon) {
  return Boolean(String(rawIcon || '').trim()) && resolveIconKey(rawIcon, '') !== null;
}
