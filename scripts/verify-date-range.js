/**
 * Verifica `server/dateRange.js` contra las cadenas que hoy existen en
 * `server/festivals.json`.
 *
 * Por que los esperados estan escritos a mano y no calculados: si salieran del
 * propio parser, el test pasaria siempre y no probaria nada. La gracia es que
 * alguien haya decidido de antemano que "2-4 & 9-11 Octubre 2026" termina el 11
 * y no el 4.
 *
 * Ademas cubre casos de borde que el catalogo no tiene pero puede tener cuando
 * el extractor de la fase 3 empiece a escribir fechas: bisiesto, 31 de abril,
 * rango invertido, cruce de año y texto libre.
 *
 * NO NECESITA BASE DE DATOS.
 *
 * Uso:  node scripts/verify-date-range.js
 */

const path = require('path');
const { parseDateRange } = require(path.join(__dirname, '..', 'server', 'dateRange.js'));
const festivals = require(path.join(__dirname, '..', 'server', 'festivals.json'));

let fail = 0;
const check = (cond, msg) => {
  if (cond) console.log('OK ' + msg);
  else { console.log('X  ' + msg); fail++; }
};

// [texto, startsOn esperado, endsOn esperado]
//
// Las 37 cadenas distintas del catalogo, en orden alfabetico como salen de un
// `SELECT DISTINCT dates`. Si se agrega un festival con un formato nuevo, el
// check de cobertura de abajo falla y obliga a sumar el caso aca.
const CASOS_CATALOGO = [
  ['1-3 Julio 2027', '2027-07-01', '2027-07-03'],
  ['1-4 Julio 2027', '2027-07-01', '2027-07-04'],
  ['10-14 Agosto 2027', '2027-08-10', '2027-08-14'],
  ['12-14 Marzo 2027', '2027-03-12', '2027-03-14'],
  ['13-14 Marzo 2027', '2027-03-13', '2027-03-14'],
  ['13-15 Agosto 2027', '2027-08-13', '2027-08-15'],
  ['13-15 Mayo 2027', '2027-05-13', '2027-05-15'],
  ['14 Noviembre 2026', '2026-11-14', '2026-11-14'],
  ['14-16 & 21-23 Mayo 2027', '2027-05-14', '2027-05-23'],
  ['15-17 Julio 2027', '2027-07-15', '2027-07-17'],
  ['16-18 Abril 2027', '2027-04-16', '2027-04-18'],
  ['16-18 Julio 2027', '2027-07-16', '2027-07-18'],
  ['18-19 Junio 2027', '2027-06-18', '2027-06-19'],
  ['18-20 Junio 2027', '2027-06-18', '2027-06-20'],
  ['19-21 Marzo 2027', '2027-03-19', '2027-03-21'],
  ['19-22 Agosto 2027', '2027-08-19', '2027-08-22'],
  ['2-3 Abril 2027', '2027-04-02', '2027-04-03'],
  // ACL: dos fines de semana. El rollover necesita el ultimo dia (11), no el
  // cuarto dia del primer tramo.
  ['2-4 & 9-11 Octubre 2026', '2026-10-02', '2026-10-11'],
  ['2-4 Julio 2027', '2027-07-02', '2027-07-04'],
  ['20-22 Agosto 2027', '2027-08-20', '2027-08-22'],
  ['20-22 Noviembre 2026', '2026-11-20', '2026-11-22'],
  ['2027 (confirmado)', null, null],
  ['2027 (fecha por anunciar)', null, null],
  ['2027 (sin edición)', null, null],
  ['2028 (fecha por anunciar)', null, null],
  ['23-26 Junio 2027', '2027-06-23', '2027-06-26'],
  // AMF: un solo dia.
  ['24 Octubre 2026', '2026-10-24', '2026-10-24'],
  // Roskilde: cruza de junio a julio.
  ['26 Junio - 3 Julio 2027', '2027-06-26', '2027-07-03'],
  ['26-28 Marzo 2027', '2027-03-26', '2027-03-28'],
  ['26-29 Agosto 2027', '2027-08-26', '2027-08-29'],
  ['28-29 Noviembre 2026', '2026-11-28', '2026-11-29'],
  ['3-5 Junio 2027', '2027-06-03', '2027-06-05'],
  ["30 Junio - 3 Julio 2027", '2027-06-30', '2027-07-03'],
  ['4-6 Junio 2027', '2027-06-04', '2027-06-06'],
  ['6-7 Febrero 2027', '2027-02-06', '2027-02-07'],
  ['8-10 Julio 2027', '2027-07-08', '2027-07-10'],
  ['9-11 Julio 2027', '2027-07-09', '2027-07-11'],
];

// Casos que el catalogo no tiene pero el parser tiene que aguantar. Se espera
// null cuando la fecha no existe o el texto no alcanza para decidir: nunca una
// fecha inventada.
const CASOS_BORDE = [
  ['TBA', null, null],
  ['Fecha por anunciar', null, null],
  ['', null, null],
  ['2027', null, null],
  ['3-5 junio 2027', '2027-06-03', '2027-06-05'],
  [' 3-5   JUNIO   2027 ', '2027-06-03', '2027-06-05'],
  ['29 Febrero 2028', '2028-02-29', '2028-02-29'],
  ['29 Febrero 2027', null, null],
  ['31 Abril 2027', null, null],
  ['5-3 Julio 2027', null, null],
  ['26 Diciembre - 2 Enero 2027', '2026-12-26', '2027-01-02'],
  ['Mayo 2026', '2026-05-01', '2026-05-31'],
];

// Textos que hoy llegan desde `dates_text` de una propuesta de lineup: son
// copia textual de la pagina oficial, en su idioma y con su formato. Si el
// parser no los entiende, el panel muestra "no se pudo interpretar" y el admin
// no puede comparar contra las fechas del catalogo.
const CASOS_PROPUESTAS = [
  // Numerico (Steelfest, Ultra): el formato que motivo este bloque.
  ['13-15.05.2027', '2027-05-13', '2027-05-15'],
  ['13.-15.05.2027', '2027-05-13', '2027-05-15'],
  ['13–15.05.2027', '2027-05-13', '2027-05-15'],
  ['13-15/05/2027', '2027-05-13', '2027-05-15'],
  ['13.05.2027 - 15.05.2027', '2027-05-13', '2027-05-15'],
  ['13.05. - 15.05.2027', '2027-05-13', '2027-05-15'],
  ['13.05.2027', '2027-05-13', '2027-05-13'],
  ['13/05/2027', '2027-05-13', '2027-05-13'],
  ['30.06.2027 - 02.07.2027', '2027-06-30', '2027-07-02'],
  ['31.04.2027', null, null],
  ['13-15.13.2027', null, null],
  ['STEELFEST XV 13-15.05.2027 BLACK MAGICK SS', '2027-05-13', '2027-05-15'],
  // El año suelto no se lee como dia: "2027." no es el 27 de diciembre.
  ['Lineup 2027. 13-15.05.2027', '2027-05-13', '2027-05-15'],
  // ISO.
  ['2027-05-13', '2027-05-13', '2027-05-13'],
  ['2027-05-13 - 2027-05-15', '2027-05-13', '2027-05-15'],
  // Ingles, mes primero y sufijos ordinales.
  ['June 11-13, 2027', '2027-06-11', '2027-06-13'],
  ['August 20 - 22, 2027', '2027-08-20', '2027-08-22'],
  ['June 11, 2027', '2027-06-11', '2027-06-11'],
  ['11th-13th June 2027', '2027-06-11', '2027-06-13'],
  ['13-15 May 2027', '2027-05-13', '2027-05-15'],
  // Dos fines de semana con el mes primero (EDC Las Vegas):
  // "May 14-16 & 21-23, 2027" equivale al 14-16 y 21-23 de mayo.
  ['May 14-16 & 21-23, 2027', '2027-05-14', '2027-05-23'],
  ['May 14-16 & 21-23 2027', '2027-05-14', '2027-05-23'],
  ['MAY 14-16 & 21-23, 2027', '2027-05-14', '2027-05-23'],
  ['14-16 & 21-23 May 2027', '2027-05-14', '2027-05-23'],
  ['May 14-16 & 21-23, 2026', '2026-05-14', '2026-05-23'],
  // Mes desconocido: mejor null que una fecha inventada.
  ['Mayo 14-16 & 21-23, 2027', '2027-05-14', '2027-05-23'],
  ['Foo 14-16 & 21-23, 2027', null, null],
  // Aleman, portugues, neerlandes y frances.
  ['13.-15. Mai 2027', '2027-05-13', '2027-05-15'],
  ['20-22 novembro 2026', '2026-11-20', '2026-11-22'],
  ['20-22 augustus 2026', '2026-08-20', '2026-08-22'],
  ['11-13 juin 2027', '2027-06-11', '2027-06-13'],
  // Lista de 3+ dias del mismo mes con abreviatura (Pukkelpop):
  // "19-20-21-22 AUG 2027" equivale a 19-22 agosto 2027.
  ['19-20-21-22 AUG 2027', '2027-08-19', '2027-08-22'],
  ['See you next year! 19-20-21-22 AUG 2027', '2027-08-19', '2027-08-22'],
  ['20-21-22-23 AUG 2026', '2026-08-20', '2026-08-23'],
  ['19–20–21–22 AUG 2027', '2027-08-19', '2027-08-22'],
  ['3-4-5 May 2027', '2027-05-03', '2027-05-05'],
  // La abreviatura tambien sirve en un rango simple de dos dias.
  ['13-15 AUG 2027', '2027-08-13', '2027-08-15'],
  // Forma de 3+ dias con mes desconocido: no inventar fechas.
  ['19-20-21-22 AUGG 2027', null, null],
  // Un dia invalido dentro de la lista sigue dando null.
  ['30-31-32 Aug 2027', null, null],
];

console.log('--- catalogo (' + CASOS_CATALOGO.length + ' cadenas) ---');
for (const [texto, startsOn, endsOn] of CASOS_CATALOGO) {
  const got = parseDateRange(texto);
  const ok = got.startsOn === startsOn && got.endsOn === endsOn;
  check(ok, `${JSON.stringify(texto)} -> ${startsOn || 'null'} .. ${endsOn || 'null'}` +
    (ok ? '' : `  (obtenido: ${got.startsOn || 'null'} .. ${got.endsOn || 'null'})`));
}

console.log('--- casos de borde (' + CASOS_BORDE.length + ') ---');
for (const [texto, startsOn, endsOn] of CASOS_BORDE) {
  const got = parseDateRange(texto);
  const ok = got.startsOn === startsOn && got.endsOn === endsOn;
  check(ok, `${JSON.stringify(texto)} -> ${startsOn || 'null'} .. ${endsOn || 'null'}` +
    (ok ? '' : `  (obtenido: ${got.startsOn || 'null'} .. ${got.endsOn || 'null'})`));
}

console.log('--- dates_text de propuestas (' + CASOS_PROPUESTAS.length + ') ---');
for (const [texto, startsOn, endsOn] of CASOS_PROPUESTAS) {
  const got = parseDateRange(texto);
  const ok = got.startsOn === startsOn && got.endsOn === endsOn;
  check(ok, `${JSON.stringify(texto)} -> ${startsOn || 'null'} .. ${endsOn || 'null'}` +
    (ok ? '' : `  (obtenido: ${got.startsOn || 'null'} .. ${got.endsOn || 'null'})`));
}

// Entradas que no son texto: el parser se usa desde un UPDATE y desde un script,
// asi que un NULL de la DB tambien tiene que caer en "sin fecha".
for (const entrada of [null, undefined, 2027, {}]) {
  const got = parseDateRange(entrada);
  check(got.startsOn === null && got.endsOn === null,
    `no-texto ${String(entrada)} -> null .. null`);
}

console.log('--- invariantes ---');

// Cobertura: si el catalogo estrena un formato, este test lo tiene que frenar
// hasta que alguien escriba el esperado a mano.
const delCatalogo = [...new Set(festivals.map(f => f.dates))];
const cubiertas = new Set(CASOS_CATALOGO.map(([t]) => t));
const sinFixture = delCatalogo.filter(d => !cubiertas.has(d));
check(sinFixture.length === 0,
  `todas las cadenas del catalogo tienen fixture (${delCatalogo.length} distintas)` +
  (sinFixture.length ? ': faltan ' + JSON.stringify(sinFixture) : ''));

const resultados = delCatalogo.map(d => parseDateRange(d));
check(resultados.every(r => {
  const { startsOn, endsOn } = r;
  return (startsOn === null) === (endsOn === null);
}), 'nunca devuelve una fecha sola: son las dos o ninguna');

check(resultados.every(r => !r.startsOn || /^\d{4}-\d{2}-\d{2}$/.test(r.startsOn)),
  'startsOn sale en ISO YYYY-MM-DD');
check(resultados.every(r => !r.endsOn || /^\d{4}-\d{2}-\d{2}$/.test(r.endsOn)),
  'endsOn sale en ISO YYYY-MM-DD');
check(resultados.every(r => !r.endsOn || r.startsOn <= r.endsOn),
  'endsOn nunca es anterior a startsOn (comparacion lexicografica)');

const conFecha = festivals.filter(f => parseDateRange(f.dates).endsOn).length;
console.log(`INFO ${conFecha} de ${festivals.length} festivales tienen fecha; el resto queda null y el rollover lo saltea`);

console.log(fail ? `\n${fail} fallas` : '\nTodo OK');
process.exit(fail ? 1 : 0);
