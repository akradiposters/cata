import { copyFile, lstat, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { categories } from './catalog.js';
import { supabase } from './config.js';

const root = dirname(fileURLToPath(import.meta.url));
const output = join(root, 'dist');
const pagesLimit = 25 * 1024 * 1024;
const frontend = [
  'index.html', 'styles.css', 'script.js', 'api.js', 'catalog.js', 'config.js', 'customize.js', 'logo.webp', 'poster-personnalise.webp',
  'admin/index.html', 'admin/admin.css', 'admin/admin.js', 'admin/money.js'
];
const images = categories.flatMap(({ id, count }) =>
  Array.from({ length: count }, (_, index) => `thumbs/${id}/${index + 1}.jpg`));

if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(supabase.url) || !/^sb_publishable_[\w-]+$/.test(supabase.publishableKey)) {
  throw new Error('config.js doit contenir une URL Supabase et une clé publique sb_publishable_.');
}

const files = [...frontend, ...images];
let total = 0;
for (const file of files) {
  const stats = await lstat(join(root, file));
  if (!stats.isFile() || stats.size > pagesLimit) throw new Error(`Fichier incompatible avec Cloudflare Pages : ${file}`);
  total += stats.size;
}

const existing = await lstat(output).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});
if (existing && !existing.isDirectory()) throw new Error('dist doit être un dossier normal.');
// This fixed, generated directory is disposable. Reject junctions and other links.
if (existing?.isSymbolicLink()) throw new Error('dist ne doit pas être un lien.');
await rm(output, { recursive: true, force: true });
for (const file of files) {
  const target = join(output, file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(root, file), target);
}
const headers = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY

/admin/*
  X-Robots-Tag: noindex, nofollow
`;
await writeFile(join(output, '_headers'), headers, 'utf8');
console.log(`dist : ${files.length + 1} fichiers, dont ${images.length} JPG · ${((total + Buffer.byteLength(headers)) / 1048576).toFixed(2)} Mio.`);
