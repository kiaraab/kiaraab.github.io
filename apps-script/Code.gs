// Da Biddies year-end backend. Photos are saved to a Drive folder and shared by link; the sheet stores their file ids.
const KEYS = ['best', 'unbelievable', 'learned', 'glad_over', 'best_media', 'most_used', 'mvp', 'fav_memory', 'want_2027', 'rate', 'rate_why', 'ask_group'];
const VKEYS = KEYS.filter(k => k !== 'rate' && k !== 'rate_why');
const HEADERS = ['timestamp', 'name'].concat(KEYS, KEYS.map(k => 'photo_' + k), ['extra_photos'], VKEYS.map(k => 'voice_' + k), ['sent']);
const FOLDER = 'Da Biddies 2026';

function sheet_() {
  // Works bound to a Sheet or standalone: a standalone script creates its own Sheet once.
  const props = PropertiesService.getScriptProperties();
  let ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    const id = props.getProperty('SHEET_ID');
    ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.create('Da Biddies 2026 responses');
    props.setProperty('SHEET_ID', ss.getId());
  }
  const sh = ss.getSheetByName('responses') || ss.insertSheet('responses');
  // Keep the header row in sync with HEADERS (safe: rows are matched by name, not position).
  sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
  return sh;
}

function folder_() {
  const it = DriveApp.getFoldersByName(FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER);
}

function savePhoto_(dataUrl, label) {
  const m = /^data:(image\/[a-z+.-]+);base64,(.+)$/i.exec(dataUrl || '');
  if (!m) return '';
  const blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], label + '.jpg');
  const file = folder_().createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file.getId();
}

// Voice message (audio data URL) -> Drive file shared by link; returns the file id.
function saveVoice_(dataUrl, label) {
  const m = /^data:(audio\/[a-z0-9+.-]+)(?:;[^;,]*)*;base64,(.+)$/i.exec(dataUrl || '');
  if (!m) return '';
  const ext = /mp4|aac|m4a/.test(m[1]) ? 'm4a' : /ogg/.test(m[1]) ? 'ogg' : 'webm';
  const file = folder_().createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], label + '.' + ext));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file.getId();
}

// Saves a list of photos, returns comma-separated Drive ids.
function savePhotos_(list, label, max) {
  return (list || []).slice(0, max).map((u, i) => savePhoto_(u, label + '_' + i)).filter(Boolean).join(',');
}

// One row per person. Resubmitting replaces text; photos are only replaced if new ones are sent.
function doPost(e) {
  // One at a time, so a retry never creates a second row for the same person.
  const lock = LockService.getScriptLock();
  lock.waitLock(300000);
  try { return save_(e); } finally { lock.releaseLock(); }
}

function save_(e) {
  const d = JSON.parse(e.postData.contents);
  const name = String(d.name || '').slice(0, 40);
  if (!name) return ContentService.createTextOutput('no name');
  const sh = sheet_();
  const names = sh.getRange(1, 2, sh.getLastRow(), 1).getValues().flat();
  const at = names.indexOf(name);
  const old = at > 0 ? sh.getRange(at + 1, 1, 1, HEADERS.length).getValues()[0] : [];
  const prev = h => old[HEADERS.indexOf(h)] || '';

  const photos = d.photos || {};
  // One photo per request: d.photo = {k, i, url} fills slot i; d.photoLen = {k: n} trims; same for extra.
  const idsOf = h => String(prev(h)).split(',').filter(Boolean);
  const row = HEADERS.map(h => {
    if (h === 'timestamp') return new Date();
    if (h === 'name') return name;
    if (h === 'sent') return d.final ? 'yes' : (at > 0 ? prev(h) : 'no');
    if (KEYS.indexOf(h) >= 0) return (d.part && !(h in d)) ? prev(h) : String(d[h] || '').slice(0, 1500);
    if (h === 'extra_photos') {
      if (d.xphoto || d.extraLen !== undefined) {
        const ids = idsOf(h);
        if (d.xphoto) ids[+d.xphoto.i] = savePhoto_(d.xphoto.url, name + '_extra_' + d.xphoto.i);
        return ids.filter(Boolean).slice(0, d.extraLen !== undefined ? +d.extraLen : 99).join(',');
      }
      return savePhotos_(d.extra, name + '_extra', 60) || prev(h);
    }
    if (h.indexOf('voice_') === 0) return saveVoice_((d.voices || {})[h.replace('voice_', '')], name + '_' + h) || prev(h);
    const k = h.replace('photo_', '');
    if ((d.photo && d.photo.k === k) || (d.photoLen && k in d.photoLen)) {
      const ids = idsOf(h);
      if (d.photo && d.photo.k === k) ids[+d.photo.i] = savePhoto_(d.photo.url, name + '_' + k + '_' + d.photo.i);
      return ids.filter(Boolean).slice(0, d.photoLen && k in d.photoLen ? +d.photoLen[k] : 99).join(',');
    }
    return savePhotos_(photos[k], name + '_' + k, 20) || prev(h);
  });
  if (at > 0) sh.getRange(at + 1, 1, 1, HEADERS.length).setValues([row]);
  else sh.appendRow(row);
  return ContentService.createTextOutput('ok');
}

// The issue page reads this.
function doGet() {
  const [head, ...rows] = sheet_().getDataRange().getValues();
  const out = rows.map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// Run once from the editor: creates the Sheet and Drive folder and triggers the permission prompt.
function setup() { sheet_(); folder_(); }

// Run from the editor to wipe test answers (keeps the header row).
function resetResponses() {
  const sh = sheet_();
  if (sh.getLastRow() > 1) sh.deleteRows(2, sh.getLastRow() - 1);
}

// Run from the editor to remove one person's row (e.g. a test). Edit the name below first.
function deleteRowByName() {
  const NAME = 'VoiceTest';
  const sh = sheet_();
  const names = sh.getRange(1, 2, sh.getLastRow(), 1).getValues().flat();
  const at = names.indexOf(NAME);
  if (at > 0) sh.deleteRow(at + 1);
}

// Run from the editor: if someone has more than one row, keeps only their newest.
function dedupeRows() {
  const sh = sheet_();
  const n = sh.getLastRow();
  if (n < 3) return;
  const rows = sh.getRange(2, 1, n - 1, 2).getValues(); // [timestamp, name]
  const newest = {};
  rows.forEach((r, i) => { const t = +new Date(r[0]); if (!(r[1] in newest) || t >= newest[r[1]].t) newest[r[1]] = { t, i }; });
  for (let i = rows.length - 1; i >= 0; i--) if (newest[rows[i][1]].i !== i) sh.deleteRow(i + 2);
}
