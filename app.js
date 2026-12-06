/* =====================================================================
   app.js — la LOGIQUE de l'appli.
   1. Outils (formatage des nombres et des dates)
   2. Calculs (coûts, km, économie) : fonctions "pures", faciles à tester
   3. Affichage des écrans
   4. Fenêtres de confirmation et message « C'est fait »
   5. Formulaires (ajout ET modification de recharge, relevé, dépense, tarif)
   6. Réglages (import, export, photo et cadrage)
   7. Navigation et démarrage
   Les données passent toujours par Storage (storage.js).
   ===================================================================== */

const VERSION_APPLI = '1.2';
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
  const tries = [...liste].sort((a, b) => a.depuis.localeCompare(b.depuis));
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
  const tries = [...d.tarifs.gazole].sort((a, b) => a.mois.localeCompare(b.mois));
  let prix = tries.length ? tries[0].prix : 0;
  tries.forEach((t) => { if (t.mois <= mois) prix = t.prix; });
  return prix;
}

// Toutes les grandeurs du tableau de bord, calculées en un seul endroit.
function calculer(d = donnees) {
  const v = d.vehicule;
  const energie = d.recharges.reduce((s, r) => s + coutRecharge(r, d), 0);
  const kwh = d.recharges.reduce((s, r) => s + nombre(r.kwh), 0);
  const entretien = d.depenses.filter((x) => !estFinancement(x)).reduce((s, x) => s + nombre(x.montant), 0);
  const financement = d.depenses.filter(estFinancement).reduce((s, x) => s + nombre(x.montant), 0);
  const pts = pointsKm(d);
  const kmActuel = pts.length ? Math.max(...pts.map((p) => p.km)) : 0;
  const kmParcourus = Math.max(0, kmActuel - nombre(v.kmAchat));
  const parMois = kmParMois(d);
  const conso = nombre(d.reglages.consoDiesel);
  const diesel = Object.entries(parMois).reduce((s, [m, km]) => s + km * conso / 100 * prixGazole(m, d), 0);
  const acquisition = prixAcquisition(v);
  const revente = v.revente ? nombre(v.revente.prix) : 0;
  return {
    energie, kwh, entretien, financement, kmActuel, kmParcourus, diesel, acquisition, revente,
    economie: diesel - energie,
    coutTotal: acquisition - revente + energie + entretien + financement,
    cout100: kmParcourus > 0 ? energie / kmParcourus * 100 : 0,
    conso100: kmParcourus > 0 ? kwh / kmParcourus * 100 : 0
  };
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
  $('#kpi-cout-total').textContent = aDesDonnees ? euroOuTiret(c.coutTotal, fmtEuro) : '—';
  // La ligne « financement » n'apparaît que s'il y a des intérêts saisis (inutile d'afficher « — » sinon).
  $('#kpi-cout-total-detail').textContent =
    `achat ${euroOuTiret(c.acquisition, fmtEuro)} · énergie ${euroOuTiret(c.energie)} · entretien ${euroOuTiret(c.entretien)}` +
    (Math.abs(c.financement) >= 0.005 ? ` · financement ${euroOuTiret(c.financement)}` : '');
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
  document.querySelectorAll('.filtre').forEach((b) => b.classList.toggle('actif', b.dataset.filtre === filtreHistorique));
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

function texteTarif(t) {
  if (!t || !t.depuis) return 'Aucun tarif borne enregistré.';
  return `${fmtPrix.format(nombre(t.prix))} €/kWh TTC depuis le ${dateLisible(t.depuis)}` +
    (t.arrondi ? ' · chaque kWh entamé est facturé' : '');
}

function afficherReglages() {
  $('#info-export').textContent = donnees.dernierExport
    ? 'Dernier export : ' + dateLisible(donnees.dernierExport.slice(0, 10))
    : 'Aucun export pour le moment.';
  $('#info-tarif-borne').textContent = texteTarif(tarifObjetA(donnees.tarifs.borne, aujourdhui()));
  const v = donnees.vehicule;
  const c = calculer();
  const lignes = [
    ['Date d’achat', dateLisible(v.dateAchat) || '—'],
    ['Prix d’acquisition', euroOuTiret(c.acquisition)],
    ['Reprise (information)', euroOuTiret(nombre(v.reprise))],
    ['Reste payé après reprise', nombre(v.reprise) ? euroOuTiret(c.acquisition - nombre(v.reprise)) : '—'],
    ['Km à l’achat', nombre(v.kmAchat) ? fmtNombre.format(nombre(v.kmAchat)) + ' km' : '—']
  ];
  $('#resume-vehicule').replaceChildren(...lignes.flatMap(([k, val]) => [el('dt', {}, k), el('dd', {}, val)]));
}

function toutAfficher() {
  afficherAccueil();
  afficherHistorique();
  afficherDepenses();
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
  if (id === 'dialog-tarif') {
    const t = tarifObjetA(donnees.tarifs.borne, aujourdhui());
    form.elements.prix.value = t.prix || '';
    form.elements.arrondi.checked = !!t.arrondi;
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

  // Nouveau tarif borne : ajouté à l'historique des tarifs (l'ancien reste valable avant sa date).
  $('#form-tarif').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    const tarif = { depuis: f.date.value, prix: nombre(f.prix.value) };
    if (f.arrondi.checked) tarif.arrondi = true;
    const ok = await demanderConfirmation({ titre: 'Enregistrer ce tarif ?', message: texteTarif(tarif) + '.', bouton: 'Enregistrer' });
    if (!ok) return;
    donnees.tarifs.borne = donnees.tarifs.borne.filter((t) => t.depuis !== tarif.depuis).concat(tarif);
    e.target.closest('dialog').close();
    enregistrerEtAfficher();
    notifier('C’est fait : tarif enregistré');
  });

  document.querySelectorAll('.filtre').forEach((b) => b.addEventListener('click', () => {
    filtreHistorique = b.dataset.filtre;
    afficherHistorique();
  }));
}

/* ---------- 6. Réglages : export, import, photo ---------- */

function brancherReglages() {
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

/* ---------- 7. Navigation et démarrage ---------- */

function naviguer() {
  const ecran = (location.hash || '#accueil').slice(1);
  const existe = document.getElementById('ecran-' + ecran) ? ecran : 'accueil';
  document.querySelectorAll('.ecran').forEach((s) => { s.hidden = s.id !== 'ecran-' + existe; });
  document.querySelectorAll('.nav a').forEach((a) => {
    const actif = a.dataset.ecran === existe;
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
