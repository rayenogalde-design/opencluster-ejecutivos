// GUARDIAN DE PRECIOS DEL STOCK DE SALAS (Rayen, 11-dic-2026: «no quiero que los precios se borren»).
// Revisa cada producto de StockSalasMultisensoriales.html con la MISMA búsqueda de precio que usa la
// página (lista de salas → código MP=BJ → lista general por código OC/SKU, cruces y precios fijados).
// Si un producto queda sin precio y no está en la lista de permitidos, DETIENE el commit.
const fs = require('fs'), path = require('path');
const repo = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(repo, f), 'utf8');
global.window = {};
const correr = f => { new Function('window', leer(f))(global.window); };
correr('CostosSalasStock.js'); correr('PreciosListaGeneral.js'); correr('SalasACotizacion.js');
const html = leer('StockSalasMultisensoriales.html');
// El buscador de la lista general está en el <script> que sigue a PreciosListaGeneral.js.
const ini = html.indexOf('<script src="PreciosListaGeneral.js"></script>');
const a = html.indexOf('<script>', ini), b = html.indexOf('</script>', a);
if (ini < 0 || a < 0) { console.log('  FALTA el buscador de precios de la lista general en la página.'); process.exit(1); }
new Function('window', html.slice(a + 8, b))(global.window);
const CAT = window.SALAS_CATALOGO || {};
function precio(claves) {
  for (const k of claves) {
    let c = CAT[k]; if (c && +c.p > 0) return +c.p;
    if (/^MP-/i.test(k)) { c = CAT[k.replace(/^MP-/i, 'BJ-')]; if (c && +c.p > 0) return +c.p; }
  }
  return window._precioListaGeneral(claves);
}
const permitidos = JSON.parse(leer('_guardianes/stock_sin_precio_permitidos.json')).claves;
const faltan = new Map();
for (const id of ['tbody-stock-bodega', 'tbody-stock-combinado', 'tbody-stock-camino', 'tbody-stock-pedido2']) {
  const i = html.indexOf('id="' + id + '"'); if (i < 0) continue;
  const cuerpo = html.slice(i, html.indexOf('</tbody>', i));
  for (const tr of cuerpo.split('<tr').slice(1)) {
    const clave = (tr.match(/data-clave="([^"]*)"/) || [])[1] || '';
    const ficha = (tr.match(/data-ficha="([^"]*)"/) || [])[1] || '';
    const nombre = ((tr.match(/class="name"[^>]*>([^<]*)/) || [])[1] || '').trim();
    const celdas = [...tr.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map(m => m[1].trim()).filter(x => /^(OC-\d|BJ-|MP-|OCTECH )/i.test(x));
    const claves = [ficha, clave, ...celdas].filter(Boolean);
    if (!claves.length && !nombre) continue;
    if (precio(claves) > 0) continue;
    if (claves.some(k => permitidos.includes(k)) || permitidos.includes(nombre)) continue;
    faltan.set(nombre + ' (' + claves.join(', ') + ')', 1);
  }
}
if (faltan.size) {
  console.log('  PRODUCTOS DEL STOCK DE SALAS QUE QUEDARÍAN SIN PRECIO:');
  for (const k of faltan.keys()) console.log('   - ' + k);
  process.exit(1);
}
console.log('  OK: todos los productos del stock de salas tienen precio.');
