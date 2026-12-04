// Collecteur « Veille sinistres » — Cloudflare Worker (formule Workers Paid requise : 5 $/mois)
// 1) toutes les 15 min (déclencheur Cron) : interroge les sources, classe, géolocalise, garde 10 jours
// 2) sert de connecteur MCP à Claude : https://<worker>.workers.dev/mcp/<ACCES>
// 3) garde les clés API (saisies depuis le tableau de bord, onglet « Clés et sources »)
//
// À configurer dans Cloudflare (voir le guide) :
//   - liaison KV nommée  VS   (Settings > Bindings > KV namespace)
//   - secret             ACCES (Settings > Variables and Secrets) : longue chaîne aléatoire, fait partie de l'adresse du connecteur
//   - déclencheur Cron   */15 * * * *   (Settings > Triggers)

// --- analyse (identique à la V1, testée par test_pure.js) ---
const DEPS={'01':'Ain','02':'Aisne','03':'Allier','04':'Alpes-de-Haute-Provence','05':'Hautes-Alpes','06':'Alpes-Maritimes','07':'Ardèche','08':'Ardennes','09':'Ariège','10':'Aube','11':'Aude','12':'Aveyron','13':'Bouches-du-Rhône','14':'Calvados','15':'Cantal','16':'Charente','17':'Charente-Maritime','18':'Cher','19':'Corrèze','2A':'Corse-du-Sud','2B':'Haute-Corse','21':"Côte-d'Or",'22':"Côtes-d'Armor",'23':'Creuse','24':'Dordogne','25':'Doubs','26':'Drôme','27':'Eure','28':'Eure-et-Loir','29':'Finistère','30':'Gard','31':'Haute-Garonne','32':'Gers','33':'Gironde','34':'Hérault','35':'Ille-et-Vilaine','36':'Indre','37':'Indre-et-Loire','38':'Isère','39':'Jura','40':'Landes','41':'Loir-et-Cher','42':'Loire','43':'Haute-Loire','44':'Loire-Atlantique','45':'Loiret','46':'Lot','47':'Lot-et-Garonne','48':'Lozère','49':'Maine-et-Loire','50':'Manche','51':'Marne','52':'Haute-Marne','53':'Mayenne','54':'Meurthe-et-Moselle','55':'Meuse','56':'Morbihan','57':'Moselle','58':'Nièvre','59':'Nord','60':'Oise','61':'Orne','62':'Pas-de-Calais','63':'Puy-de-Dôme','64':'Pyrénées-Atlantiques','65':'Hautes-Pyrénées','66':'Pyrénées-Orientales','67':'Bas-Rhin','68':'Haut-Rhin','69':'Rhône','70':'Haute-Saône','71':'Saône-et-Loire','72':'Sarthe','73':'Savoie','74':'Haute-Savoie','75':'Paris','76':'Seine-Maritime','77':'Seine-et-Marne','78':'Yvelines','79':'Deux-Sèvres','80':'Somme','81':'Tarn','82':'Tarn-et-Garonne','83':'Var','84':'Vaucluse','85':'Vendée','86':'Vienne','87':'Haute-Vienne','88':'Vosges','89':'Yonne','90':'Territoire de Belfort','91':'Essonne','92':'Hauts-de-Seine','93':'Seine-Saint-Denis','94':'Val-de-Marne','95':"Val-d'Oise",'971':'Guadeloupe','972':'Martinique','973':'Guyane','974':'La Réunion','976':'Mayotte'};
const norm=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[’`]/g,"'").replace(/[-\s]+/g,' ').trim();
const DEPN=Object.fromEntries(Object.entries(DEPS).map(([c,n])=>[norm(n),c]));DEPN['reunion']='974';const DROMN=new Set(['guadeloupe','martinique','guyane','la reunion','reunion','mayotte']);
const TYPES={incendie:{l:'Incendie',c:'#e4572e'},inondation:{l:'Inondation / crue',c:'#1f6fd1'},tempete:{l:'Tempête / vent',c:'#7a4fc9'},grele:{l:'Grêle',c:'#0f9fae'},catnat:{l:'CATNAT',c:'#8a5a2b'},bris:{l:'Bris de machine',c:'#d99a00'},autre:{l:'Explosion, effondrement, dégât des eaux',c:'#4a5563'}};
const RX=[
  ['catnat',/catastrophe naturelle|\bcat ?nat\b/],
  ['grele',/\bgrele|\bgrelons?\b/],
  ['tempete',/\btempete|\brafales?\b|\bcyclone|\btornade|\bouragan|vents? violents?|coup de vent|toitures? arrachee|arbres? (?:tombes?|arraches?|deracines?)/],
  ['inondation',/\binond|\bcrues?\b|coulees? de boue|\bsubmersion|\bdeborde|montee des eaux/],
  ['bris',/bris de machine|\bavarie|court circuit|\bsurtension|\btransformateur|panne (?:geante|generale|electrique)/],
  ['incendie',/\bincendi|\bfeux?\b|\bflammes\b|\bembrase|\bcalcine|\bravage par le feu/],
  ['autre',/\bexplos|\beffondr|\becroul|degats? des eaux|fuite de gaz|rupture de canalisation/],
];
const NOISE=/feux? verts?|feux? d'artifice|cessez le feu|coup de feu|armes? a feu|feux? rouges?|feux? tricolores?|feux? de signalisation|feux? de camp|sous le feu des|feu sacre|feux? de la rampe|\bguerre\b|ukraine|\bgaza\b|israel|russie|liban|syrie|soudan|etats unis|californie|australie|canada|bresil|espagne|italie|portugal|allemagne|belgique|suisse|royaume uni|angleterre|\bgrece\b|turquie|maroc|algerie|tunisie|\bchine\b|\binde\b|japon|indonesie|philippines|mexique|argentin|patagonie|\bchili\b|\bperou\b|bolivie|colombie|venezuela|quebec|ontario|new york|floride|texas|irlande|ecosse|pays bas|suede|norvege|pologne|roumanie|\biran\b|\birak\b|pakistan|bangladesh|vietnam|thailande|\bcoree\b|nigeria|\bkenya\b|egypte|madagascar|\bexercice|\bprevention|\bppri\b|\bproces\b|\bprison\b|\bcondamn|\btribunal\b|\bjuge(?:s|ment)?\b|zone inondable|\bnormes?\b|\berosion\b|\bcommentez\b|d'ici (?:a|\d)/;
function classify(text){const t=norm(text);if(NOISE.test(t))return null;for(const [k,r] of RX)if(r.test(t))return k;return null}
function severity(text){const t=norm(text).replace(/\b(?:aucune?|pas de|sans faire de|sans|ni) (?:victimes?|blesses?|morts?)\b/g,' ');
  if(/\bmorts?\b|\bmeurt\b|\bperi\b|sans vie|\bdeces\b|\bdecede|\btue[es]?\b|\bvictimes?\b|entierement|\bravage|\bdetruit|dizaines? de|centaines? de|\bevacu|\breloge|sans abri|inhabitable|\beffondr|vigilance rouge|alerte rouge/.test(t))return 3;
  if(/\bblesse|\bdegats\b|\bendommag|\bimportant|\bviolent|\bsinistr|vigilance orange|\bintoxiqu|\bgros incendie|\bspectaculaire/.test(t))return 2;return 1}
const JOIN=new Set(['sur','sous','les','lès','le','la','de','du','des','en','et','aux','au','lez','l','d']);
const STOP=new Set(['incendie','incendies','feu','feux','pompiers','pompier','sapeurs','inondation','inondations','tempete','grele','video','videos','photos','direct','info','infos','faits divers','drame','alerte','france','un','une','le','la','les','l','des','ce','cette','mis','urgent','exclusif','meteo','orages','orage','crues','crue','vigilance','ville','commune','quartier','centre','rue','avenue','boulevard','place','route','nord','sud','est','ouest','janvier','fevrier','mars','avril','mai','juin','juillet','aout','septembre','octobre','novembre','decembre','lundi','mardi','mercredi','jeudi','vendredi','samedi','dimanche','noel','ile de france']);
const CAP=/^(?:[A-ZÀ-ÖØ-Þ]|[dlDL]['’][A-ZÀ-ÖØ-Þ])/;
function grab(s){const out=[];
  for(const w0 of s.split(/\s+/)){if(out.length&&/^[«"(\[]/.test(w0))break;
    const stop=/[,.:;!?»"…)\]]$/.test(w0);const w=w0.replace(/^[«"(]+/,'').replace(/[,.:;!?»"…()\[\]]+$/,'');
    if(!w)break;const lw=w.toLowerCase().replace(/['’]$/,'');
    if(!(CAP.test(w)||(out.length&&JOIN.has(lw))))break;
    out.push(w);if(stop||out.length>=5)break}
  while(out.length&&JOIN.has(out.at(-1).toLowerCase().replace(/['’]$/,'')))out.pop();
  return out}
// Lieux candidats d'un titre, dans l'ordre d'essai. kind: c = commune, d = département seul, x = l'un ou l'autre
function placeCandidates(title){
  const s=String(title).replace(/^\s*\[[^\]]*\]\s*/,'');const out=[];const deps=[];
  const push=(words,kind,prefix)=>{if(!words.length)return;let name=words.join(' ');if(prefix)name=prefix+' '+name;const k=norm(name);if(!STOP.has(k)&&k.length>1)out.push({name,kind})};
  const pre=s.match(/^([A-ZÀ-ÖØ-Þ][^:.!?]{1,45}?)\s*[.:]\s/);if(pre){const g=grab(pre[1]);if(g.join(' ')===pre[1].trim().replace(/\s+/g,' '))push(g,'x')}
  for(const m of s.matchAll(/\(([^)]{1,40})\)/g)){const v=m[1].trim();if(/^(?:\d{2,3}|2[AB])$/.test(v)){if(DEPS[v])deps.push(v)}else push(grab(v),'x')}
  for(const m of s.matchAll(/(?:^|[\s(«"])(à|au|aux|près de|près d['’]|à proximité de|vers|sur la commune de|commune de|ville de)\s*(?=[A-ZÀ-ÖØ-Þ])/g)){
    const w=grab(s.slice(m.index+m[0].length));const p=m[1];
    if(p==='au')push(w,'c','Le');if(p==='aux')push(w,'c','Les');push(w,'c')}
  for(const m of s.matchAll(/(?:^|\s)(dans l['’]|dans les|dans le|dans la|en)\s*(?=[A-ZÀ-ÖØ-Þ])/g))push(grab(s.slice(m.index+m[0].length)),'d');
  const seen=new Set();const cands=[];
  for(const c of out){const k=norm(c.name);
    if((c.kind!=='c'||DROMN.has(k))&&DEPN[k]&&k!=='paris'){deps.push(DEPN[k]);continue}
    if(c.kind==='d'||seen.has(k))continue;seen.add(k);cands.push(c.name)}
  return {cands:cands.slice(0,5),deps:[...new Set(deps)]}}
function parseCSV(t){const L=String(t).trim().split(/\r?\n/);if(!/^latitude,/.test(L[0]||''))return null;const h=L[0].split(',');return L.slice(1).filter(Boolean).map(l=>{const v=l.split(',');const o={};h.forEach((k,i)=>o[k]=v[i]);return o})}
// Regroupe les pixels satellite en foyers (maille ~2 km par jour) ; une maille vue 5 jours ou plus = site industriel probable
function clusterFirms(rows){const cells={},days={};
  for(const r of rows){const la=+r.latitude,lo=+r.longitude,f=+r.frp||0;if(!isFinite(la)||!isFinite(lo))continue;
    const ck=Math.round(la/0.02)+'_'+Math.round(lo/0.02);(days[ck]??=new Set()).add(r.acq_date);
    const k=r.acq_date+'|'+ck;const c=cells[k]??={ck,date:r.acq_date,lat:la,lon:lo,n:0,frp:0,max:-1,time:'0000'};
    c.n++;c.frp+=f;if(f>c.max){c.max=f;c.lat=la;c.lon=lo}const tm=String(r.acq_time||'').padStart(4,'0');if(tm>c.time)c.time=tm}
  // fusionne les mailles voisines du même jour (un foyer coupé par la grille)
  const kept=[];for(const c of Object.values(cells).sort((a,b)=>b.max-a.max)){
    const k=kept.find(o=>o.date===c.date&&Math.abs(o.lat-c.lat)<0.03&&Math.abs(o.lon-c.lon)<0.03);
    if(k){k.n+=c.n;k.frp+=c.frp;if(c.time>k.time)k.time=c.time;k.indus=k.indus||days[c.ck].size>=5}else kept.push({...c,indus:days[c.ck].size>=5})}
  return kept}
const PRO=/\b(?:entrepots?|usines?|hangars?|entreprises?|societes?|commerces?|magasins?|boutiques?|restaurants?|brasseries?|boulangeries?|pharmacies?|hotels?|campings?|supermarches?|hypermarches?|centre commercial|ateliers?|bureaux|locaux|local commercial|zone (?:industrielle|artisanale|d'activites?)|exploitation agricole|batiments? agricoles?|corps de ferme|granges?|centre equestre|haras|scieries?|menuiseries?|garage automobile|concessions?|station service|imprimeries?|cooperatives?|silos?|ecoles?|colleges?|lycees?|gymnases?|eglises?|mairies?|ehpad|cliniques?|parkings?|salle des fetes|stations? d'epuration|dechetteries?|centres? de tri)\b/;
const isPro=t=>PRO.test(norm(t));
const proOf=e=>[e.title,...(e.items||[]).map(i=>i.title)].some(isPro); // recalculé avec la règle du jour
// « Qui contacter » : pré-remplissage depuis les titres (l'utilisateur corrige au besoin)
const NAMEKW=/\b(?:[Ee]ntrep[ôo]ts?|[Uu]sines?|[Ss]oci[ée]t[ée]s?|[Ee]ntreprises?|[Mm]agasins?|[Rr]estaurants?|[Bb]rasseries?|[Bb]oulangeries?|[Hh][ôo]tels?|[Cc]ampings?|[Ss]upermarch[ée]s?|[Hh]ypermarch[ée]s?|[Gg]arages?|[Cc]oncessions?|[Ii]mprimeries?|[Cc]oop[ée]ratives?|[Ss]ilos?|[Ss]cieries?|[Mm]enuiseries?|[Ee]nseignes?|[Gg]roupes?|[Cc]liniques?|[Dd]iscoth[èe]ques?|[Bb]ars?|[Pp]izzerias?|[Cc]ommerces?) +(?:(?:de la|de l'|du|des|de|d') *)?(«[^»\n]{2,40}»|"[^"\n]{2,40}"|[A-ZÉÈÀÂÎÔ0-9][\wÀ-ÿ'&.-]*(?: [A-ZÉÈÀÂÎÔ0-9&][\wÀ-ÿ'&.-]*){0,3})/gu;
const guessName=(t,place)=>{for(const m of String(t||'').replace(/[’`]/g,"'").matchAll(NAMEKW)){const n=m[1].replace(/[«»"]/g,'').replace(/[.]+$/,'').trim();if(/[A-Za-zÀ-ÿ]{2}/.test(n)&&!/^\d/.test(n)&&(!place||norm(n)!==norm(place)))return n}return ''};
const ADR=/(?:\b\d{1,4}(?:\s?(?:bis|ter))?,?\s+)?(?:[Rr]ue|[Aa]venue|[Bb]oulevard|[Bb]d|[Pp]lace|[Aa]ll[ée]e|[Ii]mpasse|[Cc]hemin|[Rr]oute|[Qq]uai|[Cc]ours|[Ss]quare|[Pp]assage|[Cc]it[ée]|[Rr][ée]sidence|[Ff]aubourg)\s+(?:(?:de la|de l'|du|des|de|d'|l')\s*)?[A-ZÉÈÀÂÎÔ0-9][^,.;:!?()«»"]{1,40}/u;
const guessAddr=t=>{const m=String(t||'').replace(/[’`]/g,"'").match(ADR);if(!m)return '';
  const w=m[0].trim().split(/\s+/),k=w.findIndex(x=>/^(?:[Rr]ue|[Aa]venue|[Bb]oulevard|[Bb]d|[Pp]lace|[Aa]ll[ée]e|[Ii]mpasse|[Cc]hemin|[Rr]oute|[Qq]uai|[Cc]ours|[Ss]quare|[Pp]assage|[Cc]it[ée]|[Rr][ée]sidence|[Ff]aubourg)$/.test(x));
  let j=k+1;while(j<w.length&&(/^[A-ZÉÈÀÂÎÔ0-9]/.test(w[j])||/^(?:de|du|des|la|le|les|d'|l'|sur|aux|et)$/.test(w[j])||/^[dl]'[A-ZÉÈÀÂÎÔ]/.test(w[j])))j++;
  while(j>k+1&&/^(?:de|du|des|la|le|les|d'|l'|sur|aux|et)$/.test(w[j-1]))j--; // pas d'article orphelin en fin
  return j>k+1?w.slice(0,j).join(' '):''};
const BAIL=/\b(?:Paris Habitat|CDC Habitat|Immobili[èe]re 3F|Groupe 3F|RIVP|Elogie[- ]Siemp|Seqens|Vilogia|Logirep|Batig[èe]re|Erilia|Valophis|Logement Francilien|Unicil|Logirem|ICF Habitat|Emma[üu]s Habitat|Domaxis|Efidis|Osica|(?:[A-ZÉ][\wÀ-ÿ-]+ ){1,3}Habitat|Habitat (?:\d{2}\b|[A-ZÉ][\wÀ-ÿ-]+)|OPH (?:de |d')?[A-ZÉ][\wÀ-ÿ-]+)/u;
const bailleur=t=>(String(t||'').replace(/[’`]/g,"'").match(BAIL)||[''])[0];
const whoGuess=e=>{const t=[e.title,...(e.items||[]).map(i=>i.title)].join(' \n | '),bail=bailleur(t);return {name:guessName(t,e.place)||bail,adr:guessAddr(t),bail}};
const WHO_AE='https://recherche-entreprises.api.gouv.fr/search?per_page=3&q=',PLM=/^(75056|69123|13055)$/;
const WHO_RNIC='https://tabular-api.data.gouv.fr/api/resources/3ea8e2c3-0038-464a-b17e-cd5c91f65ce2/data/?page_size=50';
async function whoCompanies(get,name,e){let j={};
  for(const f of [e.insee&&!PLM.test(e.insee)?'&code_commune='+e.insee:'',e.dep?'&departement='+e.dep:'',''].filter((f,i)=>f||i===2)){j=await get(WHO_AE+encodeURIComponent(name)+f);if(j.results?.length)break}
  return (j.results||[]).map(r=>{const loc=(r.matching_etablissements||[]).find(m=>m.commune===e.insee||String(m.code_postal||'').startsWith(e.dep||'#'));
    return {n:r.nom_complet,siren:r.siren,ferme:r.etat_administratif==='C',loc:loc?.adresse||'',siege:r.siege?.adresse||'',
      dir:(r.dirigeants||[]).filter(x=>!/commissaire/i.test(x.qualite||'')).slice(0,4).map(x=>({p:x.type_dirigeant==='personne morale'?x.denomination:`${x.prenoms||''} ${String(x.nom||'').replace(/\s*\(.*\)/,'')}`.trim(),q:x.qualite||''}))}})}
async function whoCopros(get,adr,e){
  let b=(await get('https://api-adresse.data.gouv.fr/search/?limit=1&q='+encodeURIComponent(adr+' '+(e.place||''))+(e.insee&&!PLM.test(e.insee)?'&citycode='+e.insee:'')))?.features?.[0];
  if(b&&e.dep&&!String(b.properties.citycode).startsWith(e.dep))b=null; // pas d'homonyme dans un autre département
  if(!b)return {ban:null,cop:[]};
  const [lon,lat]=b.geometry.coordinates,P=b.properties;
  const dist=r=>Math.hypot((r.latitude-lat)*111e3,(r.longitude-lon)*111e3*Math.cos(lat*Math.PI/180));
  const rs=((await get(WHO_RNIC+`&latitude__greater=${lat-7e-4}&latitude__less=${lat+7e-4}&longitude__greater=${lon-1e-3}&longitude__less=${lon+1e-3}`)).data||[]).map(r=>({r,d:dist(r)})).filter(x=>x.d<=80).sort((a,b)=>a.d-b.d).slice(0,6);
  return {ban:{l:P.label,ok:P.score>=.6&&P.type==='housenumber'},cop:rs.map(({r,d})=>({n:r.nom_usage_copropriete||'',a:r.adresse_reference||'',d:Math.round(d),lots:r.nombre_total_lots,hab:r.nombre_lots_habitation,imm:r.numero_immatriculation||'',
    syn:/non partag/i.test(r.raison_sociale_representant_legal||'')?'':(r.raison_sociale_representant_legal||''),type:r.type_syndic||'',mandat:r.mandat_en_cours==='Mandat en cours',siret:r.siret_representant_legal||''}))}}
async function whoLookup(get,name,adr,e){const fail=err=>({err:String(err.message||err)});
  const [ent,co]=await Promise.all([name?whoCompanies(get,name,e).catch(fail):null,adr?whoCopros(get,adr,e).catch(fail):null]);
  return {name,adr,ent,co,at:Date.now()}}
const firmsSev=max=>max>30?3:max>=8?2:1;
const gustSev=g=>g>=130?3:g>=110?2:1;


const DAY = 864e5;
const VERSION = '2.0.0';
const PARAMS = {
  FIRMS_KEY: { secret: true, label: 'Clé NASA FIRMS (MAP_KEY)', aide: 'Gratuite : firms.modaps.eosdis.nasa.gov/api/map_key' },
  X_BEARER: { secret: true, label: 'Jeton X (Bearer Token)', aide: 'developer.x.com, payant à l’usage (~0,005 $/message lu)' },
  X_QUERY: { label: 'Requête X', aide: 'ex. from:PompiersParis -is:retweet (vide = X désactivé)', def: 'from:PompiersParis -is:retweet' },
  X_EVERY: { label: 'X : intervalle (minutes)', aide: 'Minimum 15', def: '30' },
  X_MAX: { label: 'X : messages max par appel', aide: '10 à 100', def: '20' },
  TELEGRAM_CHANNELS: { label: 'Chaînes Telegram publiques', aide: 'Noms séparés par des virgules, tels qu’après t.me/ (vide = désactivé)', def: '' },
  INSTAGRAM_TOKEN: { secret: true, label: 'Jeton Instagram (Meta, longue durée)', aide: 'Compte Instagram professionnel relié à une page Facebook ; expire après ~60 jours' },
  INSTAGRAM_USER_ID: { label: 'ID de votre compte Instagram professionnel', aide: 'IG User ID (chiffres)', def: '' },
  INSTAGRAM_ACCOUNTS: { label: 'Comptes Instagram à suivre', aide: 'Noms d’utilisateur de comptes professionnels, séparés par des virgules', def: '' },
  GUST_MIN: { label: 'Seuil rafales « tempête » (km/h)', aide: '60 à 150', def: '90' },
};
const SOURCES = {
  firms: { l: 'Satellite NASA (incendies)', every: 15, cle: 'FIRMS_KEY' },
  presse: { l: 'Presse (Google Actualités)', every: 15 },
  vigicrues: { l: 'Vigicrues (crues)', every: 30 },
  meteo: { l: 'Météo modèle (vent, grêle)', every: 180 },
  x: { l: 'X', every: 30, cle: 'X_BEARER' },
  telegram: { l: 'Telegram (chaînes publiques)', every: 15 },
  instagram: { l: 'Instagram (comptes pros)', every: 60, cle: 'INSTAGRAM_TOKEN' },
};

// ---------- outils ----------
const parisDay = t => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
const safeId = s => String(s).replace(/[^A-Za-z0-9_.~:@+-]/g, '_').slice(0, 140);
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e.toLowerCase()] ?? m));
const strip = s => decode(String(s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
async function getText(u, opt = {}) {
  let r;
  try { r = await fetch(u, { ...opt, signal: AbortSignal.timeout(opt.ms || 30000), headers: { 'User-Agent': 'Mozilla/5.0 (VeilleSinistres)', ...(opt.headers || {}) } }) }
  catch (e) { throw new Error(`${new URL(u).hostname} injoignable (${e.cause?.code || e.cause?.message || e.name})`) }
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + new URL(u).hostname);
  return r.text();
}
const getJSON = async (u, o) => JSON.parse(await getText(u, o));
async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; try { out[k] = await fn(items[k]) } catch (e) { out[k] = e } } }));
  return out;
}

// ---------- contexte d'une collecte ----------
class Ctx {
  constructor(env) { this.env = env; }
  async load() {
    const kv = this.env.VS;
    const [cfg, ev, geo, st] = await Promise.all(['cfg', 'events', 'geo', 'state'].map(k => kv.get(k, 'json')));
    this.cfg = cfg || {}; this.EV = ev || {}; this.GEO = geo || {}; this.ST = st || {};
    return this;
  }
  p(k) { const v = this.cfg[k]; return v != null && v !== '' ? String(v) : (PARAMS[k].def ?? ''); }
  async save() {
    const lim = Date.now() - 10 * DAY;
    for (const [id, e] of Object.entries(this.EV)) if (e.t < lim) delete this.EV[id];
    const ids = Object.keys(this.EV);
    if (ids.length > 8000) ids.sort((a, b) => this.EV[a].t - this.EV[b].t).slice(0, ids.length - 8000).forEach(id => delete this.EV[id]);
    const g = Object.keys(this.GEO); if (g.length > 40000) g.slice(0, g.length - 40000).forEach(k => delete this.GEO[k]);
    const kv = this.env.VS;
    await Promise.all([kv.put('events', JSON.stringify(this.EV)), kv.put('geo', JSON.stringify(this.GEO)), kv.put('state', JSON.stringify(this.ST))]);
  }
  upsert(e) {
    e.id = safeId(e.id); const o = this.EV[e.id];
    if (!o) { e.first = Date.now(); this.EV[e.id] = e; return }
    o.sev = Math.max(o.sev, e.sev); if (e.t > o.t) { o.t = e.t; o.title = e.title }
    if (e.items) { const have = new Set((o.items || []).map(i => i.url)); o.items = (o.items || []).concat(e.items.filter(i => !have.has(i.url))).slice(0, 12) }
    for (const k of ['lat', 'lon', 'place', 'insee', 'dep', 'extra', 'indus']) if (e[k] != null) o[k] = e[k];
    if (e.pro) o.pro = true;
  }
  async communeByName(name, dep) {
    const key = 'n|' + norm(name) + '|' + (dep || ''); if (key in this.GEO) return this.GEO[key];
    const r = await getJSON('https://geo.api.gouv.fr/communes?nom=' + encodeURIComponent(name) + '&fields=nom,code,centre,codeDepartement,population&boost=population&limit=15');
    const ex = r.filter(x => norm(x.nom) === norm(name) && x.centre).sort((a, b) => (b.population || 0) - (a.population || 0));
    const p = (dep && ex.find(x => x.codeDepartement === dep)) || ex[0];
    const v = p ? { place: p.nom, insee: p.code, dep: p.codeDepartement, lat: p.centre.coordinates[1], lon: p.centre.coordinates[0] } : null;
    return this.GEO[key] = v;
  }
  async communeAt(lat, lon) {
    const key = 'p|' + lat.toFixed(2) + ',' + lon.toFixed(2); if (key in this.GEO) return this.GEO[key];
    const r = await getJSON('https://geo.api.gouv.fr/communes?lat=' + lat.toFixed(4) + '&lon=' + lon.toFixed(4) + '&fields=nom,code,codeDepartement');
    return this.GEO[key] = r[0] ? { place: r[0].nom, insee: r[0].code, dep: r[0].codeDepartement } : null;
  }
  async locate(text) {
    const { cands, deps } = placeCandidates(text);
    for (const n of cands) { const c = await this.communeByName(n, deps[0]); if (c) return c }
    return deps[0] ? { dep: deps[0], place: DEPS[deps[0]] } : null;
  }
  async articlesToEvents(arts, src) {
    const keep = arts.filter(a => (a.type = classify(a.title)));
    const locs = await pool(keep, 6, a => this.locate(a.title));
    keep.forEach((a, i) => {
      const L = locs[i] instanceof Error ? null : locs[i];
      const id = L && L.dep ? `${src}:${a.type}:${L.insee || 'd' + L.dep}:${parisDay(a.t)}` : `${src}:u:${norm(a.title).slice(0, 90)}`;
      this.upsert({ id, type: a.type, src, t: a.t, ...(L || {}), pro: isPro(a.title), sev: severity(a.title), title: a.title.slice(0, 300), items: [{ title: a.title.slice(0, 200), url: a.url, source: a.source, t: a.t }] });
    });
    return keep.length;
  }
}

// ---------- sources ----------
const FIRMS_ZONES = ['-5.5,41,10,51.5', '-61.9,15.8,-60.9,16.6', '-61.3,14.3,-60.7,14.95', '-54.7,2,-51.5,5.9', '55.1,-21.5,55.9,-20.8', '44.9,-13.1,45.4,-12.5'];
async function srcFirms(c) {
  const key = c.p('FIRMS_KEY'); if (!key) throw new Error('clé FIRMS non renseignée');
  const d9 = new Date(Date.now() - 9 * DAY).toISOString().slice(0, 10); // FIRMS travaille en dates UTC
  const urls = []; for (const z of FIRMS_ZONES) for (const sat of ['VIIRS_NOAA20_NRT', 'VIIRS_NOAA21_NRT']) for (const tail of ['5', '5/' + d9]) urls.push(`https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/${sat}/${z}/${tail}`);
  const res = await pool(urls, 6, u => getText(u)); const rows = []; let bad = 0, msg = '';
  for (const t of res) { if (t instanceof Error) { bad++; msg = t.message; continue } const p = parseCSV(t); if (!p) { bad++; msg = String(t).slice(0, 80); continue } rows.push(...p.filter(r => r.confidence !== 'l')) }
  if (bad === urls.length) throw new Error('NASA FIRMS : ' + msg);
  const cl = clusterFirms(rows); const locs = await pool(cl, 6, x => c.communeAt(x.lat, x.lon)); let n = 0;
  cl.forEach((x, i) => {
    const L = locs[i]; if (!L || L instanceof Error) return; // hors France ou en mer
    const t = Date.UTC(+x.date.slice(0, 4), +x.date.slice(5, 7) - 1, +x.date.slice(8, 10), +x.time.slice(0, 2), +x.time.slice(2, 4));
    c.upsert({ id: `firms:${x.date}:${x.ck}`, type: 'incendie', src: 'firms', t, lat: x.lat, lon: x.lon, ...L, sev: firmsSev(x.max), indus: x.indus,
      title: (x.indus ? 'Point chaud récurrent (site industriel probable)' : 'Foyer détecté par satellite') + ' — ' + L.place,
      extra: `${x.n} pixel(s) VIIRS, puissance max ${x.max.toFixed(1)} MW, total ${x.frp.toFixed(1)} MW. Précision ~375 m. Peut être un brûlage agricole ou une torchère.`,
      items: [{ title: 'Détection NASA FIRMS (VIIRS)', url: `https://firms.modaps.eosdis.nasa.gov/map/#d:24hrs;@${x.lon.toFixed(4)},${x.lat.toFixed(4)},13z`, source: 'NASA FIRMS', t }] });
    n++;
  });
  return n;
}
const QUERIES = ['incendie maison OR appartement OR pavillon OR immeuble', 'incendie entrepôt OR usine OR hangar OR entreprise OR commerce', 'incendie restaurant OR école OR gymnase OR église OR ferme OR "bâtiment agricole"', 'sapeurs-pompiers feu habitation', 'inondation OR crue OR "coulée de boue" OR submersion', '"dégât des eaux" OR "rupture de canalisation" OR "fuite de gaz"', 'tempête OR "vents violents" OR rafales dégâts OR cyclone OR tornade', 'grêle OR grêlons dégâts', '"catastrophe naturelle" reconnaissance OR arrêté', 'explosion OR effondrement immeuble OR maison OR usine', '"bris de machine" OR transformateur OR "court-circuit" incendie', 'incendie OR inondation OR cyclone Guadeloupe OR Martinique OR Guyane OR Réunion OR Mayotte'];
const tag = (s, t) => { const m = s.match(new RegExp('<' + t + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + t + '>')); return m ? decode(m[1]).trim() : '' };
function parseRSS(xml) {
  return String(xml).split(/<item[\s>]/).slice(1).map(it => ({ title: tag(it, 'title'), url: tag(it, 'link'), source: tag(it, 'source'), t: Date.parse(tag(it, 'pubDate')) || Date.now() }));
}
async function srcPresse(c) {
  const urls = QUERIES.flatMap(q => ['10d', '1d'].map(w => 'https://news.google.com/rss/search?q=' + encodeURIComponent(q + ' when:' + w) + '&hl=fr&gl=FR&ceid=FR:fr'));
  const res = await pool(urls, 4, u => getText(u)); const seen = new Set(); const arts = []; let bad = 0, msg = '';
  for (const x of res) {
    if (x instanceof Error) { bad++; msg = x.message; continue }
    for (const a of parseRSS(x)) { if (!a.url || seen.has(a.url)) continue; seen.add(a.url); if (a.source && a.title.endsWith(' - ' + a.source)) a.title = a.title.slice(0, -(a.source.length + 3)); arts.push(a) }
  }
  if (bad === urls.length) throw new Error('Google Actualités : ' + msg);
  return c.articlesToEvents(arts, 'presse');
}
async function srcVigicrues(c) {
  const j = await getJSON('https://www.vigicrues.gouv.fr/services/InfoVigiCru.geojson', { ms: 60000 });
  const hot = (j.features || []).filter(f => +f.properties.NivInfViCr >= 2); const col = ['', 'vert', 'jaune', 'orange', 'rouge'];
  const pts = hot.map(f => { const g = f.geometry || {}; const lines = g.type === 'MultiLineString' ? g.coordinates : [g.coordinates || []]; const ln = lines.reduce((a, b) => b.length > a.length ? b : a, []); const p = ln[Math.floor(ln.length / 2)] || [0, 0]; return { lat: p[1], lon: p[0] } });
  const locs = await pool(pts, 6, p => c.communeAt(p.lat, p.lon)); const now = Date.now(), day = parisDay(now);
  hot.forEach((f, i) => {
    const P = f.properties, niv = +P.NivInfViCr, L = locs[i] instanceof Error ? null : locs[i];
    c.upsert({ id: `vigicrues:${P.CdEntCru}:${day}`, type: 'inondation', src: 'vigicrues', t: now, ...pts[i], ...(L || {}), sev: niv - 1,
      title: `Vigilance crue ${col[niv]} — ${P.lbentcru}`, extra: 'Tronçon Vigicrues ' + P.CdEntCru + '. Position : milieu du tronçon.',
      items: [{ title: 'Carte Vigicrues', url: 'https://www.vigicrues.gouv.fr/', source: 'Vigicrues', t: now }] });
  });
  return hot.length;
}
const GRID = []; for (let la = 41.5; la <= 51.01; la += 0.5) for (let lo = -5; lo <= 9.51; lo += 0.5) GRID.push([+la.toFixed(2), +lo.toFixed(2)]);
GRID.push([16.25, -61.55], [16.0, -61.7], [14.64, -61.02], [14.5, -60.9], [4.93, -52.33], [5.5, -54], [-20.9, 55.45], [-21.25, 55.55], [-21.1, 55.3], [-12.78, 45.23]);
async function srcMeteo(c) {
  const gustMin = Math.min(150, Math.max(60, +c.p('GUST_MIN') || 90));
  const chunks = []; for (let i = 0; i < GRID.length; i += 50) chunks.push(GRID.slice(i, i + 50));
  const res = await pool(chunks, 2, ch => getJSON('https://api.open-meteo.com/v1/forecast?latitude=' + ch.map(p => p[0]).join(',') + '&longitude=' + ch.map(p => p[1]).join(',') + '&daily=wind_gusts_10m_max,weather_code&past_days=9&forecast_days=1&timezone=auto'));
  if (res.every(r => r instanceof Error)) throw new Error('Open-Meteo : ' + res[0].message);
  const hits = [];
  res.forEach((r, ci) => { if (r instanceof Error) return; (Array.isArray(r) ? r : [r]).forEach((loc, pi) => { const [la, lo] = chunks[ci][pi]; const d = loc.daily || {};
    (d.time || []).forEach((day, k) => { const g = d.wind_gusts_10m_max?.[k], wc = d.weather_code?.[k]; if (g >= gustMin) hits.push({ type: 'tempete', day, la, lo, v: g }); if (wc === 96 || wc === 99) hits.push({ type: 'grele', day, la, lo, v: wc }) }) }) });
  const locs = await pool(hits, 6, h => c.communeAt(h.la, h.lo)); const agg = {};
  hits.forEach((h, i) => { const L = locs[i]; if (!L || L instanceof Error) return; const k = h.type + ':' + L.dep + ':' + h.day; const a = agg[k] ??= { ...h, L, n: 0 }; a.n++; if (h.v > a.v) { a.v = h.v; a.L = L; a.la = h.la; a.lo = h.lo } });
  let n = 0;
  for (const [k, a] of Object.entries(agg)) {
    const t = Date.parse(a.day + 'T12:00:00Z'); const dn = DEPS[a.L.dep] || a.L.dep;
    c.upsert({ id: 'meteo:' + k, type: a.type, src: 'meteo', t, lat: a.la, lon: a.lo, ...a.L, sev: a.type === 'tempete' ? gustSev(a.v) : (a.v === 99 ? 3 : 2),
      title: a.type === 'tempete' ? `Rafales jusqu'à ${Math.round(a.v)} km/h — ${dn}` : `Orages avec grêle ${a.v === 99 ? 'forte ' : ''}probables — ${dn}`,
      extra: `Indice modèle Open-Meteo (maille 0,5°), ${a.n} point(s) concerné(s) dans le département. À confirmer par la presse ou les déclarations. La journée du jour inclut de la prévision.`,
      items: [{ title: 'Données Open-Meteo', url: 'https://open-meteo.com/', source: 'Open-Meteo', t }] });
    n++;
  }
  return n;
}
async function srcX(c) {
  const q = c.p('X_QUERY').trim(), tok = c.p('X_BEARER'); if (!q || !tok) return 'désactivé (jeton X absent)';
  const max = Math.min(100, Math.max(10, +c.p('X_MAX') || 20));
  const p = new URLSearchParams({ query: q, max_results: String(max), 'tweet.fields': 'created_at,author_id', expansions: 'author_id', 'user.fields': 'username' });
  const since = c.ST.x?.since; if (since && /^\d+$/.test(since)) p.set('since_id', since);
  const r = await fetch('https://api.x.com/2/tweets/search/recent?' + p, { headers: { Authorization: 'Bearer ' + tok } });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error('X : ' + (j.detail || j.title || r.status));
  const users = Object.fromEntries((j.includes?.users || []).map(u => [u.id, u.username]));
  const arts = (j.data || []).map(x => ({ title: String(x.text).replace(/https:\/\/t\.co\/\S+/g, '').replace(/\s+/g, ' ').trim(), url: `https://x.com/${users[x.author_id] || 'i'}/status/${x.id}`, source: '@' + (users[x.author_id] || 'X'), t: Date.parse(x.created_at) || Date.now() }));
  if (j.meta?.newest_id) (c.ST.x ??= {}).since = j.meta.newest_id;
  return c.articlesToEvents(arts, 'x');
}
function parseTelegram(html, ch) {
  return String(html).split('data-post="').slice(1).map(b => {
    const post = b.slice(0, b.indexOf('"'));
    const txt = b.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    const dt = b.match(/<time[^>]*datetime="([^"]+)"/);
    return txt ? { title: strip(txt[1]).slice(0, 400), url: 'https://t.me/' + post, source: 'Telegram @' + ch, t: dt ? Date.parse(dt[1]) || Date.now() : Date.now() } : null;
  }).filter(Boolean);
}
async function srcTelegram(c) {
  const chans = c.p('TELEGRAM_CHANNELS').split(',').map(s => s.trim().replace(/^@|^https:\/\/t\.me\/(s\/)?/g, '')).filter(s => /^[A-Za-z0-9_]{4,64}$/.test(s));
  if (!chans.length) return 'désactivé';
  const res = await pool(chans, 4, ch => getText('https://t.me/s/' + ch).then(h => parseTelegram(h, ch)));
  const arts = res.filter(r => !(r instanceof Error)).flat(); if (res.every(r => r instanceof Error)) throw new Error('Telegram : ' + res[0].message);
  return c.articlesToEvents(arts, 'telegram');
}
async function srcInstagram(c) {
  const tok = c.p('INSTAGRAM_TOKEN'), uid = c.p('INSTAGRAM_USER_ID').trim();
  const accts = c.p('INSTAGRAM_ACCOUNTS').split(',').map(s => s.trim().replace(/^@/, '')).filter(s => /^[A-Za-z0-9._]{1,30}$/.test(s));
  if (!accts.length) return 'désactivé'; if (!tok || !/^\d+$/.test(uid)) throw new Error('jeton ou ID Instagram non renseigné');
  const res = await pool(accts, 3, u => getJSON(`https://graph.facebook.com/v25.0/${uid}?fields=${encodeURIComponent(`business_discovery.username(${u}){media.limit(15){caption,timestamp,permalink}}`)}&access_token=${encodeURIComponent(tok)}`).then(j => (j.business_discovery?.media?.data || []).map(m => ({ title: String(m.caption || '').replace(/\s+/g, ' ').slice(0, 400), url: m.permalink, source: 'Instagram @' + u, t: Date.parse(m.timestamp) || Date.now() }))));
  if (res.every(r => r instanceof Error)) throw new Error('Instagram : ' + res[0].message);
  return c.articlesToEvents(res.filter(r => !(r instanceof Error)).flat().filter(a => a.url), 'instagram');
}
const RUN = { firms: srcFirms, presse: srcPresse, vigicrues: srcVigicrues, meteo: srcMeteo, x: srcX, telegram: srcTelegram, instagram: srcInstagram };

async function collect(env, force) {
  const c = await new Ctx(env).load(); const now = Date.now();
  for (const [k, s] of Object.entries(SOURCES)) {
    const st = c.ST[k] ??= {};
    const every = k === 'x' ? Math.max(15, +c.p('X_EVERY') || 30) : s.every;
    if (!force && st.at && now - st.at < (every - 2) * 6e4) continue;
    try { const n = await RUN[k](c); Object.assign(st, typeof n === 'number' ? { statut: 'ok', n, message: '' } : { statut: 'inactif', n: 0, message: n }) }
    catch (e) { Object.assign(st, { statut: 'erreur', message: String(e.message || e).slice(0, 200) }) }
    st.at = Date.now();
  }
  c.ST._collecte = { at: Date.now() };
  await c.save();
  return c;
}

// ---------- outils MCP ----------
const iso = t => new Date(t).toISOString();
const TOOLS = [
  { name: 'lister_sinistres', title: 'Lister les sinistres', annotations: { readOnlyHint: true },
    description: 'Sinistres détectés sur les 10 derniers jours en France et dans les DROM (incendie, inondation, tempête, grêle, CATNAT, bris de machine, autres), une ligne par sinistre, du plus récent au plus ancien.',
    inputSchema: { type: 'object', properties: { jours: { type: 'number', minimum: 1, maximum: 10, description: 'Fenêtre en jours (défaut 10)' }, max: { type: 'number', minimum: 1, maximum: 3000, description: 'Nombre maximum de lignes (défaut 1000)' }, inclure_industriels: { type: 'boolean' }, inclure_non_localises: { type: 'boolean' } } },
    run: async (env, a) => {
      const ev = (await env.VS.get('events', 'json')) || {}; const lim = Date.now() - Math.min(10, Math.max(1, +a.jours || 10)) * DAY;
      const rows = Object.values(ev).filter(e => e.t >= lim && (a.inclure_industriels || !e.indus) && (a.inclure_non_localises || e.dep)).sort((x, y) => y.t - x.t).slice(0, Math.min(3000, +a.max || 1000));
      const r4 = v => v == null ? null : Math.round(v * 1e4) / 1e4;
      return rows.map(e => ({ id: e.id, date: iso(e.t), jour: parisDay(e.t), type: e.type, gravite: e.sev, titre: e.title.slice(0, 220), commune: e.place || '', insee: e.insee || '', departement: e.dep || '', lat: r4(e.lat), lon: r4(e.lon), source: e.src, nb_sources: (e.items || []).length, articles: JSON.stringify((e.items || []).slice(0, 3).map(i => ({ t: i.title.slice(0, 160), s: i.source, u: i.url }))), detail: e.extra || '', industriel: !!e.indus, premier_vu: iso(e.first || e.t) }));
    } },
  { name: 'etat_sources', title: 'État des sources', annotations: { readOnlyHint: true },
    description: 'Une ligne par source : statut (ok, erreur, inactif, jamais), dernier passage, nombre d’éléments, message d’erreur et clé requise.',
    inputSchema: { type: 'object', properties: {} },
    run: async env => {
      const [st, cfg] = await Promise.all([env.VS.get('state', 'json'), env.VS.get('cfg', 'json')]);
      return Object.entries(SOURCES).map(([k, s]) => { const x = (st || {})[k] || {}; return { source: k, libelle: s.l, statut: x.statut || 'jamais', dernier_passage: x.at ? iso(x.at) : '', elements: x.n ?? 0, message: x.message || '', cle_requise: s.cle || '', cle_renseignee: s.cle ? !!(cfg || {})[s.cle] : true, intervalle_min: s.every } });
    } },
  { name: 'lire_parametres', title: 'Lire les paramètres', annotations: { readOnlyHint: true },
    description: 'Paramètres et clés du collecteur. Les clés secrètes ne sont jamais renvoyées en clair (4 derniers caractères seulement).',
    inputSchema: { type: 'object', properties: {} },
    run: async env => {
      const cfg = (await env.VS.get('cfg', 'json')) || {};
      return Object.entries(PARAMS).map(([k, p]) => { const v = cfg[k] ?? ''; return { parametre: k, libelle: p.label, aide: p.aide, secret: !!p.secret, renseigne: v !== '', valeur: p.secret ? (v ? '••••' + String(v).slice(-4) : '') : (v !== '' ? String(v) : (p.def ?? '')) } });
    } },
  { name: 'configurer', title: 'Enregistrer un paramètre ou une clé', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    description: 'Enregistre la valeur d’un paramètre ou d’une clé API du collecteur. Une valeur vide efface le paramètre.',
    inputSchema: { type: 'object', required: ['parametre', 'valeur'], properties: { parametre: { type: 'string', enum: Object.keys(PARAMS) }, valeur: { type: 'string', maxLength: 2000 } } },
    run: async (env, a) => {
      if (!PARAMS[a.parametre]) throw new Error('paramètre inconnu');
      const v = String(a.valeur ?? '').trim(); if (/[\r\n]/.test(v)) throw new Error('valeur sur une seule ligne');
      const cfg = (await env.VS.get('cfg', 'json')) || {}; if (v) cfg[a.parametre] = v; else delete cfg[a.parametre];
      await env.VS.put('cfg', JSON.stringify(cfg));
      if (a.parametre.startsWith('X_')) { const st = (await env.VS.get('state', 'json')) || {}; if (st.x) { delete st.x.since; await env.VS.put('state', JSON.stringify(st)) } }
      return [{ parametre: a.parametre, enregistre: true, efface: !v }];
    } },
  { name: 'lancer_collecte', title: 'Lancer une collecte maintenant', annotations: { readOnlyHint: false, destructiveHint: false },
    description: 'Interroge immédiatement toutes les sources (1 à 3 minutes) et renvoie leur état.',
    inputSchema: { type: 'object', properties: {} },
    run: async env => { const c = await collect(env, true); return Object.entries(SOURCES).map(([k, s]) => ({ source: k, libelle: s.l, statut: c.ST[k]?.statut, elements: c.ST[k]?.n ?? 0, message: c.ST[k]?.message || '' })) } },
  { name: 'catnat_commune', title: 'Arrêtés CATNAT d’une commune', annotations: { readOnlyHint: true },
    description: 'Historique des arrêtés de catastrophe naturelle (Géorisques) pour un code INSEE de commune. Code vide : aucune ligne.',
    inputSchema: { type: 'object', properties: { insee: { type: 'string', description: 'Code INSEE (5 caractères)' } } },
    run: async (env, a) => {
      const insee = String(a.insee || '').trim(); if (!insee) return [];
      if (!/^(\d{5}|2[AB]\d{3})$/.test(insee)) throw new Error('code INSEE invalide');
      const j = await getJSON('https://georisques.gouv.fr/api/v1/gaspar/catnat?page=1&page_size=50&code_insee=' + insee);
      const d = s => String(s || '').split('/').reverse().join('-');
      return (j.data || []).map(r => ({ insee, risque: r.libelle_risque_jo || r.lib_risque_jo || '', debut: d(r.date_debut_evt), fin: d(r.date_fin_evt), publication_jo: d(r.date_publication_arrete || r.date_publication_jo), code: r.code_national_catnat || '' })).sort((x, y) => y.publication_jo.localeCompare(x.publication_jo));
    } },
];

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
async function rpc(env, m) {
  const res = r => ({ jsonrpc: '2.0', id: m.id, result: r }); const err = (code, message) => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } });
  if (m.id === undefined) return null; // notification
  switch (m.method) {
    case 'initialize': return res({ protocolVersion: PROTOCOLS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'veille-sinistres', title: 'Veille sinistres', version: VERSION }, instructions: 'Collecteur de sinistres (France et DROM). lister_sinistres pour les données, etat_sources et lire_parametres pour la supervision.' });
    case 'ping': return res({});
    case 'tools/list': return res({ tools: TOOLS.map(({ run, ...t }) => t) });
    case 'tools/call': {
      const t = TOOLS.find(x => x.name === m.params?.name); if (!t) return err(-32602, 'outil inconnu : ' + m.params?.name);
      try { const rows = await t.run(env, m.params.arguments || {}); const out = { rows }; return res({ content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out }) }
      catch (e) { return res({ content: [{ type: 'text', text: JSON.stringify({ error: String(e.message || e) }) }], isError: true }) }
    }
    default: return err(-32601, 'méthode non prise en charge : ' + m.method);
  }
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const json = (o, status = 200, h = {}) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', ...h } });
const RELAY_ALLOW = ['news.google.com', 'www.vigicrues.gouv.fr'];

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (!env.ACCES || env.ACCES.length < 16) return json({ error: 'secret ACCES absent ou trop court (16 caractères minimum)' }, 500);
    if (!env.VS) return json({ error: 'liaison KV « VS » absente' }, 500);
    const u = new URL(req.url);
    if (u.pathname === '/mcp/' + env.ACCES) {
      if (req.method !== 'POST') return new Response('POST uniquement', { status: 405, headers: { ...CORS, Allow: 'POST' } });
      let body; try { body = await req.json() } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON invalide' } }, 400) }
      const out = Array.isArray(body) ? (await Promise.all(body.map(m => rpc(env, m)))).filter(Boolean) : await rpc(env, body);
      if (out == null || (Array.isArray(out) && !out.length)) return new Response(null, { status: 202, headers: CORS });
      return json(out);
    }
    // relais de la V1 (fichier HTML local) : /?url=...&k=ACCES
    if (u.pathname === '/' && u.searchParams.get('url')) {
      if (u.searchParams.get('k') !== env.ACCES) return json({ error: 'clé du relais incorrecte' }, 403);
      let t; try { t = new URL(u.searchParams.get('url')) } catch { return json({ error: 'url invalide' }, 400) }
      if (t.protocol !== 'https:' || !RELAY_ALLOW.includes(t.hostname)) return json({ error: 'site non autorisé : ' + t.hostname }, 403);
      const r = await fetch(t, { headers: { 'User-Agent': 'Mozilla/5.0 (VeilleSinistres)' }, cf: { cacheTtl: 300, cacheEverything: true } });
      return new Response(r.body, { status: r.status, headers: { ...CORS, 'Content-Type': r.headers.get('Content-Type') || 'text/plain' } });
    }
    return new Response('Veille sinistres ' + VERSION, { status: 404, headers: CORS });
  },
  async scheduled(event, env, ctx) { ctx.waitUntil(collect(env, false)) },
};
// pour les tests
export const _test = { collect, rpc, parseRSS, parseTelegram, decode, strip, Ctx, isPro, proOf, whoGuess, whoLookup };
