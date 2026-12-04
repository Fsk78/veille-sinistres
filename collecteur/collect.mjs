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

// Augmenter ce numéro quand les règles de classement changent : la collecte repart alors de zéro
// (les sources fournissent elles-mêmes 10 jours d'historique, sauf Vigicrues).
const DATA_VERSION = 3;
if (prev.state && prev.state._collecte?.version !== DATA_VERSION) { console.log('Nouvelles règles : historique et géocodage recalculés'); delete prev.events; delete prev.geo; delete prev.state }

const KEYS = ['FIRMS_KEY', 'X_BEARER', 'X_QUERY', 'X_EVERY', 'X_MAX', 'TELEGRAM_CHANNELS', 'INSTAGRAM_TOKEN', 'INSTAGRAM_USER_ID', 'INSTAGRAM_ACCOUNTS', 'GUST_MIN'];
const cfg = Object.fromEntries(KEYS.map(k => [k, (process.env[k] || '').trim()]).filter(([, v]) => v));
const VS = {
  async get(k) { return k === 'cfg' ? cfg : (prev[k] ?? null) },
  async put(k, v) { if (k !== 'cfg') fs.writeFileSync(OUT + k + '.json', v) },
};
const c = await _test.collect({ VS }, process.env.FORCE === '1' || !prev.state);
c.ST._collecte.version = DATA_VERSION; fs.writeFileSync(OUT + 'state.json', JSON.stringify(c.ST));
// « Qui contacter » : recherche automatique dans les registres publics pour chaque sinistre dont les articles citent
// une entreprise, une adresse ou un bailleur. Refaite seulement si ces indices changent ou si un registre était en panne.
const getJ = async u => { const r = await fetch(u, { headers: { 'User-Agent': 'veille-sinistres (GitHub Actions)' } }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json() };
let nWho = 0;
for (const e of Object.values(c.EV).sort((a, b) => b.t - a.t)) {
  if (e.src === 'firms' || nWho >= 30) continue; // 30 par passage : la file se vide en quelques collectes
  const g = _test.whoGuess(e); if (!g.name && !g.adr) { if (e.who) { delete e.who; nWho++ } continue } // indices retirés par une règle corrigée
  const w = e.who; if (w && w.name === g.name && w.adr === g.adr && !w.ent?.err && !w.co?.err) continue;
  e.who = await _test.whoLookup(getJ, g.name, g.adr, e); nWho++;
  await new Promise(r => setTimeout(r, 400)); // l'annuaire des entreprises limite à 7 appels par seconde
}
if (nWho) fs.writeFileSync(OUT + 'events.json', JSON.stringify(c.EV));
console.log('Qui contacter :', nWho, 'recherche(s)');

// liste courte des sinistres touchant des professionnels ou des collectivités (pour la recherche de contacts)
const pro = Object.values(c.EV).filter(e => _test.proOf(e) && !e.indus && e.dep).sort((a, b) => b.t - a.t)
  .map(e => ({ id: e.id, date: new Date(e.t).toISOString(), type: e.type, gravite: e.sev, titre: e.title, commune: e.place || '', insee: e.insee || '', departement: e.dep, qui_contacter: e.who || null, sources: (e.items || []).slice(0, 3).map(i => ({ titre: i.title, media: i.source, url: i.url })) }));
fs.writeFileSync(OUT + 'pro.json', JSON.stringify(pro, null, 1));
console.log('Sinistres professionnels :', pro.length);
for (const [k, s] of Object.entries(c.ST)) if (!k.startsWith('_')) console.log(`${k.padEnd(10)} ${s.statut ?? '-'} ${s.n ?? ''} ${s.message || ''}`);
console.log('Sinistres en mémoire :', Object.keys(c.EV).length);
