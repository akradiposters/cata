export const limitMessage = 'Vos fichiers dépassent les limites autorisées. Afin de conserver la qualité originale de vos photos pour l’impression, veuillez nous les envoyer directement sur WhatsApp.';

export function checkPhotos(files, settings) {
  if (files.length > settings.max_photos || files.some(file => file.size > settings.max_file_bytes) ||
      files.reduce((sum, file) => sum + file.size, 0) > settings.max_order_bytes) return limitMessage;
  if (files.some(file => !file.size || !/\.(jpe?g|png|webp)$/i.test(file.name))) return 'Choisissez des photos JPG, PNG ou WEBP valides.';
  return '';
}

export function whatsappLink(number, message) {
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

const mb = bytes => `${new Intl.NumberFormat('fr', { maximumFractionDigits: 2 }).format(bytes / 1000000)} Mo`;
const byId = id => document.getElementById(id);

export function setupCustomizer({ formats, settings, money, add, existingFiles }) {
  const input = byId('custom-files');
  const common = byId('common-format');
  const drop = byId('custom-drop');
  const pick = byId('custom-pick');
  const button = byId('custom-add');
  const grid = byId('custom-grid');
  const message = byId('custom-message');
  let draft = [];
  let busy = false;
  let rejected = 0;
  let commonFormat = formats[0]?.id;

  const variant = id => formats.find(format => format.id === id);
  function formatCards(container, selected, onSelect) {
    const cards = formats.map(format => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'studio-option';
      card.dataset.format = format.id;
      card.setAttribute('aria-pressed', String(format.id === selected));
      const code = document.createElement('strong');
      code.textContent = format.id;
      const dimensions = document.createElement('small');
      dimensions.textContent = format.dimensions;
      const price = document.createElement('span');
      price.textContent = money(format.custom_price);
      card.append(code, dimensions, price);
      card.addEventListener('click', () => {
        for (const option of cards) option.setAttribute('aria-pressed', String(option === card));
        onSelect(format.id);
      });
      return card;
    });
    container.replaceChildren(...cards);
  }
  formatCards(common, commonFormat, id => {
    commonFormat = id;
    for (const item of draft) item.variantId = id;
    render();
  });
  byId('custom-limits').textContent = `JPG, PNG, WEBP · ${settings.max_photos} photos maximum · ${mb(settings.max_file_bytes)} par photo · ${mb(settings.max_order_bytes)} par commande.`;
  byId('custom-editor').hidden = !settings.custom_enabled;
  byId('custom-disabled').hidden = settings.custom_enabled;

  function status(text = '') {
    message.textContent = text;
    message.hidden = !text;
  }

  function summary() {
    const count = draft.reduce((sum, item) => sum + item.quantity, 0);
    const total = draft.reduce((sum, item) => sum + item.quantity * variant(item.variantId).custom_price, 0);
    const weight = draft.reduce((sum, item) => sum + item.file.size, 0);
    byId('custom-count').textContent = draft.length
      ? `${draft.length} photo${draft.length === 1 ? '' : 's'} · ${count} poster${count === 1 ? '' : 's'} · ${mb(weight)}`
      : 'Aucune photo ajoutée';
    byId('custom-total').textContent = money(total);
    byId('custom-formats').hidden = !draft.length;
    byId('custom-local-note').hidden = !draft.length;
    const fallback = byId('custom-fallback');
    fallback.classList.toggle('is-priority', Boolean(rejected));
    if (rejected && fallback.previousElementSibling !== message) message.after(fallback);
    else if (!rejected && !fallback.closest('.studio-summary')) document.querySelector('.studio-summary').append(fallback);
    button.disabled = busy || !draft.length;
    const extras = rejected ? `\n${rejected} photo(s) à joindre : ${commonFormat}, estimation ${money(rejected * variant(commonFormat).custom_price)}.` : '';
    const choices = draft.map(({ variantId, quantity }) => `${quantity} × ${variantId} : ${money(variant(variantId).custom_price * quantity)}`).join('\n');
    byId('custom-whatsapp').href = whatsappLink(settings.whatsapp,
      `Bonjour Akradi, je souhaite créer des posters personnalisés.${choices ? '\n' + choices + '\nSous-total des posters : ' + money(total) : ''}${extras}\nJe joins les photos à ce message.`);
  }

  function render() {
    grid.replaceChildren(...draft.map((item, index) => {
      const card = document.createElement('article');
      card.className = 'custom-card';
      const stage = document.createElement('div');
      stage.className = 'custom-stage';
      const frame = document.createElement('div');
      frame.className = 'custom-frame';
      const image = document.createElement('img');
      image.src = item.image;
      image.alt = `Aperçu de la photo ${index + 1}`;
      frame.append(image);
      stage.append(frame);
      const fields = document.createElement('div');
      fields.className = 'custom-fields';
      const title = document.createElement('h3');
      title.textContent = `Photo ${index + 1}`;
      const options = document.createElement('div');
      options.className = 'studio-options';
      options.setAttribute('role', 'group');
      options.setAttribute('aria-label', `Format de la photo ${index + 1}`);
      const quantityControl = document.createElement('div');
      quantityControl.className = 'quantity-control';
      const quantity = document.createElement('input');
      Object.assign(quantity, { type: 'number', inputMode: 'numeric', min: 1, max: 99, required: true, value: item.quantity });
      quantity.setAttribute('aria-label', `Exemplaires de la photo ${index + 1}`);
      const quantityStep = (text, step, label) => {
        const node = document.createElement('button');
        node.type = 'button';
        node.textContent = text;
        node.setAttribute('aria-label', label);
        node.addEventListener('click', () => {
          item.quantity += step;
          quantity.value = item.quantity;
          update();
          summary();
        });
        return node;
      };
      const less = quantityStep('−', -1, 'Diminuer la quantité');
      const more = quantityStep('+', 1, 'Augmenter la quantité');
      quantityControl.append(less, quantity, more);
      const warning = document.createElement('p');
      warning.className = 'muted';
      const price = document.createElement('strong');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'text-button';
      remove.textContent = 'Retirer la photo';
      remove.addEventListener('click', () => {
        URL.revokeObjectURL(item.image);
        draft = draft.filter(photo => photo !== item);
        render();
        pick.focus();
      });
      function update() {
        const format = variant(item.variantId);
        const width = item.width >= item.height ? format.height_mm : format.width_mm;
        const height = item.width >= item.height ? format.width_mm : format.height_mm;
        frame.style.aspectRatio = `${width} / ${height}`;
        frame.style.setProperty('--frame-ratio', width / height);
        warning.textContent = Math.min(item.width / width, item.height / height) * 25.4 < 150
          ? 'Résolution basse pour ce format (moins de 150 ppp).' : '';
        price.textContent = money(format.custom_price * item.quantity);
        less.disabled = item.quantity <= 1;
        more.disabled = item.quantity >= 99;
      }
      formatCards(options, item.variantId, id => {
        item.variantId = id;
        for (const option of common.children) {
          option.setAttribute('aria-pressed', String(draft.every(photo => photo.variantId === option.dataset.format)));
        }
        update();
        summary();
      });
      quantity.addEventListener('change', () => {
        if (!quantity.validity.valid) quantity.value = item.quantity;
        item.quantity = quantity.valueAsNumber;
        update();
        summary();
      });
      update();
      const footer = document.createElement('div');
      footer.className = 'studio-card-total';
      footer.append(quantityControl, price, remove);
      fields.append(title, options, warning, footer);
      card.append(stage, fields);
      return card;
    }));
    for (const option of common.children) {
      option.setAttribute('aria-pressed', String(draft.length
        ? draft.every(photo => photo.variantId === option.dataset.format) : option.dataset.format === commonFormat));
    }
    summary();
  }

  async function importFiles(files) {
    if (!files.length || busy || !settings.custom_enabled) return;
    const error = checkPhotos([...existingFiles(), ...draft.map(item => item.file), ...files], settings);
    rejected = error === limitMessage ? files.length : 0;
    status(error);
    if (error) { summary(); return; }
    busy = true;
    pick.disabled = true;
    drop.setAttribute('aria-busy', 'true');
    summary();
    let unreadable = false;
    for (const file of files) {
      const image = URL.createObjectURL(file);
      const probe = new Image();
      probe.src = image;
      try {
        await probe.decode();
        draft.push({ id: crypto.randomUUID(), file, image, width: probe.naturalWidth,
          height: probe.naturalHeight, variantId: commonFormat, quantity: 1 });
      } catch {
        unreadable = true;
        URL.revokeObjectURL(image);
      }
    }
    if (unreadable) status('Certaines photos sont illisibles. Vérifiez les fichiers et réessayez.');
    busy = false;
    pick.disabled = false;
    drop.removeAttribute('aria-busy');
    render();
  }
  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const files = [...input.files];
    input.value = '';
    importFiles(files);
  });
  drop.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    drop.classList.add('is-dragging');
    event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
  });
  drop.addEventListener('dragleave', event => {
    if (!drop.contains(event.relatedTarget)) drop.classList.remove('is-dragging');
  });
  drop.addEventListener('drop', event => {
    event.preventDefault();
    drop.classList.remove('is-dragging');
    importFiles([...event.dataTransfer.files]);
  });
  button.addEventListener('click', () => {
    const error = checkPhotos([...existingFiles(), ...draft.map(item => item.file)], settings);
    if (error) {
      if (error === limitMessage) rejected = draft.length;
      status(error);
      summary();
      return;
    }
    if (add(draft)) {
      draft = [];
      rejected = 0;
      status();
      render();
    }
  });
  summary();
}
