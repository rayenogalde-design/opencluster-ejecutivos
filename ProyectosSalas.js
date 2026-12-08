/* ProyectosSalas.js — pestaña «Proyectos» de StockSalasMultisensoriales.html (Rayen, 5-dic-2026).
   Una cotización que pasa a ser un proyecto seguro se trae acá para jugar con precios,
   instalación y arreglos, y cuadrar con el presupuesto de una licitación.
   REGLAS:
   · «Pasar a proyecto» NO descuenta stock y NO toca el CRM. Es solo para esta página.
   · Los proyectos se guardan SOLO en el computador de Rayen (este navegador) y en un archivo
     .json de su Drive que ella elige una vez. En este archivo NO hay ni un costo ni un proyecto:
     los costos de los productos se leen en vivo de los costos que ya usa la página
     (_costoLinea → _costoNetoDe), y el archivo de proyectos solo guarda lo que ella escribe.
   · Usa lo que ya existe en la página: STOCK_SM, FICHAS, SEPARADOS_BODEGA, la tabla de la
     OC 432, SALAS_CATALOGO, SALAS_OC, _smExtraerProductos, _costoLinea y la misma base
     IndexedDB donde se recuerda el archivo de costos. */
(function(){
  "use strict";

  // ── Valores de VENTA de instalación / transporte / capacitación por región ─────
  // Los mismos del Cotizador (CotizadorOpenCluster.html, SALA_COSTOS). Son precios de venta
  // netos, no costos: se usan como valor por defecto y ella los cambia en cada establecimiento.
  var INSTALACION_REGION = {
    "Arica y Parinacota": 3401000, "Tarapacá": 3249000, "Antofagasta": 3065000,
    "Atacama": 2044901, "Coquimbo": 1605000, "Valparaíso": 1163000,
    "Metropolitana": 1209000, "O'Higgins": 1465000, "Maule": 1593000,
    "Ñuble": 1921000, "Biobío": 2145000, "Araucanía": 2165000, "Los Ríos": 2593000,
    "Los Lagos": 2785000, "Aysén": 2765000, "Magallanes": 2825000
  };
  var REGIONES = Object.keys(INSTALACION_REGION);

  var LS_KEY = 'oct_salas_proyectos_v1';
  var HANDLE_KEY = 'proyectos_archivo';          // en la misma base donde se recuerda el de costos
  var NOMBRE_ARCHIVO = 'Proyectos de salas.json';
  var RUTA_SUGERIDA = 'G:\\Mi unidad\\Claude Code Backup\\Claude Files\\Proyectos de salas\\';

  var DATOS = { version: 1, proyectos: [] };
  var ABIERTO = null;           // id del proyecto que se está mirando
  var HANDLE = null;            // archivo del Drive elegido
  var ESTADO_ARCHIVO = '';      // texto del estado del archivo
  var _timerArchivo = null;

  // ── Utilidades ────────────────────────────────────────────────────────────
  function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function clp(n){ var v = Math.round(Number(n) || 0); return (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('es-CL'); }
  function miles(n){ return Math.round(Number(n) || 0).toLocaleString('es-CL'); }
  function pct(m, v){ if (!v) return '0,0%'; return (Math.round(m / v * 1000) / 10).toFixed(1).replace('.', ',') + '%'; }
  // "1.234.567", "$1.234.567", "1234567", "1234567,5" -> número. Vacío -> null.
  function num(txt){
    var s = String(txt == null ? '' : txt).replace(/[$\s]/g, '');
    if (!s) return null;
    s = s.replace(/\./g, '').replace(',', '.');
    var n = Number(s);
    return isFinite(n) ? n : null;
  }
  function nuevoId(){ return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function norm(s){ return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim(); }
  function g(name){ try { return (0, eval)(name); } catch(e){ return undefined; } }   // lee las variables del script principal

  // ── Guardado en el navegador ──────────────────────────────────────────────
  function cargarLocal(){
    try {
      var d = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      if (d && Array.isArray(d.proyectos)) DATOS = d;
    } catch(e){}
  }
  function guardar(){
    DATOS.guardado = new Date().toISOString();
    try { localStorage.setItem(LS_KEY, JSON.stringify(DATOS)); } catch(e){}
    programarArchivo();
  }

  // ── Archivo en el Drive (mismo patrón que el archivo de costos) ───────────
  function db(){ var f = g('_costosDB'); return f ? f() : Promise.reject(new Error('sin base')); }
  function handleLeer(){
    return db().then(function(base){
      return new Promise(function(res){
        var r = base.transaction('handles', 'readonly').objectStore('handles').get(HANDLE_KEY);
        r.onsuccess = function(){ res(r.result || null); };
        r.onerror = function(){ res(null); };
      });
    }).catch(function(){ return null; });
  }
  function handleGuardar(h){
    return db().then(function(base){
      return new Promise(function(res){
        var tx = base.transaction('handles', 'readwrite');
        tx.objectStore('handles').put(h, HANDLE_KEY);
        tx.oncomplete = function(){ res(true); };
        tx.onerror = function(){ res(false); };
      });
    }).catch(function(){ return false; });
  }
  function textoArchivo(){
    return JSON.stringify({ app: 'OpenCluster — Proyectos de salas', version: 1,
      guardado: new Date().toISOString(), proyectos: DATOS.proyectos }, null, 2);
  }
  async function escribir(h){
    var w = await h.createWritable();
    await w.write(textoArchivo());
    await w.close();
  }
  function hora(){ var d = new Date(); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function pintarEstadoArchivo(){
    var el = document.getElementById('proy-archivo-estado');
    if (el) el.innerHTML = ESTADO_ARCHIVO;
  }
  // Después de cada cambio: si el archivo ya tiene permiso, se guarda solo.
  function programarArchivo(){
    clearTimeout(_timerArchivo);
    if (!HANDLE) { ESTADO_ARCHIVO = 'Guardado en este computador. Todavía no elegiste tu archivo del Drive.'; pintarEstadoArchivo(); return; }
    _timerArchivo = setTimeout(async function(){
      try {
        var p = HANDLE.queryPermission ? await HANDLE.queryPermission({ mode: 'readwrite' }) : 'denied';
        if (p === 'granted') {
          await escribir(HANDLE);
          ESTADO_ARCHIVO = '<span class="px-ok">Guardado en tu archivo ' + esc(HANDLE.name || '') + ' a las ' + hora() + '</span>';
        } else {
          ESTADO_ARCHIVO = '<span class="px-pend">Hay cambios que no están en tu archivo. Aprieta «Guardar en mi archivo».</span>';
        }
      } catch(e){
        ESTADO_ARCHIVO = '<span class="px-pend">No pude guardar en tu archivo. Aprieta «Guardar en mi archivo».</span>';
      }
      pintarEstadoArchivo();
    }, 1200);
  }
  async function guardarEnArchivo(elegirOtro){
    try {
      if (!window.showSaveFilePicker) { descargarArchivo(); return; }
      if (!HANDLE || elegirOtro) {
        HANDLE = await window.showSaveFilePicker({ id: 'oct-proyectos-salas', suggestedName: NOMBRE_ARCHIVO,
          types: [{ description: 'Proyectos de salas', accept: { 'application/json': ['.json'] } }] });
        await handleGuardar(HANDLE);
      }
      var p = await HANDLE.queryPermission({ mode: 'readwrite' });
      if (p !== 'granted') p = await HANDLE.requestPermission({ mode: 'readwrite' });
      if (p !== 'granted') { ESTADO_ARCHIVO = '<span class="px-pend">No me diste permiso para escribir en el archivo.</span>'; pintarEstadoArchivo(); return; }
      await escribir(HANDLE);
      ESTADO_ARCHIVO = '<span class="px-ok">Guardado en tu archivo ' + esc(HANDLE.name || '') + ' a las ' + hora() + '</span>';
      pintarEstadoArchivo();
    } catch(e){ /* cerró el buscador de archivos */ }
  }
  function descargarArchivo(){
    var b = new Blob([textoArchivo()], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(b); a.download = NOMBRE_ARCHIVO;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 4000);
  }
  function aplicarTextoArchivo(texto){
    var d;
    try { d = JSON.parse(texto); } catch(e){ alert('Ese archivo no se pudo leer. Tiene que ser tu archivo de proyectos (.json).'); return false; }
    if (!d || !Array.isArray(d.proyectos)) { alert('Ese archivo no es un archivo de proyectos.'); return false; }
    if (DATOS.proyectos.length && !confirm('Se van a reemplazar los ' + DATOS.proyectos.length +
        ' proyecto(s) de este computador por los ' + d.proyectos.length + ' del archivo. ¿Sigo?')) return false;
    DATOS = { version: 1, proyectos: d.proyectos };
    ABIERTO = null;
    try { localStorage.setItem(LS_KEY, JSON.stringify(DATOS)); } catch(e){}
    return true;
  }
  async function abrirArchivo(){
    if (!window.showOpenFilePicker) { var inp = document.getElementById('proy-archivo-inp'); if (inp) inp.click(); return; }
    try {
      var hs = await window.showOpenFilePicker({ id: 'oct-proyectos-salas', multiple: false,
        types: [{ description: 'Proyectos de salas', accept: { 'application/json': ['.json'] } }] });
      if (!hs || !hs[0]) return;
      var f = await hs[0].getFile();
      if (!aplicarTextoArchivo(await f.text())) return;
      HANDLE = hs[0]; await handleGuardar(HANDLE);
      ESTADO_ARCHIVO = '<span class="px-ok">Abierto: ' + esc(HANDLE.name || '') + '. Los cambios se guardan en ese archivo.</span>';
      pintar();
    } catch(e){}
  }
  // Al entrar a la pestaña: si el archivo recordado es más nuevo que lo del navegador, se lee.
  async function leerArchivoRecordado(){
    var h = await handleLeer();
    if (!h) return;
    HANDLE = h;
    try {
      var p = h.queryPermission ? await h.queryPermission({ mode: 'readwrite' }) : 'denied';
      if (p !== 'granted') { ESTADO_ARCHIVO = 'Tu archivo es <b>' + esc(h.name || '') + '</b>. Para seguir guardando ahí, aprieta «Guardar en mi archivo» y dale permiso.'; pintarEstadoArchivo(); return; }
      var f = await h.getFile();
      var d = JSON.parse(await f.text());
      if (d && Array.isArray(d.proyectos) && (!DATOS.guardado || (d.guardado && d.guardado > DATOS.guardado))) {
        DATOS = { version: 1, proyectos: d.proyectos, guardado: d.guardado };
        try { localStorage.setItem(LS_KEY, JSON.stringify(DATOS)); } catch(e){}
        pintar();
      }
      ESTADO_ARCHIVO = '<span class="px-ok">Conectado a tu archivo ' + esc(h.name || '') + '. Cada cambio se guarda ahí.</span>';
      pintarEstadoArchivo();
    } catch(e){}
  }

  // ── Catálogo, precios, costos y stock (todo de lo que ya tiene la página) ───
  function catalogo(){ return window.SALAS_CATALOGO || {}; }
  function ocDe(sku){ var f = g('_ocDe'); return f ? f(sku) : ((window.SALAS_OC || {})[sku] || ''); }
  function claveNombre(n){ var f = g('_claveNombre'); return f ? f(n) : norm(n); }
  function stockSM(){ return g('STOCK_SM') || {}; }
  function hayCostos(){ var m = g('MIS_COSTOS'); return !!(m && Object.keys(m).length); }
  // Precio de lista NETO (sin redondear: el Cotizador trabaja igual) de un producto.
  function precioLista(sku, nombre, resVentaNeto){
    var c = catalogo()[sku];
    var pIva = c && c.p ? Number(c.p) : 0;
    if (!pIva) { var f = g('_precioPorNombre'); if (f) pIva = Number(f(nombre)) || 0; }
    if (pIva) return pIva / 1.19;
    return Number(resVentaNeto) || 0;
  }
  // Identifica un producto escrito en una cotización: SKU, código OC y precio de lista.
  function resolver(nombre, ocPedido){
    var key = claveNombre(nombre);
    var s = stockSM()[key] || null;
    var res = null, f = g('_costoLinea');
    try { if (f) res = f(nombre, s, ocPedido || ''); } catch(e){ res = null; }
    var sku = (s && s.sku) || (res && res.sku) || '';
    if (!sku) {   // por nombre en el catálogo
      var cat = catalogo(), kn = norm(nombre);
      Object.keys(cat).some(function(k){ if (norm(cat[k].n) === kn) { sku = k; return true; } return false; });
    }
    if (sku && !catalogo()[sku] && res && res.sku && catalogo()[res.sku]) sku = res.sku;
    var oc = ocPedido || (res && res.oc) || ocDe(sku);
    return { sku: sku, oc: oc, lista: precioLista(sku, nombre, res && res.ventaNeto) };
  }
  // Costo NETO unitario, en vivo, con la misma cuenta del resto de la página (_costoLinea).
  function costoUnit(l){
    var f = g('_costoLinea');
    if (!f || !hayCostos()) return 0;
    var st = stockSM()[claveNombre(l.nombre)];
    var s = (st && (!l.sku || st.sku === l.sku)) ? st : (l.sku ? { sku: l.sku } : st || null);
    try { var r = f(l.nombre, s, l.oc || ''); return Math.round(Number(r && r.costoNeto) || 0); } catch(e){ return 0; }
  }
  // Lo que llega en la OC 432: se lee de la tabla «Pedido 2º semestre» de la misma página.
  var _OC432 = null;
  function oc432(){
    if (_OC432) return _OC432;
    var m = {};
    var tb = document.getElementById('tbody-stock-pedido2');
    if (tb) Array.prototype.forEach.call(tb.querySelectorAll('tr'), function(tr){
      var nc = tr.querySelector('td.name'); if (!nc) return;
      var sku = nc.getAttribute('data-ficha') || '';
      var tds = Array.prototype.slice.call(tr.children);
      var i = tds.indexOf(nc);
      var q = tds[i + 2] ? parseInt(tds[i + 2].textContent.replace(/\D/g, ''), 10) || 0 : 0;
      if (sku && q) m[sku] = (m[sku] || 0) + q;
    });
    _OC432 = m;
    return m;
  }
  // Separado en bodega para las cotizaciones de ESTE proyecto: es suyo, así que vuelve a contar.
  function separadoPropio(proy){
    var nums = {}, out = {};
    proy.establecimientos.forEach(function(e){ if (e.cotizacion) nums[e.cotizacion] = 1; });
    (g('SEPARADOS_BODEGA') || []).forEach(function(x){
      if (x && x.sku && nums[x.cotizacion]) out[x.sku] = (out[x.sku] || 0) + (Number(x.cantidad) || 0);
    });
    return out;
  }
  function stockDe(l){
    var fichas = g('FICHAS') || {};
    var st = stockSM()[claveNombre(l.nombre)];
    var f = l.sku ? fichas[l.sku] : null;
    // Primero por nombre en el stock (igual que Comparar cotizaciones: la «Máquina de burbujas» de bodega es el «Pompas SHX» de la tarifa).
    var hoy = st ? Number(st.bodega) || 0 : (f && ('stockBodega' in f) ? Number(f.stockBodega) || 0 : 0);
    var llega = (l.sku && oc432()[l.sku]) || (st && st.sku && oc432()[st.sku]) || 0;
    return { hoy: hoy, llega: llega };
  }
  function claveStock(l){ return l.sku || ('n:' + claveNombre(l.nombre)); }
  function pedidoProyecto(proy){
    var m = {};
    proy.establecimientos.forEach(function(e){ e.productos.forEach(function(l){
      var k = claveStock(l); m[k] = (m[k] || 0) + (Number(l.cant) || 0);
    }); });
    return m;
  }
  function stockTag(l, proy, ped, sepProp){
    var s = stockDe(l);
    var propio = (l.sku && sepProp[l.sku]) || 0;
    var hoy = s.hoy + propio;
    var pide = ped[claveStock(l)] || 0;
    var cls, txt;
    if (hoy >= pide) { cls = 'ok'; txt = 'Sí'; }
    else if (hoy + s.llega >= pide) { cls = 'llega'; txt = 'Sí, con OC 432'; }
    else { cls = 'falta'; txt = 'No'; }
    var tit = 'El proyecto pide ' + pide + ' (sumando todos sus establecimientos) · disponible hoy ' + hoy +
      (propio ? ' (incluye ' + propio + ' ya separado para este proyecto)' : '') + ' · llega ' + s.llega + ' en la OC 432' +
      (cls === 'falta' ? ' · faltan ' + (pide - hoy - s.llega) : '');
    return '<span class="px-stk ' + cls + '" title="' + esc(tit) + '"><i aria-hidden="true"></i>' + txt + '</span>' +
      '<span class="px-stk-n">pide ' + pide + ' · hoy ' + hoy + (s.llega ? ' · llega ' + s.llega : '') + '</span>';
  }

  // ── Cuentas ───────────────────────────────────────────────────────────────
  function totalesEst(e){
    var t = { pVenta: 0, pCosto: 0, pSinCosto: 0, pVentaConCosto: 0, sVenta: 0, sCosto: 0, sSinCosto: 0, lineas: [] };
    e.productos.forEach(function(l){
      var cant = Number(l.cant) || 0, pu = Number(l.precioNeto) || 0, cu = costoUnit(l);
      var venta = cant * pu, costo = cant * cu;
      t.pVenta += venta;
      if (cu) { t.pCosto += costo; t.pVentaConCosto += venta; } else t.pSinCosto++;
      t.lineas.push({ l: l, cu: cu, venta: venta, costo: costo });
    });
    e.servicios.forEach(function(s){
      t.sVenta += Number(s.venta) || 0;
      if (s.costo === null || s.costo === undefined || s.costo === '') t.sSinCosto++;
      else t.sCosto += Number(s.costo) || 0;
    });
    t.pMargen = t.pVenta - t.pCosto;
    t.neto = t.pVenta + t.sVenta;
    t.costo = t.pCosto + t.sCosto;
    t.margen = t.neto - t.costo;
    return t;
  }
  function totalesProy(p){
    var t = { pVenta: 0, pCosto: 0, pSinCosto: 0, sVenta: 0, sCosto: 0, sSinCosto: 0, est: [] };
    p.establecimientos.forEach(function(e){
      var x = totalesEst(e);
      t.est.push(x);
      ['pVenta','pCosto','pSinCosto','sVenta','sCosto','sSinCosto'].forEach(function(k){ t[k] += x[k]; });
    });
    t.pMargen = t.pVenta - t.pCosto;
    t.neto = t.pVenta + t.sVenta;
    t.iva = Math.round(t.neto * 1.19) - Math.round(t.neto);
    t.conIva = Math.round(t.neto * 1.19);
    t.costo = t.pCosto + t.sCosto;
    t.margen = t.neto - t.costo;
    return t;
  }

  // ── Crear y modificar ─────────────────────────────────────────────────────
  function proy(id){ return DATOS.proyectos.find(function(p){ return p.id === id; }); }
  function crearProyecto(nombre){
    var p = { id: nuevoId(), nombre: String(nombre || 'Proyecto nuevo').trim(), tope: null,
              creado: new Date().toISOString(), establecimientos: [] };
    DATOS.proyectos.push(p); guardar();
    return p;
  }
  function servicioInstalacion(region, venta){
    return { id: nuevoId(), tipo: 'instalacion', desc: 'Instalación / transporte / capacitación',
             venta: venta != null ? venta : (INSTALACION_REGION[region] || 0), costo: null };
  }
  function regionPorValor(v){
    var r = REGIONES.filter(function(k){ return INSTALACION_REGION[k] === Number(v); });
    return r.length === 1 ? r[0] : '';
  }
  // ── Cómo se arma un establecimiento desde una cotización ──────────────────
  // codigoComo dice de dónde salió el código de cada producto (Rayen: «se cruza por código»):
  //   'crm' = códigos del CRM · 'json' = código guardado en el archivo del Cotizador ·
  //   'catalogo' = elegido del catálogo de salas · 'nombre' = cruzado por nombre, REVISAR.
  var _INV_OC = null;
  function skuDeOc(oc){
    if (!oc) return '';
    if (!_INV_OC) { _INV_OC = {}; var m = window.SALAS_OC || {}; Object.keys(m).forEach(function(s){ if (m[s] && !_INV_OC[m[s]]) _INV_OC[m[s]] = s; }); }
    var f = g('_ocASku'), a = f ? (f() || {})[oc] : '';
    return a || _INV_OC[oc] || '';
  }
  function nuevaLinea(nombre, cant, precioNeto, origenPrecio, ocPedido, codigoComo){
    var r = resolver(nombre, ocPedido);
    var skuOc = skuDeOc(ocPedido);
    var sku = skuOc || r.sku;
    return { id: nuevoId(), nombre: String(nombre || '').trim(), sku: sku, oc: ocPedido || r.oc,
             cant: Number(cant) || 1, precioNeto: precioNeto != null ? precioNeto : (skuOc ? precioLista(skuOc, nombre) : r.lista),
             origenPrecio: precioNeto != null ? origenPrecio : 'lista',
             codigoComo: ocPedido ? (codigoComo || 'crm') : (codigoComo || 'nombre') };
  }
  function lineaCatalogo(sku, cant){
    var c = catalogo()[sku] || {};
    return { id: nuevoId(), nombre: c.n || sku, sku: sku, oc: ocDe(sku), cant: Number(cant) || 1,
             precioNeto: c.p ? Number(c.p) / 1.19 : 0, origenPrecio: 'lista', codigoComo: 'catalogo' };
  }
  function agregarManual(p, nombre, region){
    var e = { id: nuevoId(), nombre: String(nombre || 'Establecimiento').trim(), cotizacion: '', origen: 'manual',
              region: region || '', productos: [], servicios: [servicioInstalacion(region)] };
    p.establecimientos.push(e); guardar();
    return e;
  }
  // Mapas nombre -> código OC, para dar a cada producto su código y no cruzarlo por nombre.
  function mapaCrm(c){
    var m = {}, f = g('_smExtraerProductos');
    if (c && c.codigos && f) f(c.productos, c.codigos).forEach(function(x){ if (x.oc) m[claveNombre(x.display)] = x.oc; });
    return m;
  }
  function mapaJson(j){
    var m = {};
    ((j && j.productos) || []).forEach(function(x){
      var cod = String(x.codigo || '').trim().toUpperCase();
      if (/^OC-\d{3,5}$/.test(cod)) m[claveNombre(x.nombre)] = cod;
    });
    return m;
  }
  function lineaCotizada(nombre, cant, precioNeto, origen, mapas){
    var k = claveNombre(nombre);
    if (mapas.crm[k]) return nuevaLinea(nombre, cant, precioNeto, origen, mapas.crm[k], 'crm');
    if (mapas.json[k]) return nuevaLinea(nombre, cant, precioNeto, origen, mapas.json[k], 'json');
    return nuevaLinea(nombre, cant, precioNeto, origen, '', 'nombre');
  }
  function tipoServicio(txt){
    var t = norm(txt);
    if (/pre.?instal/.test(t)) return 'preinstalacion';
    if (/instalacion\s*\/\s*transporte|instalacion y transporte|implementacion integral|transporte \/ capacitacion/.test(t)) return 'instalacion';
    return 'otro';
  }
  function estBase(c, num){
    return { id: nuevoId(), nombre: (c && c.institucion) || num, cotizacion: num, origen: 'cotizacion',
             fuente: '', archivo: '', region: '', netoCRM: c ? Number(c.neto) || 0 : 0,
             productos: [], servicios: [], avisos: [], cuadre: null };
  }
  // a) Desde el PDF de la cotización (lo que de verdad recibió el cliente).
  function estDesdePdf(c, num, d, archivo, mapas){
    var e = estBase(c, num);
    e.fuente = 'pdf'; e.archivo = archivo;
    d.productos.forEach(function(x){ e.productos.push(lineaCotizada(x.nombre, x.cant, (x.netoExacto || x.totalNeto) / (x.cant || 1), 'cotizado', mapas)); });
    d.items.forEach(function(it){
      var tipo = tipoServicio(it.texto);
      e.servicios.push({ id: nuevoId(), tipo: tipo, desc: it.texto, venta: it.monto, costo: null });
      if (tipo === 'instalacion' && !e.region) e.region = regionPorValor(it.monto);
    });
    var suma = d.subtotalProductos + d.items.reduce(function(a, b){ return a + b.monto; }, 0);
    e.cuadre = { doc: d.totalNeto, suma: Math.round(suma), dif: Math.round((d.totalNeto || 0) - suma) };
    var sumProd = d.productos.reduce(function(a, b){ return a + b.totalNeto; }, 0);
    if (Math.abs(sumProd - d.subtotalProductos) > 2) e.avisos.push('Los productos leídos suman ' + clp(sumProd) + ' y el PDF dice SUBTOTAL PRODUCTOS ' + clp(d.subtotalProductos) + ': falta o sobra ' + clp(d.subtotalProductos - sumProd) + '. Revisa los productos.');
    (d.avisos || []).forEach(function(a){ e.avisos.push(a); });
    return e;
  }
  // b) Desde el archivo del Cotizador.
  function estDesdeJson(c, num, j, archivo, mapas){
    var e = estBase(c, num);
    e.fuente = 'json'; e.archivo = archivo;
    if (!c) { var cli = j.cliente || {}; e.nombre = cli.institucion || cli.nombre || num || 'Establecimiento'; }
    (j.productos || []).forEach(function(x){
      var pr = Number(x.precio) || 0;
      e.productos.push(lineaCotizada(x.nombre, Number(x.cant) || 1, pr ? (x.modo === 'iva' ? pr / 1.19 : pr) : null, 'cotizado', mapas));
    });
    var sala = j.sala || {}, salaV = Number(sala.valor) || 0;
    if (salaV && sala.modo === 'iva') salaV = salaV / 1.19;
    if (sala.activa !== false && salaV) { e.servicios.push(servicioInstalacion('', salaV)); e.region = regionPorValor(salaV); }
    (Array.isArray(j.itemsAdicionales) ? j.itemsAdicionales : []).forEach(function(it){
      var v = Number(it.valor) || 0; if (it.modo === 'iva') v = v / 1.19;
      var txt = [it.nombre, it.desc].filter(Boolean).join(' -- ');
      var tipo = tipoServicio(txt); if (tipo === 'instalacion') tipo = 'otro';
      if (/pre.?instal|arreglo|pintura|tatami|cortina|enchufe/i.test(txt)) tipo = 'preinstalacion';
      e.servicios.push({ id: nuevoId(), tipo: tipo, desc: txt, venta: v, costo: null });
    });
    // Envío (estoy suponiendo cómo lo guarda el Cotizador: «propio» en valor, «courrier» en valorC).
    var env = j.envio || {}, ve = 0;
    if (env.tipo === 'propio') ve = Number(env.valor) || 0;
    if (env.tipo === 'courrier') { ve = Number(env.valorC) || 0; if (env.courrierModo === 'iva') ve = ve / 1.19; }
    if (ve > 0) e.servicios.push({ id: nuevoId(), tipo: 'otro', desc: 'Envío (' + (env.tipo === 'propio' ? 'logística propia' : 'courrier externo') + ')', venta: ve, costo: null });
    var sumProd = e.productos.reduce(function(a, l){ return a + l.cant * l.precioNeto; }, 0);
    if (c && Number(c.neto) && Math.abs(sumProd - Number(c.neto)) > 2)
      e.avisos.push('Los productos del archivo suman ' + clp(sumProd) + ' y el CRM dice ' + clp(c.neto) + ' (diferencia ' + clp(Number(c.neto) - sumProd) + '). Puede ser una versión distinta: revisa.');
    return e;
  }
  // c) Solo lo del CRM: precios de lista ajustados para que sumen el neto cotizado.
  function estDesdeCrm(c, num, mapas){
    var e = estBase(c, num);
    e.fuente = 'crm';
    var f = g('_smExtraerProductos');
    var prods = f ? f(c.productos, c.codigos) : [];
    prods.forEach(function(x){ e.productos.push(lineaCotizada(x.display, x.qty, null, 'lista', mapas)); });
    var lista = e.productos.reduce(function(a, l){ return a + l.cant * (Number(l.precioNeto) || 0); }, 0);
    var neto = Number(c.neto) || 0;
    if (neto && lista) {
      var k = neto / lista;
      e.productos.forEach(function(l){ l.precioNeto = (Number(l.precioNeto) || 0) * k; l.origenPrecio = 'ajustado'; });
    }
    var transp = Number(c.transporte) || 0;
    if (transp) { e.servicios.push(servicioInstalacion('', transp)); e.region = regionPorValor(transp); }
    e.avisos.push('Sin detalle de precios ni adicionales: no encontré el PDF ni el archivo del Cotizador. Los precios son los de lista ajustados al neto del CRM' + (neto ? ' (' + clp(neto) + ')' : '') + '. Revisa.');
    return e;
  }

  // ── La carpeta de cotizaciones (se elige una vez; el permiso se recuerda) ──
  var CARPETA_KEY = 'proyectos_carpeta';
  var CARPETA = null, _INDICE = null;
  function idbGet(k){
    return db().then(function(base){ return new Promise(function(res){
      var r = base.transaction('handles', 'readonly').objectStore('handles').get(k);
      r.onsuccess = function(){ res(r.result || null); }; r.onerror = function(){ res(null); };
    }); }).catch(function(){ return null; });
  }
  function idbPut(k, v){
    return db().then(function(base){ return new Promise(function(res){
      var tx = base.transaction('handles', 'readwrite'); tx.objectStore('handles').put(v, k);
      tx.oncomplete = function(){ res(true); }; tx.onerror = function(){ res(false); };
    }); }).catch(function(){ return false; });
  }
  async function carpeta(pedir, elegirOtra){
    var h = elegirOtra ? null : (CARPETA || await idbGet(CARPETA_KEY));
    if (h) {
      var perm = h.queryPermission ? await h.queryPermission({ mode: 'read' }) : 'granted';
      if (perm !== 'granted' && pedir && h.requestPermission) perm = await h.requestPermission({ mode: 'read' });
      if (perm === 'granted') { if (CARPETA !== h) _INDICE = null; CARPETA = h; return h; }
      if (!pedir) { CARPETA = null; return null; }
    }
    if (pedir && window.showDirectoryPicker) {
      try {
        h = await window.showDirectoryPicker({ id: 'oct-clientes', mode: 'read' });
        await idbPut(CARPETA_KEY, h); CARPETA = h; _INDICE = null; return h;
      } catch(e){ return null; }
    }
    return null;
  }
  async function nombreCarpetaRecordada(){ var h = CARPETA || await idbGet(CARPETA_KEY); return h ? h.name : ''; }
  // Recorre la carpeta (y sus subcarpetas, hasta 4 niveles) y anota los PDF y JSON por número.
  async function indice(dir){
    if (_INDICE) return _INDICE;
    var ix = { pdf: {}, json: {} };
    async function paso(d, nivel){
      for await (var par of d.entries()) {
        var nom = par[0], h = par[1];
        if (h.kind === 'directory') { if (nivel < 4) await paso(h, nivel + 1); continue; }
        var m;
        if (/\.pdf$/i.test(nom) && (m = nom.match(/^([A-Za-z0-9]+(?:-[A-Za-z0-9]+)+)(?=[ _.])/))) (ix.pdf[m[1].toUpperCase()] = ix.pdf[m[1].toUpperCase()] || []).push(h);
        else if (/\.json$/i.test(nom) && (m = nom.match(/^Cotizacion_([A-Za-z0-9]+(?:-[A-Za-z0-9]+)+)(?=[_.])/i))) (ix.json[m[1].toUpperCase()] = ix.json[m[1].toUpperCase()] || []).push(h);
      }
    }
    await paso(dir, 0);
    _INDICE = ix;
    return ix;
  }
  // El más reciente cuando hay varios del mismo número (reemplazos).
  async function masReciente(lista){
    var mejor = null, f0 = null;
    for (var i = 0; i < (lista || []).length; i++) {
      try { var f = await lista[i].getFile(); if (!f0 || f.lastModified > f0.lastModified) { f0 = f; mejor = lista[i]; } } catch(e){}
    }
    return f0 ? { h: mejor, file: f0 } : null;
  }

  // ── Leer el PDF (pdf.js, se carga solo cuando hace falta) ─────────────────
  var PDFJS_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@2.16.105/build/pdf.min.js';
  var PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@2.16.105/build/pdf.worker.min.js';
  var _pdfProm = null;
  function cargarPdfJs(){
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (_pdfProm) return _pdfProm;
    _pdfProm = new Promise(function(res, rej){
      var s = document.createElement('script'); s.src = PDFJS_URL; s.async = true;
      s.onload = function(){ if (!window.pdfjsLib) return rej(new Error('no cargó')); window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; res(window.pdfjsLib); };
      s.onerror = function(){ _pdfProm = null; rej(new Error('sin conexión para leer el PDF')); };
      document.head.appendChild(s);
    });
    return _pdfProm;
  }
  async function textoPdf(buf){
    var lib = await cargarPdfJs();
    var doc = await lib.getDocument({ data: new Uint8Array(buf) }).promise;
    var pags = [];
    for (var i = 1; i <= doc.numPages; i++) {
      var pg = await doc.getPage(i);
      var tc = await pg.getTextContent();
      pags.push(tc.items.filter(function(it){ return it.str && it.str.trim(); })
        .map(function(it){ return { s: it.str, x: it.transform[4], y: it.transform[5], w: it.width || 0, h: it.height || 0 }; }));
    }
    return pags;
  }
  function monto(s){ return Number(String(s).replace(/[^\d]/g, '')) || 0; }
  // Lee la cotización por POSICIÓN: renglones por altura; montos de la columna derecha en orden.
  // Valida: productos = SUBTOTAL PRODUCTOS y subtotal + instalación + adicionales = TOTAL NETO.
  function parsearPdf(pags){
    var res = { productos: [], subtotalProductos: 0, items: [], totalNeto: 0, avisos: [] };
    // pdf.js entrega pedazos sueltos («$» y «21.569.228», «Cant» y «.»): se juntan los que van pegados.
    pags = pags.map(function(items){
      var ord = items.filter(function(i){ return i.s.trim(); }).sort(function(a, b){ return b.y - a.y || a.x - b.x; });
      var out = [];
      ord.forEach(function(it){
        var u = out.length ? out[out.length - 1] : null;
        if (u && Math.abs(u.y - it.y) <= 1.5 && it.x - (u.x + u.w) <= 1.5 && it.x >= u.x) { u.s += it.s.trim(); u.w = it.x + it.w - u.x; u.h = Math.max(u.h || 0, it.h || 0); }
        else out.push({ s: it.s.trim(), x: it.x, y: it.y, w: it.w, h: it.h || 0 });
      });
      return out;
    });
    function renglones(items){
      var ord = items.slice().sort(function(a, b){ return b.y - a.y || a.x - b.x; });
      var out = [];
      ord.forEach(function(it){
        var r = out.length ? out[out.length - 1] : null;
        if (r && Math.abs(r.y - it.y) <= 3) r.items.push(it); else out.push({ y: it.y, items: [it] });
      });
      out.forEach(function(r){ r.items.sort(function(a, b){ return a.x - b.x; }); r.txt = r.items.map(function(i){ return i.s; }).join(' ').replace(/\s+/g, ' ').trim(); });
      return out;
    }
    // Productos, por columnas: la fila de números (Cant. · Neto un. · Total Neto · Total IVA) puede
    // quedar más abajo que el nombre (cuando el producto trae descripción). El nombre es el texto de
    // letra grande entre la fila de números anterior y la suya; la descripción (letra chica) se salta.
    var RUIDO = /^(raz[oó]n social|rut:|direcci[oó]n|giro:|rayen|ro |departamento comercial|imagen referencial|p[aá]g \d)/i;
    var RX_NUM = /^(\d+)\s+\$\s?([\d.]+)\s+\$\s?([\d.]+)\s+\$\s?([\d.]+)$/;
    var pagSub = -1, ySub = 0;
    for (var pi = 0; pi < pags.length && pagSub < 0; pi++) {
      var rr = renglones(pags[pi]);
      var cab = null, cantX = 0;
      rr.forEach(function(r){ if (!cab && /Producto/.test(r.txt) && /Cant\./.test(r.txt)) { cab = r; r.items.forEach(function(i){ if (/^Cant/.test(i.s)) cantX = i.x; }); } });
      var fin = null;
      rr.forEach(function(r){ if (!fin && /SUBTOTAL PRODUCTOS/i.test(r.txt)) fin = r; });
      if (fin) { pagSub = pi; ySub = fin.y; }
      if (!cab || !cantX) continue;
      var filas = [], nombres = [];
      rr.forEach(function(r){
        if (r.y >= cab.y - 1 || (fin && r.y <= fin.y + 1)) return;
        var der = r.items.filter(function(i){ return i.x >= cantX - 15; });
        var izq = r.items.filter(function(i){ return i.x < cantX - 15; });
        var tIzq = izq.map(function(i){ return i.s; }).join(' ').replace(/\s+/g, ' ').trim();
        var m = der.map(function(i){ return i.s; }).join(' ').replace(/\s+/g, ' ').trim().match(RX_NUM);
        var hIzq = izq.reduce(function(a, i){ return Math.max(a, i.h || 0); }, 0);
        if (m) filas.push({ y: r.y, cant: Number(m[1]) || 1, netoUn: monto(m[2]), totalNeto: monto(m[3]), totalIva: monto(m[4]),
                            h: der.reduce(function(a, i){ return Math.max(a, i.h || 0); }, 0), izq: tIzq, hIzq: hIzq });
        if (tIzq && !RUIDO.test(tIzq)) nombres.push({ y: r.y, txt: tIzq, h: hIzq });
      });
      var techo = cab.y;
      filas.forEach(function(f){
        var nom = nombres.filter(function(n){ return n.y < techo - 0.5 && n.y >= f.y - 1 && (!f.h || !n.h || n.h >= f.h - 0.6); })
          .map(function(n){ return n.txt; }).join(' ').replace(/\s+/g, ' ').trim();
        if (!nom) nom = f.izq || 'Producto sin nombre';
        var p = { nombre: nom, cant: f.cant, netoUn: f.netoUn, totalNeto: f.totalNeto, totalIva: f.totalIva };
        // El Cotizador parte del precio con IVA: el neto exacto es ese / 1,19 (así la suma da el subtotal justo).
        p.netoExacto = Math.abs(p.totalIva / 1.19 - p.totalNeto) < 1 ? p.totalIva / 1.19 : p.totalNeto;
        res.productos.push(p);
        techo = f.y;
      });
    }
    if (pagSub < 0) { res.avisos.push('No encontré «SUBTOTAL PRODUCTOS» en el PDF.'); return res; }
    var items = pags[pagSub];
    var montos = items.filter(function(it){ return /^\$\s?[\d.]+$/.test(it.s.trim()) && it.y <= ySub + 3; })
      .sort(function(a, b){ return b.y - a.y; }).map(function(it){ return monto(it.s); });
    var rs = renglones(items).filter(function(r){ return r.y <= ySub + 3; });
    var etiquetas = [], dentro = false;
    rs.forEach(function(r){
      var txt = r.items.filter(function(i){ return !/^\$\s?[\d.]+$/.test(i.s.trim()); }).map(function(i){ return i.s; }).join(' ').replace(/\s+/g, ' ').trim();
      if (/SUBTOTAL PRODUCTOS/i.test(txt)) { dentro = true; return; }
      if (!dentro) return;
      if (/^TOTAL NETO/i.test(txt)) { dentro = false; return; }
      if (!txt) return;
      if (/ [—–-]{1,2} /.test(txt) || !etiquetas.length) etiquetas.push(txt); else etiquetas[etiquetas.length - 1] += ' ' + txt;
    });
    res.subtotalProductos = montos[0] || 0;
    // TOTAL NETO = el primer monto que es igual a la suma de los anteriores.
    var j = -1, acum = montos[0] || 0;
    for (var k = 1; k < montos.length; k++) { if (Math.abs(montos[k] - acum) <= 2 && k > 0) { j = k; break; } acum += montos[k]; }
    if (j < 0) {
      j = etiquetas.length + 1;
      res.avisos.push('Los montos del PDF no cuadran entre sí: revisa la instalación y los adicionales.');
    }
    res.totalNeto = montos[j] || 0;
    var mItems = montos.slice(1, j);
    if (mItems.length !== etiquetas.length) res.avisos.push('Leí ' + mItems.length + ' montos y ' + etiquetas.length + ' descripciones en los servicios del PDF: revisa a qué corresponde cada uno.');
    mItems.forEach(function(v, i){ res.items.push({ texto: etiquetas[i] || ('Ítem adicional ' + (i + 1)), monto: v }); });
    return res;
  }

  // ── Agregar cotizaciones a un proyecto (PDF → archivo del Cotizador → CRM) ─
  function netoEst(e){
    return e.productos.reduce(function(a, l){ return a + (Number(l.cant) || 0) * (Number(l.precioNeto) || 0); }, 0) +
      e.servicios.reduce(function(a, s){ return a + (Number(s.venta) || 0); }, 0);
  }
  function fechaCorta(ms){ var d = new Date(ms); return d.getDate() + "-" + (d.getMonth() + 1) + "-" + d.getFullYear(); }
  // Orden: 1) archivo del Cotizador (datos exactos y, a veces, códigos) · 2) PDF · 3) CRM.
  // Si hay archivo y PDF y no suman lo mismo, manda el más reciente y se avisa la diferencia.
  async function construirEst(num, c, ix, avance){
    var mapas = { crm: mapaCrm(c), json: {} };
    var j = null, rj = null, d = null, rp = null;
    if (ix && ix.json[num]) {
      rj = await masReciente(ix.json[num]);
      if (rj) { try { j = JSON.parse(await rj.file.text()); mapas.json = mapaJson(j); } catch(e){ j = null; } }
    }
    if (ix && ix.pdf[num]) {
      rp = await masReciente(ix.pdf[num]);
      if (rp) {
        try {
          if (avance) avance("Leyendo el PDF de " + num + "…");
          d = parsearPdf(await textoPdf(await rp.file.arrayBuffer()));
          if (!d.productos.length) d = null;
        } catch(e){ d = null; console.warn("No pude leer el PDF de", num, e); }
      }
    }
    if (j && (j.productos || []).length) {
      var ej = estDesdeJson(c, num, j, rj.file.name, mapas);
      if (!d) return ej;
      var tj = Math.round(netoEst(ej));
      if (Math.abs(tj - d.totalNeto) <= 2) { ej.cuadre = { doc: d.totalNeto, suma: tj, dif: d.totalNeto - tj, contra: rp.file.name }; return ej; }
      var pdfNuevo = rp.file.lastModified > rj.file.lastModified;
      var aviso = "El archivo del Cotizador (" + fechaCorta(rj.file.lastModified) + ") suma " + clp(tj) + " neto y el PDF (" + fechaCorta(rp.file.lastModified) + ") dice " + clp(d.totalNeto) +
        " (diferencia " + clp(Math.abs(tj - d.totalNeto)) + "). Usé el más reciente: " + (pdfNuevo ? "el PDF" : "el archivo del Cotizador") + ". Revisa.";
      var e2 = pdfNuevo ? estDesdePdf(c, num, d, rp.file.name, mapas) : ej;
      e2.avisos.unshift(aviso);
      return e2;
    }
    if (d) return estDesdePdf(c, num, d, rp.file.name, mapas);
    if (c) return estDesdeCrm(c, num, mapas);
    return null;
  }
  async function agregarCotizaciones(p, nums, avance){
    var lista = g('COTIZ_SM_TODAS') || [];
    var dir = await carpeta(false), ix = null;
    if (dir) { try { if (avance) avance('Buscando los PDF en tu carpeta…'); ix = await indice(dir); } catch(e){ ix = null; } }
    var nuevos = [];
    for (var i = 0; i < nums.length; i++) {
      var num = nums[i], c = lista.find(function(x){ return x.cotizacion === num; }) || null;
      if (avance) avance('Trayendo ' + num + ' (' + (i + 1) + ' de ' + nums.length + ')…');
      var e = await construirEst(num, c, ix, avance);
      if (e) { if (!dir) e.avisos.unshift('No tengo acceso a tu carpeta de cotizaciones, así que no pude leer el PDF.'); p.establecimientos.push(e); nuevos.push(e); }
    }
    guardar();
    return nuevos;
  }
  // Compatibilidad: «Pasar a proyecto» desde Comparar cotizaciones usa lo mismo.
  function agregarDesdeCotizacion(p, c){ return agregarCotizaciones(p, [c.cotizacion]); }
  function agregarDesdeJson(p, j){
    var e = estDesdeJson(null, j.num || '', j, 'archivo elegido', { crm: {}, json: mapaJson(j) });
    e.origen = 'cotizacion'; p.establecimientos.push(e); guardar();
    return e;
  }
  function enQueProyecto(num){
    var out = null;
    DATOS.proyectos.some(function(p){ return p.establecimientos.some(function(e){ if (e.cotizacion === num) { out = p; return true; } return false; }); });
    return out;
  }
  function buscarEst(id){
    var r = null;
    DATOS.proyectos.some(function(p){ return p.establecimientos.some(function(e){ if (e.id === id) { r = { p: p, e: e }; return true; } return false; }); });
    return r;
  }

  // ── Pintar ────────────────────────────────────────────────────────────────
  var SVG_X = '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  var SVG_ATRAS = '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M12.5 4.5L7 10l5.5 5.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var SVG_BAJAR = '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 3v9m0 0l-3.5-3.5M10 12l3.5-3.5M4 16h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function cont(){ return document.getElementById('proy-cont'); }
  function barraArchivo(){
    return '<div class="px-archivo">' +
      '<div class="px-archivo-txt"><span class="px-archivo-t">Tu archivo de proyectos</span>' +
        '<span id="proy-archivo-estado" class="px-archivo-estado">' + ESTADO_ARCHIVO + '</span></div>' +
      '<div class="px-archivo-acc">' +
        '<button type="button" class="px-btn" data-pa="guardar-archivo">Guardar en mi archivo</button>' +
        '<button type="button" class="px-btn px-btn-sec" data-pa="abrir-archivo">Abrir archivo</button>' +
        '<button type="button" class="px-btn px-btn-sec" data-pa="otro-archivo">Guardar en otro</button>' +
      '</div>' +
      '<input type="file" id="proy-archivo-inp" accept=".json,application/json" hidden />' +
    '</div>';
  }
  function cajaSinCostos(){
    if (hayCostos()) return '';
    return '<div class="px-aviso">' +
      '<p><b>No hay costos cargados.</b> Sin ellos no puedo calcular el margen. Recarga la página con Ctrl+Shift+R; si sigue igual, cárgalos aquí.</p>' +
      '<div class="px-archivo-acc"><button type="button" class="px-btn" id="costos-cargar">Cargar mis costos</button>' +
      '<button type="button" class="px-btn px-btn-sec" id="costos-ruta">Copiar las rutas</button></div>' +
      '<input type="file" id="costos-archivo" accept=".txt,.tsv,.csv,.html,.htm" multiple hidden />' +
      '<div id="costos-estado" class="costos-estado"></div>' +
    '</div>';
  }
  var _timerCot = null;
  function esperarCotizaciones(){
    if (_timerCot) return;
    _timerCot = setInterval(function(){
      var l = g('COTIZ_SM_TODAS') || [];
      var panel = document.getElementById('panel-stock-proyectos');
      if (l.length) { clearInterval(_timerCot); _timerCot = null; repintarSelector(); }
      else if (!panel || !panel.classList.contains('active')) { clearInterval(_timerCot); _timerCot = null; }
    }, 1500);
  }
  function pintar(){
    var c = cont(); if (!c) return;
    if (!(g('COTIZ_SM_TODAS') || []).length) esperarCotizaciones();
    if (!SEL_CARPETA) nombreCarpetaRecordada().then(function(n){ if (n && !SEL_CARPETA) { SEL_CARPETA = n; var el = document.querySelector('.px-sel-carpeta'); if (el) pintar(); } });
    var p = ABIERTO ? proy(ABIERTO) : null;
    var y = window.scrollY;
    c.innerHTML = '<div class="px">' + cajaSinCostos() + (p ? vistaProyecto(p) : vistaLista()) + barraArchivo() + '</div>';
    window.scrollTo(0, y);
    if (!hayCostos()) {
      var w = g('_wireCargarCostos'); if (w) try { w(); } catch(e){}
      esperarCostos();
    }
  }
  var _timerCostos = null;
  function esperarCostos(){
    clearInterval(_timerCostos);
    _timerCostos = setInterval(function(){
      if (hayCostos()) { clearInterval(_timerCostos); pintar(); }
      var panel = document.getElementById('panel-stock-proyectos');
      if (!panel || !panel.classList.contains('active')) clearInterval(_timerCostos);
    }, 1500);
  }
  function vistaLista(){
    var filas = DATOS.proyectos.map(function(p){
      var t = totalesProy(p);
      return '<tr>' +
        '<td data-l="Proyecto" class="px-td-nombre"><button type="button" class="px-link" data-pa="abrir" data-id="' + p.id + '">' + esc(p.nombre) + '</button></td>' +
        '<td data-l="Establecimientos" class="n">' + p.establecimientos.length + '</td>' +
        '<td data-l="Venta neta" class="n">' + clp(t.neto) + '</td>' +
        '<td data-l="Margen" class="n px-pos' + (t.margen < 0 ? ' px-neg' : '') + '">' + clp(t.margen) + '</td>' +
        '<td data-l="Margen %" class="n px-pos' + (t.margen < 0 ? ' px-neg' : '') + '">' + pct(t.margen, t.neto) + '</td>' +
        '<td class="px-td-acc"><button type="button" class="px-btn px-btn-sec" data-pa="abrir" data-id="' + p.id + '">Abrir</button>' +
          '<button type="button" class="px-btn px-btn-sec" data-pa="renombrar" data-id="' + p.id + '">Renombrar</button>' +
          '<button type="button" class="px-btn px-btn-sec px-btn-peligro" data-pa="borrar" data-id="' + p.id + '">Borrar</button></td>' +
      '</tr>';
    }).join('');
    return '<div class="px-lista-cab"><h3 class="px-h3">Tus proyectos</h3>' +
      '<button type="button" class="px-btn" data-pa="nuevo">Nuevo proyecto</button></div>' +
      (DATOS.proyectos.length
        ? '<div class="px-wrap"><table class="px-t px-t-lista"><thead><tr><th>Proyecto</th><th class="n">Establecimientos</th>' +
          '<th class="n">Venta neta</th><th class="n">Margen</th><th class="n">Margen %</th><th><span class="px-oculto">Acciones</span></th></tr></thead><tbody>' + filas + '</tbody></table></div>'
        : '<div class="px-vacio"><p class="px-vacio-t">Todavía no tienes proyectos.</p>' +
          '<p>Crea uno con «Nuevo proyecto», o ve a «Comparar cotizaciones», marca una cotización y aprieta «Pasar a proyecto».</p></div>');
  }
  function opcionesRegion(sel){
    return '<option value="">Elige la región</option>' + REGIONES.map(function(r){
      return '<option value="' + esc(r) + '"' + (r === sel ? ' selected' : '') + '>' + esc(r) + '</option>';
    }).join('');
  }
  function celdaNum(valor, attrs, cls, etiqueta){
    return '<input type="text" inputmode="numeric" class="px-in ' + (cls || '') + '" value="' +
      (valor === null || valor === undefined || valor === '' ? '' : miles(valor)) + '" ' + attrs +
      (etiqueta ? ' aria-label="' + esc(etiqueta) + '"' : '') + ' />';
  }
  function origenTxt(e){
    if (e.fuente === 'pdf') return 'Cotización ' + esc(e.cotizacion) + ' · leída del PDF «' + esc(e.archivo) + '»';
    if (e.fuente === 'json') return 'Cotización ' + esc(e.cotizacion) + ' · leída del archivo del Cotizador «' + esc(e.archivo) + '»';
    if (e.fuente === 'crm') return 'Cotización ' + esc(e.cotizacion) + ' · solo con lo que guarda el CRM';
    if (e.origen === 'cotizacion') return 'Cotización ' + esc(e.cotizacion) + ' del CRM';
    if (e.origen === 'json') return 'Archivo del Cotizador' + (e.cotizacion ? ' ' + esc(e.cotizacion) : '');
    return 'Agregado a mano';
  }
  function stockResumen(p){
    var ped = pedidoProyecto(p), sepProp = separadoPropio(p);
    var nNo = 0, nTot = 0, vistos = {};
    p.establecimientos.forEach(function(e){ e.productos.forEach(function(l){
      var k = claveStock(l); if (vistos[k]) return; vistos[k] = 1; nTot++;
      var s = stockDe(l); if (s.hoy + ((l.sku && sepProp[l.sku]) || 0) + s.llega < ped[k]) nNo++;
    }); });
    return { ped: ped, sepProp: sepProp, nNo: nNo, nTot: nTot };
  }
  function cifra(et, valor, extra, cls){
    return '<div class="px-cifra ' + (cls || '') + '"><span class="px-cifra-et">' + et + '</span>' +
      '<span class="px-cifra-v">' + valor + '</span>' + (extra ? '<span class="px-cifra-x">' + extra + '</span>' : '') + '</div>';
  }
  // Gráfico propio: una barra por establecimiento (costo + margen = venta neta) y el medidor del tope.
  function grafico(p, t){
    if (!p.establecimientos.length) return '';
    var max = 0;
    t.est.forEach(function(x){ if (x.neto > max) max = x.neto; });
    var filas = t.est.map(function(x, i){
      var e = p.establecimientos[i];
      var anchoTot = max ? (x.neto / max * 100) : 0;
      var costoPct = x.neto > 0 ? Math.min(100, x.costo / x.neto * 100) : 0;
      var neg = x.margen < 0;
      return '<div class="px-g-fila">' +
        '<a class="px-g-nom" href="#proy-est-' + e.id + '">' + esc(e.nombre) + '</a>' +
        '<div class="px-g-pista" role="img" aria-label="' + esc(e.nombre + ': venta neta ' + clp(x.neto) + ', costo ' + clp(x.costo) + ', margen ' + clp(x.margen)) + '">' +
          '<div class="px-g-barra" style="width:' + anchoTot.toFixed(2) + '%">' +
            '<span class="px-g-costo" style="width:' + (neg ? 100 : costoPct).toFixed(2) + '%"></span>' +
            (neg ? '' : '<span class="px-g-margen" style="width:' + (100 - costoPct).toFixed(2) + '%"></span>') +
          '</div></div>' +
        '<span class="px-g-v">' + clp(x.neto) + '</span>' +
        '<span class="px-g-p' + (neg ? ' px-neg' : '') + '">' + pct(x.margen, x.neto) + '</span>' +
      '</div>';
    }).join('');
    var tope = '';
    if (p.tope) {
      var tp = Number(p.tope), tot = t.conIva, esc_ = Math.max(tp, tot) || 1;
      var pasa = tot > tp;
      tope = '<div class="px-medidor">' +
        '<div class="px-medidor-cab"><span>Total c/IVA contra el tope</span><span class="' + (pasa ? 'px-neg' : 'px-pos') + '">' +
          (pasa ? 'Te pasas en ' + clp(tot - tp) : 'Quedan ' + clp(tp - tot)) + '</span></div>' +
        '<div class="px-medidor-pista" role="img" aria-label="Total ' + clp(tot) + ' contra tope ' + clp(tp) + '">' +
          '<span class="px-medidor-fill" style="width:' + (Math.min(tot, tp) / esc_ * 100).toFixed(2) + '%"></span>' +
          (pasa ? '<span class="px-medidor-fill pasa" style="left:' + (tp / esc_ * 100).toFixed(2) + '%;width:' + ((tot - tp) / esc_ * 100).toFixed(2) + '%"></span>' : '') +
          '<span class="px-medidor-tope" style="left:' + (tp / esc_ * 100).toFixed(2) + '%"></span>' +
        '</div>' +
        '<div class="px-medidor-pie"><span>Total ' + clp(tot) + '</span><span>Tope ' + clp(tp) + '</span></div>' +
      '</div>';
    }
    return '<div class="px-grafico">' +
      '<div class="px-g-cab"><span class="px-g-tit">Venta neta por establecimiento</span>' +
        '<span class="px-g-ley"><i class="px-ley-costo"></i>Costo <i class="px-ley-margen"></i>Margen</span></div>' +
      '<div class="px-g-col"><span></span><span></span><span>Venta neta</span><span>Margen</span></div>' +
      filas + tope +
    '</div>';
  }
  // ── Selector de cotizaciones dentro del proyecto ──────────────────────────
  var SEL = {}, SELQ = '', SEL_ABIERTO = null, SEL_OCUPADO = false, SEL_CARPETA = '';
  function estadoCot(c){
    if (c.ganada) return 'Ganada';
    if (c.perdida) return 'Perdida';
    return (c.estado || 'En gestión') + (c.probabilidad ? ' · ' + c.probabilidad + '%' : '');
  }
  function filasSelector(p){
    var lista = g('COTIZ_SM_TODAS') || [];
    if (!lista.length) return '<p class="px-sel-vacio">Cargando tus cotizaciones del CRM…</p>';
    var ya = {}; p.establecimientos.forEach(function(e){ if (e.cotizacion) ya[e.cotizacion] = 1; });
    var pal = norm(SELQ).split(' ').filter(Boolean);
    var r = lista.filter(function(c){
      var t = norm(c.cotizacion + ' ' + c.institucion + ' ' + c.ejecutivo + ' ' + estadoCot(c));
      return pal.every(function(w){ return t.indexOf(w) >= 0; });
    });
    if (!r.length) return '<p class="px-sel-vacio">Ninguna cotización calza con «' + esc(SELQ) + '».</p>';
    return '<table class="px-t px-t-sel"><thead><tr><th><span class="px-oculto">Marcar</span></th><th>N°</th><th>Institución</th><th>Ejecutivo</th><th class="n">Total c/IVA</th><th>Estado</th></tr></thead><tbody>' +
      r.map(function(c){
        var dentro = !!ya[c.cotizacion], marcada = !!SEL[c.cotizacion];
        var id = 'px-sel-' + c.cotizacion.replace(/[^A-Za-z0-9]/g, '');
        return '<tr class="' + (dentro ? 'px-sel-ya' : '') + (marcada ? ' px-sel-on' : '') + '">' +
          '<td class="px-td-chk"><input type="checkbox" id="' + id + '" data-selcot="' + esc(c.cotizacion) + '"' + (marcada ? ' checked' : '') + (dentro ? ' disabled' : '') + ' /></td>' +
          '<td data-l="N°" class="px-td-num"><label for="' + id + '">' + esc(c.cotizacion) + '</label></td>' +
          '<td data-l="Institución"><label for="' + id + '">' + esc(c.institucion || '') + '</label>' + (dentro ? '<span class="px-marca">ya está en este proyecto</span>' : '') + '</td>' +
          '<td data-l="Ejecutivo">' + esc(c.ejecutivo || '') + '</td>' +
          '<td data-l="Total c/IVA" class="n">' + (Number(c.total_iva) ? clp(c.total_iva) : '—') + '</td>' +
          '<td data-l="Estado" class="px-td-est">' + esc(estadoCot(c)) + '</td>' +
        '</tr>';
      }).join('') + '</tbody></table>';
  }
  function vistaSelector(p){
    var abierto = SEL_ABIERTO === null ? !p.establecimientos.length : SEL_ABIERTO;
    var n = Object.keys(SEL).length;
    if (!abierto) return '<div class="px-sel-cerrado"><button type="button" class="px-btn" data-pa="sel-abrir">Agregar cotizaciones</button>' +
      '<button type="button" class="px-btn px-btn-sec" data-pa="agregar-est">Agregar a mano</button></div>';
    var carp = SEL_CARPETA
      ? 'Leo los PDF y archivos del Cotizador desde tu carpeta <b>' + esc(SEL_CARPETA) + '</b>. <button type="button" class="px-btn-link" data-pa="sel-carpeta">Cambiar carpeta</button>'
      : 'La primera vez te voy a pedir la carpeta <b>G:\\Mi unidad\\OpenCluster\\Clientes</b>, para traer los precios cotizados desde los PDF. <button type="button" class="px-btn-link" data-pa="sel-carpeta">Elegirla ahora</button>';
    return '<section class="px-sel" aria-label="Agregar cotizaciones al proyecto">' +
      '<div class="px-sel-cab"><h4 class="px-sel-tit">Agregar cotizaciones</h4>' +
        (p.establecimientos.length ? '<button type="button" class="px-btn px-btn-txt" data-pa="sel-cerrar">Cerrar</button>' : '') + '</div>' +
      '<p class="px-sel-txt">Marca una o varias. Cada cotización queda como un establecimiento, con sus productos, cantidades, precios cotizados, instalación y adicionales. Después puedes cambiar todo.</p>' +
      '<p class="px-sel-carpeta">' + carp + '</p>' +
      '<input type="search" class="px-in px-sel-buscar" id="px-sel-buscar" value="' + esc(SELQ) + '" placeholder="Buscar por N°, institución, ejecutivo o estado" autocomplete="off" aria-label="Buscar cotización" />' +
      '<div class="px-sel-lista" id="px-sel-lista">' + filasSelector(p) + '</div>' +
      '<div class="px-sel-pie"><span class="px-sel-n" id="px-sel-n">' + (SEL_OCUPADO ? '' : (n ? n + ' marcada' + (n === 1 ? '' : 's') : 'Ninguna marcada')) + '</span>' +
        '<button type="button" class="px-btn" data-pa="sel-agregar" id="px-sel-agregar"' + (n && !SEL_OCUPADO ? '' : ' disabled') + '>Agregar al proyecto</button>' +
        '<button type="button" class="px-btn px-btn-sec" data-pa="agregar-est">Agregar a mano</button></div>' +
    '</section>';
  }
  function repintarSelector(){
    var p = ABIERTO ? proy(ABIERTO) : null; if (!p) return;
    var l = document.getElementById('px-sel-lista'); if (l) l.innerHTML = filasSelector(p);
    var n = Object.keys(SEL).length;
    var t = document.getElementById('px-sel-n'); if (t && !SEL_OCUPADO) t.textContent = n ? n + ' marcada' + (n === 1 ? '' : 's') : 'Ninguna marcada';
    var b = document.getElementById('px-sel-agregar'); if (b) b.disabled = !n || SEL_OCUPADO;
  }
  async function agregarMarcadas(){
    var p = ABIERTO ? proy(ABIERTO) : null; if (!p || SEL_OCUPADO) return;
    var nums = Object.keys(SEL); if (!nums.length) return;
    await carpeta(true);                          // pide la carpeta (o el permiso) con el clic de ella
    SEL_CARPETA = await nombreCarpetaRecordada();
    SEL_OCUPADO = true;
    var b = document.getElementById('px-sel-agregar'); if (b) b.disabled = true;
    var t = document.getElementById('px-sel-n');
    var nuevos = [];
    try { nuevos = await agregarCotizaciones(p, nums, function(msg){ if (t) t.textContent = msg; }); }
    catch(e){ alert('No pude traer las cotizaciones: ' + (e && e.message ? e.message : e)); }
    SEL_OCUPADO = false; SEL = {}; SELQ = ''; SEL_ABIERTO = false;
    pintar();
    if (nuevos[0]) setTimeout(function(){ var el = document.getElementById('proy-est-' + nuevos[0].id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
  }
  function vistaProyecto(p){
    var t = totalesProy(p);
    var sr = stockResumen(p);
    var dif = p.tope ? (Number(p.tope) - t.conIva) : null;
    var avisos = [];
    if (t.pSinCosto) avisos.push(t.pSinCosto + (t.pSinCosto === 1 ? ' producto no tiene' : ' productos no tienen') + ' costo: el margen sale más alto que el real.');
    if (t.sSinCosto) avisos.push(t.sSinCosto + (t.sSinCosto === 1 ? ' servicio no tiene' : ' servicios no tienen') + ' costo escrito: el margen total no lo descuenta.');
    var cab = '<div class="px-nav"><button type="button" class="px-btn px-btn-txt" data-pa="volver">' + SVG_ATRAS + 'Todos los proyectos</button></div>' +
      '<header class="px-cab">' +
        '<div class="px-cab-izq">' +
          '<div class="px-kicker">Proyecto</div>' +
          '<h3 class="px-titulo">' + esc(p.nombre) + '</h3>' +
          '<div class="px-meta">' + p.establecimientos.length + ' establecimiento' + (p.establecimientos.length === 1 ? '' : 's') +
            ' · stock: ' + (sr.nTot ? (sr.nTot - sr.nNo) + ' de ' + sr.nTot + ' productos alcanzan' : 'sin productos') + '</div>' +
          '<div class="px-cab-acc">' +
            '<button type="button" class="px-btn" data-pa="excel">' + SVG_BAJAR + 'Descargar Excel</button>' +
            '<button type="button" class="px-btn px-btn-sec" data-pa="renombrar" data-id="' + p.id + '">Renombrar</button>' +
            '<button type="button" class="px-btn px-btn-sec px-btn-peligro" data-pa="borrar" data-id="' + p.id + '">Borrar</button>' +
          '</div>' +
          '<label class="px-tope">Presupuesto o tope c/IVA' + celdaNum(p.tope, 'data-pc="tope" placeholder="Opcional"', 'px-in-tope', 'Presupuesto o tope con IVA') + '</label>' +
        '</div>' +
        '<div class="px-cifras">' +
          cifra('Venta neta', clp(t.neto), 'Productos ' + clp(t.pVenta) + ' · servicios ' + clp(t.sVenta), '') +
          cifra('Costo', clp(t.costo), 'Productos ' + clp(t.pCosto) + (t.sCosto ? ' · servicios ' + clp(t.sCosto) : ''), '') +
          cifra('Margen', '<span data-t="margen">' + clp(t.margen) + '</span>', '<b>' + pct(t.margen, t.neto) + '</b> del total · productos ' + clp(t.pMargen) + ' (' + pct(t.pMargen, t.pVenta) + ')', 'px-cifra-prota' + (t.margen < 0 ? ' px-neg' : '')) +
          cifra('Total c/IVA', '<span data-t="coniva">' + clp(t.conIva) + '</span>', 'IVA ' + clp(t.iva), '') +
          (dif === null ? '' : cifra(dif >= 0 ? 'Bajo el tope' : 'Sobre el tope', '<span data-t="tope">' + clp(Math.abs(dif)) + '</span>', 'Tope ' + clp(p.tope), dif < 0 ? 'px-neg' : '')) +
        '</div>' +
      '</header>' +
      avisos.map(function(a){ return '<p class="px-nota-roja">' + esc(a) + '</p>'; }).join('');
    var resumenEst = t.est.map(function(x, i){
      var e = p.establecimientos[i];
      return '<tr><td data-l="Establecimiento" class="px-td-nombre"><a href="#proy-est-' + e.id + '" class="px-link">' + esc(e.nombre) + '</a></td>' +
        '<td data-l="Venta productos" class="n">' + clp(x.pVenta) + '</td><td data-l="Costo productos" class="n">' + clp(x.pCosto) + '</td>' +
        '<td data-l="Margen productos" class="n px-pos' + (x.pMargen < 0 ? ' px-neg' : '') + '">' + clp(x.pMargen) + ' <span class="px-sub">' + pct(x.pMargen, x.pVenta) + '</span></td>' +
        '<td data-l="Servicios" class="n">' + clp(x.sVenta) + '</td><td data-l="Total neto" class="n">' + clp(x.neto) + '</td>' +
        '<td data-l="Total c/IVA" class="n">' + clp(Math.round(x.neto * 1.19)) + '</td></tr>';
    }).join('');
    var tablaRes = p.establecimientos.length ? '<div class="px-wrap"><table class="px-t px-t-res"><caption class="px-cap">Por establecimiento</caption><thead><tr><th>Establecimiento</th><th class="n">Venta productos</th><th class="n">Costo productos</th>' +
        '<th class="n">Margen productos</th><th class="n">Servicios</th><th class="n">Total neto</th><th class="n">Total c/IVA</th></tr></thead><tbody>' + resumenEst +
        '</tbody><tfoot><tr><td data-l="">Total</td><td data-l="Venta productos" class="n">' + clp(t.pVenta) + '</td><td data-l="Costo productos" class="n">' + clp(t.pCosto) + '</td><td data-l="Margen productos" class="n px-pos">' + clp(t.pMargen) + ' <span class="px-sub">' + pct(t.pMargen, t.pVenta) + '</span></td>' +
        '<td data-l="Servicios" class="n">' + clp(t.sVenta) + '</td><td data-l="Total neto" class="n" data-t="neto">' + clp(t.neto) + '</td><td data-l="Total c/IVA" class="n">' + clp(t.conIva) + '</td></tr></tfoot></table></div>' : '';
    var ests = p.establecimientos.map(function(e, i){ return vistaEst(p, e, t.est[i], sr.ped, sr.sepProp); }).join('');
    return cab + vistaSelector(p) + grafico(p, t) + tablaRes + ests;
  }
  function vistaEst(p, e, t, ped, sepProp){
    var filas = t.lineas.map(function(x){
      var l = x.l, m = x.cu ? x.venta - x.costo : null;
      var marca = l.origenPrecio === 'lista' ? 'precio de lista' : (l.origenPrecio === 'cotizado' ? 'precio cotizado' : (l.origenPrecio === 'ajustado' ? 'lista ajustada al neto del CRM' : 'precio editado'));
      if (l.codigoComo === 'nombre') marca += '</span><span class="px-revisar">código cruzado por nombre, revisar';
      var neg = m !== null && m < 0;
      return '<tr data-linea="' + l.id + '">' +
        '<td data-l="Producto" class="px-td-prod"><span class="px-prod">' + esc(l.nombre) + '</span><span class="px-marca">' + marca + '</span></td>' +
        '<td data-l="Código" class="px-td-oc" title="' + esc(l.sku || '') + '">' + esc(l.oc || l.sku || '—') + '</td>' +
        '<td data-l="Cantidad" class="n">' + celdaNum(l.cant, 'data-pc="cant"', 'px-in-cant', 'Cantidad') + '</td>' +
        '<td data-l="Stock" class="px-td-stk">' + stockTag(l, p, ped, sepProp) + '</td>' +
        '<td data-l="Costo unit." class="n">' + (x.cu ? clp(x.cu) : '<span class="px-sinc">sin costo</span>') + '</td>' +
        '<td data-l="Venta unit. neto" class="n">' + celdaNum(Math.round(l.precioNeto), 'data-pc="neto"', '', 'Venta unitaria neta') + '</td>' +
        '<td data-l="Venta unit. c/IVA" class="n">' + celdaNum(Math.round(l.precioNeto * 1.19), 'data-pc="iva"', '', 'Venta unitaria con IVA') + '</td>' +
        '<td data-l="Costo total" class="n">' + (x.cu ? clp(x.costo) : '—') + '</td>' +
        '<td data-l="Venta total" class="n">' + clp(x.venta) + '</td>' +
        '<td data-l="Margen" class="n px-pos' + (neg ? ' px-neg' : '') + '">' + (m === null ? '—' : clp(m) + ' <span class="px-sub">' + pct(m, x.venta) + '</span>') + '</td>' +
        '<td class="px-td-x"><button type="button" class="px-x" data-pa="quitar-linea" title="Quitar este producto" aria-label="Quitar ' + esc(l.nombre) + '">' + SVG_X + '</button></td>' +
      '</tr>';
    }).join('');
    var serv = e.servicios.map(function(s){
      var tipoTxt = s.tipo === 'instalacion' ? 'Instalación, transporte y capacitación' : (s.tipo === 'preinstalacion' ? 'Preinstalación o arreglos' : 'Otro ítem');
      var sinCosto = s.costo === null || s.costo === undefined || s.costo === '';
      return '<tr data-serv="' + s.id + '">' +
        '<td data-l="Servicio" class="px-td-prod"><span class="px-prod">' + tipoTxt + '</span></td>' +
        '<td data-l="Descripción" class="px-td-desc"><input type="text" class="px-in px-in-desc" value="' + esc(s.desc || '') + '" data-ps="desc" placeholder="Descripción" aria-label="Descripción" /></td>' +
        '<td data-l="Venta neta" class="n">' + celdaNum(s.venta, 'data-ps="venta"', '', 'Venta neta') + '</td>' +
        '<td data-l="Venta c/IVA" class="n">' + celdaNum(Math.round((Number(s.venta) || 0) * 1.19), 'data-ps="ventaiva"', '', 'Venta con IVA') + '</td>' +
        '<td data-l="Costo neto" class="n">' + celdaNum(sinCosto ? null : s.costo, 'data-ps="costo" placeholder="Sin costo"', '', 'Costo neto') + '</td>' +
        '<td data-l="Margen" class="n px-pos">' + (sinCosto ? '<span class="px-sinc">sin costo</span>' : clp((Number(s.venta) || 0) - (Number(s.costo) || 0))) + '</td>' +
        '<td class="px-td-x"><button type="button" class="px-x" data-pa="quitar-serv" title="Quitar este ítem" aria-label="Quitar ' + esc(tipoTxt) + '">' + SVG_X + '</button></td>' +
      '</tr>';
    }).join('');
    var refCRM = '';
    if (e.cuadre) refCRM = Math.abs(e.cuadre.dif) <= 2
      ? ' · al traerla cuadró con el total neto del PDF (' + clp(e.cuadre.doc) + ')'
      : '</div><div class="px-est-aviso">Al traerla no cuadró con el total neto del PDF: el PDF dice ' + clp(e.cuadre.doc) + ' y lo leído suma ' + clp(e.cuadre.suma) + ' (diferencia ' + clp(e.cuadre.dif) + '). Revisa.';
    (e.avisos || []).forEach(function(av){ refCRM += '</div><div class="px-est-aviso">' + esc(av); });
    return '<section class="px-est" id="proy-est-' + e.id + '" data-est="' + e.id + '">' +
      '<div class="px-est-cab">' +
        '<input type="text" class="px-in px-in-nombre" value="' + esc(e.nombre) + '" data-pe="nombre" aria-label="Nombre del establecimiento" />' +
        '<select class="px-in px-in-region" data-pe="region" aria-label="Región">' + opcionesRegion(e.region) + '</select>' +
        '<button type="button" class="px-btn px-btn-txt px-btn-peligro" data-pa="quitar-est">Quitar establecimiento</button>' +
      '</div>' +
      '<div class="px-est-meta">' + origenTxt(e) + refCRM + '</div>' +
      '<div class="px-wrap"><table class="px-t px-t-prod"><caption class="px-cap">Productos</caption><thead><tr><th>Producto</th><th>Código</th><th class="n">Cant.</th><th>Stock</th>' +
        '<th class="n">Costo unit.</th><th class="n">Venta unit. neto</th><th class="n">Venta unit. c/IVA</th><th class="n">Costo total</th>' +
        '<th class="n">Venta total</th><th class="n">Margen</th><th><span class="px-oculto">Quitar</span></th></tr></thead><tbody>' +
        (filas || '<tr class="px-fila-vacia"><td colspan="11">Todavía no hay productos. Búscalos aquí abajo.</td></tr>') +
        '</tbody><tfoot><tr><td colspan="7" data-l="">Productos</td><td data-l="Costo" class="n">' + clp(t.pCosto) + '</td><td data-l="Venta" class="n">' + clp(t.pVenta) + '</td>' +
        '<td data-l="Margen" class="n px-pos' + (t.pMargen < 0 ? ' px-neg' : '') + '">' + clp(t.pMargen) + ' <span class="px-sub">' + pct(t.pMargen, t.pVenta) + '</span></td><td></td></tr></tfoot></table></div>' +
      '<div class="px-agregar">' +
        '<input type="search" class="px-in px-buscar" placeholder="Agregar producto: escribe el nombre o el código" data-pa-buscar="1" autocomplete="off" aria-label="Buscar producto para agregar" />' +
        '<div class="px-sugs"></div>' +
      '</div>' +
      '<div class="px-wrap"><table class="px-t px-t-serv"><caption class="px-cap">Servicios</caption><thead><tr><th>Servicio</th><th>Descripción</th><th class="n">Venta neta</th><th class="n">Venta c/IVA</th><th class="n">Costo neto</th><th class="n">Margen</th><th><span class="px-oculto">Quitar</span></th></tr></thead><tbody>' +
        (serv || '<tr class="px-fila-vacia"><td colspan="7">Sin servicios.</td></tr>') +
      '</tbody></table></div>' +
      '<div class="px-serv-acc">' +
        '<button type="button" class="px-btn px-btn-sec" data-pa="add-serv" data-tipo="instalacion">Agregar instalación</button>' +
        '<button type="button" class="px-btn px-btn-sec" data-pa="add-serv" data-tipo="preinstalacion">Agregar preinstalación o arreglo</button>' +
        '<button type="button" class="px-btn px-btn-sec" data-pa="add-serv" data-tipo="otro">Agregar otro ítem</button>' +
      '</div>' +
      '<dl class="px-est-tot">' +
        '<div><dt>Venta neta</dt><dd>' + clp(t.neto) + '</dd></div>' +
        '<div><dt>IVA</dt><dd>' + clp(Math.round(t.neto * 1.19) - Math.round(t.neto)) + '</dd></div>' +
        '<div><dt>Total c/IVA</dt><dd>' + clp(Math.round(t.neto * 1.19)) + '</dd></div>' +
        '<div><dt>Costo</dt><dd>' + clp(t.costo) + (t.sSinCosto ? ' <span class="px-sinc">' + t.sSinCosto + ' sin costo</span>' : '') + '</dd></div>' +
        '<div class="px-pos' + (t.margen < 0 ? ' px-neg' : '') + '"><dt>Margen</dt><dd>' + clp(t.margen) + ' <span class="px-sub">' + pct(t.margen, t.neto) + '</span></dd></div>' +
      '</dl>' +
    '</section>';
  }

  // ── Deshacer al quitar ────────────────────────────────────────────────────
  var _deshacer = null, _timerDeshacer = null;
  function avisoDeshacer(texto, fn){
    _deshacer = fn;
    var t = document.getElementById('px-toast');
    if (!t) {
      t = document.createElement('div'); t.id = 'px-toast'; t.setAttribute('role', 'status');
      document.body.appendChild(t);
      t.addEventListener('click', function(ev){
        if (ev.target.closest('[data-deshacer]') && _deshacer) { _deshacer(); _deshacer = null; t.classList.remove('open'); guardar(); pintar(); }
      });
    }
    t.innerHTML = '<span>' + esc(texto) + '</span><button type="button" data-deshacer="1">Deshacer</button>';
    t.classList.add('open');
    clearTimeout(_timerDeshacer);
    _timerDeshacer = setTimeout(function(){ t.classList.remove('open'); _deshacer = null; }, 9000);
  }

  // ── Excel (ExcelJS, se carga solo al apretar el botón) ────────────────────
  var EXCELJS_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
  var _excelJsProm = null;
  function cargarExcelJS(){
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    if (_excelJsProm) return _excelJsProm;
    _excelJsProm = new Promise(function(res, rej){
      var s = document.createElement('script'); s.src = EXCELJS_URL; s.async = true;
      s.onload = function(){ window.ExcelJS ? res(window.ExcelJS) : rej(new Error('no cargó')); };
      s.onerror = function(){ _excelJsProm = null; rej(new Error('Sin conexión para armar el Excel')); };
      document.head.appendChild(s);
    });
    return _excelJsProm;
  }
  function fechaLocal(){ var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function nombreExcel(p, interno){
    return ('Proyecto ' + p.nombre).replace(/[\\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() +
      (interno ? ' - interno - ' : ' - para compartir - ') + fechaLocal() + '.xlsx';
  }
  function nombreHoja(n, usados){
    var b = String(n || 'Establecimiento').replace(/[\[\]:*?\/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Hoja';
    var x = b, i = 2;
    while (usados[x.toLowerCase()] || x.toLowerCase() === 'resumen') { x = b.slice(0, 26) + ' ' + i++; }
    usados[x.toLowerCase()] = 1;
    return x;
  }
  function colL(n){ var s = ''; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  // Arma el libro. interno = con costos, margen y stock · para compartir = sin nada de eso.
  async function armarExcel(p, interno){
    var ExcelJS = await cargarExcelJS();
    var wb = new ExcelJS.Workbook();
    wb.creator = 'OpenCluster'; wb.created = new Date();
    var MON = '"$"#,##0;[Red]-"$"#,##0', PCT = '0.0%';
    var NAVY = 'FF001A60', GRIS = 'FF55647F', FILETE = { style: 'thin', color: { argb: 'FFD5DBE5' } };
    var t = totalesProy(p), sr = stockResumen(p);
    function cab(ws, fila, textos){
      var r = ws.getRow(fila);
      textos.forEach(function(tx, i){ var c = r.getCell(i + 1); c.value = tx; c.font = { bold: true, color: { argb: NAVY } };
        c.border = { bottom: { style: 'medium', color: { argb: NAVY } } }; c.alignment = { vertical: 'middle', wrapText: true, horizontal: i >= 2 ? 'right' : 'left' }; });
      r.height = 30;
    }
    function filete(r, n){ for (var i = 1; i <= n; i++) r.getCell(i).border = { bottom: FILETE }; }
    function titulo(ws, txt, sub){
      ws.getCell('A1').value = txt; ws.getCell('A1').font = { bold: true, size: 15, color: { argb: NAVY } };
      ws.getCell('A2').value = sub; ws.getCell('A2').font = { size: 10, color: { argb: GRIS } };
    }
    function imprimir(ws, filaCab){
      ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9,
        margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } };
      if (filaCab) ws.pageSetup.printTitlesRow = filaCab + ':' + filaCab;
    }
    var usados = {}, refs = [];
    var resumen = wb.addWorksheet('Resumen', { views: [{ state: 'frozen', ySplit: 5 }] });
    p.establecimientos.forEach(function(e, idx){
      var x = t.est[idx];
      var hn = nombreHoja(e.nombre, usados);
      var ws = wb.addWorksheet(hn, { views: [{ state: 'frozen', ySplit: 4 }] });
      titulo(ws, e.nombre, p.nombre + (e.region ? ' · ' + e.region : '') + ' · ' + origenTxt(e).replace(/&amp;/g, '&'));
      var cols = interno
        ? ['Producto', 'Código', 'Cant.', 'Stock', 'Costo unit. neto', 'Venta unit. neto', 'Venta unit. c/IVA', 'Costo total', 'Venta total neto', 'Margen $', 'Margen %']
        : ['Producto', 'Código', 'Cant.', 'Venta unit. neto', 'Venta unit. c/IVA', 'Venta total neto', 'Venta total c/IVA'];
      ws.columns = interno
        ? [{ width: 44 }, { width: 12 }, { width: 7 }, { width: 14 }, { width: 15 }, { width: 15 }, { width: 15 }, { width: 15 }, { width: 16 }, { width: 15 }, { width: 10 }]
        : [{ width: 48 }, { width: 12 }, { width: 7 }, { width: 16 }, { width: 16 }, { width: 17 }, { width: 17 }];
      cab(ws, 4, cols);
      var f0 = 5, r = f0;
      x.lineas.forEach(function(ln){
        var l = ln.l, row = ws.getRow(r);
        row.getCell(1).value = l.nombre; row.getCell(2).value = l.oc || l.sku || '';
        row.getCell(3).value = Number(l.cant) || 0;
        if (interno) {
          var s = stockDe(l), hoy = s.hoy + ((l.sku && sr.sepProp[l.sku]) || 0), pide = sr.ped[claveStock(l)] || 0;
          row.getCell(4).value = hoy >= pide ? 'Sí' : (hoy + s.llega >= pide ? 'Sí, con OC 432' : 'No');
          row.getCell(5).value = ln.cu || null;
          row.getCell(6).value = Number(l.precioNeto) || 0;
          row.getCell(7).value = { formula: 'ROUND(F' + r + '*1.19,0)', result: Math.round((Number(l.precioNeto) || 0) * 1.19) };
          row.getCell(8).value = { formula: 'C' + r + '*E' + r, result: ln.costo };
          row.getCell(9).value = { formula: 'C' + r + '*F' + r, result: ln.venta };
          row.getCell(10).value = ln.cu ? { formula: 'I' + r + '-H' + r, result: ln.venta - ln.costo } : null;
          row.getCell(11).value = ln.cu ? { formula: 'IF(I' + r + '=0,0,J' + r + '/I' + r + ')', result: ln.venta ? (ln.venta - ln.costo) / ln.venta : 0 } : null;
          [5, 6, 7, 8, 9, 10].forEach(function(c){ row.getCell(c).numFmt = MON; });
          row.getCell(11).numFmt = PCT;
          filete(row, 11);
        } else {
          row.getCell(4).value = Number(l.precioNeto) || 0;
          row.getCell(5).value = { formula: 'ROUND(D' + r + '*1.19,0)', result: Math.round((Number(l.precioNeto) || 0) * 1.19) };
          row.getCell(6).value = { formula: 'C' + r + '*D' + r, result: ln.venta };
          row.getCell(7).value = { formula: 'ROUND(F' + r + '*1.19,0)', result: Math.round(ln.venta * 1.19) };
          [4, 5, 6, 7].forEach(function(c){ row.getCell(c).numFmt = MON; });
          filete(row, 7);
        }
        row.getCell(1).alignment = { wrapText: true, vertical: 'top' };
        r++;
      });
      var fin = Math.max(f0, r - 1), rt = r;
      var tr = ws.getRow(rt);
      tr.getCell(1).value = 'Total productos';
      if (interno) {
        tr.getCell(8).value = { formula: 'SUM(H' + f0 + ':H' + fin + ')', result: x.pCosto };
        tr.getCell(9).value = { formula: 'SUM(I' + f0 + ':I' + fin + ')', result: x.pVenta };
        tr.getCell(10).value = { formula: 'I' + rt + '-H' + rt, result: x.pMargen };
        tr.getCell(11).value = { formula: 'IF(I' + rt + '=0,0,J' + rt + '/I' + rt + ')', result: x.pVenta ? x.pMargen / x.pVenta : 0 };
        [8, 9, 10].forEach(function(c){ tr.getCell(c).numFmt = MON; }); tr.getCell(11).numFmt = PCT;
      } else {
        tr.getCell(6).value = { formula: 'SUM(F' + f0 + ':F' + fin + ')', result: x.pVenta };
        tr.getCell(7).value = { formula: 'ROUND(F' + rt + '*1.19,0)', result: Math.round(x.pVenta * 1.19) };
        [6, 7].forEach(function(c){ tr.getCell(c).numFmt = MON; });
      }
      tr.font = { bold: true };
      for (var i = 1; i <= cols.length; i++) tr.getCell(i).border = { top: { style: 'medium', color: { argb: NAVY } } };
      var celdaProdVenta = (interno ? 'I' : 'F') + rt, celdaProdCosto = interno ? 'H' + rt : null;

      // Servicios
      var rs = rt + 2;
      var colsS = interno ? ['Servicio', 'Descripción', '', '', 'Venta neta', 'Venta c/IVA', 'Costo neto', 'Margen $'] : ['Servicio', 'Descripción', '', 'Venta neta', 'Venta c/IVA'];
      cab(ws, rs, colsS);
      var s0 = rs + 1, q = s0;
      e.servicios.forEach(function(s){
        var row = ws.getRow(q);
        var tipo = s.tipo === 'instalacion' ? 'Instalación, transporte y capacitación' : (s.tipo === 'preinstalacion' ? 'Preinstalación o arreglos' : 'Otro ítem');
        row.getCell(1).value = tipo; row.getCell(2).value = s.desc || '';
        var v = Number(s.venta) || 0, sinC = s.costo === null || s.costo === undefined || s.costo === '';
        if (interno) {
          row.getCell(5).value = v;
          row.getCell(6).value = { formula: 'ROUND(E' + q + '*1.19,0)', result: Math.round(v * 1.19) };
          row.getCell(7).value = sinC ? null : Number(s.costo) || 0;
          row.getCell(8).value = sinC ? 'sin costo' : { formula: 'E' + q + '-G' + q, result: v - (Number(s.costo) || 0) };
          [5, 6, 7, 8].forEach(function(c){ row.getCell(c).numFmt = MON; });
          filete(row, 8);
        } else {
          row.getCell(4).value = v;
          row.getCell(5).value = { formula: 'ROUND(D' + q + '*1.19,0)', result: Math.round(v * 1.19) };
          [4, 5].forEach(function(c){ row.getCell(c).numFmt = MON; });
          filete(row, 5);
        }
        row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
        q++;
      });
      var sfin = Math.max(s0, q - 1), rst = q;
      var trs = ws.getRow(rst); trs.getCell(1).value = 'Total servicios'; trs.font = { bold: true };
      if (interno) {
        trs.getCell(5).value = { formula: 'SUM(E' + s0 + ':E' + sfin + ')', result: x.sVenta };
        trs.getCell(7).value = { formula: 'SUM(G' + s0 + ':G' + sfin + ')', result: x.sCosto };
        [5, 7].forEach(function(c){ trs.getCell(c).numFmt = MON; });
      } else {
        trs.getCell(4).value = { formula: 'SUM(D' + s0 + ':D' + sfin + ')', result: x.sVenta };
        trs.getCell(4).numFmt = MON;
      }
      for (var k = 1; k <= colsS.length; k++) trs.getCell(k).border = { top: { style: 'medium', color: { argb: NAVY } } };
      var celdaServVenta = (interno ? 'E' : 'D') + rst, celdaServCosto = interno ? 'G' + rst : null;

      // Totales del establecimiento
      var rr = rst + 2, vc = interno ? 9 : 6, L = colL(vc);
      function totFila(n, et, formula, result, fmt, negrita){
        var row = ws.getRow(n); row.getCell(vc - 1).value = et; row.getCell(vc - 1).alignment = { horizontal: 'right' };
        row.getCell(vc).value = { formula: formula, result: result }; row.getCell(vc).numFmt = fmt || MON;
        if (negrita) { row.getCell(vc - 1).font = { bold: true }; row.getCell(vc).font = { bold: true }; }
      }
      totFila(rr, 'Venta neta', celdaProdVenta + '+' + celdaServVenta, x.neto, MON, true);
      totFila(rr + 1, 'IVA', 'ROUND(' + L + rr + '*0.19,0)', Math.round(x.neto * 1.19) - Math.round(x.neto));
      totFila(rr + 2, 'Total c/IVA', L + rr + '+' + L + (rr + 1), Math.round(x.neto * 1.19), MON, true);
      var refEst = { hoja: hn, neto: L + rr, iva: L + (rr + 1), conIva: L + (rr + 2), prodVenta: celdaProdVenta, servVenta: celdaServVenta };
      if (interno) {
        totFila(rr + 3, 'Costo', celdaProdCosto + '+' + celdaServCosto, x.costo);
        totFila(rr + 4, 'Margen $', L + rr + '-' + L + (rr + 3), x.margen, MON, true);
        totFila(rr + 5, 'Margen %', 'IF(' + L + rr + '=0,0,' + L + (rr + 4) + '/' + L + rr + ')', x.neto ? x.margen / x.neto : 0, PCT, true);
        refEst.prodCosto = celdaProdCosto; refEst.costo = L + (rr + 3); refEst.margen = L + (rr + 4);
        if (x.pSinCosto || x.sSinCosto) ws.getCell('A' + (rr + 7)).value = 'Ojo: ' + (x.pSinCosto ? x.pSinCosto + ' producto(s) sin costo. ' : '') + (x.sSinCosto ? x.sSinCosto + ' servicio(s) sin costo escrito. ' : '') + 'El margen sale más alto que el real.';
      }
      refs.push(refEst);
      imprimir(ws, 4);
    });

    // Hoja Resumen
    titulo(resumen, p.nombre, 'Resumen del proyecto · ' + fechaLocal() + (interno ? ' · uso interno, con costos' : ''));
    var colsR = interno
      ? ['Establecimiento', 'Venta productos', 'Servicios', 'Venta neta', 'IVA', 'Total c/IVA', 'Costo productos', 'Costo total', 'Margen $', 'Margen %']
      : ['Establecimiento', 'Venta productos', 'Servicios', 'Venta neta', 'IVA', 'Total c/IVA'];
    resumen.columns = interno
      ? [{ width: 40 }, { width: 17 }, { width: 15 }, { width: 17 }, { width: 15 }, { width: 17 }, { width: 17 }, { width: 17 }, { width: 16 }, { width: 11 }]
      : [{ width: 44 }, { width: 18 }, { width: 16 }, { width: 18 }, { width: 16 }, { width: 18 }];
    cab(resumen, 5, colsR);
    function ref(h, c){ return "'" + h.replace(/'/g, "''") + "'!" + c; }
    var r0 = 6, rr2 = r0;
    refs.forEach(function(x, i){
      var tx = t.est[i], row = resumen.getRow(rr2);
      row.getCell(1).value = p.establecimientos[i].nombre;
      row.getCell(2).value = { formula: ref(x.hoja, x.prodVenta), result: tx.pVenta };
      row.getCell(3).value = { formula: ref(x.hoja, x.servVenta), result: tx.sVenta };
      row.getCell(4).value = { formula: ref(x.hoja, x.neto), result: tx.neto };
      row.getCell(5).value = { formula: ref(x.hoja, x.iva), result: Math.round(tx.neto * 1.19) - Math.round(tx.neto) };
      row.getCell(6).value = { formula: ref(x.hoja, x.conIva), result: Math.round(tx.neto * 1.19) };
      if (interno) {
        row.getCell(7).value = { formula: ref(x.hoja, x.prodCosto), result: tx.pCosto };
        row.getCell(8).value = { formula: ref(x.hoja, x.costo), result: tx.costo };
        row.getCell(9).value = { formula: 'D' + rr2 + '-H' + rr2, result: tx.margen };
        row.getCell(10).value = { formula: 'IF(D' + rr2 + '=0,0,I' + rr2 + '/D' + rr2 + ')', result: tx.neto ? tx.margen / tx.neto : 0 };
        row.getCell(10).numFmt = PCT;
      }
      for (var c = 2; c <= (interno ? 9 : 6); c++) row.getCell(c).numFmt = MON;
      filete(row, colsR.length);
      rr2++;
    });
    var rf = rr2, rfin = Math.max(r0, rr2 - 1), tot = resumen.getRow(rf);
    tot.getCell(1).value = 'Total del proyecto';
    var sumas = { 2: t.pVenta, 3: t.sVenta, 4: t.neto, 5: null, 6: null };
    [2, 3, 4].forEach(function(c){ tot.getCell(c).value = { formula: 'SUM(' + colL(c) + r0 + ':' + colL(c) + rfin + ')', result: sumas[c] }; });
    tot.getCell(5).value = { formula: 'ROUND(D' + rf + '*0.19,0)', result: t.iva };
    tot.getCell(6).value = { formula: 'D' + rf + '+E' + rf, result: t.conIva };
    if (interno) {
      tot.getCell(7).value = { formula: 'SUM(G' + r0 + ':G' + rfin + ')', result: t.pCosto };
      tot.getCell(8).value = { formula: 'SUM(H' + r0 + ':H' + rfin + ')', result: t.costo };
      tot.getCell(9).value = { formula: 'D' + rf + '-H' + rf, result: t.margen };
      tot.getCell(10).value = { formula: 'IF(D' + rf + '=0,0,I' + rf + '/D' + rf + ')', result: t.neto ? t.margen / t.neto : 0 };
      tot.getCell(10).numFmt = PCT;
    }
    for (var c2 = 2; c2 <= (interno ? 9 : 6); c2++) tot.getCell(c2).numFmt = MON;
    tot.font = { bold: true };
    for (var k2 = 1; k2 <= colsR.length; k2++) tot.getCell(k2).border = { top: { style: 'medium', color: { argb: NAVY } } };
    var rq = rf + 2;
    if (interno) {
      resumen.getCell('A' + rq).value = 'Margen solo de productos'; resumen.getCell('A' + rq).font = { bold: true };
      resumen.getCell('B' + rq).value = { formula: 'B' + rf + '-G' + rf, result: t.pMargen }; resumen.getCell('B' + rq).numFmt = MON;
      resumen.getCell('C' + rq).value = { formula: 'IF(B' + rf + '=0,0,B' + rq + '/B' + rf + ')', result: t.pVenta ? t.pMargen / t.pVenta : 0 }; resumen.getCell('C' + rq).numFmt = PCT;
      rq += 2;
    }
    resumen.getCell('A' + rq).value = 'Presupuesto o tope c/IVA'; resumen.getCell('A' + rq).font = { bold: true };
    resumen.getCell('B' + rq).value = p.tope ? Number(p.tope) : null; resumen.getCell('B' + rq).numFmt = MON;
    resumen.getCell('A' + (rq + 1)).value = 'Diferencia (tope menos total c/IVA; negativo = te pasas)'; resumen.getCell('A' + (rq + 1)).font = { bold: true };
    resumen.getCell('B' + (rq + 1)).value = { formula: 'IF(B' + rq + '="","",B' + rq + '-F' + rf + ')', result: p.tope ? Number(p.tope) - t.conIva : '' };
    resumen.getCell('B' + (rq + 1)).numFmt = MON;
    imprimir(resumen, 5);
    return wb.xlsx.writeBuffer();
  }
  function descargarBuffer(buf, nombre){
    var b = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = nombre;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 5000);
  }
  async function exportarExcel(btn, interno, enDrive){
    var p = ABIERTO ? proy(ABIERTO) : null; if (!p) return;
    var orig = btn ? btn.innerHTML : '';
    try {
      var nombre = nombreExcel(p, interno), h = null;
      if (enDrive) {   // elegir dónde guardarlo antes de armarlo (el navegador lo exige así)
        try {
          h = await window.showSaveFilePicker({ id: 'oct-proyectos-excel', suggestedName: nombre,
            types: [{ description: 'Excel', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }] });
        } catch(e){ return; }
      }
      if (btn) { btn.disabled = true; btn.textContent = 'Armando el Excel…'; }
      var buf = await armarExcel(p, interno);
      if (h) { var w = await h.createWritable(); await w.write(buf); await w.close(); }
      else descargarBuffer(buf, nombre);
      if (btn) btn.textContent = h ? 'Guardado en ' + (h.name || 'tu carpeta') : 'Descargado: revisa tu carpeta Descargas';
      setTimeout(function(){ if (btn) { btn.innerHTML = orig; btn.disabled = false; } }, 4000);
    } catch(e){
      alert('No pude armar el Excel: ' + (e && e.message ? e.message : e) + '. Revisa tu conexión a internet y vuelve a intentar.');
      if (btn) { btn.innerHTML = orig; btn.disabled = false; }
    }
  }
  function abrirExcel(){
    var drive = !!window.showSaveFilePicker;
    function op(tit, txt, interno){
      return '<div class="px-opcion"><div class="px-opcion-t">' + tit + '</div><p class="px-opcion-p">' + txt + '</p>' +
        '<div class="px-archivo-acc"><button type="button" class="px-btn" data-pa="excel-bajar" data-interno="' + (interno ? 1 : 0) + '">' + SVG_BAJAR + 'Descargar</button>' +
        (drive ? '<button type="button" class="px-btn px-btn-sec" data-pa="excel-drive" data-interno="' + (interno ? 1 : 0) + '">Guardar en mi Drive</button>' : '') + '</div></div>';
    }
    modal('<h3>Descargar Excel</h3>' +
      op('Excel interno', 'Con costos, margen y stock. Solo para ti: no lo compartas.', true) +
      op('Excel para compartir', 'Solo productos, cantidades, precios neto y con IVA, servicios y totales. Sin costos, sin margen y sin stock.', false) +
      '<p class="px-opcion-p">Los totales y márgenes van con fórmulas: si cambias un precio en el Excel, se recalcula solo.</p>');
  }

  // ── Buscador de productos del catálogo de salas ───────────────────────────
  function buscarCatalogo(q){
    var pal = norm(q).split(' ').filter(Boolean);
    if (!pal.length) return [];
    var cat = catalogo(), out = [];
    Object.keys(cat).forEach(function(sku){
      var c = cat[sku]; if (!c || !c.n) return;
      var oc = ocDe(sku);
      var txt = norm(c.n + ' ' + sku + ' ' + oc);
      if (pal.every(function(w){ return txt.indexOf(w) >= 0; })) out.push({ sku: sku, n: c.n, p: Number(c.p) || 0, oc: oc });
    });
    out.sort(function(a, b){ return ((a.oc ? 0 : 1) - (b.oc ? 0 : 1)) || (a.n.length - b.n.length); });
    return out.slice(0, 12);
  }
  function pintarSugs(input){
    var box = input.parentNode.querySelector('.px-sugs');
    var r = buscarCatalogo(input.value);
    if (!input.value.trim()) { box.innerHTML = ''; return; }
    box.innerHTML = r.length ? r.map(function(x){
      return '<button type="button" class="px-sug" data-pa="add-prod" data-sku="' + esc(x.sku) + '">' +
        '<span>' + esc(x.n) + '</span><span class="px-sug-m">' + esc(x.oc || x.sku) + ' · ' + (x.p ? clp(x.p / 1.19) + ' neto' : 'sin precio') + '</span></button>';
    }).join('') : '<div class="px-sug-vacio">Nada en el catálogo de salas con ese nombre.</div>';
  }

  // ── Ventanita (pasar a proyecto / agregar establecimiento) ────────────────
  function modal(html){
    var m = document.getElementById('proy-modal');
    if (!m) {
      m = document.createElement('div'); m.id = 'proy-modal';
      m.innerHTML = '<div class="px-modal-bg" data-pa="cerrar-modal"></div><div class="px-modal-caja"><button type="button" class="px-x px-modal-cerrar" data-pa="cerrar-modal" aria-label="Cerrar">' + SVG_X + '</button><div class="px-modal-cuerpo"></div></div>';
      document.body.appendChild(m);
      m.addEventListener('click', onClick);
      m.addEventListener('input', onInputModal);
      m.addEventListener('change', onChangeModal);
    }
    m.querySelector('.px-modal-cuerpo').innerHTML = html;
    m.classList.add('open');
    return m;
  }
  function cerrarModal(){ var m = document.getElementById('proy-modal'); if (m) m.classList.remove('open'); }
  function opcionesProyecto(){
    return DATOS.proyectos.map(function(p){ return '<option value="' + p.id + '">' + esc(p.nombre) + '</option>'; }).join('') +
      '<option value="__nuevo">Un proyecto nuevo…</option>';
  }
  function abrirPasarAProyecto(num){
    var c = (g('COTIZ_SM_TODAS') || []).find(function(x){ return x.cotizacion === num; });
    if (!c) { alert('No encontré esa cotización.'); return; }
    var ya = enQueProyecto(num);
    modal('<h3>Pasar a proyecto</h3>' +
      '<p class="sug"><b>' + esc(num) + '</b> · ' + esc(c.institucion || '') + '. No descuenta stock ni cambia nada en el CRM: solo la copia a la pestaña Proyectos para que juegues con los precios.</p>' +
      (ya ? '<p class="mg-alerta">Ya está en el proyecto «' + esc(ya.nombre) + '». Si la agregas otra vez, queda repetida.</p>' : '') +
      '<label class="px-campo">¿A qué proyecto?<select id="proy-m-sel">' + opcionesProyecto() + '</select></label>' +
      '<label class="px-campo" id="proy-m-nuevo-w"' + (DATOS.proyectos.length ? ' style="display:none;"' : '') + '>Nombre del proyecto nuevo<input type="text" id="proy-m-nuevo" class="px-in" placeholder="Ej.: Licitación Ñuñoa" /></label>' +
      '<div class="px-barra-m"><button type="button" class="px-btn" data-pa="confirmar-pasar" data-num="' + esc(num) + '">Pasar a proyecto</button>' +
      '<button type="button" class="px-btn px-btn-sec" data-pa="cerrar-modal">Cancelar</button></div>');
    var sel = document.getElementById('proy-m-sel');
    if (!DATOS.proyectos.length) sel.value = '__nuevo';
  }
  function abrirAgregarEst(){
    var lista = (g('COTIZ_SM_TODAS') || []);
    modal('<h3>Agregar establecimiento</h3>' +
      '<div class="px-opcion"><div class="px-opcion-t">A mano</div>' +
        '<label class="px-campo">Nombre<input type="text" id="proy-m-est-nombre" class="px-in" placeholder="Ej.: Escuela Amapolas" /></label>' +
        '<label class="px-campo">Región<select id="proy-m-est-region" class="px-in">' + opcionesRegion('') + '</select></label>' +
        '<button type="button" class="px-btn" data-pa="confirmar-manual">Agregar</button></div>' +

      '<div class="px-opcion"><div class="px-opcion-t">Desde un archivo del Cotizador (.json)</div>' +
        '<p class="sug">Trae cada producto con el precio con que se cotizó. Están en G:\\Mi unidad\\OpenCluster\\Clientes\\Cotizador Json.</p>' +
        '<button type="button" class="px-btn px-btn-sec" data-pa="elegir-json">Elegir archivo .json</button>' +
        '<input type="file" id="proy-m-json" accept=".json,application/json" style="display:none;" /></div>');
  }
  function pintarListaCot(q){
    var box = document.getElementById('proy-m-cot-lista'); if (!box) return;
    var pal = norm(q).split(' ').filter(Boolean);
    if (!pal.length) { box.innerHTML = ''; return; }
    var r = (g('COTIZ_SM_TODAS') || []).filter(function(c){
      var t = norm(c.cotizacion + ' ' + c.institucion + ' ' + c.ejecutivo);
      return pal.every(function(w){ return t.indexOf(w) >= 0; });
    }).slice(0, 12);
    box.innerHTML = r.length ? r.map(function(c){
      return '<button type="button" class="px-sug" data-pa="add-cot" data-num="' + esc(c.cotizacion) + '"><span>' + esc(c.cotizacion) + ' · ' + esc(c.institucion || '') + '</span>' +
        '<span class="px-sug-m">' + (c.neto ? clp(c.neto) + ' neto' : '') + (c.perdida ? ' · descartada' : '') + '</span></button>';
    }).join('') : '<div class="px-sug-vacio">No hay cotizaciones con eso. Si no aparece (por ejemplo una perdida), agrégala a mano o desde el archivo del Cotizador.</div>';
  }

  // ── Eventos ───────────────────────────────────────────────────────────────
  function irAlProyecto(id, estId){
    ABIERTO = id;
    var btn = document.querySelector('.tabbtn[data-tab="stock-proyectos"]');
    if (btn) btn.click(); else pintar();
    if (estId) setTimeout(function(){ var el = document.getElementById('proy-est-' + estId); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
  }
  function onClick(ev){
    var b = ev.target.closest('[data-pa]'); if (!b) return;
    var a = b.getAttribute('data-pa');
    var p = ABIERTO ? proy(ABIERTO) : null;
    var estEl = b.closest('[data-est]');
    var e = (p && estEl) ? p.establecimientos.find(function(x){ return x.id === estEl.getAttribute('data-est'); }) : null;
    if (a === 'nuevo') {
      var n = prompt('Nombre del proyecto nuevo:', ''); if (n === null || !n.trim()) return;
      ABIERTO = crearProyecto(n).id; pintar();
    } else if (a === 'abrir') { ABIERTO = b.getAttribute('data-id'); pintar(); window.scrollTo({ top: cont().getBoundingClientRect().top + window.scrollY - 80 }); }
    else if (a === 'volver') { ABIERTO = null; pintar(); }
    else if (a === 'renombrar') {
      var pr = proy(b.getAttribute('data-id')); if (!pr) return;
      var nn = prompt('Nuevo nombre del proyecto:', pr.nombre); if (nn === null || !nn.trim()) return;
      pr.nombre = nn.trim(); guardar(); pintar();
    } else if (a === 'borrar') {
      var pb = proy(b.getAttribute('data-id')); if (!pb) return;
      if (!confirm('¿Borrar el proyecto «' + pb.nombre + '» con sus ' + pb.establecimientos.length + ' establecimiento(s)? No se puede deshacer.')) return;
      DATOS.proyectos = DATOS.proyectos.filter(function(x){ return x !== pb; });
      if (ABIERTO === pb.id) ABIERTO = null;
      guardar(); pintar();
    } else if (a === 'quitar-est' && e) {
      if (!confirm('¿Quitar «' + e.nombre + '» de este proyecto?')) return;
      var ie = p.establecimientos.indexOf(e);
      p.establecimientos.splice(ie, 1); guardar(); pintar();
      avisoDeshacer('Quitaste «' + e.nombre + '».', function(){ p.establecimientos.splice(ie, 0, e); });
    } else if (a === 'quitar-linea' && e) {
      var lid = b.closest('[data-linea]').getAttribute('data-linea');
      var il = e.productos.findIndex(function(x){ return x.id === lid; }); if (il < 0) return;
      var ql = e.productos.splice(il, 1)[0]; guardar(); pintar();
      avisoDeshacer('Quitaste «' + ql.nombre + '».', function(){ e.productos.splice(il, 0, ql); });
    } else if (a === 'quitar-serv' && e) {
      var sid = b.closest('[data-serv]').getAttribute('data-serv');
      var is = e.servicios.findIndex(function(x){ return x.id === sid; }); if (is < 0) return;
      var qs = e.servicios.splice(is, 1)[0]; guardar(); pintar();
      avisoDeshacer('Quitaste un servicio.', function(){ e.servicios.splice(is, 0, qs); });
    } else if (a === 'excel') { abrirExcel();
    } else if (a === 'excel-bajar' || a === 'excel-drive') { exportarExcel(b, b.getAttribute('data-interno') === '1', a === 'excel-drive');
    } else if (a === 'add-serv' && e) {
      var tipo = b.getAttribute('data-tipo');
      if (tipo === 'instalacion') e.servicios.push(servicioInstalacion(e.region));
      else e.servicios.push({ id: nuevoId(), tipo: tipo, desc: '', venta: 0, costo: null });
      guardar(); pintar();
    } else if (a === 'add-prod' && e) {
      e.productos.push(lineaCatalogo(b.getAttribute('data-sku'))); guardar(); pintar();
      setTimeout(function(){ var i = document.querySelector('#proy-est-' + e.id + ' .px-buscar'); if (i) i.focus(); }, 30);
    } else if (a === 'sel-abrir') { SEL_ABIERTO = true; pintar(); setTimeout(function(){ var i = document.getElementById('px-sel-buscar'); if (i) i.focus(); }, 30);
    } else if (a === 'sel-cerrar') { SEL_ABIERTO = false; SEL = {}; pintar();
    } else if (a === 'sel-carpeta') { carpeta(true, true).then(function(h){ if (h) { SEL_CARPETA = h.name; pintar(); } });
    } else if (a === 'sel-agregar') { agregarMarcadas();
    } else if (a === 'agregar-est') { abrirAgregarEst(); }
    else if (a === 'cerrar-modal') { cerrarModal(); }
    else if (a === 'confirmar-manual') {
      var nom = (document.getElementById('proy-m-est-nombre') || {}).value || '';
      if (!nom.trim()) { alert('Escribe el nombre del establecimiento.'); return; }
      var ne = agregarManual(p, nom, (document.getElementById('proy-m-est-region') || {}).value || '');
      cerrarModal(); pintar(); irAlProyecto(p.id, ne.id);
    } else if (a === 'add-cot') {
      var cc = (g('COTIZ_SM_TODAS') || []).find(function(x){ return x.cotizacion === b.getAttribute('data-num'); });
      if (!cc || !p) return;
      cerrarModal(); agregarCotizaciones(p, [cc.cotizacion]).then(function(n){ pintar(); if (n[0]) irAlProyecto(p.id, n[0].id); });
    } else if (a === 'elegir-json') { var ij = document.getElementById('proy-m-json'); if (ij) ij.click(); }
    else if (a === 'confirmar-pasar') {
      var num = b.getAttribute('data-num');
      var cot = (g('COTIZ_SM_TODAS') || []).find(function(x){ return x.cotizacion === num; });
      var sel = document.getElementById('proy-m-sel').value, destino;
      if (sel === '__nuevo') {
        var nm = (document.getElementById('proy-m-nuevo').value || '').trim();
        if (!nm) { alert('Escribe el nombre del proyecto nuevo.'); return; }
        destino = crearProyecto(nm);
      } else destino = proy(sel);
      if (!destino || !cot) return;
      cerrarModal();
      carpeta(true).then(function(){ return agregarCotizaciones(destino, [cot.cotizacion]); })
        .then(function(n){ irAlProyecto(destino.id, n[0] && n[0].id); });
    } else if (a === 'guardar-archivo') guardarEnArchivo(false);
    else if (a === 'otro-archivo') guardarEnArchivo(true);
    else if (a === 'abrir-archivo') abrirArchivo();
  }
  function onChange(ev){
    var t = ev.target;
    var p = ABIERTO ? proy(ABIERTO) : null;
    if (t.id === 'proy-archivo-inp') {
      var f = t.files && t.files[0]; if (!f) return;
      f.text().then(function(txt){ if (aplicarTextoArchivo(txt)) pintar(); });
      t.value = ''; return;
    }
    if (!p) return;
    if (t.hasAttribute('data-selcot')) { var nc = t.getAttribute('data-selcot'); if (t.checked) SEL[nc] = 1; else delete SEL[nc]; repintarSelector(); return; }
    if (t.getAttribute('data-pc') === 'tope') { var v = num(t.value); p.tope = v ? v : null; guardar(); pintar(); return; }
    var estEl = t.closest('[data-est]'); if (!estEl) return;
    var e = p.establecimientos.find(function(x){ return x.id === estEl.getAttribute('data-est'); }); if (!e) return;
    var pe = t.getAttribute('data-pe');
    if (pe === 'nombre') { e.nombre = t.value.trim() || e.nombre; guardar(); pintar(); return; }
    if (pe === 'region') {
      var antes = INSTALACION_REGION[e.region] || 0;
      e.region = t.value;
      e.servicios.forEach(function(s){
        if (s.tipo === 'instalacion' && (!(Number(s.venta) > 0) || Math.round(Number(s.venta)) === antes)) s.venta = INSTALACION_REGION[e.region] || 0;
      });
      guardar(); pintar(); return;
    }
    var fl = t.closest('[data-linea]');
    if (fl) {
      var l = e.productos.find(function(x){ return x.id === fl.getAttribute('data-linea'); }); if (!l) return;
      var pc = t.getAttribute('data-pc'), n = num(t.value);
      if (pc === 'cant') { if (n !== null && n > 0) l.cant = Math.round(n); }
      else if (pc === 'neto' && n !== null) { l.precioNeto = n; l.origenPrecio = 'editado'; }
      else if (pc === 'iva' && n !== null) { l.precioNeto = n / 1.19; l.origenPrecio = 'editado'; }
      guardar(); pintar(); return;
    }
    var fs = t.closest('[data-serv]');
    if (fs) {
      var s = e.servicios.find(function(x){ return x.id === fs.getAttribute('data-serv'); }); if (!s) return;
      var ps = t.getAttribute('data-ps'), ns = num(t.value);
      if (ps === 'desc') s.desc = t.value;
      else if (ps === 'venta') s.venta = ns || 0;
      else if (ps === 'ventaiva') s.venta = ns ? ns / 1.19 : 0;
      else if (ps === 'costo') s.costo = (ns === null) ? null : ns;
      guardar(); pintar();
    }
  }
  function onInput(ev){
    if (ev.target.hasAttribute('data-pa-buscar')) pintarSugs(ev.target);
    if (ev.target.id === 'px-sel-buscar') { SELQ = ev.target.value; repintarSelector(); }
  }
  function onInputModal(ev){ if (ev.target.id === 'proy-m-cot-buscar') pintarListaCot(ev.target.value); }
  function onChangeModal(ev){
    var t = ev.target;
    if (t.id === 'proy-m-sel') { var w = document.getElementById('proy-m-nuevo-w'); if (w) w.style.display = t.value === '__nuevo' ? '' : 'none'; }
    if (t.id === 'proy-m-json') {
      var f = t.files && t.files[0]; if (!f) return;
      var p = ABIERTO ? proy(ABIERTO) : null; if (!p) return;
      f.text().then(function(txt){
        var j; try { j = JSON.parse(txt); } catch(e){ alert('No pude leer ese archivo.'); return; }
        if (!j || !Array.isArray(j.productos)) { alert('Ese archivo no es una cotización del Cotizador.'); return; }
        var e = agregarDesdeJson(p, j); cerrarModal(); pintar(); irAlProyecto(p.id, e.id);
      });
      t.value = '';
    }
  }
  // Enter en un campo numérico = aplicar (sin tener que salir del campo).
  function onKey(ev){
    if (ev.key === 'Enter' && ev.target.classList && ev.target.classList.contains('px-in') && !ev.target.hasAttribute('data-pa-buscar')) ev.target.blur();
  }

  // ── Botón «Pasar a proyecto» en las cotizaciones ──────────────────────────
  // En las tarjetas de «Comparar cotizaciones» (atributo data-proyectocotiz) y dentro del detalle.
  function botonEnDetalle(caja, c){
    if (!caja || !c) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'venta-excel proy-btn-pasar';
    var ya = enQueProyecto(c.cotizacion);
    b.textContent = ya ? 'En el proyecto «' + ya.nombre + '» — ver' : 'Pasar a proyecto (no descuenta stock)';
    b.addEventListener('click', function(){
      if (ya) { var m = document.getElementById('cotiz-detalle-modal'); if (m) m.classList.remove('open'); irAlProyecto(ya.id); return; }
      abrirPasarAProyecto(c.cotizacion);
    });
    caja.appendChild(b);
  }
  function textoBotonCard(num){ var ya = enQueProyecto(num); return ya ? 'En proyecto: ' + ya.nombre : 'Pasar a proyecto'; }
  document.addEventListener('click', function(ev){
    var b = ev.target.closest('[data-proyectocotiz]'); if (!b) return;
    ev.stopPropagation();
    var num = b.getAttribute('data-proyectocotiz'), ya = enQueProyecto(num);
    if (ya) irAlProyecto(ya.id); else abrirPasarAProyecto(num);
  }, true);

  // ── Estilos (mismas variables y tipografías de la página) ─────────────────
  // Un solo color protagonista (el margen, --px-pos); el resto neutro. Filetes finos,
  // cifras a la derecha con tabular-nums, nada bajo 13px, objetivos táctiles de 44px.
  var css = '' +
    '#panel-stock-proyectos,#proy-modal,#px-toast{--px-pos:#0F6B3A;--px-neg:#A3261E;--px-fil:rgba(0,26,96,.12);--px-fil2:rgba(0,26,96,.28);--px-costo:#C9D1DD;--px-hover:rgba(0,26,96,.04);}' +
    '@media (prefers-color-scheme: dark){#panel-stock-proyectos,#proy-modal,#px-toast{--px-pos:#5BD08A;--px-neg:#FF8A80;--px-fil:rgba(148,180,230,.16);--px-fil2:rgba(148,180,230,.34);--px-costo:#3A4A66;--px-hover:rgba(148,180,230,.06);}}' +
    ':root[data-theme="dark"] #panel-stock-proyectos,:root[data-theme="dark"] #proy-modal,:root[data-theme="dark"] #px-toast{--px-pos:#5BD08A;--px-neg:#FF8A80;--px-fil:rgba(148,180,230,.16);--px-fil2:rgba(148,180,230,.34);--px-costo:#3A4A66;--px-hover:rgba(148,180,230,.06);}' +
    ':root[data-theme="light"] #panel-stock-proyectos,:root[data-theme="light"] #proy-modal,:root[data-theme="light"] #px-toast{--px-pos:#0F6B3A;--px-neg:#A3261E;--px-fil:rgba(0,26,96,.12);--px-fil2:rgba(0,26,96,.28);--px-costo:#C9D1DD;--px-hover:rgba(0,26,96,.04);}' +
    '.cotiz-card-acciones .cca-proyecto{background:var(--card);border-color:var(--navy);color:var(--navy);}' +
    '.px{font-size:14px;color:var(--ink);min-width:0;}' +
    '.px *{box-sizing:border-box;}' +
    '.px-pos{color:var(--px-pos);}.px .px-neg,.px-neg{color:var(--px-neg) !important;}' +
    '.px-sub{color:var(--mist);font-weight:400;margin-left:.25rem;}' +
    '.px-oculto{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);}' +
    /* botones */
    '.px-btn{display:inline-flex;align-items:center;justify-content:center;gap:.4rem;min-height:44px;padding:0 1rem;font-family:inherit;font-size:14px;font-weight:600;border-radius:8px;border:1px solid var(--navy);background:var(--navy);color:#fff;cursor:pointer;white-space:nowrap;}' +
    '.px-btn:hover{filter:brightness(1.12);}.px-btn:focus-visible,.px-x:focus-visible,.px-link:focus-visible,.px-sug:focus-visible{outline:2px solid var(--sky);outline-offset:2px;}' +
    '.px-btn:disabled{opacity:.6;cursor:default;}' +
    '.px-btn-sec{background:transparent;color:var(--ink);border-color:var(--px-fil2);}' +
    '.px-btn-sec:hover{background:var(--px-hover);filter:none;}' +
    '.px-btn-txt{background:transparent;border-color:transparent;color:var(--navy);padding:0 .6rem;}' +
    '.px-btn-txt:hover{background:var(--px-hover);filter:none;}' +
    '.px-btn-peligro{color:var(--px-neg);}' +
    '.px-link{background:none;border:none;padding:0;font:inherit;font-weight:600;color:var(--ink);cursor:pointer;text-align:left;text-decoration:underline;text-decoration-color:var(--px-fil2);text-underline-offset:3px;}' +
    '.px-link:hover{text-decoration-color:currentColor;}' +
    /* lista */
    '.px-lista-cab{display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap;margin:0 0 .8rem;}' +
    '.px-h3{margin:0;font-family:"Playfair Display",serif;font-size:1.25rem;font-weight:700;color:var(--ink);}' +
    '.px-vacio{border-top:1px solid var(--px-fil2);border-bottom:1px solid var(--px-fil);padding:1.4rem 0;margin:.4rem 0 1.2rem;color:var(--mist);font-size:14px;}' +
    '.px-vacio p{margin:.2rem 0;max-width:62ch;}.px-vacio-t{color:var(--ink);font-weight:600;font-size:15px;}' +
    /* tablas */
    '.px-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;margin:0 0 1rem;max-width:100%;}' +
    '.px-t{width:100%;min-width:0;border-collapse:collapse;background:transparent;font-size:14px;}' +
    '.px-t caption.px-cap{caption-side:top;text-align:left;font-weight:700;font-size:14px;color:var(--ink);padding:0 0 .4rem;}' +
    '.px-t th{font-family:inherit;font-size:13px;font-weight:600;text-transform:none;letter-spacing:0;color:var(--mist);background:transparent;padding:.45rem .6rem;border-bottom:1px solid var(--px-fil2);vertical-align:bottom;text-align:left;white-space:nowrap;}' +
    '.px-t td{padding:.4rem .6rem;border-bottom:1px solid var(--px-fil);vertical-align:middle;text-align:left;}' +
    '.px-t .n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;}' +
    '.px-t tbody tr:hover td{background:var(--px-hover);}' +
    '.px-t tfoot td{font-weight:700;border-top:1px solid var(--px-fil2);border-bottom:none;padding-top:.6rem;}' +
    '.px-t .px-fila-vacia td{color:var(--mist);padding:1rem .6rem;}' +
    '.px-td-acc{text-align:right;white-space:nowrap;}.px-td-acc .px-btn{margin-left:.35rem;}' +
    '.px-td-prod{min-width:13rem;}.px-prod{display:block;font-weight:600;}' +
    '.px-marca{display:block;font-size:13px;color:var(--mist);}' +
    '.px-td-oc{white-space:nowrap;color:var(--mist);font-variant-numeric:tabular-nums;}' +
    '.px-td-x{width:44px;text-align:right;}' +
    '.px-sinc{font-size:13px;color:var(--px-neg);}' +
    /* stock */
    '.px-stk{display:inline-flex;align-items:center;gap:.4rem;white-space:nowrap;font-weight:600;cursor:help;}' +
    '.px-stk i{width:8px;height:8px;border-radius:50%;background:currentColor;display:inline-block;}' +
    '.px-stk.ok{color:var(--px-pos);}.px-stk.llega{color:var(--navy);}.px-stk.falta{color:var(--px-neg);}' +
    '.px-stk-n{display:block;font-size:13px;color:var(--mist);white-space:nowrap;}' +
    /* campos editables: se notan editables */
    '.px-in{font-family:inherit;font-size:14px;min-height:38px;padding:.3rem .55rem;border:1px solid var(--px-fil);border-radius:6px;background:var(--card);color:var(--ink);width:8.5rem;text-align:right;font-variant-numeric:tabular-nums;transition:border-color .12s;}' +
    '.px-in:hover{border-color:var(--px-fil2);}' +
    '.px-in:focus{outline:2px solid var(--sky);outline-offset:0;border-color:transparent;}' +
    '.px-in-cant{width:4.2rem;}.px-in-tope{width:11rem;}' +
    '.px-in-desc{width:100%;min-width:15rem;text-align:left;}' +
    '.px-td-desc{min-width:15rem;}' +
    '.px-x{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;background:none;border:none;border-radius:8px;color:var(--mist);cursor:pointer;}' +
    '.px-x:hover{color:var(--px-neg);background:var(--px-hover);}' +
    /* encabezado del proyecto */
    '.px-nav{margin:0 0 .4rem -.6rem;}' +
    '.px-cab{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.35fr);gap:1.5rem 2.5rem;padding:0 0 1.4rem;border-bottom:1px solid var(--px-fil2);margin-bottom:1.4rem;}' +
    '.px-kicker{font-size:13px;color:var(--mist);margin-bottom:.2rem;}' +
    '.px-titulo{margin:0 0 .35rem;font-family:"Playfair Display",serif;font-size:1.9rem;line-height:1.15;font-weight:700;color:var(--ink);overflow-wrap:anywhere;}' +
    '.px-meta{font-size:14px;color:var(--mist);margin-bottom:1rem;}' +
    '.px-cab-acc{display:flex;flex-wrap:wrap;gap:.5rem;margin-bottom:1rem;}' +
    '.px-tope{display:flex;flex-wrap:wrap;align-items:center;gap:.6rem;font-size:14px;color:var(--mist);}' +
    '.px-cifras{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;align-content:start;border-top:1px solid var(--px-fil);}' +
    '.px-cifra{padding:.8rem .9rem .8rem 0;border-bottom:1px solid var(--px-fil);min-width:0;}' +
    '.px-cifra-et{display:block;font-size:13px;color:var(--mist);}' +
    '.px-cifra-v{display:block;font-size:1.55rem;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--ink);letter-spacing:-.01em;}' +
    '.px-cifra-x{display:block;font-size:13px;color:var(--mist);margin-top:.15rem;}' +
    '.px-cifra-prota .px-cifra-v{color:var(--px-pos);font-size:1.9rem;}.px-cifra-prota .px-cifra-x b{color:var(--px-pos);}' +
    '.px-cifra.px-neg .px-cifra-v,.px-cifra.px-neg .px-cifra-x b{color:var(--px-neg);}' +
    '.px-nota-roja{color:var(--px-neg);font-size:14px;margin:-.6rem 0 1rem;}' +
    /* gráfico */
    '.px-grafico{margin:0 0 1.6rem;}' +
    '.px-g-cab{display:flex;justify-content:space-between;align-items:baseline;gap:1rem;flex-wrap:wrap;margin-bottom:.5rem;}' +
    '.px-g-tit{font-weight:700;font-size:14px;}' +
    '.px-g-ley{font-size:13px;color:var(--mist);display:inline-flex;align-items:center;gap:.4rem;}' +
    '.px-g-ley i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-left:.6rem;}' +
    '.px-ley-costo{background:var(--px-costo);}.px-ley-margen{background:var(--px-pos);}' +
    '.px-g-col,.px-g-fila{display:grid;grid-template-columns:minmax(8rem,15rem) minmax(0,1fr) 8.5rem 4.2rem;gap:.8rem;align-items:center;}' +
    '.px-g-col{font-size:13px;color:var(--mist);padding-bottom:.25rem;border-bottom:1px solid var(--px-fil2);}' +
    '.px-g-col span:nth-child(3),.px-g-col span:nth-child(4){text-align:right;}' +
    '.px-g-fila{padding:.5rem 0;border-bottom:1px solid var(--px-fil);}' +
    '.px-g-nom{color:var(--ink);text-decoration:none;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}' +
    '.px-g-nom:hover{text-decoration:underline;}' +
    '.px-g-pista{height:16px;}' +
    '.px-g-barra{height:100%;display:flex;min-width:2px;}' +
    '.px-g-costo{background:var(--px-costo);height:100%;}.px-g-margen{background:var(--px-pos);height:100%;}' +
    '.px-g-v,.px-g-p{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}' +
    '.px-g-p{color:var(--px-pos);font-weight:600;}' +
    '.px-medidor{margin-top:1rem;}' +
    '.px-medidor-cab,.px-medidor-pie{display:flex;justify-content:space-between;gap:1rem;font-size:13px;color:var(--mist);flex-wrap:wrap;}' +
    '.px-medidor-cab span:last-child{font-weight:700;font-size:14px;}' +
    '.px-medidor-pista{position:relative;height:12px;background:var(--px-fil);margin:.4rem 0;}' +
    '.px-medidor-fill{position:absolute;left:0;top:0;bottom:0;background:var(--ink);opacity:.75;}' +
    '.px-medidor-fill.pasa{background:var(--px-neg);opacity:1;}' +
    '.px-medidor-tope{position:absolute;top:-5px;bottom:-5px;width:2px;background:var(--ink);transform:translateX(-1px);}' +
    /* establecimientos */
    '.px-est{border-top:1px solid var(--px-fil2);padding:1.4rem 0 .6rem;margin:0;scroll-margin-top:90px;}' +
    '.px-est-cab{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;padding-right:72px;}' +
    /* espacio para el botón flotante redondo de la página (abajo a la derecha) */
    '.px{padding-bottom:88px;}.px-t td.px-td-x{padding-right:64px;width:112px;}.px-t th:last-child{padding-right:64px;}.px-t tfoot td:last-child{padding-right:64px;}' +
    '.px-in-nombre{flex:1 1 280px;width:auto;text-align:left;font-family:"Playfair Display",serif;font-size:1.25rem;font-weight:700;border-color:transparent;background:transparent;padding-left:.3rem;min-height:44px;}' +
    '.px-in-nombre:hover{border-color:var(--px-fil2);}' +
    '.px-in-region{width:auto;min-width:12rem;text-align:left;min-height:44px;}' +
    '.px-est-meta{font-size:13px;color:var(--mist);margin:.2rem 0 1rem .35rem;}' +
    '.px-agregar{margin:-.3rem 0 1.2rem;max-width:640px;}' +
    '.px-buscar{width:100%;text-align:left;min-height:44px;}' +
    '.px-sugs{display:flex;flex-direction:column;margin-top:.3rem;}' +
    '.px-sug{display:flex;justify-content:space-between;align-items:center;gap:1rem;min-height:44px;text-align:left;font-family:inherit;font-size:14px;padding:.4rem .7rem;border:none;border-bottom:1px solid var(--px-fil);background:var(--card);color:var(--ink);cursor:pointer;}' +
    '.px-sug:hover{background:var(--px-hover);}.px-sug-m{color:var(--mist);white-space:nowrap;font-size:13px;font-variant-numeric:tabular-nums;}' +
    '.px-sug-vacio{font-size:14px;color:var(--mist);padding:.5rem 0;}' +
    '.px-serv-acc{display:flex;flex-wrap:wrap;gap:.5rem;margin:-.3rem 0 1.2rem;}' +
    '.px-est-tot{display:flex;flex-wrap:wrap;gap:.6rem 2rem;margin:0 0 .8rem;padding:.8rem 0 0;border-top:1px solid var(--px-fil);}' +
    '.px-est-tot div{min-width:0;}.px-est-tot dt{font-size:13px;color:var(--mist);}.px-est-tot dd{margin:0;font-weight:700;font-size:15px;font-variant-numeric:tabular-nums;white-space:nowrap;}' +
    '.px-est-tot .px-pos dd{color:var(--px-pos);}' +
    '.px-pie-acc{padding:1rem 0 1.4rem;border-top:1px solid var(--px-fil2);}' +
    /* selector de cotizaciones */
    '.px-sel{border:1px solid var(--px-fil2);border-radius:10px;padding:1rem 1.1rem;margin:0 0 1.6rem;background:var(--card);}' +
    '.px-sel-cab{display:flex;justify-content:space-between;align-items:center;gap:1rem;}' +
    '.px-sel-tit{margin:0;font-family:"Playfair Display",serif;font-size:1.15rem;color:var(--ink);}' +
    '.px-sel-txt,.px-sel-carpeta{font-size:14px;color:var(--mist);margin:.3rem 0 .6rem;max-width:80ch;}' +
    '.px-btn-link{background:none;border:none;padding:0;font:inherit;color:var(--navy);text-decoration:underline;cursor:pointer;min-height:0;}' +
    '.px-sel-buscar{width:100%;max-width:560px;text-align:left;min-height:44px;margin-bottom:.5rem;}' +
    '.px-sel-lista{max-height:420px;overflow:auto;border-top:1px solid var(--px-fil);border-bottom:1px solid var(--px-fil);}' +
    '.px-t-sel thead th{position:sticky;top:0;background:var(--card);z-index:1;}' +
    '.px-t-sel label{cursor:pointer;}' +
    '.px-td-chk{width:44px;text-align:center;}.px-td-chk input{width:20px;height:20px;cursor:pointer;accent-color:var(--navy);}' +
    '.px-td-num{white-space:nowrap;font-variant-numeric:tabular-nums;font-weight:600;}' +
    '.px-td-est{white-space:nowrap;color:var(--mist);}' +
    '.px-sel-on td{background:var(--px-hover);}.px-sel-ya td{color:var(--mist);}' +
    '.px-sel-vacio{color:var(--mist);padding:1rem 0;margin:0;}' +
    '.px-sel-pie{display:flex;flex-wrap:wrap;align-items:center;gap:.6rem;margin-top:.8rem;}.px-sel-n{margin-right:auto;font-size:14px;color:var(--mist);}' +
    '.px-sel-cerrado{display:flex;flex-wrap:wrap;gap:.5rem;margin:0 0 1.6rem;}' +
    '.px-revisar{display:block;font-size:13px;color:var(--px-neg);}' +
    '.px-est-aviso{font-size:14px;color:var(--px-neg);margin:.2rem 0 .6rem .35rem;max-width:90ch;}' +
    /* archivo */
    '.px-archivo,.px-aviso{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:.8rem 1.2rem;margin:1.2rem 0 0;padding:1rem 0;border-top:1px solid var(--px-fil2);}' +
    '.px-aviso{margin:0 0 1.2rem;border-bottom:1px solid var(--px-fil2);}.px-aviso p{margin:0;max-width:70ch;}' +
    '.px-archivo-txt{display:flex;flex-direction:column;gap:.15rem;min-width:0;}' +
    '.px-archivo-t{font-weight:700;}.px-archivo-estado{font-size:13px;color:var(--mist);}' +
    '.px-archivo-acc{display:flex;flex-wrap:wrap;gap:.5rem;}' +
    '.px-ok{color:var(--px-pos);}.px-pend{color:var(--px-neg);}' +
    /* ventanita */
    '#proy-modal{position:fixed;inset:0;z-index:1000;display:none;align-items:center;justify-content:center;padding:1rem;font-size:14px;}' +
    '#proy-modal.open{display:flex;}' +
    '.px-modal-bg{position:absolute;inset:0;background:rgba(4,15,45,.55);}' +
    '.px-modal-caja{position:relative;background:var(--card);color:var(--ink);border-radius:12px;padding:1.4rem 1.4rem 1rem;width:min(560px,100%);max-height:90vh;overflow:auto;border:1px solid var(--px-fil2);}' +
    '.px-modal-caja h3{margin:0 2.5rem .6rem 0;font-family:"Playfair Display",serif;font-size:1.3rem;color:var(--ink);}' +
    '.px-modal-caja .sug{font-size:14px;}.px-modal-caja .mg-alerta{font-size:14px;}' +
    '.px-modal-cerrar{position:absolute;top:.5rem;right:.5rem;}' +
    '.px-campo{display:flex;flex-direction:column;gap:.3rem;font-size:14px;font-weight:600;margin:.8rem 0;}' +
    '.px-campo .px-in,.px-campo select,.px-opcion .px-in{width:100%;text-align:left;min-height:44px;}' +
    '.px-campo select{font-family:inherit;font-size:14px;border:1px solid var(--px-fil2);border-radius:6px;background:var(--card);color:var(--ink);padding:0 .5rem;}' +
    '.px-opcion{border-top:1px solid var(--px-fil);padding:.9rem 0;}' +
    '.px-opcion-t{font-weight:700;margin-bottom:.3rem;}.px-opcion-p{color:var(--mist);margin:.1rem 0 .6rem;}' +
    '.px-barra-m{display:flex;flex-wrap:wrap;gap:.5rem;margin:.9rem 0 .2rem;}' +
    /* deshacer */
    '#px-toast{position:fixed;left:1rem;bottom:1rem;z-index:1001;display:none;align-items:center;gap:1rem;background:var(--ink);color:var(--card);padding:.3rem .4rem .3rem 1rem;border-radius:8px;font-size:14px;max-width:calc(100vw - 2rem);}' +
    '#px-toast.open{display:flex;}' +
    '#px-toast button{min-height:40px;padding:0 .9rem;border:none;border-radius:6px;background:transparent;color:inherit;font:inherit;font-weight:700;text-decoration:underline;cursor:pointer;}' +
    /* ~720 px */
    '@media (max-width:900px){.px-cab{grid-template-columns:1fr;}.px-g-col,.px-g-fila{grid-template-columns:minmax(6rem,10rem) minmax(0,1fr) 7.5rem 3.8rem;gap:.6rem;}}' +
    /* celular: las tablas se apilan, cada celda con su etiqueta */
    '@media (max-width:720px){' +
      '.px-cifras{grid-template-columns:repeat(2,minmax(0,1fr));}' +
      '.px-wrap{overflow-x:visible;}' +
      '.px-t thead{display:none;}' +
      '.px-t,.px-t tbody,.px-t tfoot,.px-t tr,.px-t td{display:block;width:100%;}' +
      '.px-t tr{padding:.6rem 0;border-bottom:1px solid var(--px-fil2);}' +
      '.px-t td{display:flex;justify-content:flex-end;align-items:center;flex-wrap:wrap;gap:.2rem .4rem;border:none;padding:.2rem 0;text-align:right;}' +
      '.px-t td[data-l]::before{content:attr(data-l);color:var(--mist);font-size:13px;text-align:left;font-weight:400;flex:0 0 auto;margin-right:auto;}' +
      '.px-t td[data-l=""]::before{content:none;}' +
      '.px-t td.px-td-prod{display:block;text-align:left;}.px-t td.px-td-prod::before{content:none;}' +
      '.px-t-sel tr{padding-left:48px;position:relative;}.px-t-sel td.px-td-chk{position:absolute;left:0;top:.4rem;width:44px;}' +
      '.px-sel{padding:.8rem;}.px-sel-lista{max-height:60vh;}' +
      '.px-t td.px-td-nombre{text-align:left;}' +
      '.px-t td.px-td-x{position:relative;}.px-t tr{position:relative;}' +
      '.px-t td.px-td-x{position:absolute;top:.3rem;right:0;width:auto;padding:0 !important;}.px-t th:last-child,.px-t tfoot td:last-child{padding-right:0;}' +
      '.px-t-prod td.px-td-prod,.px-t-serv td.px-td-prod{padding-right:48px;}' +
      '.px-t td.px-td-desc{display:block;}.px-t td.px-td-desc::before{display:block;margin-bottom:.2rem;}' +
      '.px-in-desc{min-width:0;}' +
      '.px-t .px-stk-n{display:inline;margin-left:.4rem;}' +
      '.px-t td.px-td-acc{justify-content:flex-start;flex-wrap:wrap;gap:.4rem;padding-top:.4rem;}.px-td-acc .px-btn{margin-left:0;}' +
      '.px-t tfoot tr{border-bottom:none;}.px-t tfoot td{padding:.2rem 0;border:none;}' +
      '.px-t tbody tr:hover td{background:transparent;}' +
      '.px-titulo{font-size:1.5rem;}' +
      '.px-cifra-v{font-size:1.3rem;}.px-cifra-prota .px-cifra-v{font-size:1.55rem;}' +
      '.px-g-col{display:none;}' +
      '.px-g-fila{grid-template-columns:minmax(0,1fr) auto auto;grid-template-areas:"nom v p" "pista pista pista";row-gap:.35rem;}' +
      '.px-g-nom{grid-area:nom;}.px-g-pista{grid-area:pista;}.px-g-v{grid-area:v;}.px-g-p{grid-area:p;}' +
      '.px-in{width:9rem;min-height:44px;}.px-in-cant{width:5rem;}.px-in.px-sel-buscar{width:100%;max-width:none;text-align:left;}' +
      '.px-in-region{flex:1 1 100%;}' +
      /* el botón flotante va a la izquierda a 400 px y a la derecha a 720 px: «Quitar» queda al centro, lejos de ambos */
      '.px-est-cab{padding-right:0;}.px .px-est-cab .px-btn-txt{flex:0 0 auto;margin:0 auto;}' +
      '.px-t td[data-l=""]{justify-content:flex-start;}' +
      '.px-btn{flex:1 1 auto;}.px-nav .px-btn,.px-est-cab .px-btn-txt{flex:0 0 auto;}' +
    '}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  // ── Arranque ──────────────────────────────────────────────────────────────
  cargarLocal();
  var panel = document.getElementById('panel-stock-proyectos');
  if (panel) {
    panel.addEventListener('click', onClick);
    panel.addEventListener('change', onChange);
    panel.addEventListener('input', onInput);
    panel.addEventListener('keydown', onKey);
  }
  var _leido = false;
  window.PROY_pintar = function(){
    pintar();
    if (!_leido) { _leido = true; leerArchivoRecordado(); }
  };
  window.PROY_botonEnDetalle = botonEnDetalle;
  window.PROY_textoBotonCard = textoBotonCard;
  // Para revisar las cuentas desde afuera (pruebas). No guarda nada distinto de lo que se ve.
  window.PROY = {
    datos: function(){ return DATOS; },
    reemplazar: function(d){ DATOS = { version: 1, proyectos: (d && d.proyectos) || [] }; ABIERTO = null; guardar(); pintar(); },
    abrir: function(id){ ABIERTO = id; pintar(); },
    agregarCotizaciones: agregarCotizaciones, parsearPdf: parsearPdf, textoPdf: textoPdf, lineaCatalogo: lineaCatalogo,
    setCarpeta: function(h){ CARPETA = h; _INDICE = null; SEL_CARPETA = h ? h.name : ''; },
    crearProyecto: crearProyecto, agregarManual: agregarManual, agregarDesdeCotizacion: agregarDesdeCotizacion,
    agregarDesdeJson: agregarDesdeJson, nuevaLinea: nuevaLinea, totalesProy: totalesProy, totalesEst: totalesEst,
    guardar: guardar, pintar: pintar, texto: textoArchivo, nombreExcel: nombreExcel,
    excelBuffer: function(id, interno){ return armarExcel(proy(id), !!interno); }, costoUnit: costoUnit, stockDe: stockDe, oc432: oc432
  };
})();
