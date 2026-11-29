(function () {
  'use strict';

  var L = window.Libros;
  var KEY = 'libros.v1';
  var $ = function (id) { return document.getElementById(id); };

  /* ---------- Opciones (se recuerdan en este móvil) ---------- */
  var OPTS_KEY = 'libros.opts';
  var opts = { turno: '', drive: true };
  try { var po = JSON.parse(localStorage.getItem(OPTS_KEY) || '{}'); if (po && po.drive === false) opts.drive = false; if (po && typeof po.turno === 'string') opts.turno = po.turno.slice(0, 40); } catch (e) {}
  function saveOpts() { try { localStorage.setItem(OPTS_KEY, JSON.stringify(opts)); } catch (e) {} }

  /* ---------- Turno (obligatorio para usar la aplicación) ---------- */
  function turnoOk() { return opts.turno.trim() !== ''; }
  function applyTurno() {
    var ok = turnoOk();
    document.body.classList.toggle('noturno', !ok);
    $('turnoMsg').hidden = ok;
    if (!ok && typeof stopCamera === 'function') { try { stopCamera(); } catch (e) {} }
  }

  /* ---------- Almacenamiento ---------- */
  function load() {
    try {
      var r = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(r) ? r : [];
    } catch (e) { return []; }
  }
  var records = load();
  var lastId = null;
  var lookup = {}; // id de registro -> 'busy' | 'none' | 'offline' (estado de la última consulta de título/autor)
  var selectedId = null; // fila seleccionada en la lista: solo esa se puede editar

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(records)); return true; }
    catch (e) { toast('No se pudo guardar. Revisa el espacio del navegador.'); return false; }
  }
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}

  /* ---------- Avisos ---------- */
  var toastTimer;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  // Pitido al leer un ISBN. Chrome mantiene el audio bloqueado hasta que el usuario toca la pantalla,
  // así que se desbloquea con el primer toque y se vuelve a intentar antes de cada pitido.
  var audioCtx;
  function getAudio() {
    try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {}
    return audioCtx;
  }
  function unlockAudio() {
    var c = getAudio();
    if (c && c.state === 'suspended') { try { c.resume(); } catch (e) {} }
  }
  ['pointerdown', 'touchstart', 'keydown', 'click'].forEach(function (ev) {
    document.addEventListener(ev, unlockAudio, { passive: true });
  });

  function beep() {
    var c = getAudio();
    function play() {
      try {
        var t = c.currentTime;
        var o = c.createOscillator(), g = c.createGain();
        o.type = 'sine'; o.frequency.value = 1000;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.6, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        o.connect(g); g.connect(c.destination);
        o.start(t); o.stop(t + 0.24);
      } catch (e) {}
    }
    if (c) {
      if (c.state === 'suspended') { try { c.resume().then(play, function () {}); } catch (e) {} }
      else play();
    }
    try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) {}
  }

  /* ---------- Inventario (Excel con Libro_id, isbn y precio) ----------
     Va dentro de la app, en el archivo inventario.json (se genera a partir de Inventario_Barcelona.xlsx).
     Filas: [Libro_id, isbn tal como viene en el Excel, precio, estado]. */
  var inv = { rows: [], byId: {}, byIsbn: {}, at: null, name: '', state: 'loading' };

  // Solo se usan libros cuyo estado es «en stock». Los demás se guardan aparte solo para poder avisar.
  function isStock(r) { return String(r[3] || '').toLowerCase().replace(/_/g, ' ') === 'en stock'; }

  function invIndex(rows) {
    var byId = {}, byIsbn = {}, other = { id: {}, isbn: {} };
    rows.forEach(function (r) {
      var id = String(r[0]), k = L.isbn13Of(r[1]), ok = isStock(r);
      if (ok) {
        if (!byId[id]) byId[id] = r;           // el Libro_id no se repite; si se repitiera, vale la primera fila
        if (k && !byIsbn[k]) byIsbn[k] = r;    // un ISBN puede repetirse: vale la primera fila que esté en stock
      } else {
        if (!other.id[id]) other.id[id] = r;
        if (k && !other.isbn[k]) other.isbn[k] = r;
      }
    });
    inv.rows = rows; inv.byId = byId; inv.byIsbn = byIsbn; inv.other = other;
  }

  function invReady() { return inv.rows.length > 0; }

  function invStatusText() {
    if (inv.state === 'loading') return 'Cargando inventario…';
    if (!invReady()) return 'Inventario no disponible (se necesita conexión la primera vez).';
    var d = inv.at ? new Date(inv.at) : null;
    return 'Inventario: ' + inv.rows.length.toLocaleString('es-ES') + ' libros' +
      (d && !isNaN(d) ? ' · actualizado el ' + L.fmtDate(d.getTime()) : '') + '.';
  }

  fetch('inventario.json').then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); }).then(function (d) {
    if (d && Array.isArray(d.rows)) { invIndex(d.rows); inv.at = d.at || null; inv.name = d.name || ''; }
  }).catch(function () {}).then(function () {
    inv.state = 'done';
    $('invStatus').textContent = invStatusText();
    curInvKey = ''; refreshEntry();
  });
  $('invStatus').textContent = invStatusText();

  // Busca el libro en el inventario. kind: 'isbn' (13 dígitos) o 'code' (6 dígitos).
  // Devuelve null si no hay inventario; si no, { found, price, libroId, isbnInv, text, warn }.
  function invLookup(kind, v) {
    if (!invReady()) return null;
    var key = kind === 'code' ? String(parseInt(v, 10)) : v;
    var row = (kind === 'code' ? inv.byId : inv.byIsbn)[key];
    if (!row) {
      var o = (kind === 'code' ? inv.other.id : inv.other.isbn)[key];
      return { found: false, warn: true,
        text: o ? 'No consta en stock (' + (o[3] || 's/estado') + '): no se usa el inventario.' : 'No está en el inventario.' };
    }
    return { found: true, warn: false, price: row[2], libroId: String(row[0]), isbnInv: row[1] || null,
      text: 'Inventario: Libro_id ' + row[0] + ' · en stock · ' + (row[2] != null ? L.fmtPrice(row[2]) + ' €' : 'sin precio') };
  }

  var curInvKey = '', curInv = null, priceAuto = false;

  // Tras cambiar el campo ISBN / Código: busca en el inventario y rellena el precio (editable).
  function invOnEntry() {
    var v = field.value;
    var key = manual ? (/^\d{6}$/.test(v) ? 'C' + v : '') : (L.isBookISBN(v) ? 'I' + v : '');
    if (key === curInvKey) return;
    curInvKey = key; curInv = null;
    var pr = $('isbnPrice'), note = $('invNote');
    if (priceAuto) { pr.value = ''; priceAuto = false; }
    note.textContent = ''; note.className = 'note';
    if (!key) return;
    curInv = invLookup(manual ? 'code' : 'isbn', v);
    if (!curInv) return;
    note.textContent = curInv.text; note.className = curInv.warn ? 'err' : 'note';
    if (curInv.price != null && pr.value.trim() === '') { pr.value = L.fmtPrice(curInv.price); priceAuto = true; }
  }

  /* ---------- Registros ---------- */
  function addRecord(fields, silent) {
    var rec = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      isbn: fields.isbn || null,
      code: fields.code || null,
      libroId: fields.libroId || null,   // datos originales del inventario (Excel)
      isbnInv: fields.isbnInv || null,
      priceOrig: fields.priceOrig == null ? null : fields.priceOrig,
      price: fields.price == null ? null : fields.price,
      kind: fields.kind === 'T' ? 'T' : 'E', // E = Efectivo, T = Tarjeta
      title: null,
      author: null,
      ts: Date.now()
    };
    var previous = records.filter(function (r) {
      return fields.isbn ? r.isbn === fields.isbn : r.code === fields.code;
    }).length;
    records.push(rec);
    if (!save()) { records.pop(); return null; }
    lastId = rec.id;
    renderLast(previous);
    renderList();
    if (!silent) beep();
    return rec;
  }

  function applySelection() {
    var items = $('list').children;
    for (var i = 0; i < items.length; i++) {
      var li = items[i], on = li.dataset.id === selectedId;
      li.classList.toggle('sel', on);
      li._ctl.forEach(function (c) { c.disabled = !on; });
    }
  }

  function selectRow(id) {
    if (selectedId === id) return;
    selectedId = id;
    applySelection();
  }

  function findRec(id) {
    for (var i = 0; i < records.length; i++) if (records[i].id === id) return records[i];
    return null;
  }

  function removeRec(id) {
    records = records.filter(function (r) { return r.id !== id; });
    save();
    if (lastId === id) lastId = null;
    if (selectedId === id) selectedId = null;
    renderLast(0);
    renderList();
  }

  function renderLast(previous) {
    var box = $('last');
    var rec = lastId ? findRec(lastId) : null;
    box.hidden = !rec;
    renderLastBook();
    if (!rec) return;
    $('lastKind').textContent = rec.isbn ? 'Último registro · ISBN' : 'Último registro · Código';
    $('lastVal').textContent = rec.isbn || rec.code;
    $('lastMeta').textContent = L.fmtDate(rec.ts) + ' · ' + L.fmtTime(rec.ts);
    $('lastNote').textContent = previous > 0
      ? 'Guardado. Ya lo habías registrado ' + previous + (previous === 1 ? ' vez' : ' veces') + ' antes.'
      : 'Guardado.';
    $('lastPriceText').textContent = lastSummary(rec);
  }

  function renderList() {
    var ul = $('list');
    ul.textContent = '';
    var sorted = records.slice().reverse();
    sorted.forEach(function (r) {
      var li = document.createElement('li');

      var main = document.createElement('div');
      main.className = 'main';
      if (!r.isbn) {
        var tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'CÓD.';
        main.appendChild(tag);
      }
      main.appendChild(document.createTextNode(r.isbn || r.code));
      var meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = L.fmtDate(r.ts) + ' · ' + L.fmtTime(r.ts);
      var info = document.createElement('div');
      info.className = 'info';
      info.appendChild(main);
      info.appendChild(meta);
      li.appendChild(info);

      // Precio editable en la propia fila.
      var price = document.createElement('input');
      price.type = 'text';
      price.className = 'price-in';
      price.placeholder = 'Precio';
      price.setAttribute('inputmode', 'decimal');
      price.setAttribute('autocomplete', 'off');
      price.setAttribute('aria-label', 'Precio de ' + (r.isbn || r.code));
      price.value = L.fmtPrice(r.price);
      price.addEventListener('focus', function () { setTimeout(function () { price.select(); }, 0); });
      price.addEventListener('input', function () {
        var p = liveParse(price.value);
        if (!p) { price.classList.add('bad'); return; }
        price.classList.remove('bad');
        setPrice(r, p.value);
      });
      price.addEventListener('blur', function () {
        price.classList.remove('bad');
        price.value = L.fmtPrice(r.price);
      });
      li.appendChild(price);

      // Interruptor E / T editable en la propia fila (registros antiguos sin valor: "–").
      var kb = document.createElement('button');
      kb.type = 'button';
      kb.className = 'btn kind-in';
      paintKind(kb, r.kind);
      kb.addEventListener('click', function () {
        setKind(r, r.kind === 'E' ? 'T' : 'E');
        paintKind(kb, r.kind);
      });
      li.appendChild(kb);

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn danger small del';
      del.textContent = 'Borrar';
      var armed = false, timer;
      del.addEventListener('click', function () {
        if (!armed) {
          armed = true; del.textContent = '¿Seguro?';
          timer = setTimeout(function () { armed = false; del.textContent = 'Borrar'; }, 3000);
        } else {
          clearTimeout(timer); removeRec(r.id); toast('Registro borrado.');
        }
      });

      li.appendChild(del);
      var bl = bookLineEl(r);
      if (bl) li.appendChild(bl);

      // Hay que seleccionar la fila antes de cambiar precio, E/T o borrar (evita cambios accidentales).
      li.dataset.id = r.id;
      li.tabIndex = 0;
      li._ctl = [price, kb, del];
      li.addEventListener('click', function () { selectRow(r.id); });
      li.addEventListener('keydown', function (e) {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === li) { e.preventDefault(); selectRow(r.id); }
      });
      ul.appendChild(li);
    });
    applySelection();
    $('emptyMsg').hidden = records.length > 0;
    $('btnClear').hidden = records.length === 0;
    renderTotals();
  }

  /* ---------- Precio del último registro ---------- */
  // Acepta también un separador final mientras se escribe ("12,").
  function liveParse(text) {
    var p = L.parsePrice(String(text).replace(/[.,]$/, ''));
    return p.ok ? p : null;
  }

  function priceText(p) {
    return p == null ? 'Sin precio' : L.fmtPrice(p) + ' €';
  }

  var KIND_NAME = { E: 'Efectivo', T: 'Tarjeta' };

  function money(c) { return (c / 100).toFixed(2).replace('.', ',') + ' €'; }

  // Totales por forma de pago (en céntimos para evitar errores de redondeo) y estado de exportación.
  function renderTotals() {
    var e = 0, t = 0, untyped = 0, noMeta = 0;
    records.forEach(function (r) {
      if (needsMeta(r)) noMeta++;
      if (r.price == null) return;
      var c = Math.round(r.price * 100);
      if (r.kind === 'E') e += c; else if (r.kind === 'T') t += c; else untyped++;
    });
    $('sumCount').textContent = records.length;
    $('sumE').textContent = money(e);
    $('sumT').textContent = money(t);
    $('sumTotal').textContent = money(e + t);
    var note = $('sumNote');
    note.hidden = untyped === 0;
    note.textContent = untyped + (untyped === 1 ? ' registro con precio y sin tipo E/T no entra' : ' registros con precio y sin tipo E/T no entran') + ' en los totales.';
    $('pendingNote').textContent = noMeta > 0
      ? noMeta + (noMeta === 1 ? ' registro sin título/autor.' : ' registros sin título/autor.') : '';
    $('btnMeta').disabled = noMeta === 0 || enriching;
    $('btnFull').disabled = records.length === 0;
    $('btnClose').disabled = records.length === 0;
  }

  function lastSummary(rec) {
    return priceText(rec.price) + (KIND_NAME[rec.kind] ? ' · ' + rec.kind : '');
  }

  // Pinta un botón E/T: letra y color según el valor.
  function paintKind(btn, k) {
    btn.textContent = KIND_NAME[k] ? k : '–';
    btn.dataset.k = KIND_NAME[k] ? k : '';
    btn.setAttribute('aria-label', 'Forma de pago: ' + (KIND_NAME[k] || 'sin indicar') + '. Toca para cambiar');
  }

  // Guarda el precio editado en la lista y actualiza "Último registro" si es el mismo.
  function setPrice(rec, value) {
    rec.price = value;
    save();
    if (lastId === rec.id) $('lastPriceText').textContent = lastSummary(rec);
    renderTotals();
  }

  function setKind(rec, k) {
    rec.kind = k;
    save();
    if (lastId === rec.id) $('lastPriceText').textContent = lastSummary(rec);
    renderTotals();
  }

  var delArmed = false, delTimer;
  $('lastDelete').addEventListener('click', function () {
    var btn = $('lastDelete');
    if (!delArmed) {
      delArmed = true; btn.textContent = '¿Seguro?';
      delTimer = setTimeout(function () { delArmed = false; btn.textContent = 'Eliminar'; }, 3000);
    } else {
      clearTimeout(delTimer); delArmed = false; btn.textContent = 'Eliminar';
      if (lastId) removeRec(lastId);
      toast('Registro eliminado.');
    }
  });

  /* ---------- Cámara ---------- */
  var video = $('video');
  var stream = null, starting = false, scanning = false, lastVal = '', lastValT = 0, fallbackTimer = null;

  /* Campo único "ISBN / Código".
     - Por defecto (al abrir la app y tras cada registro) está en modo escáner: solo lo rellena la cámara.
     - Si lo tocas pasa a modo manual: se vacía y admite un código de 6 dígitos.
     - Si en modo manual lo dejas vacío y sales del campo, vuelve al modo escáner.
     Nada se guarda hasta pulsar "Añadir". */
  var field = $('isbnField');
  var manual = false;
  var payKind = 'E'; // E = Efectivo, T = Tarjeta; vuelve a E en cada registro nuevo

  function setScanMode() {
    manual = false;
    field.readOnly = true;
    field.maxLength = 13;
    field.placeholder = 'Escanea o toca para código';
  }

  function enterManual() {
    manual = true;
    field.value = '';
    field.readOnly = false;
    field.maxLength = 6;
    field.placeholder = 'Código de 6 dígitos';
    refreshEntry();
    field.focus();
  }

  function handleScan(raw) {
    if (manual || field.value || !turnoOk()) return;
    if (!L.isBookISBN(raw)) return;
    var now = Date.now();
    if (raw === lastVal && now - lastValT < 4000) return;
    lastVal = raw; lastValT = now;
    field.value = raw;
    refreshEntry();
    beep();
    var cam = $('cam');
    cam.classList.add('hit');
    setTimeout(function () { cam.classList.remove('hit'); }, 500);
  }

  // Activa o desactiva "Añadir" y avisa si el ISBN o código ya estaba registrado.
  function refreshEntry() {
    var v = field.value;
    $('btnAdd').disabled = v === '';
    $('isbnErr').textContent = '';
    var previous = (L.isBookISBN(v) || /^\d{6}$/.test(v))
      ? records.filter(function (r) { return r.isbn === v || r.code === v; }).length
      : 0;
    $('isbnNote').textContent = previous > 0
      ? 'Ya lo habías registrado ' + previous + (previous === 1 ? ' vez.' : ' veces.')
      : '';
    invOnEntry();
    if (v === '') lastValT = Date.now(); // evita que el mismo código vuelva a aparecer al instante
  }

  function paintPayKind() {
    var b = $('kindBtn');
    b.textContent = payKind + ' · ' + KIND_NAME[payKind];
    b.dataset.k = payKind;
    b.setAttribute('aria-label', 'Forma de pago: ' + KIND_NAME[payKind] + '. Toca para cambiar');
  }

  field.addEventListener('click', function () { if (!manual) enterManual(); });
  field.addEventListener('input', function () {
    field.value = field.value.replace(/\D/g, '').slice(0, manual ? 6 : 13);
    refreshEntry();
  });
  field.addEventListener('blur', function () {
    if (manual && field.value === '') { setScanMode(); refreshEntry(); }
  });
  $('isbnPrice').addEventListener('input', function () { $('isbnErr').textContent = ''; priceAuto = false; });
  $('kindBtn').addEventListener('click', function () {
    payKind = payKind === 'E' ? 'T' : 'E';
    paintPayKind();
  });

  $('isbnCard').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!turnoOk()) { applyTurno(); return; }
    var v = field.value;
    if (!v) return;
    var fields;
    if (manual) {
      if (!/^\d{6}$/.test(v)) { $('isbnErr').textContent = 'El código debe tener exactamente 6 dígitos.'; return; }
      fields = { code: v };
    } else {
      if (!L.isBookISBN(v)) { $('isbnErr').textContent = 'ISBN no válido. Vuelve a escanearlo.'; return; }
      fields = { isbn: v };
    }
    var p = liveParse($('isbnPrice').value);
    if (!p) { $('isbnErr').textContent = 'Precio no válido. Ejemplo: 12,50'; return; }
    fields.price = p.value;
    fields.kind = payKind;
    var info = invLookup(manual ? 'code' : 'isbn', v);
    if (info && info.found) { fields.libroId = info.libroId; fields.isbnInv = info.isbnInv; fields.priceOrig = info.price; }
    var rec = addRecord(fields, true);
    if (rec) {
      field.value = '';
      $('isbnPrice').value = '';   // el precio vuelve a vacío (opcional)
      priceAuto = false;
      payKind = 'E';               // el pago vuelve a Efectivo
      paintPayKind();
      setScanMode();               // vuelve a escanear
      refreshEntry();
      toast('Libro añadido.');
      if (metaIsbn(rec)) fetchMeta(rec);
    }
  });

  setScanMode();
  paintPayKind();

  function camMessage(msg) { $('camMsg').textContent = msg; }

  // Un único botón: activa o apaga la cámara.
  function showCamOn(on) {
    $('camEmpty').hidden = on;
    $('guide').hidden = !on;
    var b = $('btnCam');
    b.textContent = on ? 'Apagar cámara' : 'Activar cámara';
    b.classList.toggle('primary', !on);
  }

  async function startCamera() {
    if (stream || starting) return;
    if (!turnoOk()) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      camMessage('Este navegador no permite usar la cámara. Abre la app desde Chrome con una dirección https.');
      return;
    }
    starting = true;
    try { beepPrime(); } catch (e) {}
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
    } catch (e) {
      stream = null;
      starting = false;
      camMessage(e && e.name === 'NotAllowedError'
        ? 'Permiso de cámara denegado. Actívalo en los ajustes del sitio en Chrome.'
        : 'No se pudo abrir la cámara.');
      return;
    }
    starting = false;
    video.srcObject = stream;
    try { await video.play(); } catch (e) {}
    try {
      var track = stream.getVideoTracks()[0];
      var caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.focusMode && caps.focusMode.indexOf('continuous') >= 0) {
        await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
      }
    } catch (e) {}
    showCamOn(true);
    scanning = true;
    if ('BarcodeDetector' in window) startNative(); else startFallback();
  }

  function beepPrime() { unlockAudio(); }

  function startNative() {
    var detector;
    try { detector = new BarcodeDetector({ formats: ['ean_13'] }); }
    catch (e) { startFallback(); return; }
    var lastRun = 0, busy = false;
    function tick() {
      if (!scanning) return;
      var now = performance.now();
      if (!busy && video.readyState >= 2 && now - lastRun > 120) {
        lastRun = now; busy = true;
        detector.detect(video).then(function (codes) {
          codes.forEach(function (c) { handleScan(c.rawValue); });
        }).catch(function () {}).then(function () { busy = false; });
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  function loadScript(src) {
    return new Promise(function (ok, fail) {
      var s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = fail;
      document.head.appendChild(s);
    });
  }

  // Solo se usa si el navegador no trae BarcodeDetector (Chrome en Android sí lo trae).
  async function startFallback() {
    try {
      if (!window.ZXing) await loadScript('https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js');
    } catch (e) {
      camMessage('Este navegador no puede leer códigos y no hay conexión para cargar el lector. Usa Chrome.');
      stopCamera();
      return;
    }
    var hints = new Map();
    hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.EAN_13]);
    hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
    var reader = new ZXing.MultiFormatReader();
    reader.setHints(hints);
    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    fallbackTimer = setInterval(function () {
      if (!scanning || video.readyState < 2) return;
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0);
      try {
        var src = new ZXing.HTMLCanvasElementLuminanceSource(canvas);
        var bmp = new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(src));
        handleScan(reader.decode(bmp).getText());
      } catch (e) { /* sin código en este fotograma */ }
    }, 250);
  }

  function stopCamera() {
    scanning = false;
    clearInterval(fallbackTimer); fallbackTimer = null;
    if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
    video.srcObject = null;
    showCamOn(false);
    camMessage('Apunta al código de barras del libro (empieza por 978 o 979).');
  }

  $('btnCam').addEventListener('click', function () {
    if (stream) stopCamera(); else startCamera();
  });
  document.addEventListener('visibilitychange', function () { if (document.hidden) stopCamera(); });

  /* ---------- Pestañas ---------- */
  function showView(name) {
    $('view-entry').hidden = name !== 'entry';
    $('view-list').hidden = name !== 'list';
    document.querySelectorAll('nav.tabs button').forEach(function (b) {
      if (b.dataset.view === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if (name !== 'entry') stopCamera();
    if (name !== 'list') { selectedId = null; applySelection(); }
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('nav.tabs button').forEach(function (b) {
    b.addEventListener('click', function () { showView(b.dataset.view); });
  });

  /* ---------- Título y autor (Google Books, con Open Library de respaldo) ---------- */
  var enriching = false;

  // ISBN con el que buscar título y autor: el escaneado o, en un código manual, el del inventario.
  function metaIsbn(r) { return r.isbn || (r.isbnInv ? L.isbn13Of(r.isbnInv) : null) || null; }
  function needsMeta(r) { return !!metaIsbn(r) && (!r.title || !r.author); }

  function clean(t, max) {
    return String(t == null ? '' : t).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function fetchJSON(url) {
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, 8000);
    return fetch(url, { signal: ctl.signal }).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    }, function (e) { clearTimeout(timer); throw e; });
  }

  function googleBook(isbn) {
    return fetchJSON('https://www.googleapis.com/books/v1/volumes?q=isbn:' + isbn +
        '&maxResults=1&fields=items(volumeInfo(title,authors))')
      .then(function (d) {
        var v = d && d.items && d.items[0] && d.items[0].volumeInfo;
        return v && clean(v.title, 300)
          ? { title: clean(v.title, 300), author: clean((v.authors || []).join(', '), 200) } : null;
      });
  }

  function openLibBook(isbn) {
    return fetchJSON('https://openlibrary.org/api/books?bibkeys=ISBN:' + isbn + '&format=json&jscmd=data')
      .then(function (d) {
        var b = d && d['ISBN:' + isbn];
        return b && clean(b.title, 300)
          ? { title: clean(b.title, 300),
              author: clean((b.authors || []).map(function (x) { return x.name; }).join(', '), 200) } : null;
      });
  }

  // Resuelve { status: 'found', title, author } | { status: 'none' } | { status: 'error' }.
  // Google Books primero; si no da resultado, o da título pero no autor, se consulta Open Library
  // y se combinan (lo que falte en Google se completa con Open Library).
  function lookupBook(isbn) {
    var errored = false;
    return googleBook(isbn)
      .catch(function () { errored = true; return null; })
      .then(function (g) {
        if (g && g.author) return g;
        return openLibBook(isbn)
          .catch(function () { errored = true; return null; })
          .then(function (o) {
            if (!g) return o;
            if (!o) return g;
            return { title: g.title || o.title, author: g.author || o.author };
          });
      })
      .then(function (res) {
        return res ? { status: 'found', title: res.title, author: res.author }
                   : { status: errored ? 'error' : 'none' };
      });
  }

  // Línea "Título · Autor" de la lista: el título se corta con "…" para que ambos quepan en una línea.
  function bookLineEl(rec) {
    if (!rec.title && !rec.author) return null;
    var line = document.createElement('div');
    line.className = 'bookline';
    if (rec.title) {
      var t = document.createElement('span');
      t.className = 'bt'; t.textContent = rec.title; t.title = rec.title;
      line.appendChild(t);
    }
    if (rec.title && rec.author) {
      var s = document.createElement('span');
      s.className = 'bs'; s.textContent = '·';
      line.appendChild(s);
    }
    if (rec.author) {
      var a = document.createElement('span');
      a.className = 'ba'; a.textContent = rec.author; a.title = rec.author;
      line.appendChild(a);
    }
    return line;
  }

  function renderLastBook() {
    var box = $('lastBook');
    var rec = lastId ? findRec(lastId) : null;
    if (!rec || !metaIsbn(rec)) { box.hidden = true; return; }
    var st = lookup[rec.id], msg = '';
    if (!rec.title && !rec.author) {
      msg = st === 'busy' ? 'Buscando título y autor…'
          : st === 'offline' ? 'Sin conexión. Usa Tit/Aut más tarde.'
          : st === 'none' ? 'Título y autor no encontrados.' : '';
      if (!msg) { box.hidden = true; return; }
    }
    $('lastTitle').textContent = rec.title || '';
    $('lastAuthor').textContent = rec.author || '';
    $('lastBookMsg').textContent = msg;
    box.hidden = false;
  }

  // Actualiza solo la fila afectada (sin rehacer la lista, para no quitar el foco si se está editando).
  function refreshBook(rec) {
    var li = $('list').querySelector('li[data-id="' + rec.id + '"]');
    if (li) {
      var old = li.querySelector('.bookline');
      if (old) old.remove();
      var el = bookLineEl(rec);
      if (el) li.appendChild(el);
    }
    renderLastBook();
    renderTotals();
  }

  function fetchMeta(rec) {
    lookup[rec.id] = 'busy';
    renderLastBook();
    return lookupBook(metaIsbn(rec)).then(function (res) {
      var cur = findRec(rec.id);
      if (!cur) { delete lookup[rec.id]; return res; }
      if (res.status === 'found') {
        cur.title = res.title || cur.title || null;
        cur.author = res.author || cur.author || null;
        save();
        delete lookup[cur.id];
      } else {
        lookup[cur.id] = res.status === 'error' ? 'offline' : 'none';
      }
      refreshBook(cur);
      return res;
    });
  }

  // Tit/Aut: intenta recuperar título y autor de los registros con ISBN que aún no los tienen.
  $('btnMeta').addEventListener('click', async function () {
    if (enriching) return;
    var todo = records.filter(needsMeta);
    if (!todo.length) { toast('Todos los ISBN ya tienen título y autor.'); return; }
    enriching = true;
    var btn = $('btnMeta');
    btn.disabled = true;
    var ok = 0, errRun = 0, stopped = false;
    for (var i = 0; i < todo.length; i++) {
      btn.textContent = (i + 1) + '/' + todo.length;
      var res = await fetchMeta(todo[i]);
      if (res.status === 'found') { ok++; errRun = 0; }
      else if (res.status === 'error') { if (++errRun >= 2) { stopped = true; break; } }
      else errRun = 0;
      await new Promise(function (r) { setTimeout(r, 250); });
    }
    enriching = false;
    btn.textContent = 'Tit/Aut';
    renderTotals();
    toast(stopped ? 'Sin conexión o servicio no disponible. ' + ok + ' encontrados.'
                  : ok + ' de ' + todo.length + ' encontrados.');
  });

  // Tocar fuera de una fila de la lista quita la selección.
  $('view-list').addEventListener('click', function (e) {
    if (!e.target.closest('li')) { selectedId = null; applySelection(); }
  });

  /* ---------- Exportar ---------- */
  function stamp() {
    var n = Date.now();
    var d = new Date(n);
    var p = function (x) { return String(x).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes());
  }

  function download(name, blob) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
    toast('Archivo ' + name + ' guardado en Descargas.');
  }

  /* ---------- Copia a Google Drive (script de Apps Script) ---------- */
  var DRIVE_URL = 'https://script.google.com/macros/s/AKfycbzun_D90egnS0eENNF1OL6HkY_Mc42bDWM4u5nhB1CbVn03uZ8yrxr2QjAEKRBlTZNxVA/exec';
  var DRIVE_KEY = 'AidaMercadillo26';
  var driveFailed = null; // {name, blob} del último envío no confirmado

  function driveStatus(text, cls, retry) {
    var el = $('driveStatus');
    el.className = 'muted' + (cls ? ' ' + cls : '');
    el.textContent = text;
    $('btnDriveRetry').hidden = !retry;
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result).split(',')[1] || ''); };
      fr.onerror = function () { reject(fr.error); };
      fr.readAsDataURL(blob);
    });
  }

  // Envía el Excel al script de Drive. Devuelve una promesa con true (confirmado) o false.
  // quiet = true: no ofrece el botón Reintentar (lo usa el cierre de turno).
  function sendToDrive(name, blob, quiet) {
    driveFailed = null;
    driveStatus('Drive: enviando ' + name + '…', '', false);
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 45000);
    function fail(msg) {
      if (!quiet) driveFailed = { name: name, blob: blob };
      driveStatus(msg, 'err', !quiet);
      return false;
    }
    return blobToBase64(blob).then(function (b64) {
      return fetch(DRIVE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ key: DRIVE_KEY, name: name, data: b64 }),
        signal: ctrl ? ctrl.signal : undefined
      });
    }).then(function (res) { return res.json(); }).then(function (j) {
      clearTimeout(timer);
      if (j && j.ok) {
        driveStatus('Drive: enviado a las ' + new Date().toTimeString().slice(0, 8) + ' (' + (j.name || name) + ').', 'ok', false);
        return true;
      }
      return fail('Drive: no enviado (' + ((j && j.error) || 'error desconocido') + ').');
    }).catch(function () {
      clearTimeout(timer);
      return fail('Drive: no se pudo confirmar el envío (¿sin conexión?). El Excel sí está en Descargas.');
    });
  }

  // Diálogo Sí / No. Devuelve una promesa con true o false (No es la opción por defecto).
  function askYesNo(title, text) {
    return new Promise(function (resolve) {
      var d = $('askDlg');
      $('askTitle').textContent = title; $('askText').textContent = text;
      function done(v) { $('askYes').onclick = $('askNo').onclick = null; d.close(); resolve(v); }
      $('askYes').onclick = function () { done(true); };
      $('askNo').onclick = function () { done(false); };
      d.oncancel = function (ev) { ev.preventDefault(); done(false); };
      d.showModal(); $('askNo').focus();
    });
  }

  $('turno').value = opts.turno;
  $('turno').addEventListener('input', function () {
    opts.turno = this.value.slice(0, 40); saveOpts(); applyTurno();
  });
  $('optDrive').checked = opts.drive;
  $('optDrive').addEventListener('change', function () { opts.drive = this.checked; saveOpts(); });
  $('btnDriveRetry').addEventListener('click', function () {
    if (driveFailed) sendToDrive(driveFailed.name, driveFailed.blob);
  });

  // Genera el .xlsx; devuelve el Blob o null si falla.
  function buildXlsx(list) {
    try {
      return new Blob([L.toXLSX(list)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    } catch (e) {
      toast('No se pudo generar el Excel.');
      return null;
    }
  }

  // Nombre de archivo seguro a partir del texto del turno.
  function turnoSlug() {
    return opts.turno.trim().replace(/[\\\/:*?"<>|\u0000-\u001F]/g, '').replace(/\s+/g, '_').slice(0, 40);
  }

  // Todos los registros con el mismo instante en Fecha_Hora_Export.
  function exportCopy(list) {
    var when = Date.now();
    return list.map(function (r) { return Object.assign({}, r, { exportedAt: when }); });
  }

  // Export: siempre todos los registros. Se guarda en Descargas y, si está marcado, se envía a Drive.
  $('btnFull').addEventListener('click', function () {
    if (!turnoOk() || !records.length) return;
    var name = 'libros_' + stamp() + '_' + turnoSlug() + '.xlsx';
    var blob = buildXlsx(exportCopy(records));
    if (!blob) return;
    download(name, blob);
    if (opts.drive) sendToDrive(name, blob).then(function (ok) { if (ok) toast('Copia enviada a Drive.'); });
  });

  // Cierre de turno: export + envío a Drive y, solo si el envío se confirma y el usuario acepta, borrado.
  var closing = false;
  $('btnClose').addEventListener('click', function () {
    if (closing || !turnoOk() || !records.length) return;
    askYesNo('Cierre de turno', 'Va a proceder al cierre de turno. Se enviarán los datos y se borrarán si el envío es correcto. ¿Continuar?').then(function (yes) {
      if (!yes) return;
      closing = true; document.body.classList.add('busy');
      var snapshot = records.slice();
      var ids = {}; snapshot.forEach(function (r) { ids[r.id] = true; });
      var name = 'libros_' + stamp() + '_' + turnoSlug() + '_Cierre.xlsx';
      var blob = buildXlsx(exportCopy(snapshot));
      if (!blob) { closing = false; document.body.classList.remove('busy'); return; }
      download(name, blob); // copia de seguridad en Descargas
      return sendToDrive(name, blob, true).then(function (ok) {
        closing = false; document.body.classList.remove('busy');
        if (!ok) { toast('Cierre NO enviado: los datos no se han borrado.'); return; }
        return askYesNo('Cierre enviado', 'Cierre enviado correctamente. ¿Confirma borrado de datos?').then(function (del) {
          if (!del) { toast('Datos conservados.'); return; }
          records = records.filter(function (r) { return !ids[r.id]; });
          lastId = null; selectedId = null; save(); renderLast(0); renderList();
          toast('Datos borrados. Cierre de turno completado.');
        });
      });
    });
  });

  // Borrar todo: dos pulsaciones y después un diálogo Sí / No (No es la opción por defecto).
  var clearArmed = false, clearTimer;
  var dlg = $('confirmClear');
  $('btnClear').addEventListener('click', function () {
    var b = $('btnClear');
    if (!clearArmed) {
      clearArmed = true; b.textContent = 'Pulsa otra vez para borrar TODO';
      clearTimer = setTimeout(function () { clearArmed = false; b.textContent = 'Borrar todos los registros'; }, 4000);
    } else {
      clearTimeout(clearTimer); clearArmed = false; b.textContent = 'Borrar todos los registros';
      $('cText').textContent = 'Se borrarán ' + records.length + (records.length === 1 ? ' registro' : ' registros') +
        '. Esta acción no se puede deshacer.';
      dlg.showModal();
      $('clearNo').focus();
    }
  });
  $('clearNo').addEventListener('click', function () { dlg.close(); });
  $('clearYes').addEventListener('click', function () {
    dlg.close();
    records = []; lastId = null; selectedId = null; save(); renderLast(0); renderList();
    toast('Todos los registros borrados.');
  });

  /* ---------- Inicio ---------- */
  renderList();
  renderLast(0);
  applyTurno();

  // Si ya diste permiso de cámara antes, se activa sola.
  try {
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: 'camera' }).then(function (s) {
        if (s.state === 'granted') startCamera();
      }).catch(function () {});
    }
  } catch (e) {}

  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }
})();
