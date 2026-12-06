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
   Les données passent toujours par Storage (storage.js).
   ===================================================================== */

const VERSION_APPLI = '2.1';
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
// Renvoie l'objet complet { depuis, prix, arrondi } (arrondi est facultatif).
function tarifObjetA(liste, date) {
  const tries = liste.filter((t) => t.depuis).sort((a, b) => a.depuis.localeCompare(b.depuis)); // ignore une entrée sans date
  // Avant le tout premier tarif : on reprend son prix (comme en V1) mais SANS l'arrondi,
  // pour ne pas appliquer après coup une règle de facturation qui n'existait pas encore.
  let tarif = tries.length ? { prix: tries[0].prix } : { prix: 0 };
  tries.forEach((t) => { if (t.depuis <= date) tarif = t; });
  return tarif;
}
const tarifA = (liste, date) => nombre(tarifObjetA(liste, date).prix);

// kWh réellement facturés : certaines bornes (Izivia) facturent chaque kWh ENTAMÉ.
// Le "- 1e-6" évite qu'un 12,0000001 dû aux arrondis informatiques devienne 13.
function kwhFactures(kwh, tarif) {
  return tarif.arrondi ? Math.ceil(nombre(kwh) - 1e-6) : nombre(kwh);
}

// Coût d'une recharge : le montant saisi s'il existe, sinon kWh facturés × tarif.
function coutRecharge(r, d = donnees) {
  if (r.cout !== null && r.cout !== undefined && r.cout !== '') return nombre(r.cout);
  const tarif = tarifObjetA(d.tarifs[r.type] || [], r.date);
  const pertes = r.type === 'maison' ? 1 + nombre(d.reglages.pertesMaison) / 100 : 1;
  return kwhFactures(r.kwh, tarif) * nombre(tarif.prix) * pertes;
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

// Toutes les grandeurs du tableau de bord, calculées en un seul endroit.
function calculer(d = donnees) {
  const v = d.vehicule;
  const energieDe = (type) => d.recharges.filter((r) => r.type === type).reduce((s, r) => s + coutRecharge(r, d), 0);
  const energieBorne = energieDe('borne'), energieMaison = energieDe('maison');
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
    energie, energieBorne, energieMaison, kwh, entretien, financement, kmActuel, kmParcourus, diesel, acquisition, revente,
    coutHorsRevente,
    economie: diesel - energie,
    coutTotal: coutHorsRevente - revente,
    cout100: kmParcourus > 0 ? energie / kmParcourus * 100 : 0,
    conso100: kmParcourus > 0 ? kwh / kmParcourus * 100 : 0
  };
}

// v2.1 — Chiffres mois par mois pour l'écran Statistiques.
// Pour chaque mois : km estimés (même répartition que le calcul diesel), coût diesel estimé,
// coût et kWh des recharges borne / maison. Renvoie un tableau trié du plus ancien au plus récent.
function statsParMois(d = donnees) {
  const parMois = kmParMois(d);
  const conso = nombre(d.reglages.consoDiesel);
  const mois = {};
  const ligneDe = (m) => (mois[m] = mois[m] || { mois: m, km: 0, diesel: 0, borne: 0, maison: 0, kwhBorne: 0, kwhMaison: 0 });
  Object.entries(parMois).forEach(([m, km]) => {
    const l = ligneDe(m);
    l.km = km;
    l.diesel = km * conso / 100 * prixGazole(m, d);
  });
  d.recharges.forEach((r) => {
    const m = String(r.date || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(m)) return;            // date absente : ignorée dans les graphiques (comptée dans les totaux)
    const l = ligneDe(m);
    const type = r.type === 'maison' ? 'maison' : 'borne';
    l[type] += coutRecharge(r, d);
    l[type === 'maison' ? 'kwhMaison' : 'kwhBorne'] += nombre(r.kwh);
  });
  return Object.values(mois)
    .map((l) => ({ ...l, electrique: l.borne + l.maison, gain: l.diesel - l.borne - l.maison }))
    .sort((a, b) => a.mois.localeCompare(b.mois));
}

/* ---------- 3. Affichage ---------- */

function afficherAccueil() {
  const c = calculer();
  const v = donnees.vehicule;
  $('#hero-titre').textContent = v.nom || 'Ma R5';
  $('#hero-sous-titre').textContent = 'Renault 5 E-Tech' + (c.kmActuel ? ' · ' + fmtNombre.format(c.kmActuel) + ' km' : '');

  const aDesDonnees = donnees.recharges.length || v.prixVehicule;
  $('#kpi-economie').textContent = aDesDonnees ? euroOuTiret(c.economie, fmtEuro) : '—';
  $('#kpi-economie-detail').textContent = v.dateAchat
    ? `Depuis le ${dateLisible(v.dateAchat)} · diesel ${fmtNombre.format(donnees.reglages.consoDiesel)} L/100 km`
    : 'Importe tes données dans Réglages pour commencer.';
  // Retour n°16 : le montant seul ; le détail par poste s'ouvre en touchant la carte (écran Détail).
  $('#kpi-cout-total').textContent = aDesDonnees ? euroOuTiret(c.coutTotal, fmtEuro) : '—';
  $('#kpi-cout-100').textContent = c.kmParcourus ? euroOuTiret(c.cout100) : '—';
  $('#kpi-km').textContent = c.kmParcourus ? `sur ${fmtNombre.format(c.kmParcourus)} km parcourus` : '';

  // Bandeau : dernière recharge + rappel de sauvegarde
  const derniere = [...donnees.recharges].sort((a, b) => b.date.localeCompare(a.date))[0];
  const morceaux = [];
  if (derniere) morceaux.push(`Dernière recharge : ${derniere.type}, ${dateLisible(derniere.date)} · ${euroOuTiret(coutRecharge(derniere))}`);
  const joursExport = donnees.dernierExport ? (Date.now() - new Date(donnees.dernierExport)) / 864e5 : Infinity;
  if (aDesDonnees && joursExport > 30) morceaux.push('Pense à exporter ta sauvegarde (Réglages).');
  $('#bandeau-info').textContent = morceaux.join(' · ');

  afficherPhoto();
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
function ligne(icone, titre, sous, montant, onModifier, onSupprimer) {
  return el('li', { class: 'ligne' }, [
    // <span> et non <div> : un bouton ne doit contenir que des éléments « en ligne » (règle HTML)
    el('button', { class: 'ligne-zone', 'aria-label': 'Modifier : ' + titre + ', ' + sous, onclick: onModifier }, [
      el('span', { class: 'ligne-icone', 'aria-hidden': 'true' }, icone),
      el('span', { class: 'ligne-corps' }, [el('span', { class: 'ligne-titre' }, titre), el('span', { class: 'ligne-sous' }, sous)]),
      el('span', { class: 'ligne-montant' }, montant)
    ]),
    el('button', { class: 'bouton bouton-danger', 'aria-label': 'Supprimer : ' + titre, onclick: onSupprimer }, '✕')
  ]);
}

async function supprimer(liste, id, description) {
  const ok = await demanderConfirmation({
    titre: 'Supprimer cet élément ?', message: description + '\nCette action est définitive.', bouton: 'Supprimer', danger: true
  });
  if (!ok) return;
  donnees[liste] = donnees[liste].filter((x) => x.id !== id);
  enregistrerEtAfficher();
  notifier('C’est fait : élément supprimé');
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

function ligneRecharge(x) {
  const titre = x.type === 'borne' ? 'Borne' : 'Maison';
  const sous = [dateLisible(x.date), fmtKwh.format(nombre(x.kwh)) + ' kWh', x.km ? fmtNombre.format(x.km) + ' km' : '', x.note || '']
    .filter(Boolean).join(' · ');
  return ligne('⚡︎', titre, sous, euroOuTiret(coutRecharge(x)),
    () => ouvrir('dialog-recharge', x), () => supprimer('recharges', x.id, `Recharge ${titre.toLowerCase()} du ${dateLisible(x.date)}.`));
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
    () => supprimer('depenses', x.id, `Dépense « ${x.categorie} » du ${dateLisible(x.date)}.`));
}

function afficherHistorique() {
  const ul = $('#liste-historique');
  ul.replaceChildren();
  document.querySelectorAll('#ecran-recharges .filtre').forEach((b) => b.classList.toggle('actif', b.dataset.filtre === filtreHistorique));
  const elements = [...donnees[filtreHistorique]].sort(parDateDecroissante);
  if (!elements.length) { ul.append(el('li', { class: 'vide' }, 'Rien pour le moment.')); return; }
  if (filtreHistorique === 'recharges') afficherParMois(ul, 'recharges', elements, resumeRecharges, ligneRecharge);
  else afficherParMois(ul, 'releves', elements, resumeReleves(kmParMois()), ligneReleve);
}

function afficherDepenses() {
  const ul = $('#liste-depenses');
  ul.replaceChildren();
  const elements = [...donnees.depenses].sort(parDateDecroissante);
  if (!elements.length) { ul.append(el('li', { class: 'vide' }, 'Aucune dépense pour le moment.')); return; }
  afficherParMois(ul, 'depenses', elements, resumeDepenses, ligneDepense);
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
  poste('Énergie', euroOuTiret(c.energie), `borne ${euroOuTiret(c.energieBorne)} · maison ${euroOuTiret(c.energieMaison)}`);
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
const NB_SEMAINES_GRAPHE = 12;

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
  const mois = statsParMois();
  const recents = mois.slice(-NB_MOIS_GRAPHE);

  // 1. Économie et gain mois par mois (retour n°13)
  $('#stats-economie').textContent = aDesDonnees ? euroOuTiret(c.economie, fmtEuro) : '—';
  $('#stats-economie-detail').textContent = aDesDonnees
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

  // 2. Indicateurs
  $('#stats-cout100').textContent = c.kmParcourus ? euroOuTiret(c.cout100) : '—';
  $('#stats-conso').textContent = c.kmParcourus && c.kwh ? fmtNombre.format(c.conso100) : '—';
  const semaines = donnees.releves.filter((r) => nombre(r.kmSemaine) > 0 && r.date).sort((a, b) => a.date.localeCompare(b.date));
  const moyenne = semaines.length ? semaines.reduce((s, r) => s + nombre(r.kmSemaine), 0) / semaines.length : 0;
  $('#stats-km-semaine').textContent = moyenne ? fmtNombre.format(Math.round(moyenne)) : '—';
  $('#stats-km-semaine-detail').textContent = semaines.length ? `moyenne de ${pluriel(semaines.length, 'relevé')}` : 'aucun relevé avec les km de la semaine';
  const kwhDe = (type) => donnees.recharges.filter((r) => (r.type === 'maison') === (type === 'maison')).reduce((s, r) => s + nombre(r.kwh), 0);
  const kwhBorne = kwhDe('borne'), kwhMaison = kwhDe('maison');
  const prixMoyen = (cout, kwh) => (kwh > 0 ? fmtPrix.format(cout / kwh) + ' €' : '—');
  $('#stats-prix-kwh').textContent = c.kwh ? prixMoyen(c.energie, c.kwh) : '—';
  $('#stats-prix-kwh-detail').textContent = c.kwh ? `borne ${prixMoyen(c.energieBorne, kwhBorne)} · maison ${prixMoyen(c.energieMaison, kwhMaison)}` : '';

  // 3. Énergie par mois (borne + maison empilées)
  barresVerticales($('#stats-energie'), recents.filter((m) => m.electrique > 0).map((m) => ({
    etiquette: moisCourt(m.mois), texte: euroOuTiret(m.electrique, fmtEuro),
    aide: `${moisLisible(m.mois)} : borne ${euroOuTiret(m.borne)}, maison ${euroOuTiret(m.maison)}`,
    segments: [{ valeur: m.borne, classe: 'trait-borne' }, { valeur: m.maison, classe: 'trait-maison' }]
  })), 'Aucune recharge pour le moment.');

  // 4. Km par semaine (relevés du lundi)
  barresVerticales($('#stats-km'), semaines.slice(-NB_SEMAINES_GRAPHE).map((r) => {
    const d = new Date(r.date + 'T12:00:00');
    return {
      etiquette: Number.isNaN(d.getTime()) ? '?' : `${d.getDate()}/${d.getMonth() + 1}`,
      texte: fmtNombre.format(Math.round(nombre(r.kmSemaine))),
      aide: `Semaine du relevé du ${dateLisible(r.date)} : ${fmtNombre.format(nombre(r.kmSemaine))} km`,
      segments: [{ valeur: nombre(r.kmSemaine), classe: 'trait-borne' }]
    };
  }), 'Aucun relevé avec les km de la semaine.');

  // 5. Répartition borne / maison en kWh
  const totalKwh = kwhBorne + kwhMaison;
  const pct = (x) => Math.round(x / totalKwh * 100);
  $('#stats-repartition').replaceChildren(...(totalKwh > 0 ? [
    el('i', { class: 'trait-borne', style: `flex:${kwhBorne} 1 0` }),
    el('i', { class: 'trait-maison', style: `flex:${kwhMaison} 1 0` })
  ] : []));
  $('#stats-repartition').hidden = !(totalKwh > 0);
  $('#stats-repartition-legende').replaceChildren(...(totalKwh > 0 ? [
    el('span', {}, [el('i', { class: 'pastille pastille-borne' }), `Borne ${fmtNombre.format(kwhBorne)} kWh · ${pct(kwhBorne)} %`]),
    el('span', {}, [el('i', { class: 'pastille pastille-maison' }), `Maison ${fmtNombre.format(kwhMaison)} kWh · ${100 - pct(kwhBorne)} %`])
  ] : [el('span', {}, 'Aucune recharge pour le moment.')]));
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
  e.target.closest('dialog').close();
  enregistrerEtAfficher();
  notifier('C’est fait : vente enregistrée');
}

async function annulerVente() {
  const ok = await demanderConfirmation({
    titre: 'Annuler la vente ?', message: 'La vente saisie sera effacée : le coût total redeviendra celui d’avant la vente.',
    bouton: 'Annuler la vente', danger: true
  });
  if (!ok) return;
  donnees.vehicule.revente = null;
  enregistrerEtAfficher();
  notifier('C’est fait : vente annulée');
}

/* ---------- Réglages : véhicule, tarifs, calcul ---------- */

const NOM_TARIF = { maison: 'maison', borne: 'borne (travail)', gazole: 'gazole' };
let ongletTarif = 'maison';

function texteTarif(t, type = 'borne') {
  if (!t || !(t.depuis || t.mois)) return 'Aucun tarif enregistré.';
  if (type === 'gazole') return `${fmtPrix.format(nombre(t.prix))} €/L en ${moisLisible(t.mois)}`;
  return `${fmtPrix.format(nombre(t.prix))} €/kWh TTC depuis le ${dateLisible(t.depuis)}` +
    (t.arrondi ? ' · chaque kWh entamé est facturé' : '');
}

// Un tarif est identifié par sa date de début (maison, borne) ou son mois (gazole).
const cleTarif = (t) => t.depuis || t.mois || '';

function afficherTarifs() {
  document.querySelectorAll('.filtre-tarif').forEach((b) => b.classList.toggle('actif', b.dataset.tarif === ongletTarif));
  const liste = [...donnees.tarifs[ongletTarif]].sort((a, b) => cleTarif(b).localeCompare(cleTarif(a)));
  $('#info-tarif').textContent = ongletTarif === 'gazole'
    ? 'Prix moyen du litre de gazole, mois par mois : sert à calculer ce qu’aurait coûté le diesel.'
    : ongletTarif === 'borne' ? 'Prix du kWh sur la borne du travail.' : 'Prix du kWh de ton contrat d’électricité à la maison.';
  $('#liste-tarifs').replaceChildren(...(liste.length ? liste.map((t) => {
    const unite = ongletTarif === 'gazole' ? '€/L' : '€/kWh';
    const titre = ongletTarif === 'gazole' ? moisLisible(t.mois) : dateLisible(t.depuis);
    const sous = ongletTarif === 'gazole' ? 'prix moyen du mois' : 'à partir de cette date' + (t.arrondi ? ' · kWh entamé' : '');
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
  $('#champ-depuis').hidden = gazole;
  $('#champ-mois').hidden = !gazole;
  $('#champ-arrondi').hidden = ongletTarif !== 'borne';
  // Les champs cachés ne doivent pas bloquer l'envoi du formulaire.
  form.elements.depuis.required = !gazole;
  form.elements.mois.required = gazole;
  if (t) {
    form.elements.depuis.value = t.depuis || '';
    form.elements.mois.value = t.mois || '';
    form.elements.prix.value = t.prix;
    form.elements.arrondi.checked = !!t.arrondi;
  } else {
    form.elements.depuis.value = aujourdhui();
    form.elements.mois.value = aujourdhui().slice(0, 7);
    // Un nouveau tarif borne reprend l'option de l'actuel (ex. kWh entamé) : c'est presque toujours la même règle.
    if (ongletTarif === 'borne') form.elements.arrondi.checked = !!tarifObjetA(donnees.tarifs.borne, aujourdhui()).arrondi;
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
  if (type === 'borne' && f.arrondi.checked) tarif.arrondi = true;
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
  form.closest('dialog').close();
  enregistrerEtAfficher();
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
  donnees.tarifs[ongletTarif] = donnees.tarifs[ongletTarif].filter((x) => x.id !== t.id);
  enregistrerEtAfficher();
  notifier('C’est fait : tarif supprimé');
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
  $('#info-export').textContent = donnees.dernierExport
    ? 'Dernier export : ' + dateLisible(donnees.dernierExport.slice(0, 10))
    : 'Aucun export pour le moment.';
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
  afficherTarifs();
}

function toutAfficher() {
  afficherAccueil();
  afficherHistorique();
  afficherDepenses();
  afficherDetail();
  afficherStats();
  afficherRevente();
  afficherReglages();
}

function enregistrerEtAfficher() {
  Storage.sauvegarder(donnees);
  toutAfficher();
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
function notifier(texte) {
  const t = $('#toast');
  t.textContent = texte;
  t.hidden = false;
  clearTimeout(minuteurToast);
  minuteurToast = setTimeout(() => { t.hidden = true; }, 2500);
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
      champ.value = val;  // les boutons radio "type" marchent aussi
    });
  }
  if (id === 'dialog-recharge') majApercuCout();
  dlg.showModal();
}

function majApercuCout() {
  const f = $('#form-recharge');
  const r = { type: f.elements.type.value, date: f.elements.date.value || aujourdhui(), kwh: f.elements.kwh.value, cout: f.elements.cout.value || null };
  if (!f.elements.kwh.value) { $('#apercu-cout').textContent = ''; return; }
  let texte = 'Coût retenu : ' + fmtEuro2.format(coutRecharge(r));
  const tarif = tarifObjetA(donnees.tarifs[r.type] || [], r.date);
  if (r.cout === null && tarif.arrondi) {
    texte += ` (${kwhFactures(r.kwh, tarif)} kWh entamés × ${fmtPrix.format(nombre(tarif.prix))} €)`;
  }
  $('#apercu-cout').textContent = texte;
}

// Logique commune aux 3 formulaires : ajoute, ou remplace après confirmation.
async function enregistrerFormulaire(e, construire) {
  e.preventDefault();                  // on garde la fenêtre ouverte pendant la confirmation
  const form = e.target;
  const liste = LISTE_DU_DIALOG[form.closest('dialog').id];
  const idModif = form.dataset.idModif;
  const objet = construire(form.elements);
  if (idModif) {
    const ok = await demanderConfirmation({ titre: 'Enregistrer les modifications ?', message: 'L’ancienne version sera remplacée.', bouton: 'Enregistrer' });
    if (!ok) return;
    // String() : le formulaire mémorise l'id en texte, alors qu'un fichier importé peut contenir un id numérique.
    let trouve = false;
    donnees[liste] = donnees[liste].map((x) => (String(x.id) === idModif ? (trouve = true, { ...x, ...objet, id: x.id }) : x));
    if (!trouve) { informer('Modification impossible', 'Cet élément n’existe plus.'); return; }
  } else {
    donnees[liste].push({ id: Storage.nouvelId(), ...CHAMPS_PAR_DEFAUT[liste], ...objet });
  }
  // Le mois de la saisie s'ouvre, pour qu'elle reste visible (même si sa date a changé de mois).
  if (/^\d{4}-\d{2}/.test(objet.date || '')) moisOuverts[liste + ':' + objet.date.slice(0, 7)] = true;
  form.closest('dialog').close();
  enregistrerEtAfficher();
  notifier(idModif ? 'C’est fait : modification enregistrée' : 'C’est fait : ajout enregistré');
}

function brancherFormulaires() {
  document.querySelectorAll('[data-ouvrir]').forEach((b) => b.addEventListener('click', () => ouvrir(b.dataset.ouvrir)));
  document.querySelectorAll('[data-fermer]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  $('#form-recharge').addEventListener('input', majApercuCout);

  $('#form-recharge').addEventListener('submit', (e) => enregistrerFormulaire(e, (f) => ({
    date: f.date.value, type: f.type.value, kwh: nombre(f.kwh.value),
    cout: f.cout.value === '' ? null : nombre(f.cout.value), km: f.km.value ? nombre(f.km.value) : null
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
}

/* ---------- 6. Réglages : véhicule, tarifs, calcul, export, import, photo ---------- */

function brancherReglages() {
  // Tarifs : onglets, ajout, formulaire.
  document.querySelectorAll('.filtre-tarif').forEach((b) => b.addEventListener('click', () => { ongletTarif = b.dataset.tarif; afficherTarifs(); }));
  $('#btn-nouveau-tarif').addEventListener('click', () => ouvrirTarif());
  $('#form-tarif').addEventListener('submit', enregistrerTarif);

  // Véhicule, calcul, revente estimée : une petite fenêtre par paramètre (retour n°18).
  $('#form-parametre').addEventListener('submit', enregistrerParametre);
  // Vente réelle : saisie, modification.
  $('#form-vente').addEventListener('submit', enregistrerVente);

  $('#btn-exporter').addEventListener('click', () => {
    donnees.dernierExport = new Date().toISOString();
    Storage.sauvegarder(donnees);
    const blob = new Blob([Storage.exporterTexte(donnees)], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `suivi-r5-${aujourdhui()}.json` });
    document.body.append(a); a.click(); a.remove();
    toutAfficher();
    notifier('C’est fait : sauvegarde exportée');
  });

  $('#input-import').addEventListener('change', async (e) => {
    const fichier = e.target.files[0];
    if (!fichier) return;
    try {
      const nouvelles = Storage.importerTexte(await fichier.text());
      const ok = await demanderConfirmation({
        titre: 'Remplacer les données ?',
        message: `Importer ${nouvelles.recharges.length} recharges et ${nouvelles.releves.length} relevés. Les données actuelles de cet appareil seront remplacées.`,
        bouton: 'Importer', danger: true
      });
      if (!ok) return;
      donnees = nouvelles;
      enregistrerEtAfficher();
      location.hash = '#accueil';
      notifier('C’est fait : données importées');
    } catch (err) {
      informer('Import impossible', err.message);
    } finally {
      e.target.value = '';
    }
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
  pertesMaison: { objet: 'reglages', libelle: 'Pertes recharge maison', unite: '%', obligatoire: true,
                  aide: 'Pourcentage ajouté aux kWh rechargés à la maison.', afficher: (x) => fmtNombre.format(nombre(x)) + ' %' }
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
  if (type === 'number') { champ.step = 'any'; champ.min = '0'; champ.inputMode = 'decimal'; }
  else { champ.removeAttribute('step'); champ.removeAttribute('min'); champ.inputMode = type === 'text' ? 'text' : ''; }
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
  donnees[p.objet][cle] = valeur;
  form.closest('dialog').close();
  enregistrerEtAfficher();
  notifier('C’est fait : ' + p.libelle.toLowerCase() + ' enregistré');
}

/* ---------- 7. Navigation et démarrage ---------- */

function naviguer() {
  const ecran = (location.hash || '#accueil').slice(1);
  const existe = document.getElementById('ecran-' + ecran) ? ecran : 'accueil';
  document.querySelectorAll('.ecran').forEach((s) => { s.hidden = s.id !== 'ecran-' + existe; });
  document.querySelectorAll('.nav a').forEach((a) => {
    // Le Détail dépend de l'Accueil, le Bilan de revente des Réglages : leur onglet reste allumé.
    const parent = { detail: 'accueil', revente: 'reglages' }[existe] || existe;
    const actif = a.dataset.ecran === parent;
    a.classList.toggle('actif', actif);
    if (actif) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', naviguer);
$('#version-appli').textContent = VERSION_APPLI;
brancherFormulaires();
brancherReglages();
toutAfficher();
naviguer();
// Données du navigateur illisibles : on prévient (une copie a été gardée, rien n'est perdu).
if (Storage.erreurLecture()) informer('Données illisibles', 'Une copie a été conservée dans ce navigateur. Importe ta sauvegarde JSON, ou mets l’appli à jour. (' + Storage.erreurLecture() + ')');
