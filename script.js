import { defaults, normalize, quote, storefront } from './catalog.js';
import { checkPhotos, limitMessage, setupCustomizer, whatsappLink } from './customize.js';

const byId = id => document.getElementById(id);
const { products, categories, formats, promotions, settings, online } = await storefront.load();
const deliveryRate = settings.default_delivery ?? defaults.default_delivery;
const productsById = new Map(products.map(product => [product.id, product]));
const currency = new Intl.NumberFormat('fr-MA', { maximumFractionDigits: 2 });
const money = amount => `${currency.format(amount / 100)} DH`;
const minPrice = product => Math.min(...product.variants.map(variant => variant.price));
const pageSize = 24;
const storageKey = 'akradi-cart-v1';
const grid = byId('poster-grid');
const productDialog = byId('product-dialog');
const cartDialog = byId('cart-dialog');
const confirmationDialog = byId('order-confirmation');
const format = byId('format');
const quantity = byId('quantity');

let category = '';
let visibleCount = pageSize;
let activeProduct;
let productTrigger;
let coupon = '';
let couponRule = null;
let sending = false;
let lastRequest;

function resolveLine(line) {
  if (line?.file) {
    const format = formats.find(option => option.id === line.variantId);
    return { product: { name: 'Poster personnalisé', image: line.image },
      variant: { ...format, price: format.custom_price }, quantity: line.quantity };
  }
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
    localStorage.setItem(storageKey, JSON.stringify(cart.filter(line => !line.file)));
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
  name.textContent = product.is_new ? product.name + ' · Nouveau' : product.name;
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

const categoryCovers = { football: 'FOO-005', anime: 'ANI-004', 'art-culture': 'ART-002',
  cars: 'CAR-003', barber: 'BAR-006', rappers: 'RAP-003' };
categories.forEach(item => {
  const link = document.createElement('a');
  link.className = 'category-card';
  link.href = '#collection';
  const image = document.createElement('img');
  const cover = item.cover || productsById.get(categoryCovers[item.id])?.image ||
    products.find(product => product.category === item.id)?.image;
  image.alt = '';
  image.loading = 'lazy';
  image.decoding = 'async';
  const label = document.createElement('span');
  label.textContent = item.label;
  if (cover) { image.src = cover; link.append(image); }
  link.append(label);
  link.addEventListener('click', () => {
    byId('search').value = '';
    selectCategory(item.id);
  });
  byId('category-grid').append(link);
});

for (const product of products.filter(item => item.featured)) {
  byId('selection-grid').append(productCard(product));
}
byId('selection-grid').parentElement.hidden = !byId('selection-grid').children.length;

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
  if (!byId('custom-page').hidden) navigate('./#collection');
  byId('search').focus();
});

function route() {
  const custom = new URLSearchParams(location.search).has('personnalisation');
  byId('shop-home').hidden = custom;
  byId('custom-page').hidden = !custom;
  document.title = custom ? 'Créez votre poster — Akradi Posters' : 'Akradi Posters — Posters encadrés';
}

function navigate(href) {
  history.pushState(null, '', href);
  route();
  const target = document.getElementById(location.hash.slice(1));
  if (target) target.scrollIntoView();
  else window.scrollTo(0, 0);
}

document.addEventListener('click', event => {
  if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const href = event.target.closest('a')?.getAttribute('href');
  if (['?personnalisation','./','./#collection','./#accueil'].includes(href)) {
    event.preventDefault();
    navigate(href);
  }
});
window.addEventListener('popstate', route);
route();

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
  byId('product-description').textContent = product.description ?? '';
  byId('product-description').hidden = !product.description;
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
      if (cart[index].file) URL.revokeObjectURL(cart[index].image);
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
  const lines = cart.map(resolveLine);
  const activeRules = couponRule ? [...promotions,couponRule] : promotions;
  const { subtotal, discount, shipping, total } = quote(lines, deliveryRate, activeRules, settings.free_threshold);
  byId('subtotal').textContent = money(subtotal);
  byId('discount-row').hidden = discount === 0;
  byId('discount').textContent = `−${money(discount)}`;
  const net = subtotal - discount;
  const remaining = Math.max(0, settings.free_threshold + 1 - net);
  byId('shipping-meter').max = settings.free_threshold + 1;
  byId('shipping-meter').value = net;
  byId('shipping-message').textContent = remaining
    ? `Encore ${money(remaining)} pour la livraison offerte`
    : 'Livraison offerte';
  byId('delivery').textContent = shipping === 0 ? 'Offerte' : money(shipping);
  byId('total-label').textContent = 'Total';
  byId('total').textContent = money(total);
  byId('submit-order').disabled = !online || sending || !cart.length;
  const summary = lines.map(({ product, variant, quantity }) =>
    `${quantity} × ${product.name} · ${variant.id} : ${money(variant.price * quantity)}`).join('\n');
  byId('checkout-whatsapp').href = whatsappLink(settings.whatsapp,
    `Bonjour Akradi, je souhaite commander :\n${summary}\nTotal estimé : ${money(total)}, livraison comprise.${cart.some(line => line.file) ? '\nJe joins mes photos à ce message.' : ''}`);
  byId('checkout-whatsapp').textContent = cart.some(line => line.file) ? 'Envoyer mes photos sur WhatsApp' : 'Nous contacter sur WhatsApp';
  byId('order-help').href = byId('checkout-whatsapp').href;
  return { subtotal, discount, shipping, total, lines };
}

function showCart(message = '') {
  byId('cart-feedback').textContent = message;
  byId('cart-feedback').hidden = !message;
  cartDialog.showModal();
}

function orderError(message = '') {
  const feedback = byId('order-error');
  feedback.textContent = message;
  feedback.hidden = !message;
  byId('order-help').hidden = !message;
}

function setOrderPending(pending) {
  sending = pending;
  byId('cart-items').inert = pending;
  byId('promotion-form').inert = pending;
  byId('checkout-form').setAttribute('aria-busy', String(pending));
  for (const field of byId('checkout-form').querySelectorAll('input, textarea')) field.disabled = pending;
  cartDialog.querySelector('[data-close]').disabled = pending;
  byId('order-spinner').hidden = !pending;
  byId('submit-order-label').textContent = pending ? 'Enregistrement de votre commande…'
    : byId('order-error').hidden ? 'Envoyer la commande' : 'Réessayer';
  byId('submit-order').disabled = pending || !online || !cart.length;
  byId('checkout-status').textContent = pending ? 'Enregistrement de votre commande…' : checkoutNotice;
}

function confirmedReference(saved, total) {
  const reference = typeof saved?.reference === 'string' ? saved.reference.trim() : '';
  const amount = saved?.total;
  const validAmount = typeof amount === 'number' || (typeof amount === 'string' && /^\d+$/.test(amount));
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._ /-]{0,99}$/u.test(reference) ||
      !validAmount || !Number.isSafeInteger(Number(amount)) || Number(amount) !== total) throw new Error('unavailable');
  return reference;
}

function showConfirmation(reference, { lines, subtotal, discount, shipping, total }) {
  byId('confirmation-reference').textContent = reference;
  byId('confirmation-items').replaceChildren(...lines.map(({ product, variant, quantity }) => {
    const item = document.createElement('li');
    const info = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = product.name;
    const details = document.createElement('span');
    details.textContent = `${variant.id} · ${variant.dimensions} · Quantité : ${quantity}`;
    const totalPrice = document.createElement('strong');
    totalPrice.textContent = money(variant.price * quantity);
    info.append(name, details);
    item.append(info, totalPrice);
    return item;
  }));
  byId('confirmation-subtotal').textContent = money(subtotal);
  byId('confirmation-discount').textContent = discount ? `−${money(discount)}` : money(0);
  byId('confirmation-delivery').textContent = shipping ? money(shipping) : 'Offerte · ' + money(0);
  byId('confirmation-total').textContent = money(total);
  byId('confirmation-whatsapp').href = whatsappLink(settings.whatsapp, `Bonjour Akradi Posters, au sujet de ma commande ${reference}.`);
  cartDialog.close();
  confirmationDialog.scrollTop = 0;
  confirmationDialog.showModal();
  byId('confirmation-title').focus({ preventScroll: true });
}

setupCustomizer({ formats, settings, money,
  existingFiles: () => cart.filter(line => line.file).map(line => line.file),
  add: items => {
    productTrigger = byId('custom-pick');
    cart.push(...items.map(item => ({ ...item, productId: null })));
    saveCart();
    showCart('Posters personnalisés ajoutés au panier.');
    return true;
  }
});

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

byId('promotion-form').addEventListener('submit', async event => {
  event.preventDefault();
  const trigger = event.currentTarget.querySelector('button');
  const code = byId('promotion-code').value.trim().toUpperCase();
  const message = byId('promotion-message');
  trigger.disabled = true;
  try {
    couponRule = online && /^[A-Z0-9-]{1,40}$/.test(code) ? await storefront.coupon(code) : null;
    coupon = couponRule ? code : '';
    const eligible = cart.filter(line => !couponRule?.product_ids.length || couponRule.product_ids.includes(line.productId));
    const units = eligible.reduce((sum,line) => sum + line.quantity,0);
    message.textContent = couponRule
      ? units < couponRule.min_quantity ? `Ce code requiert ${couponRule.min_quantity} posters éligibles.` : 'Code pris en compte dans le calcul.'
      : online ? 'Code invalide ou expiré.' : 'Les codes sont indisponibles hors ligne.';
    renderTotals();
  } catch { message.textContent = 'La vérification du code est indisponible.'; }
  finally { trigger.disabled = false; }
});

byId('checkout-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!online || sending || !cart.length || !form.reportValidity()) return;
  const receipt = renderTotals();
  const { total } = receipt;
  const files = cart.filter(line => line.file).map(line => line.file);
  const error = checkPhotos(files, settings);
  if (error) { orderError(error); setOrderPending(false); return; }
  if (cart.length > 100 || cart.reduce((sum, line) => sum + line.quantity, 0) > 500) {
    orderError('Ce panier est trop volumineux. Contactez-nous sur WhatsApp.');
    setOrderPending(false);
    return;
  }
  const customer = Object.fromEntries(new FormData(form));
  const lines = cart.map(({ productId, variantId, quantity }) => ({ productId, variantId, quantity }));
  const order = { customer, lines, coupon, total };
  const signature = JSON.stringify([order, cart.map(line => line.id ?? null)]);
  if (lastRequest?.signature !== signature) lastRequest = { signature, key: crypto.randomUUID() };
  const upload = new FormData();
  upload.append('order', JSON.stringify({ ...order, key: lastRequest.key }));
  cart.forEach((line, index) => { if (line.file) upload.append('photo-' + index, line.file); });
  orderError();
  setOrderPending(true);
  let reference;
  try {
    reference = confirmedReference(await storefront.submitOrder(upload), total);
  } catch (error) {
    const messages = {
      photo_limits: limitMessage, storage_full: 'Le transfert est momentanément indisponible. Envoyez vos photos sur WhatsApp.',
      price_changed: 'Le total a changé. Actualisez la page ou contactez-nous pour vérifier le nouveau prix.',
      rate_limit: 'Trop de tentatives. Réessayez dans quelques minutes ou contactez-nous sur WhatsApp.',
      invalid_order: 'Vérifiez le panier et vos coordonnées avant de réessayer.',
      invalid_photo: 'Une photo est illisible ou dans un format non accepté.',
      unknown_delivery: 'Le tarif de livraison est indisponible. Contactez-nous sur WhatsApp.',
      request_conflict: 'Cette tentative ne correspond plus à la commande précédente. Contactez-nous sur WhatsApp pour la vérifier.'
    };
    orderError(messages[error.message] ?? 'L’enregistrement n’a pas pu être confirmé. Réessayez avec le même panier ou contactez-nous sur WhatsApp.');
  } finally {
    setOrderPending(false);
  }
  if (reference) {
    for (const line of cart) if (line.file) URL.revokeObjectURL(line.image);
    cart.length = 0;
    coupon = '';
    couponRule = null;
    lastRequest = null;
    form.reset();
    byId('promotion-form').reset();
    byId('promotion-message').textContent = '';
    saveCart();
    showConfirmation(reference, receipt);
  }
});

for (const dialog of [productDialog, cartDialog]) {
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
}
cartDialog.addEventListener('close', () => {
  byId('checkout-form').reset();
  orderError();
  setOrderPending(false);
  renderTotals();
  if (!confirmationDialog.open) (productTrigger ?? byId('open-cart')).focus();
});
cartDialog.addEventListener('cancel', event => { if (sending) event.preventDefault(); });
byId('checkout').querySelector('summary').addEventListener('click', event => { if (sending) event.preventDefault(); });
byId('continue-shopping').addEventListener('click', () => {
  confirmationDialog.close();
  navigate('./#collection');
});
confirmationDialog.addEventListener('close', () => byId('open-cart').focus({ preventScroll: true }));

byId('year').textContent = new Date().getFullYear();
byId('starting-price').textContent = products.length ? `À partir de ${money(Math.min(...products.map(minPrice)))}.` : '';
if (formats.length) {
  const startingPrice = byId('custom-starting-price');
  startingPrice.textContent = `À partir de ${money(Math.min(...formats.map(format => format.custom_price)))}`;
  startingPrice.hidden = false;
}
byId('free-threshold').textContent = money(settings.free_threshold);
for (const price of document.querySelectorAll('[data-delivery-rate]')) price.textContent = money(deliveryRate);
for (const threshold of document.querySelectorAll('[data-delivery-threshold]')) threshold.textContent = money(settings.free_threshold);
const checkoutNotice = online
  ? `Livraison partout au Maroc : ${money(deliveryRate)}. Offerte au-delà de ${money(settings.free_threshold)} après remise.`
  : 'La commande en ligne est indisponible. Vous pouvez nous contacter sur WhatsApp.';
byId('checkout-status').textContent = checkoutNotice;
for (const link of document.querySelectorAll('a[href="https://wa.me/212780873100"]')) {
  link.href = 'https://wa.me/' + settings.whatsapp;
}
if (settings.whatsapp !== '212780873100') {
  const phone = '+' + settings.whatsapp;
  byId('contact-phone').href = 'tel:' + phone;
  byId('contact-phone').textContent = phone;
}
renderCatalog();
renderCart();
