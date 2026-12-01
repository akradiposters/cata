import { categories, freeDeliveryThreshold, normalize, quote, storefront } from './catalog.js';

const byId = id => document.getElementById(id);
const { products, deliveryByCity, promotions } = await storefront.load();
const productsById = new Map(products.map(product => [product.id, product]));
const currency = new Intl.NumberFormat('fr-MA', { maximumFractionDigits: 2 });
const money = amount => `${currency.format(amount / 100)} DH`;
const minPrice = product => Math.min(...product.variants.map(variant => variant.price));
const pageSize = 24;
const storageKey = 'akradi-cart-v1';
const grid = byId('poster-grid');
const productDialog = byId('product-dialog');
const cartDialog = byId('cart-dialog');
const format = byId('format');
const quantity = byId('quantity');

let category = '';
let visibleCount = pageSize;
let activeProduct;
let productTrigger;
let promotion;

function resolveLine(line) {
  const product = productsById.get(line?.productId);
  const variant = product?.variants.find(option => option.id === line.variantId);
  if (!variant || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99) return null;
  return { product, variant, quantity: line.quantity };
}

function loadCart() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    const lines = Array.isArray(saved) ? saved : [];
    return lines.filter((line, index) => resolveLine(line) && lines.findIndex(other =>
      other?.productId === line.productId && other?.variantId === line.variantId) === index)
      .map(({ productId, variantId, quantity }) => ({ productId, variantId, quantity }));
  } catch {
    return [];
  }
}

const cart = loadCart();

function saveCartState() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(cart));
  } catch {
    // The current tab can still use the cart when browser storage is unavailable.
  }
}

function saveCart() {
  saveCartState();
  renderCart();
}

function productCard(product) {
  const card = document.createElement('button');
  card.className = 'poster-card';
  card.type = 'button';
  const image = document.createElement('img');
  image.alt = '';
  image.loading = 'lazy';
  image.decoding = 'async';
  image.src = product.image;
  const info = document.createElement('span');
  info.className = 'card-info';
  const name = document.createElement('strong');
  name.textContent = product.name;
  const price = document.createElement('span');
  price.textContent = `Dès ${money(minPrice(product))}`;
  info.append(name, price);
  card.append(image, info);
  card.addEventListener('click', () => openProduct(product, card));
  return card;
}

function renderCatalog(reset = true) {
  const terms = normalize(byId('search').value).split(' ');
  const results = products.filter(product => {
    const searchable = normalize(`${product.name} ${product.id}`);
    return (!category || product.category === category) && terms.every(term => searchable.includes(term));
  });
  const start = reset ? 0 : grid.children.length;
  if (reset) grid.replaceChildren();
  grid.append(...results.slice(start, visibleCount).map(productCard));
  const displayed = Math.min(visibleCount, results.length);
  byId('result-count').textContent = results.length
    ? `${displayed} sur ${results.length} ${results.length === 1 ? 'poster' : 'posters'}`
    : 'Aucun poster trouvé.';
  byId('more').hidden = displayed === results.length;
}

const categoryFilters = new Map();
function selectCategory(id) {
  categoryFilters.get(category)?.setAttribute('aria-pressed', 'false');
  category = id;
  categoryFilters.get(category).setAttribute('aria-pressed', 'true');
  visibleCount = pageSize;
  renderCatalog();
}

for (const item of [{ id: '', label: 'Tous' }, ...categories]) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = item.label;
  button.setAttribute('aria-pressed', String(item.id === category));
  button.addEventListener('click', () => selectCategory(item.id));
  categoryFilters.set(item.id, button);
  byId('filters').append(button);
}

const categoryCovers = ['FOO-005', 'ANI-004', 'ART-002', 'CAR-003', 'BAR-006', 'RAP-003'];
categoryCovers.forEach((id, index) => {
  const link = document.createElement('a');
  link.className = 'category-card';
  link.href = '#collection';
  const image = document.createElement('img');
  image.src = productsById.get(id).image;
  image.alt = '';
  image.loading = 'lazy';
  image.decoding = 'async';
  const label = document.createElement('span');
  label.textContent = categories[index].label;
  link.append(image, label);
  link.addEventListener('click', () => {
    byId('search').value = '';
    selectCategory(categories[index].id);
  });
  byId('category-grid').append(link);
});

for (const id of ['ART-001', 'FOO-003', 'CAR-008', 'RAP-005']) {
  byId('selection-grid').append(productCard(productsById.get(id)));
}

const menu = byId('menu-toggle');
const nav = byId('navigation');
function setMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
  nav.classList.toggle('is-open', open);
}
menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') === 'false'));
nav.addEventListener('click', event => {
  if (event.target.closest('a')) setMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    setMenu(false);
    menu.focus();
  }
});
byId('search-toggle').addEventListener('click', () => {
  setMenu(false);
  byId('search').focus();
});

byId('search').addEventListener('input', () => {
  visibleCount = pageSize;
  renderCatalog();
});
byId('more').addEventListener('click', () => {
  const nextIndex = grid.children.length;
  visibleCount += pageSize;
  renderCatalog(false);
  grid.children[nextIndex]?.focus();
});

function openProduct(product, trigger) {
  activeProduct = product;
  productTrigger = trigger;
  byId('product-image').src = product.image;
  byId('product-image').alt = product.name;
  byId('product-title').textContent = product.name;
  byId('product-reference').textContent = product.id;
  format.replaceChildren(...product.variants.map((variant, index) => {
    const option = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'format';
    input.value = variant.id;
    input.checked = index === 0;
    const face = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = variant.id;
    const dimensions = document.createElement('small');
    dimensions.textContent = variant.dimensions;
    face.append(name, dimensions);
    option.append(input, face);
    return option;
  }));
  quantity.value = 1;
  updateProductPrice();
  productDialog.showModal();
}

function updateProductPrice() {
  const variant = activeProduct.variants.find(item => item.id === selectedFormat());
  byId('product-price').textContent = quantity.validity.valid
    ? money(variant.price * quantity.valueAsNumber)
    : money(variant.price);
  document.querySelector('[data-step="-1"]').disabled = quantity.valueAsNumber <= 1;
  document.querySelector('[data-step="1"]').disabled = quantity.valueAsNumber >= 99;
}

const selectedFormat = () => format.querySelector('input:checked').value;
format.addEventListener('change', updateProductPrice);
quantity.addEventListener('input', updateProductPrice);
document.querySelector('.quantity-control').addEventListener('click', event => {
  const step = Number(event.target.dataset.step);
  if (!step) return;
  const count = quantity.valueAsNumber || 1;
  quantity.value = Math.max(1, Math.min(99, count + step));
  updateProductPrice();
});

function updateCartCount() {
  const count = cart.reduce((sum, line) => sum + line.quantity, 0);
  byId('cart-count').textContent = count;
  byId('open-cart').setAttribute('aria-label', `Panier, ${count} article${count > 1 ? 's' : ''}`);
}

function renderCart() {
  const lines = cart.map(resolveLine);
  updateCartCount();
  byId('cart-summary').hidden = lines.length === 0;
  byId('shipping-progress').hidden = lines.length === 0;
  const items = byId('cart-items');
  items.replaceChildren();
  if (!lines.length) {
    byId('cart-feedback').hidden = true;
    items.textContent = 'Ton panier est vide.';
    return;
  }

  for (const [index, { product, variant, quantity: count }] of lines.entries()) {
    const row = document.createElement('div');
    row.className = 'cart-line';
    const image = document.createElement('img');
    image.src = product.image;
    image.alt = '';
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = product.name;
    const details = document.createElement('p');
    details.textContent = `${variant.id} · ${variant.dimensions} · ${money(variant.price)} / unité`;
    const controls = document.createElement('div');
    controls.className = 'line-controls';
    const input = document.createElement('input');
    input.type = 'number';
    input.min = 1;
    input.max = 99;
    input.step = 1;
    input.required = true;
    input.value = count;
    input.setAttribute('aria-label', `Quantité de ${product.name} ${variant.id}`);
    const amount = document.createElement('strong');
    amount.textContent = money(variant.price * count);
    input.addEventListener('change', () => {
      if (!input.validity.valid) {
        input.value = cart[index].quantity;
        return;
      }
      cart[index].quantity = input.valueAsNumber;
      amount.textContent = money(variant.price * input.valueAsNumber);
      updateCartCount();
      saveCartState();
      renderTotals();
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'text-button';
    remove.textContent = 'Retirer';
    remove.setAttribute('aria-label', `Retirer ${product.name} ${variant.id}`);
    remove.addEventListener('click', () => {
      cart.splice(index, 1);
      saveCart();
      (items.querySelectorAll('.text-button')[Math.min(index, cart.length - 1)] ??
        cartDialog.querySelector('[data-close]')).focus();
    });
    controls.append(input, amount, remove);
    info.append(title, details, controls);
    row.append(image, info);
    items.append(row);
  }
  renderTotals();
}

function renderTotals() {
  const city = normalize(byId('city').value);
  const delivery = Object.hasOwn(deliveryByCity, city) ? deliveryByCity[city] : null;
  const { subtotal, discount, shipping, total } = quote(cart.map(resolveLine), delivery, promotion);
  byId('subtotal').textContent = money(subtotal);
  byId('discount-row').hidden = discount === 0;
  byId('discount').textContent = `−${money(discount)}`;
  const net = subtotal - discount;
  const remaining = Math.max(0, freeDeliveryThreshold + 1 - net);
  byId('shipping-meter').max = freeDeliveryThreshold + 1;
  byId('shipping-meter').value = net;
  byId('shipping-message').textContent = remaining
    ? `Encore ${money(remaining)} pour la livraison offerte`
    : 'Livraison offerte';
  byId('delivery').textContent = shipping === null ? 'À définir' : shipping === 0 ? 'Offerte' : money(shipping);
  byId('total-label').textContent = shipping === null ? 'Total hors livraison' : 'Total';
  byId('total').textContent = money(total);
}

function showCart(message = '') {
  byId('cart-feedback').textContent = message;
  byId('cart-feedback').hidden = !message;
  cartDialog.showModal();
}

byId('open-cart').addEventListener('click', () => {
  setMenu(false);
  productTrigger = null;
  showCart();
});

byId('product-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!event.currentTarget.reportValidity()) return;
  const variantId = selectedFormat();
  const line = cart.find(item => item.productId === activeProduct.id && item.variantId === variantId);
  const combined = (line?.quantity ?? 0) + quantity.valueAsNumber;
  if (combined > 99) {
    quantity.setCustomValidity('Maximum 99 exemplaires de ce format dans le panier.');
    quantity.reportValidity();
    quantity.setCustomValidity('');
    return;
  }
  if (line) line.quantity = combined;
  else cart.push({ productId: activeProduct.id, variantId, quantity: combined });
  saveCart();
  productDialog.close();
  showCart('Poster ajouté au panier.');
});

byId('promotion-form').addEventListener('submit', event => {
  event.preventDefault();
  const code = normalize(byId('promotion-code').value);
  promotion = promotions.find(rule => normalize(rule.code) === code);
  byId('promotion-message').textContent = promotion ? 'Code appliqué.'
    : promotions.length ? 'Code invalide.' : 'Aucun code actif actuellement.';
  renderTotals();
});

byId('city').addEventListener('input', renderTotals);
byId('checkout-form').addEventListener('submit', event => {
  // Phase one has no order transport. Customer fields remain in the form.
  event.preventDefault();
});

for (const dialog of [productDialog, cartDialog]) {
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
}
cartDialog.addEventListener('close', () => {
  byId('checkout-form').reset();
  renderTotals();
  (productTrigger ?? byId('open-cart')).focus();
});

byId('year').textContent = new Date().getFullYear();
byId('starting-price').textContent = `À partir de ${money(Math.min(...products.map(minPrice)))}.`;
renderCatalog();
renderCart();
