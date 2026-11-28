/* Funciones puras: validación ISBN, formato, CSV y XLSX (sin dependencias). */
(function (root) {
  'use strict';

  function validEAN13(s) {
    if (!/^\d{13}$/.test(s)) return false;
    var sum = 0;
    for (var i = 0; i < 12; i++) sum += Number(s[i]) * (i % 2 ? 3 : 1);
    return (10 - (sum % 10)) % 10 === Number(s[12]);
  }

  // Un ISBN-13 es un EAN-13 que empieza por 978 o 979.
  function isBookISBN(s) {
    return validEAN13(s) && /^97[89]/.test(s);
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function fmtDate(ts) {
    var d = new Date(ts);
    return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear();
  }

  function fmtTime(ts) {
    var d = new Date(ts);
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function fmtPrice(p) {
    return p == null ? '' : p.toFixed(2).replace('.', ',');
  }

  // Acepta "12", "12,5", "12.50". Vacío = sin precio.
  function parsePrice(str) {
    var t = String(str == null ? '' : str).trim().replace(',', '.');
    if (t === '') return { ok: true, value: null };
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return { ok: false, value: null };
    return { ok: true, value: parseFloat(t) };
  }

  // Columnas del Excel. "Libro" es texto (ISBN o código de 6 dígitos) y "Clave" indica de cuál de los dos se trata.
  var HEADERS = ['Libro', 'Clave', 'Libro_id', 'isbn', 'Precio_orig', 'Precio', 'Tipo', 'Título', 'Autor', 'Fecha', 'Hora', 'Fecha_Hora_Export'];

  // ISBN-13 a partir de un ISBN tal como viene en un Excel (con guiones, espacios, ISBN-10, 'x' minúscula...).
  // Devuelve '' si no es un ISBN-10 ni un ISBN-13/EAN-13 bien formado.
  function isbn13Of(raw) {
    var s = String(raw == null ? '' : raw).replace(/[\s-]/g, '').toUpperCase();
    if (/^\d{13}$/.test(s)) return validEAN13(s) ? s : '';
    if (/^\d{9}[\dX]$/.test(s)) {
      var sum = 0;
      for (var i = 0; i < 9; i++) sum += (10 - i) * Number(s[i]);
      sum += s[9] === 'X' ? 10 : Number(s[9]);
      if (sum % 11 !== 0) return '';
      var b = '978' + s.slice(0, 9), t = 0;
      for (var j = 0; j < 12; j++) t += Number(b[j]) * (j % 2 ? 3 : 1);
      return b + ((10 - (t % 10)) % 10);
    }
    return '';
  }

  function fmtDateTime(ts) { return fmtDate(ts) + ' ' + fmtTime(ts); }

  /* ---------- XLSX mínimo (zip sin compresión) ---------- */

  var crcTable = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function u16(n) { return [n & 255, (n >>> 8) & 255]; }
  function u32(n) { return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; }

  function zipStore(files) {
    var enc = new TextEncoder();
    var parts = [];
    var central = [];
    var offset = 0;

    files.forEach(function (f) {
      var name = enc.encode(f.name);
      var data = f.data;
      var crc = crc32(data);
      var local = [].concat(
        u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(0), u16(33),
        u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0)
      );
      parts.push(new Uint8Array(local), name, data);
      central.push({ name: name, crc: crc, size: data.length, offset: offset });
      offset += local.length + name.length + data.length;
    });

    var cdStart = offset;
    var cdSize = 0;
    central.forEach(function (c) {
      var hdr = [].concat(
        u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(33),
        u32(c.crc), u32(c.size), u32(c.size), u16(c.name.length),
        u16(0), u16(0), u16(0), u16(0), u32(0), u32(c.offset)
      );
      parts.push(new Uint8Array(hdr), c.name);
      cdSize += hdr.length + c.name.length;
    });

    parts.push(new Uint8Array([].concat(
      u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length),
      u32(cdSize), u32(cdStart), u16(0)
    )));

    var total = parts.reduce(function (s, p) { return s + p.length; }, 0);
    var out = new Uint8Array(total);
    var pos = 0;
    parts.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  }


  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function toXLSX(records) {
    var enc = new TextEncoder();
    var cols = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];

    function strCell(ref, v, style) {
      if (v == null || v === '') return '';
      return '<c r="' + ref + '" t="inlineStr"' + (style ? ' s="' + style + '"' : '') +
        '><is><t>' + esc(v) + '</t></is></c>';
    }

    var rows = [];
    rows.push('<row r="1">' + HEADERS.map(function (h, i) {
      return strCell(cols[i] + '1', h, 1);
    }).join('') + '</row>');

    records.forEach(function (r, idx) {
      var n = idx + 2;
      var priceOrig = r.priceOrig == null ? '' : '<c r="E' + n + '" s="2"><v>' + r.priceOrig + '</v></c>';
      var price = r.price == null ? '' : '<c r="F' + n + '" s="2"><v>' + r.price + '</v></c>';
      rows.push('<row r="' + n + '">' +
        strCell('A' + n, r.isbn || r.code) +
        strCell('B' + n, r.isbn ? 'ISBN' : 'ID') +
        strCell('C' + n, r.libroId) +
        strCell('D' + n, r.isbnInv) +
        priceOrig +
        price +
        strCell('G' + n, r.kind === 'E' || r.kind === 'T' ? r.kind : '') +
        strCell('H' + n, r.title) +
        strCell('I' + n, r.author) +
        strCell('J' + n, fmtDate(r.ts)) +
        strCell('K' + n, fmtTime(r.ts)) +
        strCell('L' + n, r.exportedAt ? fmtDateTime(r.exportedAt) : '') +
        '</row>');
    });

    var sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<cols><col min="1" max="1" width="18" customWidth="1"/><col min="2" max="2" width="8" customWidth="1"/>' +
      '<col min="3" max="3" width="10" customWidth="1"/><col min="4" max="4" width="18" customWidth="1"/>' +
      '<col min="5" max="5" width="12" customWidth="1"/><col min="6" max="6" width="10" customWidth="1"/>' +
      '<col min="7" max="7" width="7" customWidth="1"/><col min="8" max="8" width="40" customWidth="1"/>' +
      '<col min="9" max="9" width="28" customWidth="1"/><col min="10" max="10" width="12" customWidth="1"/>' +
      '<col min="11" max="11" width="10" customWidth="1"/><col min="12" max="12" width="20" customWidth="1"/></cols>' +
      '<sheetData>' + rows.join('') + '</sheetData></worksheet>';

    var styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="3">' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
      '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>';

    var files = [
      { name: '[Content_Types].xml', data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '</Types>') },
      { name: '_rels/.rels', data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>') },
      { name: 'xl/workbook.xml', data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="Libros" sheetId="1" r:id="rId1"/></sheets></workbook>') },
      { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>') },
      { name: 'xl/styles.xml', data: enc.encode(styles) },
      { name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheet) }
    ];

    return zipStore(files);
  }

  root.Libros = {
    validEAN13: validEAN13,
    isBookISBN: isBookISBN,
    fmtDate: fmtDate,
    fmtTime: fmtTime,
    fmtPrice: fmtPrice,
    parsePrice: parsePrice,
    isbn13Of: isbn13Of,
    fmtDateTime: fmtDateTime,
    toXLSX: toXLSX
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Libros;
})(typeof window !== 'undefined' ? window : globalThis);
