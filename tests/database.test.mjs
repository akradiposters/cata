import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const modulePath = process.env.AKRADI_PGLITE;
const testDb = modulePath ? test : test.skip;

testDb('Postgres migrations, authorization and transactional checkout', async () => {
  const { PGlite } = await import(pathToFileURL(modulePath));
  const db = new PGlite();
  try {
    // Local stand-ins for the managed Supabase schemas and JWT role context.
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
      create schema auth; create schema storage;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to authenticated,service_role;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(bucket_id text,name text,metadata jsonb,created_at timestamptz default now());
    `);
    for (const migration of ['202612010001_store.sql','202612010002_checkout.sql','202612010003_national_delivery.sql']) {
      await db.exec(await readFile(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
    }
    const scalar = async (sql, params) => Object.values((await db.query(sql,params)).rows[0])[0];
    await db.exec('set role anon');
    assert.equal((await scalar('select public.shop_catalog()')).products.length,226);
    await assert.rejects(db.query('select * from public.orders'), /permission denied/);
    await assert.rejects(db.query('select public.checkout_gate(\'test\')'), /permission denied/);
    await assert.rejects(db.query('select public.abandoned_photos()'), /permission denied/);
    assert.equal(await scalar("select public.shop_coupon('TEST')"), null);
    await db.exec('reset role; set role authenticated');
    assert.equal(await scalar('select public.is_admin()'),false);
    assert.equal(Number(await scalar('select count(*) from public.orders')),0);
    await assert.rejects(db.query("insert into public.categories(id,label) values('test','Test')"), /row.level security/);
    await db.exec(`reset role;
      insert into auth.users values ('a0000000-0000-4000-8000-000000000001');
      insert into public.admins values ('a0000000-0000-4000-8000-000000000001');
      set role authenticated;
      set "request.jwt.claim.sub"='a0000000-0000-4000-8000-000000000001';
      insert into public.delivery_rates values ('rabat',2500);
      insert into public.promotions(label,code,kind,amount,min_quantity,product_ids)
      values ('Test local','TEST','fixed',1000,1,array['ART-001']);
    `);
    assert.equal(await scalar('select public.is_admin()'),true);
    const catalogue = await scalar('select public.shop_catalog()');
    assert.equal(catalogue.promotions.length,0);
    assert.equal(catalogue.settings.default_delivery,3000);
    assert.deepEqual(catalogue.deliveryByCity,{});
    assert.equal((await scalar("select public.shop_coupon('test')")).amount,1000);
    const record = { id:'ART-001', category:'art-culture', name:'Renamed', image:'thumbs/art-culture/1.jpg',
      description:'', active:true, featured:true, is_new:false };
    await assert.rejects(db.query('select public.admin_save_product($1,$2,false)',
      [record,JSON.stringify([{format:'A2',price:-1}])]),/check constraint/);
    assert.equal(await scalar("select name from public.products where id='ART-001'"),'Art & Culture 1');
    await db.exec('reset role; reset "request.jwt.claim.sub"; set role service_role');
    const customer = { name:'Test local', phone:'0600000000', city:'Rabat', cityKey:'rabat', address:'Adresse de test' };
    const items = [{ productId:'ART-001',variantId:'A4',quantity:2 },
      { productId:null, variantId:'A2',quantity:1,photo:'test/photo.jpg' }];
    const place = (hash,total) => scalar('select public.place_order($1,$2,$3,$4,$5,$6)',
      ['b0000000-0000-4000-8000-000000000001',hash,customer,JSON.stringify(items),'TEST',total]);
    await assert.rejects(place('first',41000),/price_changed/);
    const saved = await place('first',43000);
    assert.match(saved.reference,/^AK-[A-F0-9]{32}$/);
    assert.equal(saved.total,43000);
    assert.equal((await place('first',43000)).created,false);
    await assert.rejects(place('different',43000),/request_conflict/);
    await db.exec('reset role; set role authenticated; set "request.jwt.claim.sub"=\'a0000000-0000-4000-8000-000000000001\'');
    assert.equal(Number(await scalar('select count(*) from public.orders')),1);
    assert.equal(await scalar('select kind from public.orders'),'mixed');
    assert.equal(Number(await scalar('select count(*) from public.order_lines')),2);
    await db.exec("update public.orders set status='livrée'");
    assert.equal((await scalar('select public.admin_metrics()')).revenue,43000);
    assert.equal(Number(await scalar('select count(*) from public.order_history')),2);
    await assert.rejects(db.query("update public.orders set total=0"), /permission denied/);
    await db.exec('reset "request.jwt.claim.sub"');
    assert.equal(Number(await scalar('select count(*) from public.orders')),0);
    await db.exec(`reset role;
      insert into storage.objects values
      ('customer-photos','test/photo.jpg','{"size":100}', now()-interval '25 hours'),
      ('customer-photos','abandoned.jpg','{"size":100}',now()-interval '25 hours'),
      ('customer-photos','recent.jpg','{"size":100}',now()-interval '2 hours');
      set role service_role;
    `);
    assert.deepEqual((await db.query('select public.abandoned_photos()')).rows,
      [{ abandoned_photos:'abandoned.jpg' }]);
    assert.equal(Number(await scalar('select public.storage_used()')),300);
    assert.equal(await scalar("select public.reserve_upload('c0000000-0000-4000-8000-000000000001',850000000)"),false);
    const nationalOrder = (key, quantity, total) => scalar(
      'select public.place_order($1,$2,$3,$4,$5,$6)',
      [key,'national-test',{ ...customer, city:'Dakhla' },
        JSON.stringify([{ productId:'ART-001',variantId:'A4',quantity }]),'',total]);
    assert.equal((await nationalOrder('d0000000-0000-4000-8000-000000000001',5,43000)).total,43000);
    assert.equal((await nationalOrder('d0000000-0000-4000-8000-000000000002',6,48000)).total,48000);
    await db.exec('reset role');
    await db.exec(await readFile(new URL('../supabase/migrations/202612010004_admin_orders.sql',import.meta.url),'utf8'));
    assert.equal(await scalar('select reference from public.orders where request_id=$1',
      ['b0000000-0000-4000-8000-000000000001']),saved.reference);
    await db.exec('set role service_role');
    const newOrder = await nationalOrder('d0000000-0000-4000-8000-000000000003',6,48000);
    assert.match(newOrder.reference,/^AK-\d{6}$/);
    await db.exec('reset role; set role authenticated');
    assert.equal(Number(await scalar('select count(*) from public.admin_order_list')),0);
    await db.exec(`set "request.jwt.claim.sub"='a0000000-0000-4000-8000-000000000001'`);
    assert.equal(Number(await scalar('select product_count from public.admin_order_list where reference=$1',[newOrder.reference])),6);
    await assert.rejects(db.query('update public.orders set archived_at=now() where reference=$1',[newOrder.reference]),/orders_archive_closed/);
    await db.query("update public.orders set status='annulée', archived_at=now(), is_test=true where reference=$1",[newOrder.reference]);
    assert.equal(await scalar('select is_test from public.admin_order_list where reference=$1',[newOrder.reference]),true);
  } finally { await db.close(); }
});
