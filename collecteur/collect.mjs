// Lance une collecte (GitHub Actions) : relit l'état publié sur le site, interroge les sources,
// et écrit site/data/{events,geo,state}.json que l'étape suivante publie.
import fs from 'fs';
import { _test } from './collecteur.mjs';

const SITE = (process.env.SITE_URL || '').replace(/\/+$/, '');
const OUT = new URL('../site/data/', import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });

const prev = {};
for (const k of ['events', 'geo', 'state']) {
  const r = await fetch(`${SITE}/data/${k}.json?t=${Date.now()}`, { cache: 'no-store' }).catch(e => ({ ok: false, status: 0, e }));
  if (r.ok) prev[k] = await r.json();
  else if (r.status === 404) console.log(`${k}.json absent : première collecte`);
  // toute autre erreur : on s'arrête pour ne pas écraser l'historique publié
  else { console.error(`Impossible de relire ${k}.json (${r.status || r.e?.message}) : collecte annulée`); process.exit(1) }
}

const KEYS = ['FIRMS_KEY', 'X_BEARER', 'X_QUERY', 'X_EVERY', 'X_MAX', 'TELEGRAM_CHANNELS', 'INSTAGRAM_TOKEN', 'INSTAGRAM_USER_ID', 'INSTAGRAM_ACCOUNTS', 'GUST_MIN'];
const cfg = Object.fromEntries(KEYS.map(k => [k, (process.env[k] || '').trim()]).filter(([, v]) => v));
const VS = {
  async get(k) { return k === 'cfg' ? cfg : (prev[k] ?? null) },
  async put(k, v) { if (k !== 'cfg') fs.writeFileSync(OUT + k + '.json', v) },
};
const c = await _test.collect({ VS }, process.env.FORCE === '1');
for (const [k, s] of Object.entries(c.ST)) if (!k.startsWith('_')) console.log(`${k.padEnd(10)} ${s.statut ?? '-'} ${s.n ?? ''} ${s.message || ''}`);
console.log('Sinistres en mémoire :', Object.keys(c.EV).length);
