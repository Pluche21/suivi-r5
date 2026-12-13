/* =====================================================================
   app.js — la LOGIQUE de l'appli.
   1. Outils (formatage des nombres et des dates)
   2. Calculs (coûts, km, économie) : fonctions "pures", faciles à tester
   3. Affichage des écrans
   4. Fenêtres de confirmation et message « C'est fait »
   5. Formulaires (ajout ET modification de recharge, relevé, dépense)
   6. Réglages (véhicule, tarifs, calcul, revente, import, export, photo et cadrage)
   7. Navigation et démarrage
   Nouveautés v2.1 : écran Statistiques (section 3, afficherStats), Bilan de revente (afficherRevente),
   petite fenêtre « un seul paramètre » dans Réglages (section 6, PARAMETRES et ouvrirParametre).
   Nouveautés v2.2 : 3e type de recharge « route » (TYPES_RECHARGE), option « kWh entamé » par recharge borne,
   sauvegarde par la feuille de partage (sauvegarderFichier), restauration vérifiée, rappel de sauvegarde,
   total énergie et « où je recharge » dans les Statistiques.
   Les données passent toujours par Storage (storage.js).
   ===================================================================== */

const VERSION_APPLI = '2.6';
let donnees = Storage.charger();

/* ---------- 1. Outils ---------- */
const fmtEuro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const fmtEuro2 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtNombre = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const fmtKwh = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 });   // ex. 11,019 kWh
const fmtPrix = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 4 }); // ex. 0,158
const fmtDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

const $ = (sel) => document.querySelector(sel);
// Date du jour en heure locale (toISOString donnerait l'heure de Londres)
const aujourdhui = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const nombre = (v) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : 0; };
// Un montant nul ou absent s'affiche « — » plutôt que « 0 € » (plus honnête : on ne sait pas encore).
// Seuil : 0,50 € pour le format sans centimes (sinon 0,30 € s'afficherait « 0 € »), 0,005 € sinon.
const euroOuTiret = (n, fmt = fmtEuro2) => (Number.isFinite(n) && Math.abs(n) >= (fmt === fmtEuro ? 0.5 : 0.005) ? fmt.format(n) : '—');
// Date mal formée (fichier importé) : affichée telle quelle plutôt que de bloquer tout l'écran.
const dateLisible = (iso) => {
  if (!iso) return '';
  const d = new Date(iso + 'T12:00:00');
  return Number.isNaN(d.getTime()) ? String(iso) : fmtDate.format(d);
};
const fmtMois = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
// '2026-12' -> 'Décembre 2026'
const moisLisible = (m) => { const t = fmtMois.format(new Date(m + '-15T12:00:00')); return t.charAt(0).toUpperCase() + t.slice(1); };
// 1 -> '1 recharge', 3 -> '3 recharges'
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
// Catégorie de dépense comptée à part de l'entretien (intérêts de l'avance PEE, frais de crédit...).
const CATEGORIE_FINANCEMENT = 'Financement';
const estFinancement = (x) => x.categorie === CATEGORIE_FINANCEMENT;
// v2.2 — Les 3 types de recharge, dans l'ordre d'affichage. 'borne' = la borne du travail (nom gardé pour la compatibilité des fichiers).
const TYPES_RECHARGE = ['borne', 'maison', 'route'];
const NOM_TYPE = { borne: 'Borne travail', maison: 'Maison', route: 'Route' };
// Un type inconnu (vieux fichier) est compté comme « borne », comme avant la v2.2.
const typeDe = (r) => (TYPES_RECHARGE.includes(r.type) ? r.type : 'borne');

// Crée un élément HTML sans jamais interpréter de texte comme du code (sécurité).
function el(tag, props = {}, enfants = []) {
  const e = document.createElement(tag);
  Object.entries(props).forEach(([k, v]) => {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  });
  [].concat(enfants).forEach((c) => e.append(c instanceof Node ? c : document.createTextNode(c ?? '')));
  return e;
}

/* ---------- 2. Calculs ---------- */

// Tarif en vigueur à une date : le dernier dont "depuis" est passé.
// Renvoie l'objet complet { depuis, prix }.
function tarifObjetA(liste, date) {
  const tries = liste.filter((t) => t.depuis).sort((a, b) => a.depuis.localeCompare(b.depuis)); // ignore une entrée sans date
  // Avant le tout premier tarif : on reprend son prix (comme en V1).
  let tarif = tries.length ? { prix: tries[0].prix } : { prix: 0 };
  tries.forEach((t) => { if (t.depuis <= date) tarif = t; });
  return tarif;
}
const tarifA = (liste, date) => nombre(tarifObjetA(liste, date).prix);

// kWh réellement facturés : certaines bornes facturent chaque kWh ENTAMÉ.
// v2.2 (retour n°27) : la règle dépend de la BORNE, elle est donc notée sur chaque recharge (r.arrondi).
// Le "- 1e-6" évite qu'un 12,0000001 dû aux arrondis informatiques devienne 13.
function kwhFactures(kwh, arrondi) {
  return arrondi ? Math.ceil(nombre(kwh) - 1e-6) : nombre(kwh);
}

const coutSaisi = (r) => r.cout !== null && r.cout !== undefined && r.cout !== '';

// Coût d'une recharge : le montant saisi s'il existe, sinon kWh facturés × tarif.
// Route : pas de tarif (chaque exploitant a ses prix), le coût est toujours saisi ; sans coût, elle compte 0 €.
function coutRecharge(r, d = donnees) {
  if (coutSaisi(r)) return nombre(r.cout);
  const type = typeDe(r);
  if (type === 'route') return 0;
  const tarif = tarifObjetA(d.tarifs[type] || [], r.date);
  const pertes = type === 'maison' ? 1 + nombre(d.reglages.pertesMaison) / 100 : 1;
  return kwhFactures(r.kwh, type === 'borne' && r.arrondi) * nombre(tarif.prix) * pertes;
}

function prixAcquisition(v) {
  return nombre(v.prixVehicule) - nombre(v.remise) - nombre(v.aides) + nombre(v.carteGrise);
}

// Points (date, km) connus : achat, relevés, recharges avec kilométrage.
function pointsKm(d = donnees) {
  const pts = [];
  if (d.vehicule.dateAchat && d.vehicule.kmAchat) pts.push({ date: d.vehicule.dateAchat, km: nombre(d.vehicule.kmAchat) });
  d.releves.forEach((r) => r.km && pts.push({ date: r.date, km: nombre(r.km) }));
  d.recharges.forEach((r) => r.km && pts.push({ date: r.date, km: nombre(r.km) }));
  return pts.sort((a, b) => a.date.localeCompare(b.date) || a.km - b.km);
}

// Répartit les km parcourus entre les mois (au prorata des jours entre deux points).
function kmParMois(d = donnees) {
  const pts = pointsKm(d);
  const res = {};
  for (let i = 1; i < pts.length; i++) {
    const a = new Date(pts[i - 1].date + 'T12:00:00'), b = new Date(pts[i].date + 'T12:00:00'); // midi : évite les décalages de fuseau
    const km = pts[i].km - pts[i - 1].km;
    const jours = Math.round((b - a) / 864e5);
    if (km <= 0) continue;
    if (jours <= 0) { const m = pts[i].date.slice(0, 7); res[m] = (res[m] || 0) + km; continue; }
    for (let j = 0; j < jours; j++) {
      const jour = new Date(a.getTime() + j * 864e5).toISOString().slice(0, 7);
      res[jour] = (res[jour] || 0) + km / jours;
    }
  }
  return res;
}

// Prix du gazole d'un mois : celui du mois, sinon le plus récent connu avant.
function prixGazole(mois, d = donnees) {
  const tries = d.tarifs.gazole.filter((t) => t.mois).sort((a, b) => a.mois.localeCompare(b.mois));
  let prix = tries.length ? tries[0].prix : 0;
  tries.forEach((t) => { if (t.mois <= mois) prix = t.prix; });
  return prix;
}

// v2.6 : y a-t-il au moins un prix du gazole ? Sans lui le diesel compte 0 € et l'économie serait fausse (on ne l'affiche pas).
function aPrixGazole(d = donnees) {
  return ((d.tarifs && d.tarifs.gazole) || []).some((t) => t.mois && nombre(t.prix) > 0);
}

// Toutes les grandeurs du tableau de bord, calculées en un seul endroit.
function calculer(d = donnees) {
  const v = d.vehicule;
  const energieDe = (type) => d.recharges.filter((r) => typeDe(r) === type).reduce((s, r) => s + coutRecharge(r, d), 0);
  const energieBorne = energieDe('borne'), energieMaison = energieDe('maison'), energieRoute = energieDe('route');
  const energie = d.recharges.reduce((s, r) => s + coutRecharge(r, d), 0);
  const kwh = d.recharges.reduce((s, r) => s + nombre(r.kwh), 0);
  const entretien = d.depenses.filter((x) => !estFinancement(x)).reduce((s, x) => s + nombre(x.montant), 0);
  const financement = d.depenses.filter(estFinancement).reduce((s, x) => s + nombre(x.montant), 0);
  const pts = pointsKm(d);
  // Le km final de la vente compte pour le kilométrage actuel, mais PAS pour la répartition mensuelle
  // (sinon les km entre le dernier relevé et la vente seraient comptés comme du diesel économisé).
  const kmVente = v.revente ? nombre(v.revente.km) : 0;
  const kmActuel = Math.max(0, kmVente, ...pts.map((p) => p.km));
  const kmParcourus = Math.max(0, kmActuel - nombre(v.kmAchat));
  const parMois = kmParMois(d);
  const conso = nombre(d.reglages.consoDiesel);
  const diesel = Object.entries(parMois).reduce((s, [m, km]) => s + km * conso / 100 * prixGazole(m, d), 0);
  const acquisition = prixAcquisition(v);
  const revente = v.revente ? nombre(v.revente.prix) : 0;
  // Ce que la voiture a coûté AVANT de déduire la revente (sert au Bilan de revente).
  const coutHorsRevente = acquisition + energie + entretien + financement;
  return {
    energie, energieBorne, energieMaison, energieRoute, kwh, entretien, financement, kmActuel, kmParcourus, diesel, acquisition, revente,
    coutHorsRevente,
    economie: diesel - energie,
    coutTotal: coutHorsRevente - revente,
    cout100: kmParcourus > 0 ? energie / kmParcourus * 100 : 0,
    conso100: kmParcourus > 0 ? kwh / kmParcourus * 100 : 0
  };
}

// v2.1 — Chiffres mois par mois pour l'écran Statistiques.
// Pour chaque mois : km estimés (même répartition que le calcul diesel), coût diesel estimé,
// coût et kWh des recharges borne / maison / route. Renvoie un tableau trié du plus ancien au plus récent.
function statsParMois(d = donnees) {
  const parMois = kmParMois(d);
  const conso = nombre(d.reglages.consoDiesel);
  const mois = {};
  const ligneDe = (m) => (mois[m] = mois[m] || { mois: m, km: 0, diesel: 0, borne: 0, maison: 0, route: 0, kwh: { borne: 0, maison: 0, route: 0 } });
  Object.entries(parMois).forEach(([m, km]) => {
    const l = ligneDe(m);
    l.km = km;
    l.diesel = km * conso / 100 * prixGazole(m, d);
  });
  d.recharges.forEach((r) => {
    const m = String(r.date || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(m)) return;            // date absente : ignorée dans les graphiques (comptée dans les totaux)
    const l = ligneDe(m);
    const type = typeDe(r);
    l[type] += coutRecharge(r, d);
    l.kwh[type] += nombre(r.kwh);
  });
  return Object.values(mois)
    .map((l) => ({ ...l, electrique: l.borne + l.maison + l.route, gain: l.diesel - l.borne - l.maison - l.route }))
    .sort((a, b) => a.mois.localeCompare(b.mois));
}

/* ---------- 3. Affichage ---------- */

// v2.4 — Jalons : des paliers à franchir, calculés à partir de tes données (rien n'est stocké en plus).
// Chaque jalon = un compteur (économie, km, kWh, nombre de recharges) et la liste de ses paliers.
const JALONS = [
  { cle: 'eco',  seuils: [100, 250, 500, 1000, 2000, 3000, 5000], valeur: (c) => c.economie,    texte: (s) => `${fmtEuro.format(s)} économisés` },
  { cle: 'km',   seuils: [1000, 2500, 5000, 10000, 20000, 50000], valeur: (c) => c.kmParcourus, texte: (s) => `${fmtNombre.format(s)} km parcourus` },
  { cle: 'kwh',  seuils: [100, 250, 500, 1000, 2500, 5000],       valeur: (c) => c.kwh,         texte: (s) => `${fmtNombre.format(s)} kWh rechargés` },
  { cle: 'rech', seuils: [10, 25, 50, 100, 250, 500],             valeur: () => donnees.recharges.length, texte: (s) => `${s} recharges` }
];
// Texte de chaque palier, retrouvé par sa clé « eco:500 » (sert au message après une saisie).
const TEXTE_JALONS = Object.fromEntries(JALONS.flatMap((j) => j.seuils.map((s) => [j.cle + ':' + s, j.texte(s)])));

// Ensemble des paliers déjà franchis, ex. {'eco:100', 'kwh:250'}.
function jalonsAtteints() {
  const c = calculer();
  return new Set(JALONS.flatMap((j) => j.seuils.filter((s) => j.valeur(c) >= s).map((s) => j.cle + ':' + s)));
}

// Le palier le plus proche d'être atteint (en proportion du chemin entre le palier précédent et le suivant).
function prochainJalon() {
  const c = calculer();
  let meilleur = null;
  JALONS.forEach((j) => {
    const v = Math.max(0, nombre(j.valeur(c)));
    const suivant = j.seuils.find((s) => v < s);
    if (suivant === undefined) return;                       // tous les paliers franchis
    const precedent = [...j.seuils].reverse().find((s) => v >= s) || 0;
    const part = (v - precedent) / (suivant - precedent);
    if (!meilleur || part > meilleur.part) meilleur = { j, v, suivant, part };
  });
  return meilleur;
}

// Lundi (AAAA-MM-JJ) de la semaine d'une date, en heure locale.
function lundiDe(date) {
  const x = new Date(date + 'T12:00:00');
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

// Série : nombre de semaines consécutives avec au moins un relevé. La semaine en cours ne casse pas la série tant qu'elle n'est pas finie.
function serieReleves() {
  const semaines = new Set(donnees.releves.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date || '')).map((r) => lundiDe(r.date)));
  if (!semaines.size) return { n: 0, cetteSemaine: false };
  const cetteSemaine = semaines.has(lundiDe(aujourdhui()));
  let courant = new Date(lundiDe(aujourdhui()) + 'T12:00:00');
  if (!cetteSemaine) courant.setDate(courant.getDate() - 7);
  let n = 0;
  for (;;) {
    const cle = `${courant.getFullYear()}-${String(courant.getMonth() + 1).padStart(2, '0')}-${String(courant.getDate()).padStart(2, '0')}`;
    if (!semaines.has(cle)) break;
    n++;
    courant.setDate(courant.getDate() - 7);
  }
  return { n, cetteSemaine };
}

// v2.4 — Pastilles sous le grand chiffre : l'info du mois et l'action du moment (inspirées de la maquette de l'autre appli).
function afficherPastilles(aDesDonnees) {
  const zone = $('#pastilles-accueil');
  zone.replaceChildren();
  if (!aDesDonnees) return;
  const m = statsParMois().find((l) => l.mois === aujourdhui().slice(0, 7));
  if (m && m.diesel > 0) {
    const gain = m.diesel - (m.borne + m.maison + m.route);
    zone.append(el('span', { class: 'pastille-info' + (gain < 0 ? ' pastille-neutre' : '') }, `${gain < 0 ? '−' : '+'}${fmtEuro.format(Math.abs(gain))} ce mois-ci`));
  }
  const serie = serieReleves();
  // v2.5 (revue) : on rappelle le relevé dès qu'il en existe un et que celui de la semaine manque, même si la série a été interrompue.
  if (donnees.releves.length && !serie.cetteSemaine) {
    zone.append(el('button', { type: 'button', class: 'pastille-action', onclick: () => ouvrir('dialog-releve') }, 'Relevé de la semaine ›'));
  }
}

function afficherJalons() {
  const p = prochainJalon();
  const serie = serieReleves();
  const carte = $('#carte-jalons');
  carte.hidden = !p && !serie.n;
  if (carte.hidden) return;
  if (p) {
    const reste = p.suivant - p.v;
    $('#jalon-texte').textContent = `${p.j.texte(p.suivant)} : encore ${p.j.cle === 'eco' ? fmtEuro.format(Math.ceil(reste)) : fmtNombre.format(Math.ceil(reste))}`;
    $('#jalon-jauge').style.width = Math.round(p.part * 100) + '%';
    $('#jalon-jauge-zone').setAttribute('aria-valuenow', Math.round(p.part * 100));
  } else {
    $('#jalon-texte').textContent = 'Tous les paliers sont franchis';
    $('#jalon-jauge').style.width = '100%';
  }
  $('#jalon-jauge-zone').hidden = !p;
  $('#jalon-serie').textContent = serie.n
    ? `Série : ${pluriel(serie.n, 'semaine')} de relevés d’affilée` + (serie.cetteSemaine ? '' : ' · relevé de cette semaine à faire')
    : '';
}

function afficherAccueil() {
  const c = calculer();
  const v = donnees.vehicule;
  $('#hero-titre').textContent = v.nom || 'Ma R5';
  $('#hero-sous-titre').textContent = 'Renault 5 E-Tech' + (c.kmActuel ? ' · ' + fmtNombre.format(c.kmActuel) + ' km' : '');

  const aDesDonnees = donnees.recharges.length || v.prixVehicule;
  $('#kpi-economie').textContent = aDesDonnees && aPrixGazole() ? euroOuTiret(c.economie, fmtEuro) : '—';
  $('#kpi-economie-detail').textContent = v.dateAchat
    ? `Depuis le ${dateLisible(v.dateAchat)} · diesel ${fmtNombre.format(donnees.reglages.consoDiesel)} L/100 km`
    : 'Importe tes données dans Réglages pour commencer.';
  // Retour n°16 : le montant seul ; le détail par poste s'ouvre en touchant la carte (écran Détail).
  $('#kpi-cout-total').textContent = aDesDonnees ? euroOuTiret(c.coutTotal, fmtEuro) : '—';
  $('#kpi-cout-100').textContent = c.kmParcourus ? euroOuTiret(c.cout100) : '—';
  $('#kpi-km').textContent = c.kmParcourus ? `sur ${fmtNombre.format(c.kmParcourus)} km parcourus` : '';

  // v2.3 (audit UX) : une phrase qui raconte le chiffre. Gain moyen par jour, seulement après 14 jours (avant, la moyenne n'a pas de sens).
  const jAchat = v.dateAchat ? Math.floor((Date.now() - new Date(v.dateAchat + 'T12:00:00').getTime()) / 864e5) : 0;
  $('#kpi-economie-recit').textContent = aDesDonnees && aPrixGazole() && jAchat >= 14 && c.economie > 0
    ? `Soit environ ${fmtEuro2.format(c.economie / jAchat)} de gagnés chaque jour (estimation)` : '';

  afficherJalons();
  afficherPastilles(aDesDonnees);

  // v2.5 : les 3 dernières recharges, avec leur étiquette de type (mêmes lignes que l'écran Recharges).
  const dernieres = [...donnees.recharges].sort(parDateDecroissante).slice(0, 3);
  $('#titre-dernieres').hidden = !dernieres.length;
  $('#liste-accueil').replaceChildren(...dernieres.map((x) => ligneRecharge(x)));

  // v2.2 (retour n°22) — Bandeau visible : la dernière sauvegarde date de plus de N jours (7 par défaut).
  const jours = joursDepuisSauvegarde();
  const delai = nombre(donnees.reglages.rappelJours) || 7;
  // v2.5 : la ligne reste affichée (on voit l'état de sa sauvegarde d'un coup d'œil) ; elle ne devient jaune que si elle est en retard.
  $('#bandeau-sauvegarde').hidden = !aDesDonnees;
  $('#bandeau-sauvegarde').classList.toggle('en-retard', jours >= delai);
  $('#bandeau-sauvegarde-texte').textContent = jours === Infinity
    ? 'Pense à sauvegarder.'
    : jours < 1 ? 'Sauvegarde faite aujourd’hui.' : `Dernière sauvegarde il y a ${pluriel(Math.floor(jours), 'jour')}.`;

  afficherPhoto();
}

// Nombre de jours depuis la dernière sauvegarde faite sur CET appareil (Infinity si jamais).
function joursDepuisSauvegarde() {
  const t = new Date(Storage.dernierExport() || '').getTime();
  return Number.isNaN(t) ? Infinity : Math.max(0, (Date.now() - t) / 864e5);
}

// Photo + cadrage : appliqués au bandeau de l'accueil ET à l'aperçu des Réglages.
function afficherPhoto() {
  const photo = Storage.chargerPhoto();
  const cadrage = Storage.chargerCadrage();
  ['#hero', '#hero-apercu'].forEach((sel) => {
    const h = $(sel);
    h.style.setProperty('--photo', photo ? `url("${photo}")` : 'url("assets/accueil-defaut.svg")');
    h.style.setProperty('--cadrage', `${cadrage.x}% ${cadrage.y}%`);
  });
  $('#bloc-cadrage').hidden = !photo;   // pas de cadrage sans photo personnelle
  $('#cadrage-x').value = cadrage.x;
  $('#cadrage-y').value = cadrage.y;
}

let filtreHistorique = 'recharges';

// Une ligne de liste : toute la zone est un bouton « modifier », le ✕ supprime.
// v2.5 : « statut » = petite étiquette colorée { texte, classe } affichée avant le montant (type de recharge, financement…).
function ligne(icone, titre, sous, montant, onModifier, onSupprimer, classeIcone = '', statut = null) {
  const li = el('li', { class: 'ligne' }, [
    // <span> et non <div> : un bouton ne doit contenir que des éléments « en ligne » (règle HTML)
    el('button', { class: 'ligne-zone', 'aria-label': 'Modifier : ' + titre + ', ' + sous, onclick: onModifier }, [
      el('span', { class: 'ligne-icone ' + classeIcone, 'aria-hidden': 'true' }, icone),
      el('span', { class: 'ligne-corps' }, [el('span', { class: 'ligne-titre' }, titre), el('span', { class: 'ligne-sous' }, sous)]),
      ...(statut ? [el('span', { class: 'statut ' + statut.classe }, statut.texte)] : []),
      el('span', { class: 'ligne-montant' }, montant)
    ]),
    el('button', { class: 'bouton bouton-danger', 'aria-label': 'Supprimer : ' + titre, onclick: onSupprimer }, '✕')
  ]);
  brancherBalayage(li, onSupprimer);
  return li;
}

// v2.4 — Balayage vers la gauche sur une ligne = supprimer (le geste iOS habituel). Au-delà de 90 px, on lâche : la fenêtre
// de confirmation habituelle s'ouvre, donc rien n'est supprimé sans validation. Le ✕ reste pour la souris.
function brancherBalayage(li, onSupprimer) {
  let x0 = null, y0 = 0, dx = 0, vertical = false;
  let glisse = false;   // v2.6 : vrai juste après un balayage ; le clic « fantôme » du doigt qui se lève est alors ignoré (capture sur le li, avant le bouton enfant)
  const remettre = () => { li.style.transition = 'transform .2s'; li.style.transform = ''; li.classList.remove('balayage-actif', 'balayage-pret'); };
  li.addEventListener('touchstart', (e) => {
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; vertical = false; li.style.transition = 'none';
  }, { passive: true });
  li.addEventListener('touchmove', (e) => {
    if (x0 === null || vertical) return;
    const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
    if (Math.abs(my) > Math.abs(mx) && Math.abs(my) > 8) { vertical = true; dx = 0; remettre(); return; }   // l'utilisateur fait défiler la page
    dx = Math.min(0, mx);
    li.style.transform = `translateX(${Math.max(dx, -130)}px)`;
    li.classList.toggle('balayage-actif', dx < -20);
    li.classList.toggle('balayage-pret', dx < -90);
  }, { passive: true });
  li.addEventListener('touchend', () => {
    if (x0 === null) return;
    const pret = dx < -90;
    glisse = dx < -20;
    x0 = null;
    remettre();
    if (glisse) setTimeout(() => { glisse = false; }, 400);
    if (pret) onSupprimer();
  });
  li.addEventListener('click', (e) => { if (glisse) { e.stopPropagation(); e.preventDefault(); glisse = false; } }, true);
  li.addEventListener('touchcancel', () => { x0 = null; remettre(); });
}

async function supprimer(liste, id, description) {
  const ok = await demanderConfirmation({
    titre: 'Supprimer cet élément ?', message: description + '\nCette action est définitive.', bouton: 'Supprimer', danger: true
  });
  if (!ok) return;
  const avant = copieDonnees();
  donnees[liste] = donnees[liste].filter((x) => x.id !== id);
  if (!enregistrerEtAfficher()) return;
  notifier('C’est fait : élément supprimé', 2500, avant);
}

/* Regroupement par mois : chaque mois est une section repliable (<details>/<summary>, natif HTML).
   Le mois le plus récent est ouvert par défaut ; ensuite on retient ce que l'utilisateur ouvre ou ferme
   (en mémoire seulement), pour qu'une modification ne referme pas le mois sur lequel il travaille. */
const moisOuverts = {};   // ex. { 'recharges:2026-10': true }
// Tri du plus récent au plus ancien, sans planter si une date manque (fichier importé incomplet).
const parDateDecroissante = (a, b) => String(b.date || '').localeCompare(String(a.date || ''));

// elements : déjà triés du plus récent au plus ancien. Renvoie [['2026-12', [...]], ['2026-11', [...]], ...]
function grouperParMois(elements) {
  const groupes = new Map();
  elements.forEach((x) => {
    const m = String(x.date || '').slice(0, 7);
    const cle = /^\d{4}-\d{2}$/.test(m) ? m : 'sans-date';   // date absente ou mal formée : groupe à part
    if (!groupes.has(cle)) groupes.set(cle, []);
    groupes.get(cle).push(x);
  });
  // Le groupe « Sans date » passe toujours en dernier.
  return [...groupes].sort(([a], [b]) => (a === 'sans-date') - (b === 'sans-date'));
}

// Remplit une liste <ul> avec une section par mois.
// resume(mois, items) -> texte du résumé ; versLigne(item) -> <li> d'une saisie.
function afficherParMois(ul, cle, elements, resume, versLigne) {
  grouperParMois(elements).forEach(([mois, items], i) => {
    const id = cle + ':' + mois;
    const parDefaut = i === 0;
    const ouvert = id in moisOuverts ? moisOuverts[id] : parDefaut;
    const details = el('details', { class: 'mois' }, [
      el('summary', {}, [
        el('span', { class: 'mois-nom' }, mois === 'sans-date' ? 'Sans date' : moisLisible(mois)),
        el('span', { class: 'mois-resume' }, resume(mois, items))
      ]),
      el('ul', { class: 'liste' }, items.map(versLigne))
    ]);
    details.open = ouvert;
    // On ne retient que les écarts au comportement par défaut : ainsi, le mois récent ouvert
    // automatiquement n'est pas « mémorisé » et se refermera quand un nouveau mois arrivera.
    details.addEventListener('toggle', () => {
      if (details.open === parDefaut) delete moisOuverts[id]; else moisOuverts[id] = details.open;
    });
    ul.append(el('li', {}, details));
  });
}

// Recharges : nombre · kWh · coût du mois
const resumeRecharges = (mois, items) => [pluriel(items.length, 'recharge'),
  fmtNombre.format(items.reduce((s, r) => s + nombre(r.kwh), 0)) + ' kWh',
  euroOuTiret(items.reduce((s, r) => s + coutRecharge(r), 0))].join(' · ');

// Relevés : km parcourus dans le mois (même estimation que le calcul diesel, voir kmParMois).
// kmMois est calculé une seule fois par affichage, puis passé ici.
const resumeReleves = (kmMois) => (mois, items) => {
  const km = kmMois[mois] || 0;
  return [pluriel(items.length, 'relevé'), km ? '≈ ' + fmtNombre.format(Math.round(km)) + ' km' : ''].filter(Boolean).join(' · ');
};

// Dépenses : nombre · total du mois
// Dépenses : nombre · total du mois (+ « dont financement » pour rester cohérent avec l'Accueil)
function resumeDepenses(mois, items) {
  const total = items.reduce((s, x) => s + nombre(x.montant), 0);
  const fin = items.filter(estFinancement).reduce((s, x) => s + nombre(x.montant), 0);
  return [pluriel(items.length, 'dépense'), euroOuTiret(total), Math.abs(fin) >= 0.005 ? 'dont financement ' + euroOuTiret(fin) : '']
    .filter(Boolean).join(' · ');
}

// v2.3 (audit UX) : une note recopiée à l'identique sur 3 recharges ou plus (ex. « Izivia travail ») n'apprend plus rien :
// on la masque dans la liste pour pouvoir scanner. Elle reste visible dans le formulaire de modification.
function notesRepetees() {
  const n = {};
  donnees.recharges.forEach((r) => { if (r.note && typeDe(r) !== 'route') n[r.note] = (n[r.note] || 0) + 1; });   // jamais sur la route : le lieu y est l'info clé
  return new Set(Object.keys(n).filter((k) => n[k] >= 3));
}

const NOM_TYPE_COURT = { borne: 'Travail', maison: 'Maison', route: 'Route' };

function ligneRecharge(x, repetees = notesRepetees()) {
  const titre = NOM_TYPE[typeDe(x)];
  // Route : on affiche aussi le prix payé au kWh, pour comparer les exploitants (retour n°28).
  const prixKwh = typeDe(x) === 'route' && coutSaisi(x) && nombre(x.kwh) > 0 ? fmtPrix.format(nombre(x.cout) / nombre(x.kwh)) + ' €/kWh' : '';
  // v2.5 : le titre est la date, le type est dit par l'étiquette de statut (même couleurs que les Statistiques).
  const sous = [fmtKwh.format(nombre(x.kwh)) + ' kWh', prixKwh, x.km ? fmtNombre.format(x.km) + ' km' : '', repetees.has(x.note) && typeDe(x) !== 'route' ? '' : (x.note || '')]
    .filter(Boolean).join(' · ');
  return ligne('⚡︎', dateLisible(x.date), sous, euroOuTiret(coutRecharge(x)),
    () => ouvrir('dialog-recharge', x), () => supprimer('recharges', x.id, `Recharge ${titre.toLowerCase()} du ${dateLisible(x.date)}.`),
    'ligne-icone-' + typeDe(x), { texte: NOM_TYPE_COURT[typeDe(x)], classe: 'statut-' + typeDe(x) });
}

function ligneReleve(x) {
  const sous = [x.kmSemaine ? fmtNombre.format(x.kmSemaine) + ' km la semaine' : '', x.batterie ? x.batterie + ' %' : '',
    x.autonomie ? x.autonomie + ' km d’autonomie' : ''].filter(Boolean).join(' · ');
  return ligne('◷', dateLisible(x.date), sous, fmtNombre.format(x.km) + ' km',
    () => ouvrir('dialog-releve', x), () => supprimer('releves', x.id, `Relevé du ${dateLisible(x.date)}.`));
}

function ligneDepense(x) {
  return ligne(estFinancement(x) ? '%' : '🔧︎', x.categorie, [dateLisible(x.date), x.description].filter(Boolean).join(' · '),
    euroOuTiret(nombre(x.montant)), () => ouvrir('dialog-depense', x),
    () => supprimer('depenses', x.id, `Dépense « ${x.categorie} » du ${dateLisible(x.date)}.`),
    '', estFinancement(x) ? { texte: 'À part', classe: 'statut-neutre' } : null);
}

function afficherHistorique() {
  const ul = $('#liste-historique');
  ul.replaceChildren();
  document.querySelectorAll('#ecran-recharges .filtre').forEach((b) => b.classList.toggle('actif', b.dataset.filtre === filtreHistorique));
  // Retour n°21 : le bouton de l'en-tête suit le filtre actif.
  $('#btn-ajout-historique').textContent = { recharges: '+ Recharge', releves: '+ Relevé', depenses: '+ Dépense' }[filtreHistorique];
  const elements = [...donnees[filtreHistorique]].sort(parDateDecroissante);
  if (!elements.length) { ul.append(el('li', { class: 'vide' }, 'Rien pour le moment.')); return; }
  if (filtreHistorique === 'recharges') { const rep = notesRepetees(); afficherParMois(ul, 'recharges', elements, resumeRecharges, (x) => ligneRecharge(x, rep)); }
  else if (filtreHistorique === 'depenses') afficherParMois(ul, 'depenses', elements, resumeDepenses, ligneDepense);   // v2.6 : l'ancien onglet Entretien est ici
  else afficherParMois(ul, 'releves', elements, resumeReleves(kmParMois()), ligneReleve);
}

/* ---------- Détail du coût (écran ouvert depuis la carte « Coût total ») ---------- */

function afficherDetail() {
  const c = calculer();
  const v = donnees.vehicule;
  const aDesDonnees = donnees.recharges.length || v.prixVehicule;
  const postes = [];
  const poste = (titre, montant, sous, classe = '') => postes.push({ titre, montant, sous, classe });

  const calculAchat = [`véhicule ${euroOuTiret(nombre(v.prixVehicule))}`];
  if (nombre(v.remise)) calculAchat.push(`remise −${euroOuTiret(nombre(v.remise))}`);
  if (nombre(v.aides)) calculAchat.push(`aides −${euroOuTiret(nombre(v.aides))}`);
  if (nombre(v.carteGrise)) calculAchat.push(`carte grise +${euroOuTiret(nombre(v.carteGrise))}`);
  poste('Achat', euroOuTiret(c.acquisition), calculAchat.join(' · '));
  poste('Énergie', euroOuTiret(c.energie), `travail ${euroOuTiret(c.energieBorne)} · maison ${euroOuTiret(c.energieMaison)}` +
    (donnees.recharges.some((r) => typeDe(r) === 'route') ? ` · route ${euroOuTiret(c.energieRoute)}` : ''));
  poste('Entretien', euroOuTiret(c.entretien));
  poste('Financement', euroOuTiret(c.financement));
  poste('Revente', v.revente ? '−' + euroOuTiret(c.revente) : 'non saisie', '', v.revente ? '' : 'poste-vide');
  poste('Coût total', aDesDonnees ? euroOuTiret(c.coutTotal) : '—', '', 'poste-total');

  $('#detail-lignes').replaceChildren(...postes.flatMap((p) => [
    el('div', { class: 'poste ' + p.classe + (p.sous ? ' a-sous' : '') }, [el('dt', {}, p.titre), el('dd', {}, p.montant)]),
    ...(p.sous ? [el('div', { class: 'poste-sous' }, p.sous)] : [])
  ]));

  const usage = c.energie + c.entretien + c.financement;
  $('#detail-km-total').textContent = c.kmParcourus ? euroOuTiret(c.coutTotal / c.kmParcourus) : '—';
  $('#detail-km-usage').textContent = c.kmParcourus ? euroOuTiret(usage / c.kmParcourus) : '—';
  $('#detail-revente').textContent = texteRevente();
  $('#detail-note').textContent = c.kmParcourus
    ? `${fmtNombre.format(c.kmParcourus)} km depuis l’achat. « Usage seul » = énergie, entretien et financement, sans l’achat.`
    : '';
}

/* ---------- v2.1 — Statistiques ----------
   Principe des graphiques : chaque barre est un <div> dont la hauteur (ou la largeur) vaut
   « valeur / plus grande valeur × 100 % ». Le CSS (section « Graphiques » de style.css) fait le reste.
   Chaque barre porte son montant écrit en clair (lisible sans couleur) et une bulle d'aide au survol (title). */

const fmtMoisCourt = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit' });
const moisCourt = (m) => fmtMoisCourt.format(new Date(m + '-15T12:00:00'));   // '2026-10' -> 'oct. 26'
const NB_MOIS_GRAPHE = 12;     // on montre les 12 derniers mois ; les totaux, eux, couvrent toute la détention

// Barres verticales. colonnes = [{ etiquette, texte, aide, segments: [{ valeur, classe }] }]
// Les segments s'empilent de bas en haut (ex. borne puis maison).
function barresVerticales(conteneur, colonnes, messageVide) {
  const max = Math.max(0, ...colonnes.map((c) => c.segments.reduce((s, x) => s + x.valeur, 0)));
  if (!colonnes.length || max <= 0) { conteneur.replaceChildren(el('p', { class: 'vide' }, messageVide)); return; }
  conteneur.replaceChildren(...colonnes.map((c) => {
    const total = c.segments.reduce((s, x) => s + x.valeur, 0);
    return el('div', { class: 'barre', title: c.aide, 'aria-label': c.aide, role: 'img' }, [
      el('span', { class: 'barre-valeur' }, c.texte),
      // 82 % maximum : laisse la place au montant écrit au-dessus de la plus haute barre
      el('span', { class: 'barre-pile', style: `height:${total / max * 82}%` },
        c.segments.filter((x) => x.valeur > 0).map((x) => el('i', { class: x.classe, style: `flex:${x.valeur} 1 0` }))),
      el('span', { class: 'barre-etiquette' }, c.etiquette)
    ]);
  }));
}

function afficherStats() {
  const c = calculer();
  const v = donnees.vehicule;
  const conso = fmtNombre.format(nombre(donnees.reglages.consoDiesel));
  const aDesDonnees = donnees.recharges.length || v.prixVehicule;
  // v2.6 : sans aucun prix du gazole, le diesel serait compté 0 € et l'économie faussée (négative) : on le dit au lieu de l'afficher.
  const gazoleOk = aPrixGazole();
  const mois = statsParMois();
  const recents = mois.slice(-NB_MOIS_GRAPHE);

  // 1. Économie et gain mois par mois (retour n°13)
  $('#stats-economie').textContent = aDesDonnees && gazoleOk ? euroOuTiret(c.economie, fmtEuro) : '—';
  $('#stats-economie-detail').textContent = aDesDonnees && !gazoleOk
    ? 'Renseigne le prix du gazole dans Réglages > Tarifs pour estimer l’économie.'
    : aDesDonnees
    ? `${euroOuTiret(c.diesel, fmtEuro)} en diesel contre ${euroOuTiret(c.energie, fmtEuro)} en électricité` + (v.dateAchat ? ` depuis le ${dateLisible(v.dateAchat)}` : '')
    : 'Importe tes données dans Réglages pour commencer.';
  $('#legende-diesel').textContent = `Diesel (${conso} L/100, gazole du mois)`;
  const maxGain = Math.max(0, ...recents.map((m) => Math.max(m.diesel, m.electrique)));
  $('#stats-gain').replaceChildren(...(maxGain > 0 ? recents.flatMap((m) => {
    const aide = `${moisLisible(m.mois)} : diesel ${euroOuTiret(m.diesel)}, électrique ${euroOuTiret(m.electrique)}`;
    return [
      el('span', { class: 'gain-mois-nom' }, moisCourt(m.mois)),
      el('span', { class: 'gain-mois-barres', title: aide, 'aria-label': aide, role: 'img' }, [
        el('i', { class: 'trait-diesel', style: `width:${m.diesel / maxGain * 100}%` }),
        el('i', { class: 'trait-borne', style: `width:${m.electrique / maxGain * 100}%` })
      ]),
      el('span', { class: 'gain-mois-valeur' + (Math.round(m.gain) < 0 ? ' negatif' : '') },
        (Math.round(m.gain) > 0 ? '+' : '') + (Math.round(m.gain) === 0 ? '0 €' : euroOuTiret(m.gain, fmtEuro)))
    ];
  }) : [el('p', { class: 'vide' }, 'Pas encore assez de kilomètres ni de recharges.')]));

  // 2. Les trois chiffres clés (v2.6 : conso + coût aux 100 km, prix moyen + kWh totaux, surcoût maison)
  const surcout = surcoutMaison(mois);
  $('#stats-surcout').textContent = surcout ? euroOuTiret(surcout.moyenne) : '—';
  $('#stats-surcout-detail').textContent = surcout ? 'par mois, pertes incluses' : 'par mois, sur la facture d’électricité';
  const aConso = c.kmParcourus && c.kwh;
  $('#stats-conso').replaceChildren(aConso ? fmtNombre.format(c.conso100) : '—', el('span', { class: 'unite' }, aConso ? ' kWh/100 km' : ''));
  $('#stats-conso-detail').textContent = aConso ? `${euroOuTiret(c.cout100)} aux 100 km` : 'depuis l’achat';
  const lieux = statsParLieu();
  const prixMoyen = (cout, kwh) => (kwh > 0 ? fmtPrix.format(cout / kwh) + ' €' : '—');
  $('#stats-prix-kwh').textContent = c.kwh ? prixMoyen(c.energie, c.kwh) : '—';
  $('#stats-prix-kwh-detail').textContent = c.kwh ? `${fmtNombre.format(c.kwh)} kWh en ${pluriel(donnees.recharges.length, 'recharge')}` : '';

  // 3. Énergie par mois (travail + maison + route empilées)
  barresVerticales($('#stats-energie'), recents.filter((m) => m.electrique > 0).map((m) => ({
    etiquette: moisCourt(m.mois), texte: euroOuTiret(m.electrique, fmtEuro),
    aide: `${moisLisible(m.mois)} : travail ${euroOuTiret(m.borne)}, maison ${euroOuTiret(m.maison)}` + (m.route ? `, route ${euroOuTiret(m.route)}` : ''),
    segments: TYPES_RECHARGE.map((t) => ({ valeur: m[t], classe: 'trait-' + t }))
  })), 'Aucune recharge pour le moment.');

  // 4. Répartition par lieu : barre + une phrase (v2.6), tableau replié
  const totalKwh = lieux.reduce((s, l) => s + l.kwh, 0);
  const presents = lieux.filter((l) => l.nb);
  const pct = (x) => (totalKwh > 0 ? Math.round(x / totalKwh * 100) + ' %' : '—');
  $('#stats-repartition').hidden = !(totalKwh > 0);
  $('#stats-repartition').replaceChildren(...presents.map((l) => el('i', { class: 'trait-' + l.type, style: `flex:${l.kwh} 1 0` })));
  $('#stats-repartition-texte').textContent = totalKwh > 0
    ? presents.map((l) => `${NOM_TYPE[l.type]} ${pct(l.kwh)} · ${euroOuTiret(l.cout)}`).join('  —  ') : '';
  const tbody = $('#stats-lieux tbody');
  tbody.replaceChildren(...presents.map((l) => el('tr', {}, [
    el('td', {}, [el('i', { class: 'pastille pastille-' + l.type }), NOM_TYPE[l.type]]),
    el('td', {}, fmtNombre.format(l.kwh)), el('td', {}, euroOuTiret(l.cout)), el('td', {}, prixMoyen(l.cout, l.kwh))
  ])));
  $('#stats-lieux').querySelector('tfoot')?.remove();
  if (presents.length > 1) {
    $('#stats-lieux').append(el('tfoot', {}, el('tr', {}, [el('td', {}, 'Total'), el('td', {}, fmtNombre.format(totalKwh)),
      el('td', {}, euroOuTiret(c.energie)), el('td', {}, prixMoyen(c.energie, totalKwh))])));
  }
  $('#stats-lieux').hidden = !presents.length;
  $('#stats-detail-lieux').hidden = !presents.length;
  // v2.6 : le graphique « Km par semaine » est retiré, il ne reste que la moyenne, en texte
  const semaines = donnees.releves.filter((r) => nombre(r.kmSemaine) > 0 && r.date);
  const moyenne = semaines.length ? semaines.reduce((s, r) => s + nombre(r.kmSemaine), 0) / semaines.length : 0;
  // Une seule ligne de notes sous les chiffres clés : période du surcoût maison + moyenne de km par semaine (visibles aussi sur iPhone, sans survol)
  $('#stats-km-semaine-texte').textContent = [
    surcout ? `Surcoût maison : ${surcout.texte.replace(/, pertes incluses$/, '')}.` : '',
    moyenne ? `Km par semaine : ${fmtNombre.format(Math.round(moyenne))} en moyenne (${pluriel(semaines.length, 'relevé')}).` : ''
  ].filter(Boolean).join(' ');
  const gratuites = donnees.recharges.filter((r) => typeDe(r) === 'borne' && coutSaisi(r) && nombre(r.cout) === 0).length;
  $('#stats-lieux-note').textContent = !presents.length ? ''
    : ['Maison : pertes de recharge incluses dans le coût.', gratuites ? `Travail : dont ${pluriel(gratuites, 'recharge')} non facturée${gratuites > 1 ? 's' : ''} (0 €).` : '']
      .filter(Boolean).join(' ');
}

// v2.2 — Totaux par lieu de recharge : [{ type, nb, kwh, cout }] dans l'ordre de TYPES_RECHARGE.
function statsParLieu(d = donnees) {
  return TYPES_RECHARGE.map((type) => {
    const liste = d.recharges.filter((r) => typeDe(r) === type);
    return { type, nb: liste.length, kwh: liste.reduce((s, r) => s + nombre(r.kwh), 0), cout: liste.reduce((s, r) => s + coutRecharge(r, d), 0) };
  });
}

// '2026-11' -> '2026-12' (mois suivant)
const moisSuivant = (m) => { const [a, n] = m.split('-').map(Number); return n === 12 ? `${a + 1}-01` : `${a}-${String(n + 1).padStart(2, '0')}`; };

// v2.2 (retour n°20) — Surcoût moyen de la recharge maison sur la facture d'électricité, par mois.
// On ne compte que les mois COMPLETS de détention : du mois qui suit l'achat (ou le mois d'achat s'il a eu lieu le 1er ;
// sans date d'achat, le mois qui suit la première recharge) jusqu'au mois dernier, ou jusqu'au mois de la vente.
// Tant qu'aucun mois n'est complet, on montre le mois en cours.
// mois = résultat de statsParMois(). Renvoie null s'il n'y a rien à dire.
function surcoutMaison(mois, d = donnees) {
  const maisonDe = Object.fromEntries(mois.map((m) => [m.mois, m.maison]));
  const courant = aujourdhui().slice(0, 7);
  const achat = /^\d{4}-\d{2}-\d{2}$/.test(d.vehicule.dateAchat || '') ? d.vehicule.dateAchat : '';
  const premierAvecRecharge = mois.find((m) => m.electrique > 0);
  const debut = achat ? (achat.slice(8) === '01' ? achat.slice(0, 7) : moisSuivant(achat.slice(0, 7)))
    : (premierAvecRecharge ? moisSuivant(premierAvecRecharge.mois) : '');
  if (!debut) return null;
  // Voiture vendue : la période s'arrête au mois de la vente (inclus), sinon des mois à 0 € feraient baisser la moyenne.
  const venteMois = String((d.vehicule.revente || {}).date || '').slice(0, 7);
  const fin = /^\d{4}-\d{2}$/.test(venteMois) && venteMois < courant ? moisSuivant(venteMois) : courant;
  const liste = [];
  for (let m = debut; m < fin && liste.length < 1200; m = moisSuivant(m)) liste.push(m);
  if (!liste.length) {
    const enCours = maisonDe[courant] || 0;
    return enCours ? { moyenne: enCours, texte: 'ce mois-ci (mois en cours), pertes incluses' } : null;
  }
  const total = liste.reduce((s, m) => s + (maisonDe[m] || 0), 0);
  const periode = liste.length === 1 ? moisLisible(liste[0]).toLowerCase() : `${liste.length} mois complets`;
  return { moyenne: total / liste.length, texte: `par mois en moyenne (${periode}), pertes incluses` };
}

/* ---------- v2.1 — Bilan de revente ----------
   Deux situations :
   - voiture encore là : simulation avec un prix ESTIMÉ (vehicule.reventeEstimee), qui n'entre pas dans le coût total ;
   - voiture vendue : vente RÉELLE (vehicule.revente = { date, prix, km }), déduite du coût total partout. */

// Phrase courte reprise dans Réglages et dans l'écran Détail.
function texteRevente() {
  const v = donnees.vehicule;
  if (v.revente) return `Vendue le ${dateLisible(v.revente.date)} pour ${euroOuTiret(nombre(v.revente.prix), fmtEuro)}.`;
  if (nombre(v.reventeEstimee)) return `Simulation : revente estimée à ${euroOuTiret(nombre(v.reventeEstimee), fmtEuro)}.`;
  return 'Simuler un prix de revente, ou saisir la vente le jour venu.';
}

function afficherRevente() {
  const c = calculer();
  const v = donnees.vehicule;
  const vendue = !!v.revente;
  const prix = vendue ? nombre(v.revente.prix) : nombre(v.reventeEstimee);
  const net = c.coutHorsRevente - prix;

  $('#revente-simulation').hidden = vendue;
  $('#revente-reelle').hidden = !vendue;
  if (vendue) {
    remplirResume('#revente-reelle-lignes', [
      ['Date', dateLisible(v.revente.date) || '—'],
      ['Prix de vente', euroOuTiret(prix)],
      ['Kilométrage final', nombre(v.revente.km) ? fmtNombre.format(nombre(v.revente.km)) + ' km' : '—']
    ]);
  } else {
    remplirParametres('#revente-estimee', ['reventeEstimee']);
  }

  const lignes = [
    ['Coût total avant revente', euroOuTiret(c.coutHorsRevente), ''],
    [vendue ? 'Revente' : 'Revente estimée', prix ? '−' + euroOuTiret(prix) : 'non renseignée', prix ? 'poste-gain' : 'poste-vide'],
    ['Coût net de détention', prix ? euroOuTiret(net) : '—', 'poste-total'],
    ['Au km', prix && c.kmParcourus ? euroOuTiret(net / c.kmParcourus) : '—', ''],
    ['Économie vs diesel (information)', euroOuTiret(c.economie), 'poste-gain']
  ];
  $('#revente-bilan').replaceChildren(...lignes.map(([titre, montant, classe]) =>
    el('div', { class: 'poste ' + classe }, [el('dt', {}, titre), el('dd', {}, montant)])));

  $('#revente-actions').replaceChildren(...(vendue ? [
    el('button', { class: 'bouton', onclick: () => ouvrirVente() }, 'Modifier la vente'),
    el('button', { class: 'bouton bouton-danger', onclick: annulerVente }, 'Annuler la vente')
  ] : [el('button', { class: 'bouton bouton-principal', onclick: () => ouvrirVente() }, 'J’ai vendu la voiture…')]));
  $('#revente-note').textContent = vendue
    ? 'La vente est déduite du coût total sur l’Accueil et dans le Détail.'
    : (c.kmParcourus ? `Au km : sur ${fmtNombre.format(c.kmParcourus)} km depuis l’achat. ` : '') + 'La saisie de la vente demande la date, le prix et le km final.';
}

function ouvrirVente() {
  const f = $('#form-vente');
  const r = donnees.vehicule.revente;
  f.reset();
  f.elements.date.value = r ? r.date : aujourdhui();
  f.elements.prix.value = r ? r.prix : (nombre(donnees.vehicule.reventeEstimee) || '');
  f.elements.km.value = r && r.km ? r.km : (calculer().kmActuel || '');
  $('#dialog-vente').showModal();
}

async function enregistrerVente(e) {
  e.preventDefault();
  const f = e.target.elements;
  const vente = { date: f.date.value, prix: nombre(f.prix.value), km: f.km.value ? nombre(f.km.value) : null };
  const ok = await demanderConfirmation({
    titre: 'Enregistrer la vente ?',
    message: `${euroOuTiret(vente.prix)} le ${dateLisible(vente.date)}.\nCe montant sera déduit du coût total.`, bouton: 'Enregistrer'
  });
  if (!ok) return;
  donnees.vehicule.revente = vente;
  if (!enregistrerEtAfficher()) return;      // v2.4 : en cas d'échec (stockage plein) la fenêtre reste ouverte, rien à retaper
  e.target.closest('dialog').close();
  notifier('C’est fait : vente enregistrée');
}

async function annulerVente() {
  const ok = await demanderConfirmation({
    titre: 'Annuler la vente ?', message: 'La vente saisie sera effacée : le coût total redeviendra celui d’avant la vente.',
    bouton: 'Annuler la vente', danger: true
  });
  if (!ok) return;
  donnees.vehicule.revente = null;
  if (!enregistrerEtAfficher()) return;
  notifier('C’est fait : vente annulée');
}

/* ---------- Réglages : véhicule, tarifs, calcul ---------- */

const NOM_TARIF = { maison: 'maison', borne: 'borne (travail)', gazole: 'gazole' };
let ongletTarif = 'maison';

function texteTarif(t, type = 'borne') {
  if (!t || !(t.depuis || t.mois)) return 'Aucun tarif enregistré.';
  if (type === 'gazole') return `${fmtPrix.format(nombre(t.prix))} €/L à partir de ${moisLisible(t.mois).toLowerCase()}`;
  return `${fmtPrix.format(nombre(t.prix))} €/kWh TTC depuis le ${dateLisible(t.depuis)}`;
}

// Un tarif est identifié par sa date de début (maison, borne) ou son mois (gazole).
const cleTarif = (t) => t.depuis || t.mois || '';

function afficherTarifs() {
  document.querySelectorAll('.filtre-tarif').forEach((b) => b.classList.toggle('actif', b.dataset.tarif === ongletTarif));
  const liste = [...donnees.tarifs[ongletTarif]].sort((a, b) => cleTarif(b).localeCompare(cleTarif(a)));
  $('#info-tarif').textContent = ongletTarif === 'gazole'
    ? 'Prix moyen du litre de gazole, mois par mois : sert à calculer ce qu’aurait coûté le diesel.'
    : ongletTarif === 'borne' ? 'Prix du kWh sur la borne du travail. L’option « kWh entamé » se choisit à chaque recharge.'
      : 'Prix du kWh de ton contrat d’électricité à la maison.';
  $('#liste-tarifs').replaceChildren(...(liste.length ? liste.map((t) => {
    const unite = ongletTarif === 'gazole' ? '€/L' : '€/kWh';
    const titre = ongletTarif === 'gazole' ? moisLisible(t.mois) : dateLisible(t.depuis);
    const sous = ongletTarif === 'gazole' ? 'à partir de ce mois' : 'à partir de cette date';
    return ligne('€', titre, sous, `${fmtPrix.format(nombre(t.prix))} ${unite}`,
      () => ouvrirTarif(t), () => supprimerTarif(t));
  }) : [el('li', { class: 'vide' }, 'Aucun tarif. Ajoute le premier.')]));
}

function ouvrirTarif(t = null) {
  const dlg = $('#dialog-tarif');
  const form = $('#form-tarif');
  const gazole = ongletTarif === 'gazole';
  form.reset();
  form.dataset.idModif = t ? t.id : '';
  $('#tarif-titre').textContent = (t ? 'Modifier le tarif ' : 'Nouveau tarif ') + NOM_TARIF[ongletTarif];
  $('#tarif-unite').textContent = gazole ? 'Prix moyen (€/L)' : 'Prix TTC (€/kWh)';
  // Retour n°26 : gazole = UN seul champ (le mois) ; maison et borne = une date. La règle CSS [hidden] cache bien l'autre.
  $('#champ-depuis').hidden = gazole;
  $('#champ-mois').hidden = !gazole;
  $('#tarif-aide').textContent = gazole
    ? 'Valable du 1er du mois choisi jusqu’au prochain prix saisi.'
    : 'Valable à partir de cette date jusqu’au prochain tarif saisi.';
  // Les champs cachés ne doivent pas bloquer l'envoi du formulaire.
  form.elements.depuis.required = !gazole;
  form.elements.mois.required = gazole;
  if (t) {
    form.elements.depuis.value = t.depuis || '';
    form.elements.mois.value = t.mois || '';
    form.elements.prix.value = t.prix;
  } else {
    form.elements.depuis.value = aujourdhui();
    form.elements.mois.value = aujourdhui().slice(0, 7);
  }
  dlg.showModal();
}

async function enregistrerTarif(e) {
  e.preventDefault();
  const form = e.target;
  const f = form.elements;
  const type = ongletTarif;
  const idModif = form.dataset.idModif;
  const tarif = { id: idModif || Storage.nouvelId(), prix: nombre(f.prix.value) };
  if (type === 'gazole') tarif.mois = f.mois.value; else tarif.depuis = f.depuis.value;
  if (!cleTarif(tarif)) { informer('Date manquante', 'Renseigne la date (ou le mois) du tarif.'); return; }
  // Deux tarifs à la même date ne peuvent pas coexister : on refuse plutôt que d'écraser en silence.
  if (donnees.tarifs[type].some((x) => x.id !== tarif.id && cleTarif(x) === cleTarif(tarif))) {
    informer('Tarif déjà présent', 'Il existe déjà un tarif à cette date. Modifie-le plutôt que d’en ajouter un second.');
    return;
  }
  const ok = await demanderConfirmation({
    titre: idModif ? 'Enregistrer les modifications ?' : 'Enregistrer ce tarif ?',
    message: texteTarif(tarif, type) + '.', bouton: 'Enregistrer'
  });
  if (!ok) return;
  donnees.tarifs[type] = idModif
    ? donnees.tarifs[type].map((x) => (x.id === idModif ? tarif : x))
    : donnees.tarifs[type].concat(tarif);
  if (!enregistrerEtAfficher()) return;
  form.closest('dialog').close();
  notifier(idModif ? 'C’est fait : tarif modifié' : 'C’est fait : tarif ajouté');
}

async function supprimerTarif(t) {
  const reste = donnees.tarifs[ongletTarif].length - 1;
  const ok = await demanderConfirmation({
    titre: 'Supprimer ce tarif ?',
    message: texteTarif(t, ongletTarif) + '.' + (reste ? '' : '\nC’est le dernier : les calculs de ce type passeront à 0.') + '\nCette action est définitive.',
    bouton: 'Supprimer', danger: true
  });
  if (!ok) return;
  const avant = copieDonnees();
  donnees.tarifs[ongletTarif] = donnees.tarifs[ongletTarif].filter((x) => x.id !== t.id);
  if (!enregistrerEtAfficher()) return;
  notifier('C’est fait : tarif supprimé', 2500, avant);
}

// Une ligne de Réglages : soit une clé de PARAMETRES (touchable), soit [libellé, valeur] (calculée, non touchable).
function remplirParametres(sel, lignes) {
  $(sel).replaceChildren(...lignes.map((l) => {
    if (Array.isArray(l)) {
      return el('li', { class: 'parametre parametre-calcule' }, [el('span', {}, l[0]), el('span', { class: 'parametre-valeur' }, l[1])]);
    }
    const p = PARAMETRES[l];
    return el('li', {}, el('button', { class: 'parametre', onclick: () => ouvrirParametre(l), 'aria-label': 'Modifier : ' + p.libelle }, [
      el('span', {}, p.libelle),
      el('span', { class: 'parametre-valeur' }, p.afficher(valeurParametre(l))),
      el('span', { class: 'parametre-chevron', 'aria-hidden': 'true' }, '›')
    ]));
  }));
}

const remplirResume = (sel, lignes) =>
  $(sel).replaceChildren(...lignes.flatMap(([k, val]) => [el('dt', {}, k), el('dd', {}, val)]));

function afficherReglages() {
  const jours = joursDepuisSauvegarde();
  $('#info-export').textContent = jours === Infinity
    ? 'Aucune sauvegarde faite depuis cet appareil.'
    : `Dernière sauvegarde depuis cet appareil : ${dateLisible(Storage.dernierExport().slice(0, 10))}` +
      (jours >= 1 ? ` (il y a ${pluriel(Math.floor(jours), 'jour')}).` : ' (aujourd’hui).');
  remplirParametres('#resume-sauvegarde', ['rappelJours']);
  const v = donnees.vehicule;
  const c = calculer();
  // Retour n°18 : chaque paramètre est une ligne touchable ; les lignes « calculées » ne le sont pas.
  remplirParametres('#resume-vehicule', [
    'nom', 'dateAchat', 'prixVehicule', 'remise', 'aides', 'carteGrise',
    ['Prix d’acquisition', euroOuTiret(c.acquisition)],
    'reprise',
    ['Reste payé après reprise', nombre(v.reprise) ? euroOuTiret(c.acquisition - nombre(v.reprise)) : '—'],
    'kmAchat', 'batterie'
  ]);
  remplirParametres('#resume-calcul', ['consoDiesel', 'pertesMaison']);
  $('#info-revente').textContent = texteRevente();
  // v2.5 : le menu Réglages affiche l'essentiel de chaque écran à droite de sa ligne.
  $('#etat-sauvegarde').textContent = (jours === Infinity ? 'Jamais sauvegardé sur cet appareil' : jours < 1 ? 'Dernière : aujourd’hui' : `Dernière : il y a ${pluriel(Math.floor(jours), 'jour')}`) +
    ' · ' + pluriel(donnees.recharges.length, 'recharge');
  $('#val-vehicule').textContent = v.nom || '—';
  $('#val-tarifs').textContent = pluriel(donnees.tarifs.maison.length + donnees.tarifs.borne.length + donnees.tarifs.gazole.length, 'tarif');
  $('#val-calcul').textContent = `Diesel ${fmtNombre.format(nombre(donnees.reglages.consoDiesel))} L/100 km, pertes maison ${fmtNombre.format(nombre(donnees.reglages.pertesMaison))} %`;
  $('#val-rappel').textContent = pluriel(nombre(donnees.reglages.rappelJours) || 7, 'jour');
  $('#val-version').textContent = VERSION_APPLI;
  afficherTarifs();
}

function toutAfficher() {
  afficherAccueil();
  afficherHistorique();
  afficherDetail();
  afficherStats();
  afficherRevente();
  afficherReglages();
}

// Renvoie false si le navigateur a refusé d'écrire (stockage plein) : la modification est alors annulée
// à l'écran aussi (on relit ce qui est vraiment enregistré), et l'appelant n'affiche pas « C'est fait ».
function enregistrerEtAfficher() {
  try {
    Storage.sauvegarder(donnees);
  } catch (e) {
    donnees = Storage.charger();
    toutAfficher();
    informer('Enregistrement impossible', 'Le stockage du navigateur est plein : la modification n’a pas été gardée. Retire la photo de l’accueil (Réglages) pour libérer de la place, puis recommence.');
    return false;
  }
  toutAfficher();
  return true;
}

/* ---------- 4. Confirmation et message « C'est fait » ---------- */

// Ouvre la fenêtre de confirmation et ATTEND la réponse.
// "async/await" : la fonction appelante se met en pause jusqu'au clic,
// puis reçoit true (Confirmer) ou false (Annuler, touche Échap).
function demanderConfirmation({ titre, message = '', bouton = 'Confirmer', danger = false, annuler = true }) {
  const dlg = $('#dialog-confirmation');
  $('#confirmation-titre').textContent = titre;
  $('#confirmation-message').textContent = message;
  const ok = $('#confirmation-ok');
  ok.textContent = bouton;
  ok.classList.toggle('bouton-rouge', danger);
  dlg.querySelector('[value="non"]').hidden = !annuler;
  dlg.returnValue = '';
  dlg.showModal();
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'oui'), { once: true });
  });
}

// Simple information (remplace alert()) : un seul bouton « OK ».
const informer = (titre, message) => demanderConfirmation({ titre, message, bouton: 'OK', annuler: false });

// Petit message en bas de l'écran qui disparaît tout seul.
let minuteurToast;
// v2.5 : « avant » (facultatif) = copie des données d'avant la modification. Si elle est donnée, le message propose « Annuler » :
// un toucher remet les données comme elles étaient. Le message dure alors 6 s minimum pour avoir le temps de réagir.
function notifier(texte, duree = 2500, avant = null) {
  const t = $('#toast');
  t.replaceChildren(el('span', {}, texte));
  if (avant) {
    t.append(el('button', { type: 'button', class: 'toast-annuler', onclick: () => { t.hidden = true; restaurerCopie(avant); } }, 'Annuler'));
    duree = Math.max(duree, 6000);
  }
  t.hidden = false;
  clearTimeout(minuteurToast);
  minuteurToast = setTimeout(() => { t.hidden = true; }, duree);
}

// Copie complète des données (JSON : simple et suffisant, il n'y a que du texte et des nombres).
const copieDonnees = () => JSON.parse(JSON.stringify(donnees));

function restaurerCopie(avant) {
  const apres = donnees;
  donnees = avant;
  if (!enregistrerEtAfficher()) { donnees = apres; return; }   // stockage refusé : on garde l'état actuel
  notifier('Modification annulée');
}

/* ---------- 5. Formulaires : ajout ET modification ---------- */

// Correspondance fenêtre -> liste de données concernée.
const LISTE_DU_DIALOG = { 'dialog-recharge': 'recharges', 'dialog-releve': 'releves', 'dialog-depense': 'depenses' };
// Champs ajoutés à un NOUVEL élément pour garder la forme décrite dans storage.js.
const CHAMPS_PAR_DEFAUT = { recharges: { note: '' }, releves: {}, depenses: { km: null } };

// element = null : nouvel ajout. element = un objet existant : modification (formulaire prérempli).
function ouvrir(id, element = null) {
  const dlg = document.getElementById(id);
  const form = dlg.querySelector('form');
  form.reset();
  form.dataset.idModif = element ? element.id : '';   // mémorise QUI on modifie
  const titre = form.querySelector('h2');
  if (titre.dataset.titreAjout) titre.textContent = element ? titre.dataset.titreModif : titre.dataset.titreAjout;
  form.elements.date.value = aujourdhui();
  if (element) {
    Object.entries(element).forEach(([cle, val]) => {
      const champ = form.elements[cle];
      if (!champ || val === null || val === undefined) return;
      // Catégorie importée absente de la liste : on l'ajoute, sinon la liste serait vide et l'effacerait.
      if (champ.tagName === 'SELECT' && ![...champ.options].some((o) => o.value === String(val))) champ.add(new Option(val));
      if (champ.type === 'checkbox') champ.checked = !!val;   // case à cocher : on coche, on ne change pas sa « valeur »
      else champ.value = val;  // les boutons radio "type" marchent aussi
    });
  }
  if (id === 'dialog-recharge') {
    // Nouvelle recharge : la case « kWh entamé » reprend le choix de la dernière recharge borne (souvent la même borne).
    if (!element) {
      form.elements.arrondi.checked = !!(donnees.recharges.filter((r) => typeDe(r) === 'borne').sort(parDateDecroissante)[0] || {}).arrondi;
      // v2.3 (audit UX) : le type proposé est celui de la dernière recharge saisie (on recharge souvent au même endroit).
      const derniere = [...donnees.recharges].sort(parDateDecroissante)[0];
      if (derniere) form.elements.type.value = typeDe(derniere);
    }
    remplirLieuxConnus();
    // v2.5 : « Plus de détails » s'ouvre seulement si la recharge modifiée utilise déjà un de ces champs.
    $('#plus-details').open = !!(element && (element.km || element.note || coutSaisi(element)));
    majFormRecharge();
  }
  if (id === 'dialog-depense') majAideCarteGrise();
  dlg.showModal();
}

// v2.2 — Le formulaire de recharge s'adapte au type choisi :
// travail = case « kWh entamé » ; route = coût OBLIGATOIRE (aucun tarif connu) ; maison = calcul avec pertes.
function majFormRecharge() {
  const f = $('#form-recharge').elements;
  const type = f.type.value || 'borne';
  $('#champ-arrondi-recharge').hidden = type !== 'borne';
  f.cout.required = type === 'route';
  f.cout.placeholder = type === 'route' ? 'montant payé (obligatoire)' : 'calculé automatiquement';
  // Route : le coût est obligatoire, donc son champ ne doit pas rester caché dans « Plus de détails ».
  if (type === 'route') $('#plus-details').open = true;
  // v2.5 : « Même que la dernière » = les kWh de la dernière recharge du MÊME type (on recharge souvent la même quantité).
  const derniere = [...donnees.recharges].filter((r) => typeDe(r) === type && nombre(r.kwh) > 0).sort(parDateDecroissante)[0];
  const bouton = $('#btn-meme-kwh');
  bouton.hidden = !derniere;
  if (derniere) { bouton.textContent = `Même que la dernière : ${fmtKwh.format(nombre(derniere.kwh))} kWh`; bouton.dataset.kwh = derniere.kwh; }
  document.querySelectorAll('#raccourcis-recharge [data-jour]').forEach((b) => b.classList.toggle('actif', f.date.value === jourDecale(Number(b.dataset.jour))));
  majApercuCout();
}

// Date du jour décalée de n jours (n = -1 : hier), au format AAAA-MM-JJ des champs date.
function jourDecale(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
}

function majApercuCout() {
  const f = $('#form-recharge').elements;
  const r = { type: f.type.value, date: f.date.value || aujourdhui(), kwh: f.kwh.value, cout: f.cout.value || null, arrondi: f.arrondi.checked };
  if (!f.kwh.value) { $('#apercu-cout').textContent = ''; return; }
  if (r.type === 'route') {
    $('#apercu-cout').textContent = r.cout !== null && nombre(r.kwh) > 0
      ? `Prix payé : ${fmtPrix.format(nombre(r.cout) / nombre(r.kwh))} €/kWh` : 'Saisis le montant payé (Plus de détails) : il n’y a pas de tarif pour la route.';
    return;
  }
  let texte = 'Coût estimé : ' + fmtEuro2.format(coutRecharge(r));
  const tarif = tarifObjetA(donnees.tarifs[r.type] || [], r.date);
  if (r.cout === null && r.type === 'borne' && r.arrondi) {
    texte += ` (${kwhFactures(r.kwh, true)} kWh entamés × ${fmtPrix.format(nombre(tarif.prix))} €)`;
  }
  // v2.5 : comparaison diesel en direct, avant même d'enregistrer.
  const est = estimationDiesel(r);
  if (est) texte += ` · au lieu d’environ ${fmtEuro2.format(est.diesel)} en diesel`;
  $('#apercu-cout').textContent = texte;
}

// Logique commune aux 3 formulaires : ajoute, ou remplace après confirmation.
async function enregistrerFormulaire(e, construire) {
  e.preventDefault();                  // on garde la fenêtre ouverte pendant la confirmation
  const form = e.target;
  const liste = LISTE_DU_DIALOG[form.closest('dialog').id];
  const idModif = form.dataset.idModif;
  const objet = construire(form.elements);
  const jalonsAvant = jalonsAtteints();   // AVANT d'ajouter la saisie : sinon on ne verrait jamais de nouveau jalon
  let avant = null;                       // v2.5 : copie pour le bouton « Annuler » du message (prise après confirmation, avant l'écriture)
  if (idModif) {
    const ok = await demanderConfirmation({ titre: 'Enregistrer les modifications ?', message: 'L’ancienne version sera remplacée.', bouton: 'Enregistrer' });
    if (!ok) return;
    avant = copieDonnees();
    // String() : le formulaire mémorise l'id en texte, alors qu'un fichier importé peut contenir un id numérique.
    let trouve = false;
    donnees[liste] = donnees[liste].map((x) => (String(x.id) === idModif ? (trouve = true, { ...x, ...objet, id: x.id }) : x));
    if (!trouve) { informer('Modification impossible', 'Cet élément n’existe plus.'); return; }
  } else {
    avant = copieDonnees();
    donnees[liste].push({ id: Storage.nouvelId(), ...CHAMPS_PAR_DEFAUT[liste], ...objet });
  }
  // Le mois de la saisie s'ouvre, pour qu'elle reste visible (même si sa date a changé de mois).
  if (/^\d{4}-\d{2}/.test(objet.date || '')) moisOuverts[liste + ':' + objet.date.slice(0, 7)] = true;
  if (!enregistrerEtAfficher()) return;      // v2.4 : échec (stockage plein) = la fenêtre reste ouverte avec ta saisie
  form.closest('dialog').close();
  const compare = !idModif && liste === 'recharges' ? comparaisonDiesel(objet) : '';
  const nouveauxJalons = [...jalonsAtteints()].filter((k) => !jalonsAvant.has(k)).map((k) => TEXTE_JALONS[k]);
  const suite = nouveauxJalons.length ? ' · Jalon atteint : ' + nouveauxJalons.join(', ') : '';
  notifier((idModif ? 'C’est fait : modification enregistrée' : compare ? 'C’est fait : ' + compare : 'C’est fait : ajout enregistré') + suite, compare || suite ? 5500 : 2500, avant);
}

// v2.3 (audit UX) — Le moment le plus gratifiant : juste après la saisie, on compare CE plein à un plein de diesel.
// Estimation : kWh rechargés ÷ conso électrique moyenne (kWh/100 km) = km parcourables, puis ces km × conso diesel × prix du gazole du mois.
// Pas assez de données (aucun km parcouru, recharge route sans coût…) : on renvoie '' et le message reste le message habituel.
function estimationDiesel(r) {
  const c = calculer();
  if (!(c.conso100 > 0) || !(nombre(r.kwh) > 0) || !/^\d{4}-\d{2}/.test(r.date || '')) return null;
  const km = nombre(r.kwh) / c.conso100 * 100;
  const diesel = km * nombre(donnees.reglages.consoDiesel) / 100 * prixGazole(r.date.slice(0, 7));
  if ((r.type === 'route' && !coutSaisi(r))) return null;   // route sans montant : pas de comparaison
  const cout = coutRecharge({ ...r, type: r.type || 'borne' });
  if (!(diesel > 0) || !(cout > 0) || cout >= diesel) return null;   // coût nul = tarif manquant ; pas de comparaison flatteuse… ni trompeuse
  return { cout, diesel };
}

function comparaisonDiesel(r) {
  const est = estimationDiesel(r);
  return est ? `recharge enregistrée · ${fmtEuro2.format(est.cout)} au lieu d’environ ${fmtEuro2.format(est.diesel)} en diesel (estimation)` : '';
}

// v2.5 — La catégorie « Carte grise » des dépenses peut doubler le champ « Carte grise » du véhicule (déjà ajouté au prix d'acquisition).
function majAideCarteGrise() {
  const f = $('#form-depense').elements;
  const cg = nombre(donnees.vehicule.carteGrise);
  const zone = $('#aide-carte-grise');
  zone.hidden = !(f.categorie.value === 'Carte grise' && cg > 0);
  zone.textContent = `Attention : la carte grise (${fmtEuro2.format(cg)}) est déjà comptée dans le prix d’acquisition (Réglages > Véhicule). Ne la saisis pas deux fois.`;
}

// v2.4 — Menu du bouton « + » : on ferme le menu PUIS on ouvre le formulaire choisi.
function brancherMenuAjout() {
  $('#btn-ajout').addEventListener('click', () => $('#dialog-ajout').showModal());
  document.querySelectorAll('[data-ajout]').forEach((b) => b.addEventListener('click', () => {
    $('#dialog-ajout').close();
    ouvrir(b.dataset.ajout);
  }));
}

// v2.4 — Toucher un champ chiffré en sélectionne le contenu : on tape directement par-dessus l'ancienne valeur.
// setTimeout : Safari iPhone ne garde la sélection que si elle est faite juste APRÈS le focus.
document.addEventListener('focusin', (e) => {
  const t = e.target;
  if (t.matches && t.matches('input[type=number], input[inputmode=decimal], input[inputmode=numeric]')) setTimeout(() => t.select(), 0);
});

// v2.4 — Liste de suggestions du champ « Lieu ou note » : les notes saisies au moins 2 fois (les 8 plus fréquentes).
function remplirLieuxConnus() {
  const n = {};
  donnees.recharges.forEach((r) => { if (r.note) n[r.note] = (n[r.note] || 0) + 1; });
  const frequents = Object.entries(n).filter(([, k]) => k >= 2).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([note]) => note);
  $('#lieux-connus').replaceChildren(...frequents.map((note) => el('option', { value: note })));
}

function brancherFormulaires() {
  document.querySelectorAll('[data-ouvrir]').forEach((b) => b.addEventListener('click', () => ouvrir(b.dataset.ouvrir)));
  document.querySelectorAll('[data-fermer]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  $('#form-recharge').addEventListener('input', majFormRecharge);
  // v2.5 : raccourcis de saisie (date, kWh de la dernière recharge). On remplit le champ puis on relance le calcul.
  document.querySelectorAll('#raccourcis-recharge [data-jour]').forEach((b) => b.addEventListener('click', () => {
    $('#form-recharge').elements.date.value = jourDecale(Number(b.dataset.jour));
    majFormRecharge();
  }));
  $('#btn-meme-kwh').addEventListener('click', (e) => {
    $('#form-recharge').elements.kwh.value = e.currentTarget.dataset.kwh;
    majFormRecharge();
  });
  $('#form-depense').elements.categorie.addEventListener('change', majAideCarteGrise);

  // arrondi : enregistré pour une recharge borne seulement (undefined = champ absent du fichier).
  $('#form-recharge').addEventListener('submit', (e) => enregistrerFormulaire(e, (f) => ({
    date: f.date.value, type: f.type.value, kwh: nombre(f.kwh.value),
    cout: f.cout.value === '' ? null : nombre(f.cout.value), km: f.km.value ? nombre(f.km.value) : null,
    note: f.note.value.trim(), arrondi: f.type.value === 'borne' ? f.arrondi.checked : undefined
  })));

  $('#form-releve').addEventListener('submit', (e) => enregistrerFormulaire(e, (f) => ({
    date: f.date.value, km: nombre(f.km.value),
    kmSemaine: f.kmSemaine.value ? nombre(f.kmSemaine.value) : null,
    batterie: f.batterie.value ? nombre(f.batterie.value) : null,
    autonomie: f.autonomie.value ? nombre(f.autonomie.value) : null
  })));

  $('#form-depense').addEventListener('submit', (e) => enregistrerFormulaire(e, (f) => ({
    date: f.date.value, categorie: f.categorie.value, description: f.description.value.trim(), montant: nombre(f.montant.value)
  })));

  // Tarifs, véhicule et calcul : voir la section 6 (Réglages).
  document.querySelectorAll('#ecran-recharges .filtre').forEach((b) => b.addEventListener('click', () => {
    filtreHistorique = b.dataset.filtre;
    afficherHistorique();
  }));
  // Retour n°21 : le bouton de l'en-tête ouvre le formulaire qui correspond au filtre actif.
  $('#btn-ajout-historique').addEventListener('click', () => ouvrir({ recharges: 'dialog-recharge', releves: 'dialog-releve', depenses: 'dialog-depense' }[filtreHistorique]));
}

/* ---------- 6. Réglages : véhicule, tarifs, calcul, export, import, photo ---------- */

function brancherReglages() {
  // Tarifs : onglets, ajout, formulaire.
  document.querySelectorAll('.filtre-tarif').forEach((b) => b.addEventListener('click', () => { ongletTarif = b.dataset.tarif; afficherTarifs(); }));
  $('#btn-nouveau-tarif').addEventListener('click', () => ouvrirTarif());
  $('#btn-rappel').addEventListener('click', () => ouvrirParametre('rappelJours'));
  $('#form-tarif').addEventListener('submit', enregistrerTarif);

  // Véhicule, calcul, revente estimée : une petite fenêtre par paramètre (retour n°18).
  $('#form-parametre').addEventListener('submit', enregistrerParametre);
  // Vente réelle : saisie, modification.
  $('#form-vente').addEventListener('submit', enregistrerVente);

  // Sauvegarde : boutons « Sauvegarder » de Réglages et du bandeau de l'Accueil (retour n°25).
  document.querySelectorAll('[data-action="sauvegarder"]').forEach((b) => b.addEventListener('click', sauvegarderFichier));

  // Restauration : lecture, vérification stricte, encadré « fichier contre appareil », puis remplacement.
  $('#input-import').addEventListener('change', async (e) => {
    const fichier = e.target.files[0];
    e.target.value = '';             // permet de choisir à nouveau le même fichier
    if (!fichier) return;
    let nouvelles;
    try {
      nouvelles = Storage.importerTexte(await fichier.text());
    } catch (err) {
      informer('Fichier refusé', err.message + '\nTes données actuelles n’ont pas été modifiées.');
      return;
    }
    const ok = await demanderConfirmation({
      titre: 'Remplacer les données ?',
      message: `Fichier « ${fichier.name.slice(0, 60)} » :\n${resumeDonnees(nouvelles)}\n\nSur cet appareil actuellement :\n${resumeDonnees(donnees)}\n\n` +
        'Les données de cet appareil seront remplacées par celles du fichier.' +
        (donnees.recharges.length || donnees.releves.length || donnees.depenses.length ? ' Une copie de secours des données actuelles est gardée dans le navigateur.' : ''),
      bouton: 'Remplacer', danger: true
    });
    if (!ok) return;
    try {
      Storage.remplacer(nouvelles);  // on enregistre D'ABORD : si ça échoue, rien n'a changé
    } catch (err) {
      informer('Restauration impossible', 'Le navigateur a refusé l’enregistrement (stockage plein ?). Tes données actuelles n’ont pas été modifiées.');
      return;
    }
    donnees = nouvelles;
    toutAfficher();
    location.hash = '#accueil';
    notifier('C’est fait : sauvegarde restaurée');
  });

  // Photo : réduite à 1600 px de large pour ne pas saturer le stockage du navigateur.
  $('#input-photo').addEventListener('change', async (e) => {
    const fichier = e.target.files[0];
    e.target.value = '';
    if (!fichier) return;
    if (Storage.chargerPhoto()) {
      const ok = await demanderConfirmation({ titre: 'Remplacer la photo ?', message: 'La photo actuelle sera remplacée sur cet appareil.', bouton: 'Remplacer' });
      if (!ok) return;
    }
    const img = new Image();
    img.onload = () => {
      const echelle = Math.min(1, 1600 / img.width);
      const canvas = el('canvas');
      canvas.width = Math.round(img.width * echelle);
      canvas.height = Math.round(img.height * echelle);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      try {
        Storage.sauvegarderPhoto(canvas.toDataURL('image/jpeg', 0.82));
        Storage.sauvegarderCadrage(null);   // nouvelle photo : cadrage remis par défaut
        afficherAccueil();
        notifier('C’est fait : photo enregistrée');
      } catch (err) {
        informer('Photo trop lourde', 'Elle n’a pas pu être enregistrée. Essaie une photo plus petite.');
      }
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(fichier);
  });

  $('#btn-supprimer-photo').addEventListener('click', async () => {
    if (!Storage.chargerPhoto()) { notifier('Aucune photo personnelle à retirer'); return; }
    const ok = await demanderConfirmation({ titre: 'Retirer la photo ?', message: 'L’accueil reprendra l’illustration par défaut.', bouton: 'Retirer', danger: true });
    if (!ok) return;
    Storage.supprimerPhoto();
    Storage.sauvegarderCadrage(null);
    afficherAccueil();
    notifier('C’est fait : photo retirée');
  });

  // Cadrage : "input" = pendant le glissement (aperçu en direct), "change" = au lâcher (message).
  ['#cadrage-x', '#cadrage-y'].forEach((sel) => {
    $(sel).addEventListener('input', () => {
      Storage.sauvegarderCadrage({ x: nombre($('#cadrage-x').value), y: nombre($('#cadrage-y').value) });
      afficherPhoto();
    });
    $(sel).addEventListener('change', () => notifier('C’est fait : cadrage enregistré'));
  });
}

/* ---------- v2.2 — Sauvegarde par la feuille de partage (retour n°25) ----------
   iPhone / iPad : navigator.share ouvre la feuille de partage d'iOS, qui propose « Enregistrer dans Fichiers » (iCloud Drive).
   Mac (souris) ou navigateur sans partage de fichiers : téléchargement classique dans le dossier Téléchargements.
   Règle Safari : AUCUN « await » avant navigator.share, sinon Safari ne voit plus le lien avec le tap et refuse. */
function sauvegarderFichier() {
  const nom = `suivi-r5-${aujourdhui()}.json`;   // daté : on garde les 3 ou 4 derniers dans iCloud Drive
  const texte = Storage.exporterTexte(donnees);
  const tactile = matchMedia('(pointer: coarse)').matches;
  let fichier = null;
  try { fichier = new File([texte], nom, { type: 'application/json' }); } catch (e) { /* très vieux navigateur */ }
  if (tactile && fichier && navigator.canShare && navigator.canShare({ files: [fichier] })) {
    // La feuille de partage ne dit pas OÙ le fichier est allé (Fichiers, Mail, AirDrop...) : le message le rappelle.
    navigator.share({ files: [fichier] })
      .then(() => sauvegardeFaite('C’est fait : sauvegarde partagée (vérifie qu’elle est dans Fichiers)'))
      .catch((err) => {
        // AbortError = feuille fermée sans rien choisir : pas une erreur, et pas une sauvegarde non plus.
        if (err && err.name === 'AbortError') { notifier('Sauvegarde annulée'); return; }
        // Autre erreur : on tente un téléchargement, mais sans le compter comme sauvegarde (non garanti dans l'app installée).
        telechargerFichier(texte, nom);
        informer('Partage impossible', 'Le fichier a été proposé en téléchargement. Vérifie qu’il est bien dans Fichiers : le rappel de sauvegarde reste affiché.');
      });
    return;
  }
  telechargerFichier(texte, nom);
  sauvegardeFaite('C’est fait : fichier téléchargé');
}

function telechargerFichier(texte, nom) {
  const url = URL.createObjectURL(new Blob([texte], { type: 'application/json' }));
  const a = el('a', { href: url, download: nom });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);   // laisse au navigateur le temps de lire le fichier
}

function sauvegardeFaite(message) {
  Storage.noterExport();
  toutAfficher();
  notifier(message);
}

// « 31 recharges, 9 relevés, 3 dépenses · dernière saisie le 9 déc. 2026 » : sert à comparer avant de restaurer.
function resumeDonnees(d) {
  const dates = [...d.recharges, ...d.releves, ...d.depenses].map((x) => x.date).filter(Boolean).sort();
  return [pluriel(d.recharges.length, 'recharge'), pluriel(d.releves.length, 'relevé'), pluriel(d.depenses.length, 'dépense')].join(', ') +
    (dates.length ? ` · dernière saisie le ${dateLisible(dates[dates.length - 1])}` : '');
}

/* ---------- v2.1 — Un paramètre à la fois (retour n°18) ----------
   PARAMETRES décrit chaque réglage modifiable : où il est rangé (vehicule ou reglages),
   son libellé, le type de champ, son unité et comment l'afficher.
   Ajouter un réglage plus tard = ajouter une ligne ici, puis sa clé dans afficherReglages(). */
const euroParam = (n) => (n === null || n === undefined || n === '' ? '—' : fmtEuro2.format(nombre(n)));
const PARAMETRES = {
  nom:          { objet: 'vehicule', libelle: 'Nom affiché', type: 'text', afficher: (x) => x || '—' },
  dateAchat:    { objet: 'vehicule', libelle: 'Date d’achat', type: 'date', afficher: (x) => dateLisible(x) || '—' },
  prixVehicule: { objet: 'vehicule', libelle: 'Prix du véhicule', unite: '€', obligatoire: true, afficher: euroParam },
  remise:       { objet: 'vehicule', libelle: 'Remise commerciale', unite: '€', aide: 'Déduite du prix d’acquisition.', afficher: euroParam },
  aides:        { objet: 'vehicule', libelle: 'Aides (bonus, prime)', unite: '€', aide: 'Déduites du prix d’acquisition.', afficher: euroParam },
  carteGrise:   { objet: 'vehicule', libelle: 'Carte grise', unite: '€', aide: 'Ajoutée au prix d’acquisition.', afficher: euroParam },
  reprise:      { objet: 'vehicule', libelle: 'Reprise (information)', unite: '€', aide: 'Affichée pour information, non déduite du coût.', afficher: euroParam },
  kmAchat:      { objet: 'vehicule', libelle: 'Km à l’achat', unite: 'km', obligatoire: true, afficher: (x) => (nombre(x) ? fmtNombre.format(nombre(x)) + ' km' : '—') },
  batterie:     { objet: 'vehicule', libelle: 'Batterie', unite: 'kWh', facultatif: true, aide: 'Facultatif : laisse vide si tu ne la connais pas.',
                  afficher: (x) => (nombre(x) ? fmtNombre.format(nombre(x)) + ' kWh' : '—') },
  reventeEstimee: { objet: 'vehicule', libelle: 'Prix de revente estimé', unite: '€', facultatif: true,
                  aide: 'Simulation seulement : n’entre pas dans le coût total. Laisse vide pour l’effacer.', afficher: euroParam },
  consoDiesel:  { objet: 'reglages', libelle: 'Diesel de référence', unite: 'L/100 km', obligatoire: true,
                  aide: 'Consommation de la voiture diesel qui sert de comparaison.', afficher: (x) => fmtNombre.format(nombre(x)) + ' L/100 km' },
  pertesMaison: { objet: 'reglages', libelle: 'Pertes recharge maison', unite: '%', obligatoire: true, max: 100,
                  aide: 'Pourcentage ajouté aux kWh rechargés à la maison.', afficher: (x) => fmtNombre.format(nombre(x)) + ' %' },
  // v2.2 (retour n°22) : délai du bandeau « pense à sauvegarder » sur l'Accueil.
  rappelJours:  { objet: 'reglages', libelle: 'Rappel de sauvegarde', unite: 'jours', obligatoire: true, min: 1, max: 365, entier: true,
                  aide: 'Un bandeau apparaît sur l’Accueil quand la dernière sauvegarde est plus ancienne que ce délai.',
                  afficher: (x) => 'après ' + pluriel(nombre(x) || 7, 'jour') }
};

const valeurParametre = (cle) => donnees[PARAMETRES[cle].objet][cle];

function ouvrirParametre(cle) {
  const p = PARAMETRES[cle];
  const form = $('#form-parametre');
  const champ = $('#parametre-champ');
  form.reset();
  form.dataset.cle = cle;
  $('#parametre-titre').textContent = 'Modifier : ' + p.libelle.toLowerCase();
  $('#parametre-libelle').textContent = p.libelle + (p.unite ? ` (${p.unite})` : '');
  $('#parametre-aide').textContent = p.aide || '';
  const type = p.type || 'number';
  champ.type = type;
  // Champ chiffré : step="any" accepte les décimales, inputmode ouvre le pavé numérique de l'iPhone.
  // min / max / entier (facultatifs dans PARAMETRES) : le navigateur refuse lui-même une valeur hors bornes.
  if (type === 'number') {
    champ.step = p.entier ? '1' : 'any'; champ.min = String(p.min ?? 0); champ.inputMode = p.entier ? 'numeric' : 'decimal';
    if (p.max !== undefined) champ.max = String(p.max); else champ.removeAttribute('max');
  } else { ['step', 'min', 'max'].forEach((a) => champ.removeAttribute(a)); champ.inputMode = type === 'text' ? 'text' : ''; }
  champ.maxLength = type === 'text' ? 40 : 524288;
  champ.required = !!p.obligatoire;
  const val = valeurParametre(cle);
  // Un montant à 0 s'affiche vide (plus clair que « 0 ») ; les champs facultatifs vides restent vides.
  champ.value = val === null || val === undefined || (type === 'number' && !p.obligatoire && nombre(val) === 0) ? '' : val;
  $('#dialog-parametre').showModal();
  champ.focus();
}

async function enregistrerParametre(e) {
  e.preventDefault();
  const form = e.target;
  const cle = form.dataset.cle;
  const p = PARAMETRES[cle];
  const brut = $('#parametre-champ').value;
  const type = p.type || 'number';
  let valeur;
  if (type === 'text' || type === 'date') valeur = brut.trim();
  else if (brut === '' && p.facultatif) valeur = null;   // « vide » = non renseigné (batterie, revente estimée)
  else valeur = nombre(brut);
  const avant = valeurParametre(cle);
  if (String(avant ?? '') === String(valeur ?? '')) { form.closest('dialog').close(); return; }  // rien n'a changé
  const ok = await demanderConfirmation({
    titre: 'Enregistrer ce changement ?',
    message: `${p.libelle} : ${p.afficher(avant)} → ${p.afficher(valeur)}`, bouton: 'Enregistrer'
  });
  if (!ok) return;
  const avantModif = copieDonnees();
  donnees[p.objet][cle] = valeur;
  if (!enregistrerEtAfficher()) return;
  form.closest('dialog').close();
  notifier('C’est fait : ' + p.libelle.toLowerCase() + ' enregistré', 2500, avantModif);
}

/* ---------- 7. Navigation et démarrage ---------- */

function naviguer() {
  let ecran = (location.hash || '#accueil').slice(1);
  if (ecran === 'entretien') { filtreHistorique = 'depenses'; history.replaceState(null, '', '#recharges'); afficherHistorique(); ecran = 'recharges'; }   // v2.6 : l'ancien onglet Entretien est devenu le filtre « Dépenses » de l'Historique
  const existe = document.getElementById('ecran-' + ecran) ? ecran : 'accueil';
  document.querySelectorAll('.ecran').forEach((s) => { s.hidden = s.id !== 'ecran-' + existe; });
  document.querySelectorAll('.nav a').forEach((a) => {
    // Le Détail dépend de l'Accueil, le Bilan de revente des Réglages : leur onglet reste allumé.
    // v2.5 : les écrans « reglages-xxx » dépendent aussi de Réglages.
    const parent = { detail: 'accueil', revente: 'reglages' }[existe] || (existe.startsWith('reglages-') ? 'reglages' : existe);
    const actif = a.dataset.ecran === parent;
    a.classList.toggle('actif', actif);
    if (actif) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', naviguer);
$('#version-appli').textContent = VERSION_APPLI;
brancherFormulaires();
brancherMenuAjout();
brancherReglages();
toutAfficher();
naviguer();
// v2.2 — Demande au navigateur de protéger les données (Safari décide seul, sans garantie).
Storage.demanderPersistance().then((etat) => {
  $('#val-stockage').textContent = { oui: 'Protégé · données sur cet appareil', non: 'Non protégé · sauvegarde régulièrement', inconnu: 'Données sur cet appareil' }[etat] || 'Données sur cet appareil';
  $('#info-persistance').textContent = {
    oui: 'Stockage protégé : le navigateur ne doit pas effacer ces données pour faire de la place. Supprimer l’icône de l’appli les efface quand même : garde tes sauvegardes.',
    non: 'Stockage non protégé : Safari peut effacer les données d’un site peu utilisé. Ouvre l’appli par son icône et sauvegarde régulièrement.',
    inconnu: ''
  }[etat];
});
// Données du navigateur illisibles : on prévient (une copie a été gardée, rien n'est perdu).
if (Storage.erreurLecture()) informer('Données illisibles', 'Une copie a été conservée dans ce navigateur. Importe ta sauvegarde JSON, ou mets l’appli à jour. (' + Storage.erreurLecture() + ')');
