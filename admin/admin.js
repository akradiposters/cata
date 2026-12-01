import { action, api, configured, rpc } from '../api.js';
import { supabase } from '../config.js';
import { defaults } from '../catalog.js';
import { dhInput, money, toCents } from './money.js';

const $ = id => document.getElementById(id);
const panel = $('panel');
const states = ['nouvelle','confirmée','en préparation','expédiée','livrée','annulée'];
const date = value => new Date(value).toLocaleString('fr-MA', { timeZone:'Africa/Casablanca' });
let session, refreshTimer, tab, generation = 0;
const orderKinds = { classic: 'Classique', custom: 'Personnalisée', mixed: 'Mixte' };
const defaultOrderFilter = { search: '', status: '', kind: '', archive: 'active', test: '', page: 0 };
let orderFilter = { ...defaultOrderFilter };
let productFilter = { search: '', page: 0 };

function el(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function status(message = '') {
  $('status').textContent = message;
  $('status').hidden = !message;
}

function button(text, handler, className = 'secondary') {
  const node = el('button', text, className);
  node.type = 'button';
  node.addEventListener('click', async () => {
    node.disabled = true;
    try { await handler(); }
    catch (error) {
      if (orderDialog.open && orderDialog.contains(node)) detailMessage(errorMessage(error));
      else status(errorMessage(error));
    }
    finally { node.disabled = false; }
  });
  return node;
}

function errorMessage(error) {
  const text = {
    invalid_money: 'Saisissez un montant positif ou nul, avec deux décimales au maximum.',
    order_not_closed: 'Seules les commandes livrées ou annulées peuvent être anonymisées.',
    remove_photos_first: 'Supprimez d’abord les photos de cette commande.',
    storage_full: 'Le seuil de stockage est atteint. Libérez de l’espace avant de réessayer.',
    forbidden: 'Votre session a expiré ou vous n’avez plus accès à cette opération.'
  };
  return text[error.message] ?? 'Action indisponible. Vérifiez les champs, la session et la connexion Supabase.';
}

const read = (table, query = {}) => request(table, query);
function request(table, query, method = 'GET', body) {
  return api('/rest/v1/' + table + '?' + new URLSearchParams(query), {
    method, body, token: session.access_token
  });
}
const patch = (table, id, body) => request(table, { id: 'eq.' + id }, 'PATCH', body);
const secured = (name, body) => action(name, body, session.access_token);

function card(title, ...children) {
  const node = el('section', '', 'admin-card');
  node.append(el('h2', title), ...children);
  return node;
}

function field(name, title, value = '', type = 'text', options) {
  const label = el('label', title);
  const input = el(options ? 'select' : type === 'textarea' ? 'textarea' : 'input');
  if (options) input.replaceChildren(...options.map(([key, text]) => new Option(text, key)));
  else if (type !== 'textarea') input.type = type;
  input.name = name;
  if (type === 'checkbox') input.checked = Boolean(value);
  else if (type !== 'file') input.value = value ?? '';
  if (type === 'number') { input.min = 0; input.step = 1; }
  label.append(input);
  return label;
}

function amountField(name, title, cents, optional = false) {
  const label = field(name, title, dhInput(cents));
  const input = label.querySelector('input');
  const unit = el('span', 'DH', 'amount-unit');
  input.inputMode = 'decimal';
  input.required = !optional;
  input.dataset.amount = 'dh';
  input.addEventListener('input', () => input.setCustomValidity(''));
  label.append(group('amount-field', input, unit));
  return label;
}

function editor(fields, submit, save) {
  const form = el('form', '', 'admin-form');
  const trigger = el('button', submit, 'primary');
  form.append(...fields, trigger);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    for (const input of form.querySelectorAll('[data-amount="dh"]')) {
      if (!input.required && input.value === '') continue;
      try { toCents(input.value); }
      catch (error) {
        input.setCustomValidity(errorMessage(error));
        input.reportValidity();
        return;
      }
    }
    trigger.disabled = true;
    try {
      const values = Object.fromEntries(new FormData(form));
      const result = await save(values, form);
      status(typeof result === 'string' ? result : 'Modifications enregistrées.');
    } catch (error) { status(errorMessage(error)); }
    finally { trigger.disabled = false; }
  });
  return form;
}

function details(label, child, className = '') {
  const node = el('details', '', className);
  const summary = el('summary');
  summary.append(label);
  node.append(summary, child);
  return node;
}

function isCurrent(run) { return session && run === generation; }

async function show(name) {
  tab = name;
  const run = ++generation;
  for (const item of document.querySelectorAll('[data-tab]')) {
    item.toggleAttribute('aria-current', item.dataset.tab === name);
  }
  $('page-title').textContent = document.querySelector(`[data-tab="${name}"]`).textContent;
  setMenu(false);
  panel.replaceChildren(el('p', 'Chargement…'));
  try {
    const content = await ({ dashboard, orders, products, promotions, settings })[name]();
    if (isCurrent(run)) panel.replaceChildren(content);
  } catch (error) {
    if (isCurrent(run)) {
      panel.replaceChildren();
      status(errorMessage(error));
    }
  }
}

function group(className, ...children) {
  const node = el('div', '', className);
  node.append(...children);
  return node;
}

const paths = {
  dashboard: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  orders: 'M5 4h14v16H5z M8 8h8m-8 4h8m-8 4h5',
  products: 'M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15 9h.01',
  promotions: 'M3 4h8l10 10-7 7L3 10z M7 8h.01',
  settings: 'M4 6h16M4 12h16M4 18h16 M8 4v4m8 2v4m-7 2v4',
  revenue: 'M3 17l6-6 4 3 7-8m-5 0h5v5',
  pending: 'M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
  delivered: 'M5 12l4 4L19 6',
  cancelled: 'm7 7 10 10m0-10L7 17',
  storage: 'M4 7h16v12H4z M4 7l3-3h10l3 3m-13 8h.01m4 0h5'
};

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('admin-icon');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}

const statusStyle = ['neutral','accent','attention','shipped','positive','negative'];
const orderBadge = state => el('span', state, 'admin-badge ' + statusStyle[states.indexOf(state)]);
const shortDate = new Intl.DateTimeFormat('fr-MA', { day:'numeric', month:'short', timeZone:'Africa/Casablanca' });
const dayKey = new Intl.DateTimeFormat('sv-SE', { timeZone:'Africa/Casablanca' });

function salesChart(sales) {
  const days = new Map(sales.map(row => [row.day, Number(row.total)]));
  const now = Date.now();
  const series = Array.from({ length:30 }, (_, index) => {
    const day = new Date(now - (29 - index) * 86400000);
    return { label:shortDate.format(day), amount:days.get(dayKey.format(day)) ?? 0 };
  });
  const ceiling = Math.max(1, ...series.map(day => day.amount));
  const plot = group('sales-plot');
  plot.setAttribute('aria-hidden', 'true');
  const daySelect = el('select');
  daySelect.setAttribute('aria-label','Jour des ventes');
  series.forEach(({ label, amount }, index) => {
    const bar = el('span');
    bar.style.setProperty('--bar-height', `${amount / ceiling * 100}%`);
    bar.title = `${label} · ${money(amount)}`;
    plot.append(bar);
    daySelect.add(new Option(label, index));
  });
  const value = el('strong');
  value.setAttribute('aria-live','polite');
  const selectDay = () => {
    value.textContent = money(series[Number(daySelect.value)].amount);
    [...plot.children].forEach((bar,index) => bar.classList.toggle('is-selected',index === Number(daySelect.value)));
  };
  daySelect.value = String(sales.length ? series.findLastIndex(day => day.amount > 0) : 29);
  if (daySelect.selectedIndex < 0) daySelect.value = '29';
  daySelect.addEventListener('change',selectDay);
  selectDay();
  return card('Ventes livrées · 30 jours',
    group('chart-control', daySelect, value), plot,
    group('chart-dates muted', el('span',series[0].label), el('span',series[29].label)));
}

async function dashboard() {
  const [data, storage, recent] = await Promise.all([
    rpc('admin_metrics', {}, session.access_token), secured('storage').catch(() => null),
    read('admin_order_list', { select:'reference,commercial_reference,created_at,status,total', archived_at:'is.null', order:'created_at.desc', limit:5 }).catch(() => null)
  ]);
  const usage = storage ? Math.round(storage.used / storage.limit * 100) : null;
  const metrics = [
    ['revenue','Chiffre d’affaires livré', money(data.revenue)], ['orders','Commandes', data.count],
    ['pending','En cours', data.pending], ['delivered','Livrées', data.delivered], ['cancelled','Annulées', data.cancelled],
    ['storage','Stockage boutique', storage ? `${(storage.used / 1e6).toFixed(1)} Mo` : 'Indisponible']
  ].map(([key,title,value]) => group('metric',icon(key),el('span',title),el('strong',value),
    ...(key === 'storage' && storage ? [el('small', `${usage} % du seuil de ${(storage.limit / 1e6).toFixed(0)} Mo`)] : [])));
  const top = el('ol', '', 'ranking');
  data.top.forEach(row => top.append(groupRank(row)));
  const recentList = group('recent-list', ...(recent ?? []).map(row => {
    const item = button(row.commercial_reference, () => {
      orderFilter = { ...defaultOrderFilter, search:row.commercial_reference };
      return show('orders');
    }, 'reference-link');
    return group('recent-row',item,el('time',shortDate.format(new Date(row.created_at))),orderBadge(row.status),el('strong',money(row.total)));
  }));
  return group('admin-stack', group('metrics', ...metrics),
    ...(usage >= 80 ? [el('p',`Stockage à ${usage} % du seuil configuré. Vérifiez les originaux que vous pouvez retirer.`,'notice storage-alert')] : []),
    group('dashboard-grid',salesChart(data.sales),card('Produits les plus vendus',data.top.length ? top : el('p','Aucune vente de poster du catalogue.','muted'))),
    card('Commandes récentes',recent?.length ? recentList : el('p',recent ? 'Aucune commande.' : 'Commandes récentes indisponibles.','muted')));
}

function groupRank(row) {
  const item = el('li');
  item.append(el('span',row.name),el('strong',row.quantity + ' ex.'));
  return item;
}

const orderDialog = $('admin-order-dialog');
const orderDetail = $('admin-order-detail');
let detailVersion = 0;
const orderRef = order => order.commercial_reference ?? order.reference;
const closedOrder = order => ['livrée','annulée'].includes(order.status);

async function orders() {
  const query = { order:'created_at.desc,id.desc', limit:21, offset:orderFilter.page * 20 };
  if (orderFilter.status) query.status = 'eq.' + orderFilter.status;
  if (orderFilter.kind) query.kind = 'eq.' + orderFilter.kind;
  if (orderFilter.archive !== 'all') query.archived_at = orderFilter.archive === 'archived' ? 'not.is.null' : 'is.null';
  if (orderFilter.test) query.is_test = 'eq.' + orderFilter.test;
  const search = orderFilter.search.replace(/[^\p{L}\p{N} +\-]/gu, '').trim();
  if (search) query.or = '(' + ['commercial_reference','reference','name','phone','city']
    .map(key => `${key}.ilike.*${search}*`).join(',') + ')';
  const list = await read('admin_order_list',query);
  const filter = editor([
    field('search','Référence, client, téléphone ou ville',orderFilter.search),
    field('status','Statut',orderFilter.status,'text',[['','Tous'],...states.map(state => [state,state])]),
    field('kind','Type',orderFilter.kind,'text',[['','Tous'],...Object.entries(orderKinds)]),
    field('archive','Archivage',orderFilter.archive,'text',[['active','Actives'],['archived','Archivées'],['all','Toutes']]),
    field('test','Environnement',orderFilter.test,'text',[['','Toutes'],['false','Clients'],['true','Tests']])
  ],'Rechercher',async values => {
    orderFilter = { ...values, page:0 };
    await show('orders');
  });
  const table = el('table','','orders-table');
  const heading = table.createTHead().insertRow();
  for (const name of ['Commande','Date','Client','Articles','Montant','Statut']) {
    const th = el('th',name);
    th.scope = 'col';
    heading.append(th);
  }
  const rows = table.createTBody();
  for (const order of list.slice(0,20)) {
    const row = rows.insertRow();
    const reference = button(orderRef(order), () => openOrder(order.id),'reference-link');
    row.insertCell().append(reference, group('order-tags',
      ...(order.is_test ? [el('span','Test','admin-badge attention')] : []),
      ...(order.archived_at ? [el('span','Archivée','admin-badge')] : [])));
    row.insertCell().textContent = shortDate.format(new Date(order.created_at));
    row.insertCell().textContent = order.name;
    row.insertCell().textContent = order.product_count;
    row.insertCell().append(el('strong',money(order.total)));
    row.insertCell().append(orderBadge(order.status));
  }
  const scroller = group('orders-scroll',table);
  scroller.tabIndex = 0;
  scroller.setAttribute('role','region');
  scroller.setAttribute('aria-label','Tableau des commandes');
  return group('admin-stack',card('Recherche et filtres',filter),
    card('Liste des commandes',list.length ? scroller : el('p','Aucune commande trouvée.','muted')),
    pagination('orders',orderFilter,list.length));
}

function pairs(values) {
  const list = el('dl','','order-pairs');
  for (const [label,value] of values) list.append(group('',el('dt',label),el('dd',value)));
  return list;
}

const finance = order => pairs([
  ['Sous-total',money(order.subtotal)], ['Réductions',money(order.discount)],
  ['Livraison',money(order.delivery)], ['Total à payer',money(order.total)]
]);

function exportOrderCsv(order, lines) {
  const cents = amount => (Number(amount) / 100).toFixed(2).replace('.',',');
  const quoteCell = value => {
    let text = String(value ?? '');
    if (/^[\s\u0000]*[=+@-]|^[\t\r\n]/u.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"','""') + '"';
  };
  const headings = ['Commande','Référence historique','Date','Statut','Test','Archivée','Client','Téléphone','Ville','Adresse',
    'Remarque','Référence produit','Produit','Format','Dimensions','Quantité','Prix unitaire DH',
    'Sous-total DH','Réductions DH','Livraison DH','Total DH'];
  const rows = lines.map(line => [orderRef(order),order.reference,date(order.created_at),order.status,
    order.is_test ? 'Oui' : 'Non',order.archived_at ? 'Oui' : 'Non',
    order.name,order.phone ? "'" + order.phone : '',order.city,order.address,order.note,line.product_id,
    line.name,line.format_id,line.dimensions,line.quantity,cents(line.price),cents(order.subtotal),
    cents(order.discount),cents(order.delivery),cents(order.total)]);
  const csv = '\uFEFF' + [headings,...rows].map(row => row.map(quoteCell).join(';')).join('\r\n') + '\r\n';
  const url = URL.createObjectURL(new Blob([csv],{ type:'text/csv;charset=utf-8' }));
  const link = el('a');
  link.href = url;
  link.download = orderRef(order) + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),3000);
}

async function printOrder(order, lines) {
  const documentCopy = el('section');
  documentCopy.id = 'order-document';
  const logo = el('img');
  logo.src = '../logo.webp';
  logo.alt = 'Akradi Posters';
  const items = el('ul');
  for (const line of lines) items.append(el('li',
    `${line.name} · ${line.product_id ?? 'Personnalisé'} · ${line.format_id} (${line.dimensions}) · ${line.quantity} × ${money(line.price)}`));
  documentCopy.append(logo,el('h1',`Bon de commande ${orderRef(order)}`),
    el('p',`${date(order.created_at)} · ${order.status}${order.is_test ? ' · Test' : ''}`),
    pairs([['Client',order.name],['Téléphone',order.phone],['Adresse',`${order.address}, ${order.city}`],['Remarque',order.note ?? '—']]),
    el('h2','Articles'),items,finance(order),el('p','Paiement à la livraison'));
  document.body.append(documentCopy);
  try {
    await logo.decode().catch(() => {});
    window.print();
  } finally { documentCopy.remove(); }
}

function detailMessage(message = '') {
  $('admin-order-feedback').textContent = message;
  $('admin-order-feedback').hidden = !message;
}

function privateOrderPhoto(line, image, actions, reload) {
  image.referrerPolicy = 'no-referrer';
  const preview = async () => {
    const { signedUrl } = await secured('preview',{ id:line.id });
    if (image.isConnected) image.src = signedUrl;
  };
  actions.append(button('Actualiser l’aperçu',preview),
    button('Télécharger l’original',async () => {
      const { signedUrl } = await secured('download',{ id:line.id });
      const link = el('a');
      link.href = signedUrl;
      link.rel = 'noreferrer';
      link.click();
    }),
    button('Supprimer la photo',async () => {
      if (!confirm('Supprimer définitivement cette photo du stockage ?')) return;
      await secured('delete-photo',{ id:line.id });
      await reload();
    }));
  return preview;
}

async function openOrder(id) {
  const version = ++detailVersion;
  detailMessage();
  $('admin-order-title').textContent = 'Commande';
  orderDetail.replaceChildren(el('p','Chargement…'));
  if (!orderDialog.open) orderDialog.showModal();
  $('admin-order-title').focus({ preventScroll:true });
  try {
    const [[order],lines,history] = await Promise.all([
      read('orders',{ id:'eq.' + id, limit:1 }),
      read('order_lines',{ order_id:'eq.' + id, order:'id' }),
      read('order_history',{ select:'status,changed_at', order_id:'eq.' + id, order:'changed_at.asc,id.asc' })
    ]);
    if (!order) throw new Error('forbidden');
    const ids = [...new Set(lines.map(line => line.product_id).filter(Boolean))];
    const products = ids.length ? await read('products',{ select:'id,image', id:`in.(${ids.join(',')})` }).catch(() => []) : [];
    if (version !== detailVersion || !orderDialog.open) return;
    const thumbnails = new Map(products.map(product => [product.id,product.image]));
    $('admin-order-title').textContent = orderRef(order);
    const refresh = async () => {
      await openOrder(id);
      if (orderDialog.open) await show('orders');
    };
    const update = values => async () => {
      orderDetail.inert = true;
      try {
        await patch('orders',id,values);
        if (version === detailVersion && orderDialog.open) await refresh();
        else if (session && tab === 'orders') await show('orders');
      } finally { orderDetail.inert = false; }
    };
    const previews = [];
    const items = el('ul','','admin-ordered-items');
    for (const line of lines) {
      const item = el('li');
      const frame = group('order-thumb');
      const image = el('img');
      image.alt = '';
      const source = thumbnails.get(line.product_id);
      const actions = group('admin-actions order-line-actions');
      if (source) image.src = new URL(source,new URL('../',location.href)).href;
      if (line.photo_path) previews.push(privateOrderPhoto(line,image,actions,() => openOrder(id)));
      if (source || line.photo_path) frame.append(image);
      else frame.append(icon('products'));
      item.append(frame,group('order-line-copy',el('strong',line.name),
        el('p',`${line.product_id ?? 'Personnalisé'} · ${line.format_id} · ${line.dimensions}`,'muted'),
        el('p',`${line.quantity} × ${money(line.price)}`),actions),el('strong',money(line.quantity * line.price)));
      items.append(item);
    }
    const timeline = el('ol','','order-timeline');
    for (const entry of history) {
      const event = el('li');
      event.append(orderBadge(entry.status),el('time',date(entry.changed_at),'muted'));
      timeline.append(event);
    }
    const phone = (order.phone ?? '').replace(/\D/g,'').replace(/^00/,'').replace(/^0(?=\d{9}$)/,'212');
    const whatsapp = el('a','Contacter sur WhatsApp','secondary order-whatsapp');
    whatsapp.href = `https://wa.me/${phone}?text=${encodeURIComponent(`Bonjour ${order.name}, ici Akradi Posters au sujet de votre commande ${orderRef(order)}.`)}`;
    const movement = [['Confirmer','confirmée'],['Préparer','en préparation'],['Expédier','expédiée'],['Livrer','livrée'],['Annuler','annulée'],['Remettre en nouvelle','nouvelle']];
    const statusButtons = movement.filter(([,state]) => state !== order.status && (!order.archived_at || closedOrder({ status:state })))
      .map(([label,state]) => button(label,async () => {
        if (state === 'annulée' && !confirm('Annuler cette commande ?')) return;
        await update({ status:state })();
      }));
    const actions = group('admin-actions',
      button('Exporter CSV',() => exportOrderCsv(order,lines)),
      button('Imprimer / Enregistrer en PDF',() => printOrder(order,lines)),
      button(order.is_test ? 'Retirer le marquage test' : 'Marquer comme test',update({ is_test:!order.is_test })),
      ...(closedOrder(order) ? [button(order.archived_at ? 'Désarchiver' : 'Archiver',
        update({ archived_at:order.archived_at ? null : new Date().toISOString() }))] : []),
      ...(closedOrder(order) && order.phone ? [button('Anonymiser',async () => {
        if (!confirm('Supprimer définitivement les coordonnées de cette commande ?')) return;
        await secured('redact',{ id });
        await refresh();
      })] : []));
    orderDetail.replaceChildren(group('admin-stack',
      group('admin-actions',orderBadge(order.status),el('span',date(order.created_at),'muted'),
        ...(order.is_test ? [el('span','Test','admin-badge attention')] : []),
        ...(order.archived_at ? [el('span','Archivée','admin-badge')] : [])),
      ...(order.reference !== orderRef(order) ? [el('p','Référence historique : ' + order.reference,'muted legacy-order-ref')] : []),
      card('Actions',group('admin-actions order-status-actions',...statusButtons),actions),
      group('admin-grid',card('Client',pairs([['Nom',order.name],['Téléphone',order.phone]]),...(phone ? [whatsapp] : [])),
        card('Adresse de livraison',pairs([['Adresse',order.address],['Ville',order.city],['Remarque',order.note ?? '—']]))),
      card('Articles commandés',items),
      group('admin-grid',card('Récapitulatif financier',finance(order),el('p','Paiement à la livraison','muted')),
        card('Historique des statuts',history.length ? timeline : el('p','Aucun changement enregistré.','muted')))));
    for (const preview of previews) preview().catch(() => {});
  } catch (error) {
    if (version === detailVersion && orderDialog.open) {
      orderDetail.replaceChildren();
      detailMessage(errorMessage(error));
    }
  }
}

$('close-admin-order').addEventListener('click',() => orderDialog.close());
orderDialog.addEventListener('close',() => {
  if (orderDialog.open) return;
  detailVersion++;
  orderDetail.replaceChildren();
  detailMessage();
});

function pagination(name, filter, count) {
  return group('admin-actions', ...(filter.page ? [button('Précédent', () => { filter.page--; return show(name); })] : []),
    el('span', `Page ${filter.page + 1}`),
    ...(count > 20 ? [button('Suivant', () => { filter.page++; return show(name); })] : []));
}

async function optimize(file) {
  const image = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, 1400 / Math.max(image.width,image.height));
    const canvas = el('canvas');
    canvas.width = Math.max(1,Math.round(image.width*ratio));
    canvas.height = Math.max(1,Math.round(image.height*ratio));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/webp',.82));
    if (!blob || blob.type !== 'image/webp' || blob.size > 2000000) throw new Error('invalid_photo');
    return blob;
  } finally { image.close(); }
}

async function uploadImage(file) {
  const body = new FormData();
  body.append('image', await optimize(file), 'poster.webp');
  const { path } = await secured('catalog-upload',body);
  return supabase.url.replace(/\/$/,'') + '/storage/v1/object/public/catalog/' + path;
}

async function products() {
  const search = productFilter.search.replace(/[^\p{L}\p{N} &\-]/gu,'').trim();
  const query = { select: '*,product_prices(*)', order: 'id', limit: 21, offset: productFilter.page * 20 };
  if (search) query.or = `(id.ilike.*${search}*,name.ilike.*${search}*)`;
  const [list, cats, formats] = await Promise.all([read('products',query),read('categories',{order:'position,id'}),read('formats',{order:'width_mm'})]);
  const choices = cats.map(cat => [cat.id,cat.label]);
  const file = (name, title, multiple = false) => {
    const label = field(name,title,'','file');
    Object.assign(label.querySelector('input'), { accept: 'image/jpeg,image/png,image/webp', multiple });
    return label;
  };
  const productForm = (product = {}) => {
    const fields = [
      ...(!product.id ? [field('id','Référence')] : []), field('name','Nom',product.name),
      field('category','Catégorie',product.category ?? choices[0]?.[0],'text',choices),
      field('description','Description',product.description,'textarea'), file('image','Nouvelle image'),
      field('active','Actif',product.active ?? true,'checkbox'), field('featured','Accueil',product.featured,'checkbox'),
      field('is_new','Nouveauté',product.is_new,'checkbox'),
      ...formats.map(format => amountField('price-' + format.id,`Prix ${format.id} (vide = tarif global)`,
        product.product_prices?.find(row => row.format_id === format.id)?.price,true))
    ];
    return editor(fields,'Enregistrer', async values => {
      const id = product.id ?? values.id.trim().toUpperCase();
      const { name, category, description } = values;
      if (!/^[A-Z0-9-]{1,48}$/.test(id) || !name.trim() || !category || (!product.id && !values.image.size)) throw new Error('invalid');
      const image = values.image.size ? await uploadImage(values.image) : product.image;
      const record = { id, name: name.trim(), category, description, image,
        active: Boolean(values.active), featured: Boolean(values.featured), is_new: Boolean(values.is_new) };
      const prices = formats.filter(format => values['price-' + format.id] !== '')
        .map(format => ({ format: format.id, price: toCents(values['price-' + format.id]) }));
      await rpc('admin_save_product', { record, prices, is_create: !product.id }, session.access_token);
      await show('products');
    });
  };
  const bulk = file('files','Images JPG, PNG ou WEBP',true);
  const bulkForm = editor([field('category','Catégorie',choices[0]?.[0],'text',choices),bulk],
    'Importer les posters', async (values, form) => {
      const files = [...form.elements.files.files];
      if (!files.length || files.length > 20 || !values.category) throw new Error('invalid');
      let count = 0;
      try {
        for (const file of files) {
          const image = await uploadImage(file);
          await request('products',{},'POST',{ id: 'NEW-' + crypto.randomUUID().toUpperCase(),
            category: values.category, name: file.name.replace(/\.[^.]+$/,'').slice(0,100), image, is_new: true });
          count++;
        }
      } catch (error) {
        await show('products');
        return `${count} sur ${files.length} images importées. ${errorMessage(error)}`;
      }
      await show('products');
    });
  const catForm = editor([field('id','Identifiant (ex. cinema)'),field('label','Nom'),field('position','Position',0,'number')],
    'Créer la catégorie', async values => {
      if (!values.label.trim() || !/^[a-z0-9-]{1,48}$/.test(values.id)) throw new Error('invalid');
      await request('categories',{},'POST',{ ...values, position:Number(values.position) });
      await show('products');
    });
  const filter = editor([field('search','Nom ou référence',productFilter.search)],'Rechercher',async values => {
    productFilter = { ...values, page:0 }; await show('products');
  });
  const categoryNames = new Map(choices);
  const rows = list.slice(0,20).map(product => {
    const image = el('img');
    image.src = new URL(product.image, new URL('../', location.href)).href;
    image.alt = '';
    image.loading = 'lazy';
    const title = group('product-name',el('strong',product.name),el('small',`${product.id} · ${categoryNames.get(product.category) ?? product.category}`,'muted'));
    return details(group('product-summary',image,title,el('span',product.active ? 'Actif' : 'Désactivé',
      'admin-badge ' + (product.active ? 'positive' : 'neutral'))),productForm(product),'product-row');
  });
  return group('admin-stack',group('admin-grid action-grid',
    details('Nouveau poster',productForm(),'admin-card'),details('Import multiple (20 fichiers)',bulkForm,'admin-card'),
    details('Nouvelle catégorie',catForm,'admin-card')),
    card('Catalogue',filter,rows.length ? group('admin-list', ...rows) : el('p','Aucun poster trouvé.','muted')),
    pagination('products',productFilter,list.length));
}

async function promotions() {
  const list = await read('promotions',{ order:'active.desc,label' });
  const localDateTime = value => {
    if (!value) return '';
    const time = new Date(value);
    return new Date(time.getTime()-time.getTimezoneOffset()*60000).toISOString().slice(0,16);
  };
  const form = (rule = {}) => {
    const initialKind = rule.kind ?? 'percent';
    const drafts = {
      percent: initialKind === 'percent' ? String(rule.amount ?? '') : '',
      fixed: initialKind === 'fixed' ? dhInput(rule.amount) : ''
    };
    const amount = amountField('amount','Valeur de la remise',null);
    const input = amount.querySelector('input');
    const kind = field('kind','Type',initialKind,'text',[['percent','Pourcentage'],['fixed','Montant fixe']]);
    const select = kind.querySelector('select');
    let currentKind = initialKind;
    const updateAmount = () => {
      const fixed = currentKind === 'fixed';
      input.type = fixed ? 'text' : 'number';
      input.inputMode = fixed ? 'decimal' : 'numeric';
      input.min = fixed ? '' : '1';
      input.max = fixed ? '' : '100';
      input.step = fixed ? '' : '1';
      input.dataset.amount = fixed ? 'dh' : 'percent';
      input.value = drafts[currentKind];
      input.setCustomValidity('');
      amount.querySelector('.amount-unit').textContent = fixed ? 'DH' : '%';
    };
    select.addEventListener('change', () => {
      drafts[currentKind] = input.value;
      currentKind = select.value;
      updateAmount();
    });
    updateAmount();
    return editor([
    field('label','Nom',rule.label), field('code','Code (vide = offre automatique)',rule.code),
    kind, amount,
    field('min_quantity','Quantité minimum',rule.min_quantity ?? 1,'number'),
    field('product_ids','Références du pack (séparées par virgule)',rule.product_ids?.join(', ')),
    field('starts_at','Début (heure locale)',localDateTime(rule.starts_at),'datetime-local'),
    field('ends_at','Fin (heure locale)',localDateTime(rule.ends_at),'datetime-local'),
    field('active','Active',rule.active ?? true,'checkbox')
  ], 'Enregistrer', async values => {
    const record = { label:values.label.trim(), code:values.code.trim().toUpperCase() || null,
      kind:values.kind, amount:values.kind === 'fixed' ? toCents(values.amount) : Number(values.amount),
      min_quantity:Number(values.min_quantity),
      product_ids:values.product_ids.split(',').map(id => id.trim().toUpperCase()).filter(Boolean),
      starts_at:values.starts_at ? new Date(values.starts_at).toISOString() : null,
      ends_at:values.ends_at ? new Date(values.ends_at).toISOString() : null, active:Boolean(values.active) };
    if (!record.label || (record.code && !/^[A-Z0-9-]{1,40}$/.test(record.code)) ||
        record.product_ids.some(id => !/^[A-Z0-9-]{1,48}$/.test(id))) throw new Error('invalid');
    if (rule.id) await patch('promotions',rule.id,record);
    else await request('promotions',{},'POST',record);
    await show('promotions');
    });
  };
  const rows = list.map(rule => details(group('promotion-summary',
    group('product-name',el('strong',rule.label),el('small',rule.code || 'Offre automatique','muted')),
    el('strong',rule.kind === 'percent' ? `${rule.amount} %` : money(rule.amount)),
    el('span',rule.active ? 'Activée' : 'Désactivée','admin-badge ' + (rule.active ? 'positive' : 'neutral'))),form(rule)));
  return group('admin-stack',details('Nouvelle promotion ou pack',form(),'admin-card'),
    card('Offres et codes',rows.length ? group('admin-list',...rows) : el('p','Aucune promotion enregistrée.','muted')));
}

async function settings() {
  const [[config], formats] = await Promise.all([read('settings'),read('formats',{order:'width_mm'})]);
  const limits = { max_file_bytes:'Octets maximum par photo',max_order_bytes:'Octets maximum par commande',
    max_photos:'Photos maximum',storage_limit:'Seuil de stockage (octets)' };
  const saveConfig = values => patch('settings',true,values);
  const whatsappForm = editor([field('whatsapp','Numéro international',config.whatsapp)],'Enregistrer',
    values => saveConfig({ whatsapp:values.whatsapp.trim() }));
  const shippingForm = editor([
    amountField('free_threshold','Seuil de livraison gratuite',config.free_threshold),
    amountField('default_delivery','Tarif unique au Maroc',config.default_delivery ?? defaults.default_delivery)
  ],'Enregistrer',values => saveConfig({
    free_threshold:toCents(values.free_threshold), default_delivery:toCents(values.default_delivery)
  }));
  const limitsForm = editor([...Object.entries(limits).map(([key,title]) => field(key,title,config[key],'number')),
    field('custom_enabled','Accepter les commandes personnalisées',config.custom_enabled,'checkbox')],'Enregistrer',
    values => saveConfig({ custom_enabled:Boolean(values.custom_enabled),
      ...Object.fromEntries(Object.keys(limits).map(key => [key,Number(values[key])])) }));
  const priceForms = formats.map(format => editor([
    amountField('price',`${format.id} catalogue`,format.price),
    amountField('custom_price',`${format.id} personnalisé`,format.custom_price)
  ], 'Enregistrer', async values => {
    await patch('formats',format.id,{ price:toCents(values.price), custom_price:toCents(values.custom_price) });
  }));
  return group('admin-stack',group('admin-grid',card('WhatsApp',whatsappForm),card('Livraison et gratuité',shippingForm)),
    card('Limites d’envoi et stockage',limitsForm),card('Tarifs par format',...priceForms));
}

function lock(message = '') {
  if (orderDialog.open) orderDialog.close();
  session = null;
  generation++;
  clearTimeout(refreshTimer);
  $('workspace').hidden = true;
  $('logout').hidden = true;
  $('admin-menu').hidden = true;
  setMenu(false);
  $('login').hidden = !configured;
  panel.replaceChildren();
  status(message);
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    const active = session;
    try {
      const next = await api('/auth/v1/token?grant_type=refresh_token',{ method:'POST',body:{ refresh_token:active.refresh_token } });
      if (session !== active) return;
      session = next;
      scheduleRefresh();
    } catch { if (session === active) lock('Session expirée. Reconnectez-vous.'); }
  },Math.max(1000,(session.expires_in - 60)*1000));
}

$('login').addEventListener('submit',async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button');
  submit.disabled = true;
  try {
    const candidate = await api('/auth/v1/token?grant_type=password',{ method:'POST',body:Object.fromEntries(new FormData(form)) });
    if (!await rpc('is_admin',{},candidate.access_token)) throw new Error('forbidden');
    session = candidate;
    scheduleRefresh();
    $('login').hidden = true;
    $('logout').hidden = false;
    $('admin-menu').hidden = false;
    $('workspace').hidden = false;
    status();
    await show('dashboard');
  } catch { lock('Connexion refusée. Vérifiez le compte et son autorisation.'); }
  finally { form.reset(); submit.disabled = false; }
});
$('logout').addEventListener('click',async () => {
  const token = session?.access_token;
  lock();
  if (token) await api('/auth/v1/logout',{ method:'POST',token }).catch(() => {});
});
const menuToggle = $('admin-menu');
const navigation = $('admin-nav');
function setMenu(open) {
  menuToggle.setAttribute('aria-expanded', String(open));
  navigation.classList.toggle('is-open', open);
}
menuToggle.addEventListener('click', () => setMenu(menuToggle.getAttribute('aria-expanded') === 'false'));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
    setMenu(false);
    menuToggle.focus();
  }
});
for (const item of navigation.querySelectorAll('[data-tab]')) item.prepend(icon(item.dataset.tab));
navigation.addEventListener('click', event => {
  const item = event.target.closest('[data-tab]');
  if (session && item) {
    setMenu(false);
    $('page-title').focus({ preventScroll:true });
    if (item.dataset.tab === tab) return;
    status();
    show(item.dataset.tab);
  }
});
lock(configured ? '' : 'Connectez le projet Supabase dans config.js pour activer l’administration.');
