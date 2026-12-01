import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { defaults, formats, quote, storefront } from '../catalog.js';
import { checkPhotos, limitMessage, whatsappLink } from '../customize.js';

const line = (id, quantity, product = {}) => ({ product, variant: formats.find(f => f.id === id), quantity });

test('static catalogue preserves all posters and fallback prices', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  const { products, categories, online } = await storefront.load();
  assert.equal(online,false);
  assert.equal(categories.length,6);
  assert.equal(products.length,new Set(products.map(p => p.id)).size);
  assert.equal(products.length,226);
  assert.deepEqual(formats.map(f => f.price),[5000,8000,12000,25000]);
  await Promise.all(products.map(p => access(new URL('../'+p.image,import.meta.url))));
});

test('custom and mixed purchases use strict free shipping threshold after discounts', () => {
  assert.equal(quote([line('A3',3)]).total,39000);
  assert.equal(quote([line('A3',5)]).shipping,0);
  assert.equal(quote([line('A4',2),line('A2',1,{id:'ART-001'})]).total,41000);
  assert.equal(quote([line('A4',5)]).shipping,3000);
  assert.equal(quote([]).total,0);
  assert.equal(quote([line('A4',2),line('A2',1)],3000,{kind:'fixed',amount:1000}).total,43000);
  assert.equal(quote([line('A4',2),line('A2',1)],3000,{kind:'fixed',amount:999}).total,40001);
  assert.equal(quote([line('A4',5)],3500,null,45000).total,43500);
  assert.equal(quote([line('A4',3,{id:'ART-001'}),line('A2',1)],0,
    {kind:'percent',amount:10,min_quantity:3,product_ids:['ART-001']}).discount,2400);
});

test('validates file limits without transmission and builds WhatsApp fallback', () => {
  const photo = {name:'photo.jpeg',size:5000000};
  assert.equal(checkPhotos(Array(4).fill(photo),defaults),'');
  assert.equal(checkPhotos(Array(5).fill(photo),defaults),limitMessage);
  assert.equal(checkPhotos([{...photo,size:5000001}],defaults),limitMessage);
  assert.equal(checkPhotos(Array(21).fill({...photo,size:10}),defaults),limitMessage);
  assert.notEqual(checkPhotos([{...photo,name:'photo.svg'}],defaults),'');
  const link = new URL(whatsappLink(defaults.whatsapp,'2 × A4 · 160 DH'));
  assert.equal(link.hostname,'wa.me');
  assert.equal(link.searchParams.get('text'),'2 × A4 · 160 DH');
});
