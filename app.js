(function () {
  'use strict';

  var L = window.Libros;
  var KEY = 'libros.v1';
  var $ = function (id) { return document.getElementById(id); };

  /* ---------- Opciones (se recuerdan en este móvil) ---------- */
  var OPTS_KEY = 'libros.opts';
  var opts = { ocr: true, share: true };
  try { var po = JSON.parse(localStorage.getItem(OPTS_KEY) || '{}'); if (po && typeof po === 'object') { if (po.ocr === false) opts.ocr = false; if (po.share === false) opts.share = false; } } catch (e) {}
  function saveOpts() { try { localStorage.setItem(OPTS_KEY, JSON.stringify(opts)); } catch (e) {} }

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

  /* ---------- Registros ---------- */
  function addRecord(fields, silent) {
    var rec = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      isbn: fields.isbn || null,
      code: fields.code || null,
      price: fields.price == null ? null : fields.price,
      kind: fields.kind === 'T' ? 'T' : 'E', // E = Efectivo, T = Tarjeta
      exportedAt: null, // fecha y hora de exportación (vacío = aún no exportado)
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
    var e = 0, t = 0, untyped = 0, pending = 0, noMeta = 0;
    records.forEach(function (r) {
      if (!r.exportedAt) pending++;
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
    $('pendingNote').textContent = records.length === 0 ? ''
      : (pending === 0 ? 'Todos los registros están exportados.'
        : pending + (pending === 1 ? ' registro pendiente' : ' registros pendientes') + ' de exportar.') +
        (noMeta > 0 ? ' · ' + noMeta + ' sin título/autor.' : '');
    $('btnNew').disabled = pending === 0;
    $('btnMeta').disabled = noMeta === 0 || enriching;
    $('btnFull').disabled = records.length === 0;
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
    if (manual || field.value) return;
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

  // Un código de 6 dígitos leído por la cámara (OCR): pasa el campo a modo código con el valor ya puesto.
  function handleCode(code) {
    if (manual || field.value) return;
    if (!/^\d{6}$/.test(code)) return;
    var now = Date.now();
    if (code === lastVal && now - lastValT < 4000) return;
    lastVal = code; lastValT = now;
    manual = true;
    field.readOnly = false;
    field.maxLength = 6;
    field.placeholder = 'Código de 6 dígitos';
    field.value = code;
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
  $('isbnPrice').addEventListener('input', function () { $('isbnErr').textContent = ''; });
  $('kindBtn').addEventListener('click', function () {
    payKind = payKind === 'E' ? 'T' : 'E';
    paintPayKind();
  });

  $('isbnCard').addEventListener('submit', function (e) {
    e.preventDefault();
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
    var rec = addRecord(fields, true);
    if (rec) {
      field.value = '';
      $('isbnPrice').value = '';   // el precio vuelve a vacío (opcional)
      payKind = 'E';               // el pago vuelve a Efectivo
      paintPayKind();
      setScanMode();               // vuelve a escanear
      refreshEntry();
      toast('Libro añadido.');
      if (rec.isbn) fetchMeta(rec);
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
    $('cam').tabIndex = 0;
    scanning = true;
    if ('BarcodeDetector' in window) startNative(); else startFallback();
    ocrFailed = false;
    startOcr();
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
    stopOcr();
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

  /* ---------- Lectura de números por OCR (experimental) ----------
     Cuando la cámara está activa y no se lee ningún código de barras, se intenta leer texto en la imagen:
     - un ISBN impreso bajo las barras (13 dígitos con suma de control válida), o
     - un código de 6 dígitos escrito a mano.
     El resultado va al campo ISBN / Código y hay que pulsar Añadir, como siempre.
     La librería (Tesseract) está en la carpeta ocr/ y solo se carga con la cámara encendida. */
  var ocrWorker = null, ocrLoading = null, ocrTimer = null, ocrRunning = false, ocrFailed = false;
  var ocrCanvas = document.createElement('canvas');
  var ocrCtx = ocrCanvas.getContext('2d', { willReadFrequently: true });
  var ocrHist = { key: '', n: 0, t: 0 };

  function absUrl(p) { return new URL(p, location.href).href; }

  function loadOcr() {
    if (ocrWorker) return Promise.resolve(ocrWorker);
    if (ocrLoading) return ocrLoading;
    ocrLoading = (window.Tesseract ? Promise.resolve() : loadScript('ocr/tesseract.min.js')).then(function () {
      return Tesseract.createWorker('eng', 1, {
        workerPath: absUrl('ocr/worker.min.js'),
        corePath: absUrl('ocr/core'),
        langPath: absUrl('ocr/lang'),
        cacheMethod: 'none', gzip: true
      });
    }).then(function (w) {
      return w.setParameters({
        tessedit_char_whitelist: '0123456789',
        tessedit_pageseg_mode: '11',
        user_defined_dpi: '300'
      }).then(function () { ocrWorker = w; return w; });
    }).catch(function (e) { ocrLoading = null; ocrFailed = true; throw e; });
    return ocrLoading;
  }

  // Imagen para leer: solo la franja que se ve en la ventana de la cámara, en gris y con más contraste.
  function ocrFrame() {
    var vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return null;
    var ch = Math.min(vh, Math.round(vw * 3 / 8)), sy = Math.round((vh - ch) / 2);
    var sc = Math.min(1, 1280 / vw);
    ocrCanvas.width = Math.round(vw * sc); ocrCanvas.height = Math.round(ch * sc);
    try { ocrCtx.filter = 'grayscale(1) contrast(1.5)'; } catch (e) {}
    ocrCtx.drawImage(video, 0, sy, vw, ch, 0, 0, ocrCanvas.width, ocrCanvas.height);
    return ocrCanvas;
  }

  // Analiza el resultado del OCR: { isbn: '978…' | null, codes: [{ v, conf }], anyLong }.
  // Las líneas con exactamente 6 dígitos son candidatos a código manual; anyLong avisa de líneas largas (un ISBN a medio leer).
  function ocrParse(data) {
    var out = { isbn: null, codes: [], anyLong: false };
    var lines = (data && data.lines) || [];
    lines.forEach(function (line) {
      var ws = (line.words || []).filter(function (w) { return /\d/.test(w.text); });
      if (!ws.length) return;
      var digits = ws.map(function (w) { return w.text.replace(/\D/g, ''); }).join('');
      var conf = ws.reduce(function (s, w) { return s + (w.confidence || 0); }, 0) / ws.length;
      if (!out.isbn) {
        for (var k = 0; k + 13 <= digits.length; k++) {
          var cand = digits.substr(k, 13);
          if (L.isBookISBN(cand)) { out.isbn = cand; break; }
        }
      }
      if (!out.isbn) {
        // El primer dígito del ISBN va separado del resto bajo las barras y el OCR a veces lo pierde:
        // si salen 12 dígitos que empiezan por 78 o 79, se prueba con el 9 delante (la suma de control lo valida).
        for (var j = 0; j + 12 <= digits.length; j++) {
          var rest = digits.substr(j, 12);
          if (/^7[89]/.test(rest) && L.isBookISBN('9' + rest)) { out.isbn = '9' + rest; break; }
        }
      }
      if (digits.length >= 8) out.anyLong = true;
      if (digits.length === 6) out.codes.push({ v: digits, conf: conf });
    });
    return out;
  }

  // En directo solo se buscan ISBN impresos (se validan con su suma de control).
  function ocrHandle(data) {
    var p = ocrParse(data), now = Date.now();
    if (!p.isbn) { if (now - ocrHist.t > 2500) ocrHist = { key: '', n: 0, t: 0 }; return; }
    if (p.isbn === ocrHist.key && now - ocrHist.t < 2500) ocrHist.n++;
    else ocrHist = { key: p.isbn, n: 1, t: now };
    ocrHist.t = now;
    if (ocrHist.n < 2) return;
    ocrHist = { key: '', n: 0, t: 0 };
    handleScan(p.isbn);
  }


  /* ---------- Lectura por foto: toca la imagen de la cámara ----------
     Congela el fotograma, lo prepara de varias formas (gris con contraste y umbral adaptativo) y lo lee
     con varios modos del OCR. Gana el número de 6 dígitos que más veces se repite. */
  var photoBusy = false;

  function snapCanvas(maxW) {
    var vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return null;
    var ch = Math.min(vh, Math.round(vw * 3 / 8)), sy = Math.round((vh - ch) / 2);
    var sc = Math.min(1.6, maxW / vw);
    var c = document.createElement('canvas');
    c.width = Math.round(vw * sc); c.height = Math.round(ch * sc);
    c.getContext('2d').drawImage(video, 0, sy, vw, ch, 0, 0, c.width, c.height);
    return c;
  }

  function grayContrast(src) {
    var c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    var x = c.getContext('2d');
    try { x.filter = 'grayscale(1) contrast(1.6)'; } catch (e) {}
    x.drawImage(src, 0, 0);
    return c;
  }

  // Umbral adaptativo: un píxel es tinta si es bastante más oscuro que la media de su entorno.
  function adaptive(src) {
    var w = src.width, h = src.height;
    var img = src.getContext('2d').getImageData(0, 0, w, h), d = img.data;
    var g = new Float32Array(w * h), i, x, y;
    for (i = 0; i < w * h; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    var I = new Float64Array((w + 1) * (h + 1));
    for (y = 1; y <= h; y++) {
      var row = 0;
      for (x = 1; x <= w; x++) { row += g[(y - 1) * w + (x - 1)]; I[y * (w + 1) + x] = I[(y - 1) * (w + 1) + x] + row; }
    }
    var r = Math.max(12, Math.round(w / 14));
    for (y = 0; y < h; y++) {
      var y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (x = 0; x < w; x++) {
        var x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        var sum = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
        var mean = sum / ((x1 - x0) * (y1 - y0));
        var v = g[y * w + x] < mean * 0.82 ? 0 : 255;
        d[(y * w + x) * 4] = d[(y * w + x) * 4 + 1] = d[(y * w + x) * 4 + 2] = v; d[(y * w + x) * 4 + 3] = 255;
      }
    }
    var out = document.createElement('canvas'); out.width = w; out.height = h;
    out.getContext('2d').putImageData(img, 0, 0);
    return out;
  }

  function putRead(kind, value) {
    lastVal = value; lastValT = Date.now();
    if (kind === 'isbn') {
      setScanMode();
      field.value = value;
    } else {
      manual = true;
      field.readOnly = false; field.maxLength = 6; field.placeholder = 'Código de 6 dígitos';
      field.value = value;
    }
    refreshEntry();
    beep();
    var cam = $('cam');
    cam.classList.add('hit');
    setTimeout(function () { cam.classList.remove('hit'); }, 500);
  }

  async function photoRead() {
    if (photoBusy || !scanning || !stream) return;
    photoBusy = true;
    try { video.pause(); } catch (e) {}
    toast('Leyendo…');
    try {
      var w = await loadOcr();
      var src = snapCanvas(1600);
      if (!src) throw new Error('sin imagen');
      var A = grayContrast(src), B = adaptive(A);
      var passes = [[A, '11'], [A, '7'], [B, '11'], [B, '7'], [B, '6']];
      var isbn = null, tally = {};
      for (var i = 0; i < passes.length && !isbn; i++) {
        await w.setParameters({ tessedit_pageseg_mode: passes[i][1] });
        var r = await w.recognize(passes[i][0]);
        var p = ocrParse(r.data);
        if (p.isbn) { isbn = p.isbn; break; }
        if (!p.anyLong) p.codes.forEach(function (c) {
          var t = tally[c.v] || (tally[c.v] = { n: 0, conf: 0 });
          t.n++; t.conf += c.conf;
        });
      }
      try { await w.setParameters({ tessedit_pageseg_mode: '11' }); } catch (e) {}
      if (isbn) { putRead('isbn', isbn); toast('ISBN leído. Revisa y pulsa Añadir.'); }
      else {
        var best = null;
        Object.keys(tally).forEach(function (k) {
          if (!best || tally[k].n > tally[best].n || (tally[k].n === tally[best].n && tally[k].conf > tally[best].conf)) best = k;
        });
        if (best) { putRead('code', best); toast('Leído ' + best + '. Revisa los dígitos y pulsa Añadir.'); }
        else toast('No se pudo leer. Acerca los dígitos, con buena luz, y toca otra vez.');
      }
    } catch (e) {
      toast(ocrFailed ? 'No se pudo cargar el lector de números.' : 'No se pudo leer. Toca otra vez.');
    }
    try { if (stream) video.play(); } catch (e) {}
    photoBusy = false;
  }

  $('cam').addEventListener('click', function () { if (scanning) photoRead(); });
  $('cam').addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && scanning) { e.preventDefault(); photoRead(); } });

  function ocrTick() {
    ocrTimer = null;
    if (!scanning || !opts.ocr || ocrFailed) return;
    if (photoBusy || manual || field.value) { ocrTimer = setTimeout(ocrTick, 800); return; }
    loadOcr().then(function (w) {
      if (!scanning || !opts.ocr) return;
      var c = ocrFrame();
      if (!c) return;
      return w.recognize(c).then(function (r) { if (scanning && !photoBusy && !manual && !field.value) ocrHandle(r.data); });
    }).catch(function () {
      if (ocrFailed) toast('No se pudo cargar el lector de números. Se sigue leyendo solo el código de barras.');
    }).then(function () {
      if (scanning && opts.ocr && !ocrFailed) ocrTimer = setTimeout(ocrTick, 250);
    });
  }

  function startOcr() {
    if (!opts.ocr || ocrFailed || ocrTimer) return;
    ocrHist = { key: '', n: 0, t: 0 };
    ocrTimer = setTimeout(ocrTick, 600);
  }

  function stopOcr() {
    clearTimeout(ocrTimer); ocrTimer = null;
    var w = ocrWorker; ocrWorker = null; ocrLoading = null;
    if (w) { try { w.terminate(); } catch (e) {} }
  }

  $('optOcr').checked = opts.ocr;
  $('optOcr').addEventListener('change', function () {
    opts.ocr = this.checked; saveOpts();
    if (!opts.ocr) stopOcr(); else if (scanning) { ocrFailed = false; startOcr(); }
  });
  $('optShare').checked = opts.share;
  $('optShare').addEventListener('change', function () { opts.share = this.checked; saveOpts(); });

  /* ---------- Título y autor (Google Books, con Open Library de respaldo) ---------- */
  var enriching = false;

  function needsMeta(r) { return !!r.isbn && (!r.title || !r.author); }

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
    if (!rec || !rec.isbn) { box.hidden = true; return; }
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
    return lookupBook(rec.isbn).then(function (res) {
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
    if (opts.share) shareFile(name, blob);
  }

  // Abre el menú de compartir del móvil (WhatsApp, Telegram, Drive...) con el Excel adjunto.
  // El archivo ya se ha guardado en Descargas; si el navegador no puede compartir archivos, no hace nada.
  function shareFile(name, blob) {
    try {
      var file = new File([blob], name, { type: blob.type });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: name }).catch(function () {});
      }
    } catch (e) {}
  }

  function downloadXlsx(name, list) {
    try {
      download(name, new Blob([L.toXLSX(list)], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      }));
      return true;
    } catch (e) {
      toast('No se pudo generar el Excel.');
      return false;
    }
  }

  // Export Nuevos: solo los registros sin Fecha_Hora_Export. Todos reciben el mismo instante.
  $('btnNew').addEventListener('click', function () {
    var pend = records.filter(function (r) { return !r.exportedAt; });
    if (!pend.length) { toast('No hay registros nuevos.'); return; }
    var when = Date.now();
    var copy = pend.map(function (r) { return Object.assign({}, r, { exportedAt: when }); });
    if (!downloadXlsx('libros_nuevos_' + stamp() + '.xlsx', copy)) return;
    pend.forEach(function (r) { r.exportedAt = when; });
    save();
    renderList();
  });

  // Export Completo: todos los registros con todos los campos; no cambia su estado de exportación.
  $('btnFull').addEventListener('click', function () {
    if (!records.length) return;
    downloadXlsx('libros_completo_' + stamp() + '.xlsx', records);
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
