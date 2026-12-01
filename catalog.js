import { action, configured, rpc } from './api.js';

export const categories = [
  { id: 'football', label: 'Football', count: 41, prefix: 'FOO' },
  { id: 'anime', label: 'Anime', count: 41, prefix: 'ANI' },
  { id: 'art-culture', label: 'Art & Culture', count: 41, prefix: 'ART' },
  { id: 'cars', label: 'Cars', count: 42, prefix: 'CAR' },
  { id: 'barber', label: 'Barber', count: 26, prefix: 'BAR' },
  { id: 'rappers', label: 'Rappers', count: 35, prefix: 'RAP' }
];

// Amounts are integer centimes throughout the storefront.
export const formats = [
  { id: 'A5', dimensions: '14,8 × 21 cm', width_mm: 148, height_mm: 210, price: 5000, custom_price: 5000 },
  { id: 'A4', dimensions: '22 × 32 cm', width_mm: 220, height_mm: 320, price: 8000, custom_price: 8000 },
  { id: 'A3', dimensions: '32 × 42 cm', width_mm: 320, height_mm: 420, price: 12000, custom_price: 12000 },
  { id: 'A2', dimensions: '40 × 60 cm', width_mm: 400, height_mm: 600, price: 25000, custom_price: 25000 }
];

const products = categories.flatMap(category =>
  Array.from({ length: category.count }, (_, index) => {
    const number = index + 1;
    return {
      id: `${category.prefix}-${String(number).padStart(3, '0')}`,
      category: category.id,
      name: `${category.label} ${number}`,
      image: `thumbs/${category.id}/${number}.jpg`,
      variants: formats,
      featured: ['ART-001','FOO-003','CAR-008','RAP-005'].includes(
        `${category.prefix}-${String(number).padStart(3, '0')}`)
    };
  })
);

const promotions = [];
export const freeDeliveryThreshold = 40000;
export const defaults = {
  whatsapp: '212780873100', free_threshold: freeDeliveryThreshold, default_delivery: 3000, custom_enabled: true,
  max_file_bytes: 5000000, max_order_bytes: 20000000, max_photos: 20
};

export const normalize = value =>
  value.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/\s+/g, ' ');

export const storefront = {
  async load() {
    if (configured) {
      try { return { ...(await rpc('shop_catalog', {})), online: true }; }
      catch { /* The static catalogue stays available while Supabase is unreachable. */ }
    }
    return { products, categories, formats, promotions, settings: defaults, online: false };
  },
  submitOrder: configured ? form => action('checkout', form) : null,
  coupon: code => configured ? rpc('shop_coupon',{ coupon: code }) : null
};

export function quote(lines, delivery = defaults.default_delivery, promotion, threshold = freeDeliveryThreshold) {
  const subtotal = lines.reduce((sum, { variant, quantity }) => sum + variant.price * quantity, 0);
  const rules = Array.isArray(promotion) ? promotion : promotion ? [promotion] : [];
  const discount = Math.max(0, ...rules.map(rule => {
    const eligible = rule.product_ids?.length ? lines.filter(line => rule.product_ids.includes(line.product.id)) : lines;
    if (eligible.reduce((sum, line) => sum + line.quantity, 0) < (rule.min_quantity ?? 1)) return 0;
    const amount = eligible.reduce((sum, line) => sum + line.variant.price * line.quantity, 0);
    return Math.min(amount, rule.kind === 'fixed' ? rule.amount : Math.round(amount * (rule.amount ?? rule.percent) / 100));
  }));
  const net = subtotal - discount;
  const shipping = !lines.length || net > threshold ? 0 : (delivery ?? defaults.default_delivery);
  return { subtotal, discount, shipping, total: net + shipping };
}
