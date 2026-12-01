export const categories = [
  { id: 'football', label: 'Football', count: 41, prefix: 'FOO' },
  { id: 'anime', label: 'Anime', count: 41, prefix: 'ANI' },
  { id: 'art-culture', label: 'Art & Culture', count: 41, prefix: 'ART' },
  { id: 'cars', label: 'Cars', count: 42, prefix: 'CAR' },
  { id: 'barber', label: 'Barber', count: 26, prefix: 'BAR' },
  { id: 'rappers', label: 'Rappers', count: 35, prefix: 'RAP' }
];

// Amounts are integer centimes throughout the storefront.
const formats = [
  { id: 'A5', dimensions: '14,8 × 21 cm', price: 5000 },
  { id: 'A4', dimensions: '22 × 32 cm', price: 8000 },
  { id: 'A3', dimensions: '32 × 42 cm', price: 12000 },
  { id: 'A2', dimensions: '40 × 60 cm', price: 25000 }
];

const products = categories.flatMap(category =>
  Array.from({ length: category.count }, (_, index) => {
    const number = index + 1;
    return {
      id: `${category.prefix}-${String(number).padStart(3, '0')}`,
      category: category.id,
      name: `${category.label} ${number}`,
      image: `thumbs/${category.id}/${number}.jpg`,
      variants: formats
    };
  })
);

// City keys use normalize(). Promotion rules use a code and a percentage.
const deliveryByCity = {};
const promotions = [];
export const freeDeliveryThreshold = 40000;

export const normalize = value =>
  value.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/\s+/g, ' ');

// The live adapter will provide catalog reads and an authoritative checkout endpoint.
export const storefront = {
  async load() {
    return { products, deliveryByCity, promotions };
  },
  submitOrder: null
};

export function quote(lines, delivery, promotion) {
  const subtotal = lines.reduce((sum, { variant, quantity }) => sum + variant.price * quantity, 0);
  const discount = promotion ? Math.round(subtotal * promotion.percent / 100) : 0;
  const net = subtotal - discount;
  const shipping = net > freeDeliveryThreshold ? 0 : delivery;
  return { subtotal, discount, shipping, total: net + (shipping ?? 0) };
}
