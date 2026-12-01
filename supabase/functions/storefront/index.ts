import { createClient } from 'npm:@supabase/supabase-js@2.49.1';

const url = Deno.env.get('SUPABASE_URL')!;
const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db = createClient(url, service, { auth: { persistSession: false } });
const photos = db.storage.from('customer-photos');
const origins = (Deno.env.get('SHOP_ORIGINS') ?? 'https://akradi.ma,http://localhost:8000,http://127.0.0.1:8000')
  .split(',').map(origin => origin.trim());
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const limit = 21_000_000;
const encoder = new TextEncoder();
const normalize = (value: string) => value.trim().toLowerCase().normalize('NFD')
  .replace(/\p{Diacritic}/gu, '').replace(/\s+/g, ' ');

class Rejection extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

async function digest(bytes: BufferSource) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');
}

function fileType(bytes: Uint8Array) {
  const has = (offset: number, signature: number[]) => signature.every((byte, i) => bytes[offset + i] === byte);
  if (has(0, [255, 216, 255])) return { ext: 'jpg', mime: 'image/jpeg' };
  if (has(0, [137, 80, 78, 71, 13, 10, 26, 10])) return { ext: 'png', mime: 'image/png' };
  if (has(0, [82, 73, 70, 70]) && has(8, [87, 69, 66, 80])) return { ext: 'webp', mime: 'image/webp' };
  throw new Rejection('invalid_photo');
}

function value<T>(result: { data: T; error: unknown }) {
  if (result.error) throw result.error;
  return result.data;
}

async function formData(request: Request) {
  const type = request.headers.get('content-type') ?? '';
  if (!request.body || !type.startsWith('multipart/form-data;')) throw new Rejection('invalid_order');
  if (Number(request.headers.get('content-length')) > limit) throw new Rejection('photo_limits', 413);
  let length = 0;
  const stream = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      length += chunk.byteLength;
      if (length > limit) throw new Rejection('photo_limits', 413);
      controller.enqueue(chunk);
    }
  }));
  try {
    return await new Response(stream, { headers: { 'content-type': type } }).formData();
  } catch (error) {
    if (length > limit) throw new Rejection('photo_limits', 413);
    throw error instanceof Rejection ? error : new Rejection('invalid_order');
  }
}

async function checkout(request: Request) {
  const salt = Deno.env.get('RATE_LIMIT_SALT');
  if (!salt) throw new Rejection('unavailable', 503);
  const ip = request.headers.get('cf-connecting-ip') ??
    request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() ?? 'unknown';
  if (!value(await db.rpc('checkout_gate', { key: await digest(encoder.encode(salt + '|' + ip)) })))
    throw new Rejection('rate_limit', 429);

  const form = await formData(request);
  const raw = form.get('order');
  if (typeof raw !== 'string' || raw.length > 20_000) throw new Rejection('invalid_order');
  let order;
  try { order = JSON.parse(raw); } catch { throw new Rejection('invalid_order'); }
  if (!order || !uuid.test(order.key) || !Array.isArray(order.lines) || !order.lines.length ||
      order.lines.length > 100 || !Number.isSafeInteger(order.total) || order.total < 0 ||
      typeof order.coupon !== 'string' || order.coupon.length > 80) throw new Rejection('invalid_order');
  const customer = Object.fromEntries(['name','phone','city','address','note'].map(key =>
    [key, typeof order.customer?.[key] === 'string' ? order.customer[key].trim() : '']));
  if (customer.name.length < 2 || customer.name.length > 100 ||
      !/^[+0-9 ().-]{8,24}$/.test(customer.phone) ||
      !/^\d{8,15}$/.test(customer.phone.replace(/\D/g,'')) ||
      customer.city.length < 2 || customer.city.length > 80 ||
      customer.address.length < 5 || customer.address.length > 250 || customer.note.length > 500)
    throw new Rejection('invalid_order');
  customer.cityKey = normalize(customer.city);
  const settings = value(await db.from('settings').select('*').eq('id', true).single());
  const files = [];
  const lines = [];
  let bytes = 0;
  let units = 0;
  for (const [index, line] of order.lines.entries()) {
    if (!line || !['A5','A4','A3','A2'].includes(line.variantId) ||
        !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99)
      throw new Rejection('invalid_order');
    units += line.quantity;
    if (units > 500) throw new Rejection('invalid_order');
    if (line.productId === null) {
      const entries = form.getAll('photo-' + index);
      const file = entries[0];
      if (!settings.custom_enabled || entries.length !== 1 || !(file instanceof File)) throw new Rejection('invalid_order');
      bytes += file.size;
      if (!file.size || file.size > settings.max_file_bytes || bytes > settings.max_order_bytes ||
          files.length >= settings.max_photos) throw new Rejection('photo_limits', 413);
      const data = await file.arrayBuffer();
      const type = fileType(new Uint8Array(data));
      files.push({ index, data, type, hash: await digest(data) });
    } else if (typeof line.productId !== 'string' || !/^[A-Z0-9-]{1,48}$/.test(line.productId)) {
      throw new Rejection('invalid_order');
    }
    lines.push({ productId: line.productId, variantId: line.variantId, quantity: line.quantity });
  }
  const fingerprint = await digest(encoder.encode(JSON.stringify({ customer, lines,
    photos: files.map(file => file.hash), coupon: order.coupon, total: order.total })));
  const previous = value(await db.from('orders').select('reference,total,request_hash').eq('request_id', order.key).maybeSingle());
  if (previous) {
    if (previous.request_hash !== fingerprint) throw new Rejection('request_conflict', 409);
    return { reference: previous.reference, total: previous.total };
  }
  const reservation = crypto.randomUUID();
  const uploaded: string[] = [];
  let keep = false;
  let committed = false;
  if (files.length && !value(await db.rpc('reserve_upload', { reservation, size_bytes: bytes })))
    throw new Rejection('storage_full', 503);
  try {
    for (const { index, data, type } of files) {
      const path = `${reservation}/${index}.${type.ext}`;
      const result = await photos.upload(path, data, { contentType: type.mime });
      if (result.error) throw new Rejection('storage_full', 503);
      uploaded.push(path);
      Object.assign(lines[index], { photo: path });
    }
    // An ambiguous database/network failure leaves the upload for the orphan sweep.
    keep = true;
    const { data: saved, error } = await db.rpc('place_order', {
      request_key: order.key, fingerprint, customer, items: lines, coupon: order.coupon, expected_total: order.total
    });
    if (error) {
      const known = ['price_changed','unknown_delivery','request_conflict','invalid_order'];
      if (known.includes(error.message) || error.code === 'P0002') {
        keep = false;
        throw new Rejection(error.code === 'P0002' ? 'price_changed' : error.message, 409);
      }
      throw new Rejection('unavailable', 503);
    }
    committed = saved.created;
    keep = false;
    return { reference: saved.reference, total: saved.total };
  } finally {
    if (!keep && !committed && uploaded.length) await photos.remove(uploaded).catch(() => {});
    if (files.length) await db.from('upload_reservations').delete().eq('id', reservation);
  }
}

async function admin(request: Request, action: string) {
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) throw new Rejection('forbidden', 403);
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user || !value(await db.from('admins').select('id').eq('id', data.user.id).maybeSingle()))
    throw new Rejection('forbidden', 403);
  if (action === 'storage') {
    const [used, settings] = await Promise.all([db.rpc('storage_used'),db.from('settings').select('storage_limit').single()]);
    const config = value(settings);
    if (!config) throw new Rejection('unavailable', 503);
    return { used: value(used), limit: config.storage_limit };
  }
  if (action === 'catalog-upload') {
    const file = (await formData(request)).get('image');
    if (!(file instanceof File) || !file.size || file.size > 2_000_000) throw new Rejection('invalid_photo');
    const bytes = await file.arrayBuffer();
    const type = fileType(new Uint8Array(bytes));
    if (type.mime !== 'image/webp') throw new Rejection('invalid_photo');
    const reservation = crypto.randomUUID();
    if (!value(await db.rpc('reserve_upload', { reservation, size_bytes: file.size })))
      throw new Rejection('storage_full', 503);
    try {
      const path = reservation + '.webp';
      value(await db.storage.from('catalog').upload(path, bytes, { contentType: type.mime, cacheControl: '31536000' }));
      return { path };
    } finally {
      await db.from('upload_reservations').delete().eq('id', reservation);
    }
  }
  const body = await request.json();
  if (action === 'redact' && uuid.test(body.id)) {
    const result = await db.rpc('redact_order', { order_key: body.id });
    if (result.error) throw new Rejection(result.error.message === 'remove_photos_first' ? 'remove_photos_first' : 'order_not_closed');
    return { ok: true };
  }
  if (!['preview','download','delete-photo'].includes(action) || !Number.isSafeInteger(body.id)) throw new Rejection('invalid_action');
  const line = value(await db.from('order_lines').select('photo_path').eq('id',body.id).maybeSingle());
  if (!line?.photo_path) throw new Rejection('missing_photo',404);
  if (action === 'preview') return value(await photos.createSignedUrl(line.photo_path,60));
  if (action === 'download') return value(await photos.createSignedUrl(line.photo_path,60,{download:true}));
  value(await photos.remove([line.photo_path]));
  value(await db.from('order_lines').update({ photo_path: null }).eq('id',body.id));
  return { ok: true };
}

Deno.serve(async request => {
  const origin = request.headers.get('origin');
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store', 'vary': 'Origin',
    'access-control-allow-origin': origin && origins.includes(origin) ? origin : 'null',
    'access-control-allow-headers': 'authorization, apikey, content-type',
    'access-control-allow-methods': 'POST, OPTIONS' };
  const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  try {
    if (origin && !origins.includes(origin)) throw new Rejection('forbidden',403);
    if (request.method === 'OPTIONS') return new Response(null,{status:204,headers});
    if (request.method !== 'POST') throw new Rejection('method',405);
    const action = new URL(request.url).searchParams.get('action') ?? 'checkout';
    if (action === 'checkout') return response(await checkout(request));
    if (action === 'cleanup') {
      const secret = Deno.env.get('CLEANUP_SECRET');
      if (!secret || request.headers.get('authorization') !== 'Bearer ' + secret) throw new Rejection('forbidden',403);
      const paths = value(await db.rpc('abandoned_photos')) as string[];
      if (paths.length) value(await photos.remove(paths));
      const images = value(await db.rpc('abandoned_catalog_images')) as string[];
      if (images.length) value(await db.storage.from('catalog').remove(images));
      value(await db.from('checkout_limits').delete().lt('window_start',new Date(Date.now()-86400000).toISOString()));
      return response({ removed: paths.length + images.length });
    }
    return response(await admin(request,action));
  } catch (error) {
    return error instanceof Rejection ? response({ error: error.message }, error.status)
      : response({ error: 'unavailable' },503);
  }
});
