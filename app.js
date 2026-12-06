/* =====================================================================
   app.js — la LOGIQUE de l'appli.
   1. Outils (formatage des nombres et des dates)
   2. Calculs (coûts, km, économie) : fonctions "pures", faciles à tester
   3. Affichage des écrans
   4. Formulaires (ajout de recharge, relevé, dépense)
   5. Réglages (import, export, photo)
   6. Navigation et démarrage
   Les données passent toujours par Storage (storage.js).
   ===================================================================== */

let donnees = Storage.charger();

/* ---------- 1. Outils ---------- */
const fmtEuro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const fmtEuro2 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtNombre = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const fmtDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

const $ = (sel) => document.querySelector(sel);
// Date du jour en heure locale (toISOString donnerait l'heure de Londres)
const aujourdhui = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const nombre = (v) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const dateLisible = (iso) => iso ? fmtDate.format(new Date(iso + 'T12:00:00')) : '';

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
function tarifA(liste, date) {
  const tries = [...liste].sort((a, b) => a.depuis.localeCompare(b.depuis));
  let prix = tries.length ? tries[0].prix : 0;
  tries.forEach((t) => { if (t.depuis <= date) prix = t.prix; });
  return prix;
}

// Coût d'une recharge : le montant saisi s'il existe, sinon kWh × tarif.
function coutRecharge(r, d = donnees) {
  if (r.cout !== null && r.cout !== undefined && r.cout !== '') return nombre(r.cout);
  const prix = tarifA(d.tarifs[r.type] || [], r.date);
  const pertes = r.type === 'maison' ? 1 + nombre(d.reglages.pertesMaison) / 100 : 1;
  return nombre(r.kwh) * prix * pertes;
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
  const entretien = d.depenses.reduce((s, x) => s + nombre(x.montant), 0);
  const pts = pointsKm(d);
  const kmActuel = pts.length ? Math.max(...pts.map((p) => p.km)) : 0;
  const kmParcourus = Math.max(0, kmActuel - nombre(v.kmAchat));
  const parMois = kmParMois(d);
  const conso = nombre(d.reglages.consoDiesel);
  const diesel = Object.entries(parMois).reduce((s, [m, km]) => s + km * conso / 100 * prixGazole(m, d), 0);
  const acquisition = prixAcquisition(v);
  const revente = v.revente ? nombre(v.revente.prix) : 0;
  return {
    energie, kwh, entretien, kmActuel, kmParcourus, diesel, acquisition, revente,
    economie: diesel - energie,
    coutTotal: acquisition - revente + energie + entretien,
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
  $('#kpi-economie').textContent = aDesDonnees ? fmtEuro.format(c.economie) : '—';
  $('#kpi-economie-detail').textContent = v.dateAchat
    ? `Depuis le ${dateLisible(v.dateAchat)} · diesel ${fmtNombre.format(donnees.reglages.consoDiesel)} L/100 km`
    : 'Importe tes données dans Réglages pour commencer.';
  $('#kpi-cout-total').textContent = aDesDonnees ? fmtEuro.format(c.coutTotal) : '—';
  $('#kpi-cout-total-detail').textContent =
    `achat ${fmtEuro.format(c.acquisition)} · énergie ${fmtEuro2.format(c.energie)} · entretien ${fmtEuro2.format(c.entretien)}`;
  $('#kpi-cout-100').textContent = c.kmParcourus ? fmtEuro2.format(c.cout100) : '—';
  $('#kpi-km').textContent = c.kmParcourus ? `sur ${fmtNombre.format(c.kmParcourus)} km parcourus` : '';

  // Bandeau : dernière recharge + rappel de sauvegarde
  const derniere = [...donnees.recharges].sort((a, b) => b.date.localeCompare(a.date))[0];
  const morceaux = [];
  if (derniere) morceaux.push(`Dernière recharge : ${derniere.type}, ${dateLisible(derniere.date)} · ${fmtEuro2.format(coutRecharge(derniere))}`);
  const joursExport = donnees.dernierExport ? (Date.now() - new Date(donnees.dernierExport)) / 864e5 : Infinity;
  if (aDesDonnees && joursExport > 30) morceaux.push('Pense à exporter ta sauvegarde (Réglages).');
  $('#bandeau-info').textContent = morceaux.join(' · ');

  const photo = Storage.chargerPhoto();
  $('#hero').style.setProperty('--photo', photo ? `url("${photo}")` : 'url("assets/accueil-defaut.svg")');
}

let filtreHistorique = 'recharges';

function ligne(icone, titre, sous, montant, onSupprimer) {
  return el('li', { class: 'ligne' }, [
    el('div', { class: 'ligne-icone', 'aria-hidden': 'true' }, icone),
    el('div', { class: 'ligne-corps' }, [el('div', { class: 'ligne-titre' }, titre), el('div', { class: 'ligne-sous' }, sous)]),
    el('div', { class: 'ligne-montant' }, montant),
    el('button', { class: 'bouton bouton-danger', 'aria-label': 'Supprimer : ' + titre, onclick: onSupprimer }, '✕')
  ]);
}

function supprimer(liste, id) {
  if (!confirm('Supprimer cet élément ?')) return;
  donnees[liste] = donnees[liste].filter((x) => x.id !== id);
  enregistrerEtAfficher();
}

function afficherHistorique() {
  const ul = $('#liste-historique');
  ul.replaceChildren();
  document.querySelectorAll('.filtre').forEach((b) => b.classList.toggle('actif', b.dataset.filtre === filtreHistorique));
  const elements = [...donnees[filtreHistorique]].sort((a, b) => b.date.localeCompare(a.date));
  if (!elements.length) { ul.append(el('li', { class: 'vide' }, 'Rien pour le moment.')); return; }
  elements.forEach((x) => {
    if (filtreHistorique === 'recharges') {
      const sous = [dateLisible(x.date), fmtNombre.format(nombre(x.kwh)) + ' kWh', x.km ? fmtNombre.format(x.km) + ' km' : '', x.note || '']
        .filter(Boolean).join(' · ');
      ul.append(ligne('⚡︎', x.type === 'borne' ? 'Borne' : 'Maison', sous, fmtEuro2.format(coutRecharge(x)), () => supprimer('recharges', x.id)));
    } else {
      const sous = [x.kmSemaine ? fmtNombre.format(x.kmSemaine) + ' km la semaine' : '', x.batterie ? x.batterie + ' %' : '',
        x.autonomie ? x.autonomie + ' km d’autonomie' : ''].filter(Boolean).join(' · ');
      ul.append(ligne('◷', dateLisible(x.date), sous, fmtNombre.format(x.km) + ' km', () => supprimer('releves', x.id)));
    }
  });
}

function afficherDepenses() {
  const ul = $('#liste-depenses');
  ul.replaceChildren();
  const elements = [...donnees.depenses].sort((a, b) => b.date.localeCompare(a.date));
  if (!elements.length) { ul.append(el('li', { class: 'vide' }, 'Aucune dépense pour le moment.')); return; }
  elements.forEach((x) => ul.append(ligne('🔧︎', x.categorie, [dateLisible(x.date), x.description].filter(Boolean).join(' · '),
    fmtEuro2.format(nombre(x.montant)), () => supprimer('depenses', x.id))));
}

function afficherReglages() {
  $('#info-export').textContent = donnees.dernierExport
    ? 'Dernier export : ' + dateLisible(donnees.dernierExport.slice(0, 10))
    : 'Aucun export pour le moment.';
  const v = donnees.vehicule;
  const c = calculer();
  const lignes = [
    ['Date d’achat', dateLisible(v.dateAchat) || '—'],
    ['Prix d’acquisition', fmtEuro2.format(c.acquisition)],
    ['Reprise (information)', fmtEuro2.format(nombre(v.reprise))],
    ['Reste payé après reprise', fmtEuro2.format(c.acquisition - nombre(v.reprise))],
    ['Km à l’achat', fmtNombre.format(nombre(v.kmAchat)) + ' km']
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

/* ---------- 4. Formulaires ---------- */

function ouvrir(id) {
  const dlg = document.getElementById(id);
  const form = dlg.querySelector('form');
  form.reset();
  form.elements.date.value = aujourdhui();
  if (id === 'dialog-recharge') majApercuCout();
  dlg.showModal();
}

function majApercuCout() {
  const f = $('#form-recharge');
  const r = { type: f.elements.type.value, date: f.elements.date.value || aujourdhui(), kwh: f.elements.kwh.value, cout: f.elements.cout.value || null };
  $('#apercu-cout').textContent = f.elements.kwh.value ? 'Coût retenu : ' + fmtEuro2.format(coutRecharge(r)) : '';
}

function brancherFormulaires() {
  document.querySelectorAll('[data-ouvrir]').forEach((b) => b.addEventListener('click', () => ouvrir(b.dataset.ouvrir)));
  document.querySelectorAll('[data-fermer]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  $('#form-recharge').addEventListener('input', majApercuCout);

  $('#form-recharge').addEventListener('submit', (e) => {
    const f = e.target.elements;
    donnees.recharges.push({
      id: Storage.nouvelId(), date: f.date.value, type: f.type.value, kwh: nombre(f.kwh.value),
      cout: f.cout.value === '' ? null : nombre(f.cout.value), km: f.km.value ? nombre(f.km.value) : null, note: ''
    });
    enregistrerEtAfficher();
  });

  $('#form-releve').addEventListener('submit', (e) => {
    const f = e.target.elements;
    donnees.releves.push({
      id: Storage.nouvelId(), date: f.date.value, km: nombre(f.km.value),
      kmSemaine: f.kmSemaine.value ? nombre(f.kmSemaine.value) : null,
      batterie: f.batterie.value ? nombre(f.batterie.value) : null,
      autonomie: f.autonomie.value ? nombre(f.autonomie.value) : null
    });
    enregistrerEtAfficher();
  });

  $('#form-depense').addEventListener('submit', (e) => {
    const f = e.target.elements;
    donnees.depenses.push({
      id: Storage.nouvelId(), date: f.date.value, categorie: f.categorie.value,
      description: f.description.value.trim(), montant: nombre(f.montant.value), km: null
    });
    enregistrerEtAfficher();
  });

  document.querySelectorAll('.filtre').forEach((b) => b.addEventListener('click', () => {
    filtreHistorique = b.dataset.filtre;
    afficherHistorique();
  }));
}

/* ---------- 5. Réglages : export, import, photo ---------- */

function brancherReglages() {
  $('#btn-exporter').addEventListener('click', () => {
    donnees.dernierExport = new Date().toISOString();
    Storage.sauvegarder(donnees);
    const blob = new Blob([Storage.exporterTexte(donnees)], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `suivi-r5-${aujourdhui()}.json` });
    document.body.append(a); a.click(); a.remove();
    toutAfficher();
  });

  $('#input-import').addEventListener('change', async (e) => {
    const fichier = e.target.files[0];
    if (!fichier) return;
    try {
      const nouvelles = Storage.importerTexte(await fichier.text());
      if (!confirm(`Importer ${nouvelles.recharges.length} recharges et ${nouvelles.releves.length} relevés ? Les données actuelles de cet appareil seront remplacées.`)) return;
      donnees = nouvelles;
      enregistrerEtAfficher();
      location.hash = '#accueil';
    } catch (err) {
      alert('Import impossible : ' + err.message);
    } finally {
      e.target.value = '';
    }
  });

  // Photo : réduite à 1600 px de large pour ne pas saturer le stockage du navigateur.
  $('#input-photo').addEventListener('change', (e) => {
    const fichier = e.target.files[0];
    if (!fichier) return;
    const img = new Image();
    img.onload = () => {
      const echelle = Math.min(1, 1600 / img.width);
      const canvas = el('canvas');
      canvas.width = Math.round(img.width * echelle);
      canvas.height = Math.round(img.height * echelle);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      try {
        Storage.sauvegarderPhoto(canvas.toDataURL('image/jpeg', 0.82));
        afficherAccueil();
      } catch (err) {
        alert('Photo trop lourde pour être enregistrée.');
      }
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(fichier);
    e.target.value = '';
  });

  $('#btn-supprimer-photo').addEventListener('click', () => { Storage.supprimerPhoto(); afficherAccueil(); });
}

/* ---------- 6. Navigation et démarrage ---------- */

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
brancherFormulaires();
brancherReglages();
toutAfficher();
naviguer();
