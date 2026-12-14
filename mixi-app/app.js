/* Memento — prototipo.
   Este archivo no tiene textos: todo lo que se lee en la página está en index.html
   (las páginas, el bloque "TEXTOS QUE APARECEN" y los "PERFILES DE EJEMPLO").
   Aquí solo se muestra la vista según la URL, se rellenan las plantillas y se maneja la interacción. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Math.random().toString(36).slice(2, 9);
const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const clon = id => $('#' + id).content.firstElementChild.cloneNode(true);
const leer = k => { try { return localStorage.getItem(k); } catch { return null; } };
const escribir = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };
const configSupabase = window.MEMENTO_SUPABASE_CONFIG;
const clienteSupabase = configSupabase?.url && configSupabase?.anonKey && window.supabase
  ? window.supabase.createClient(configSupabase.url, configSupabase.anonKey)
  : null;

// ---------- Textos (vienen del bloque #textos del HTML) ----------
const texto = (clave, datos = {}) =>
  ($(`#textos [data-texto="${clave}"]`)?.textContent.trim() ?? clave).replace(/\{(\w+)\}/g, (_, k) => datos[k] ?? '');
const cuenta = (n, clave) => texto(`${clave}-${n === 1 ? 'uno' : 'varios'}`, { n });
const tituloBase = document.title;

// ---------- Datos (los ejemplos vienen del bloque #ejemplos del HTML) ----------
const limpio = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const dato = (el, nombre) => limpio($(`:scope > [data-dato="${nombre}"]`, el));
const ejemplos = $('#ejemplos').content;
// Si alguien edita los ejemplos en el HTML, la firma cambia y se vuelven a cargar.
const firma = [...$('#ejemplos').innerHTML].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0);

function semilla() {
  const perfiles = $$('article', ejemplos).map(a => ({
    id: a.dataset.codigo, hue: +a.dataset.tono || 30, foto: a.dataset.foto || '',
    puntoCielo: a.dataset.cieloX && a.dataset.cieloY
      ? { x: +a.dataset.cieloX, y: +a.dataset.cieloY } : null,
    nombre: dato(a, 'nombre'), relacion: dato(a, 'relacion'), nacimiento: dato(a, 'nacimiento'),
    partida: dato(a, 'partida'), frase: dato(a, 'frase'), bio: dato(a, 'bio'), proceso_perdida: dato(a, 'proceso_perdida'),
    objetos: $$('.recuerdo', a).map(r => ({
      id: r.dataset.codigo, tipo: r.dataset.tipo, x: +r.dataset.x || 50, y: +r.dataset.y || 50, foto: r.dataset.foto || '',
      nombre: dato(r, 'nombre'), fecha: dato(r, 'fecha'), lugar: dato(r, 'lugar'), descripcion: dato(r, 'descripcion'),
      historia: $$('[data-dato=historia] p', r).map(limpio).join('\n\n')
    })),
    conexiones: $$('.hilo', a).map((h, i) => {
      const [uno, otro] = h.dataset.une.trim().split(/\s+/);
      return { id: `${a.dataset.codigo}-${i}`, a: uno, b: otro, nota: limpio(h) };
    })
  }));
  return { firma, perfiles };
}

const referencias = semilla().perfiles.map(p => ({ ...p, soloLectura: true }));
let estado = null, usuarioActual = null, errorRespaldo = false, authLista = false, errorCarga = '';
let colaRespaldo = Promise.resolve();

let actual = {};

const perfilesVisibles = () => estado?.perfiles || [];
const perfilValido = p => p && typeof p.id === 'string' && typeof p.nombre === 'string'
  && Array.isArray(p.objetos) && p.objetos.every(o => o && typeof o.id === 'string')
  && Array.isArray(p.conexiones) && p.conexiones.every(c => c && typeof c.a === 'string' && typeof c.b === 'string')
  && (p.mensajes === undefined || Array.isArray(p.mensajes) && p.mensajes.every(m =>
    m && typeof m.id === 'string' && typeof m.texto === 'string'
    && typeof m.fecha === 'string' && Number.isFinite(Date.parse(m.fecha))));
let altaresPublicos = [], altaresPublicosListos = false, altaresPublicosPromesa, altarEnColocacion = null, altarSeleccionado = null;
let altarMensajesActual = null, tokenCargaMensajes = 0, tokenAltarExplorado = 0;
let errorAltaresPublicos = false, vistaActual = null, seccionMostrada = null;
const claveAltar = (ownerId, altarId) => `${ownerId}:${altarId}`;

function guardar() {
  if (!estado || !usuarioActual || !clienteSupabase) return;
  const userId = usuarioActual.id;
  estado.perfiles.forEach(perfil => { delete perfil.nombre_madre; });
  const respaldo = { version: 1, perfiles: JSON.parse(JSON.stringify(estado.perfiles)) };
  $('#estado-respaldo').textContent = 'Guardando respaldo…';
  errorRespaldo = false;
  colaRespaldo = colaRespaldo.then(async () => {
    if (usuarioActual?.id !== userId) return;
    const { error } = await clienteSupabase.from('user_backups').upsert({
      user_id: userId, payload: respaldo, updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
    if (error) throw error;
    if (usuarioActual?.id === userId) {
      errorRespaldo = false;
      $('#estado-respaldo').textContent = 'Respaldo actualizado.';
      $('#reintentar-respaldo').hidden = true;
    }
  }).catch(error => {
    console.error('No se pudo guardar el respaldo de la cuenta.', error);
    if (usuarioActual?.id === userId) {
      errorRespaldo = true;
      $('#estado-respaldo').textContent = 'No se pudo actualizar el respaldo. Revisa tu conexión e inténtalo de nuevo.';
      $('#reintentar-respaldo').hidden = false;
      aviso('No se pudo actualizar el respaldo.');
    }
  });
  return colaRespaldo;
}

const VIDEO_BUCKET = 'memory-videos';
const VIDEO_MAX_BYTES = 50 * 1024 * 1024;
const VIDEO_FORMATOS = new Map([
  ['video/mp4', 'mp4'],
  ['video/webm', 'webm'],
  ['video/quicktime', 'mov']
]);

function tipoVideo(archivo) {
  const tipo = VIDEO_FORMATOS.has(archivo.type) ? archivo.type : '';
  if (tipo) return tipo;
  const extension = archivo.name.split('.').pop()?.toLowerCase();
  return ({ mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' })[extension];
}

function esArchivoVideo(archivo) {
  return archivo.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(archivo.name);
}

async function subirVideo(archivo, perfilId, objetoId) {
  const tipo = tipoVideo(archivo);
  if (!tipo) throw new Error('Formato no compatible. Usa un video MP4, MOV o WebM.');
  if (archivo.size > VIDEO_MAX_BYTES) throw new Error('El video no puede superar los 50 MB.');
  if (!clienteSupabase || !usuarioActual) throw new Error('Inicia sesión para guardar videos.');

  const extension = VIDEO_FORMATOS.get(tipo);
  const ruta = `${usuarioActual.id}/${perfilId}/${objetoId}/${uid()}.${extension}`;
  const { data, error } = await clienteSupabase.storage.from(VIDEO_BUCKET).upload(ruta, archivo, {
    contentType: tipo,
    upsert: false
  });
  if (error) throw new Error(`No se pudo subir el video: ${error.message}`);
  return { path: data.path, name: archivo.name, type: tipo };
}

async function borrarVideoStorage(video) {
  if (!video?.path) return;
  const { error } = await clienteSupabase.storage.from(VIDEO_BUCKET).remove([video.path]);
  if (error) throw error;
}

async function borrarVideosGuardados(videos) {
  try {
    await Promise.all(videos.filter(Boolean).map(borrarVideoStorage));
  } catch (error) {
    console.error('No se pudieron eliminar todos los videos asociados.', error);
    aviso('El recuerdo se guardó, pero no se pudo eliminar un video anterior.');
  }
}

async function urlVideoFirmada(video) {
  if (!clienteSupabase) throw new Error('Falta la configuración de almacenamiento de videos.');
  const { data, error } = await clienteSupabase.storage.from(VIDEO_BUCKET)
    .createSignedUrl(video.path, 3600);
  if (error) throw error;
  return data.signedUrl;
}

async function cargarVideo(pedestal, video, objeto) {
  const reproductor = document.createElement('video');
  reproductor.controls = true;
  reproductor.playsInline = true;
  reproductor.preload = 'metadata';
  reproductor.setAttribute('aria-label', `Video de ${objeto.nombre}`);
  pedestal.replaceChildren(reproductor);
  try {
    const url = await urlVideoFirmada(video);
    if (actual.o !== objeto || !reproductor.isConnected) return;
    reproductor.src = url;
  } catch (error) {
    console.error('No se pudo cargar el video del recuerdo.', error);
    if (actual.o === objeto && reproductor.isConnected) {
      pedestal.replaceChildren(document.createTextNode('No se pudo cargar este video.'));
      aviso('No se pudo cargar el video del recuerdo.');
    }
  }
}

const importacionesLocales = new Set();
function perfilesLegado() {
  const valor = leer('memento.v1');
  if (!valor) return [];
  try {
    const legado = JSON.parse(valor);
    if (!Array.isArray(legado.perfiles) || legado.perfiles.some(p => !perfilValido(p))) {
      throw new Error('Los datos locales no tienen el formato esperado.');
    }
    legado.perfiles.forEach(perfil => { delete perfil.nombre_madre; });
    return legado.perfiles;
  } catch (error) {
    console.error('No se pudieron leer los datos anteriores de este navegador.', error);
    return [];
  }
}

function actualizarImportacionLocal() {
  const importacionId = `memento.importado.${usuarioActual?.id}`;
  const yaImportado = importacionesLocales.has(importacionId) || leer(importacionId) === 'si';
  $('#importar-datos-locales').hidden = yaImportado || perfilesLegado().length === 0;
}

async function importarDatosLocales() {
  if (!estado || !usuarioActual) return;
  const perfiles = perfilesLegado();
  if (!perfiles.length) {
    $('#importar-datos-locales').hidden = true;
    return;
  }
  const confirmado = window.confirm(
    `Se copiarán ${perfiles.length} altares guardados en este navegador a la cuenta ${usuarioActual.email}. `
    + 'La copia puede incluir los perfiles de ejemplo guardados localmente. Los datos locales no se borrarán. ¿Continuar?'
  );
  if (!confirmado) return;

  const boton = $('#importar-datos-locales');
  const userId = usuarioActual.id;
  const estadoCuenta = estado;
  const anteriores = estado.perfiles;
  boton.disabled = true;
  $('#cerrar-sesion').disabled = true;
  try {
    const copias = perfiles.map(perfil => {
      const copia = JSON.parse(JSON.stringify(perfil));
      const idsObjetos = new Map(copia.objetos.map(objeto => [objeto.id, uid()]));
      copia.id = uid();
      copia.objetos.forEach(objeto => { objeto.id = idsObjetos.get(objeto.id); });
      copia.conexiones = copia.conexiones
        .filter(conexion => idsObjetos.has(conexion.a) && idsObjetos.has(conexion.b))
        .map(conexion => ({
          ...conexion, id: uid(), a: idsObjetos.get(conexion.a), b: idsObjetos.get(conexion.b)
        }));
      delete copia.velas;
      delete copia.soloLectura;
      return copia;
    });
    estado.perfiles = [...anteriores, ...copias];
    render();
    await guardar();
    await colaRespaldo;
    if (estado !== estadoCuenta || usuarioActual?.id !== userId) return;
    if (errorRespaldo) {
      estado.perfiles = anteriores;
      render();
      return;
    }
    const clave = `memento.importado.${userId}`;
    importacionesLocales.add(clave);
    if (!escribir(clave, 'si')) {
      $('#estado-respaldo').textContent = 'Importación respaldada. No pudimos registrar en este navegador que ya se importó; evita repetirla.';
    }
    actualizarImportacionLocal();
    aviso('Los altares anteriores ya están respaldados en esta cuenta.');
  } catch (error) {
    if (estado === estadoCuenta) {
      estado.perfiles = anteriores;
      render();
    }
    console.error('No se pudieron importar los datos anteriores.', error);
    aviso('No se pudieron importar los datos anteriores.');
  } finally {
    boton.disabled = false;
    $('#cerrar-sesion').disabled = false;
  }
}

const fecha = v => {
  const [a, m, d] = (v || '').split('-');
  return d ? new Date(a, m - 1, d).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }) : v || '';
};
function coordenada(valor, limite) {
  if (valor === '' || valor === null || valor === undefined) return null;
  const numero = Number(valor);
  return Number.isFinite(numero) && Math.abs(numero) <= limite ? numero : null;
}
const anio = v => (v || '').slice(0, 4);
const rango = (p, formato) => {
  const a = formato(p.nacimiento), b = formato(p.partida);
  return a && b && a !== b ? texto('rango', { desde: a, hasta: b }) : b || a;
};
const ordenados = p => [...p.objetos].sort((a, b) => (a.fecha || '9').localeCompare(b.fecha || '9'));
const rutaObjeto = (p, o) => `#/perfil/${p.id}/objeto/${o.id}`;

// Pone texto en cada [data-campo] del bloque; si queda vacío, lo oculta.
function llenar(raiz, datos) {
  for (const el of $$('[data-campo]', raiz)) {
    if (!(el.dataset.campo in datos)) continue;
    const v = datos[el.dataset.campo] ?? '';
    el.textContent = v;
    el.hidden = v === '';
  }
}
function indicarVideoNoDisponible(el) {
  const mensaje = document.createElement('span');
  mensaje.className = 'pieza-video-error';
  mensaje.textContent = 'Video no disponible';
  el.replaceChildren(mensaje);
}

async function cargarMiniaturaVideo(el, video, objeto) {
  const miniatura = document.createElement('video');
  miniatura.className = 'pieza-video';
  miniatura.muted = true;
  miniatura.loop = true;
  miniatura.autoplay = true;
  miniatura.playsInline = true;
  miniatura.preload = 'metadata';
  miniatura.setAttribute('aria-hidden', 'true');
  miniatura.tabIndex = -1;
  miniatura.addEventListener('error', () => {
    if (!miniatura.isConnected) return;
    console.error(`No se pudo reproducir la miniatura del video «${objeto.nombre}».`, miniatura.error);
    indicarVideoNoDisponible(el);
  }, { once: true });
  el.replaceChildren(miniatura);
  try {
    const url = await urlVideoFirmada(video);
    if (miniatura.isConnected) miniatura.src = url;
  } catch (error) {
    if (!miniatura.isConnected) return;
    console.error(`No se pudo cargar la miniatura del video «${objeto.nombre}».`, error);
    indicarVideoNoDisponible(el);
  }
}

function visual(el, o, reproducirVideo = false) {
  const icono = ['zapatito', 'osito', 'mechon', 'pulsera', 'chupete', 'foto', 'ecografia', 'carta', 'dibujo', 'vhs', 'cajita', 'mantita', 'autito', 'flor', 'diente', 'sonajero'].includes(o.tipo)
    ? o.tipo : 'cajita';
  el.innerHTML = o.foto ? '<img alt="">' : o.video && !reproducirVideo
    ? '<svg class="icono" viewBox="0 0 24 24"><use href="#u-video"/></svg>'
    : `<svg class="icono" viewBox="0 0 64 64"><use href="#i-${icono}"/></svg>`;
  if (o.foto) el.firstChild.src = o.foto;
  if (o.video && reproducirVideo) void cargarMiniaturaVideo(el, o.video, o);
}
function retrato(el, p) {
  el.innerHTML = p.foto ? '<img alt="">' : '<span class="inicial" aria-hidden="true"></span>';
  el.firstChild[p.foto ? 'src' : 'textContent'] = p.foto || p.nombre.charAt(0);
  if (p.foto) el.firstChild.decoding = 'async';
}

// ---------- Vistas ----------
function render(nueva) {
  const [, v, pid, , oid] = location.hash.split('/');
  const p = perfilesVisibles().find(x => x.id === pid);
  const o = p?.objetos.find(x => x.id === oid);
  // Explorar y «Acerca del proyecto» son secciones de Inicio: sus rutas bajan hasta ellas.
  const vista = !v || v === 'proyecto' || v === 'explorar' ? 'inicio'
    : v === 'coleccion' || v === 'privacidad' ? v
      : o ? 'objeto' : p && !oid ? 'perfil' : 'nada';
  const mismaVista = vista === vistaActual;
  actual = { p, o };
  vistaActual = vista;

  // El desplegable de un altar se abre desde el cielo de Inicio; se cierra solo si se
  // navega a otra vista.
  const desplegableExplorar = $('#d-explorar-altar');
  if (desplegableExplorar.open && desplegableExplorar.dataset.origen !== vista) desplegableExplorar.close();
  $$('[data-vista]').forEach(s => (s.hidden = s.dataset.vista !== vista));
  if (vista === 'inicio') pintarInicio();
  if (vista === 'coleccion') pintarColeccion();
  if (vista === 'perfil') pintarPerfil();
  if (vista === 'objeto') pintarObjeto();

  document.title = vista === 'privacidad'
    ? `Políticas de privacidad · ${tituloBase}`
    : [o?.nombre || p?.nombre, tituloBase].filter(Boolean).join(' · ');
  const navActual = vista === 'inicio' ? 'inicio'
    : vista === 'coleccion' || vista === 'perfil' || vista === 'objeto' ? 'coleccion' : null;
  $$('[data-nav]').forEach(a => a.dataset.nav === navActual
    ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (authLista && vista === 'coleccion' && !usuarioActual && !$('#acceso').open) {
    mostrarAcceso(!clienteSupabase
      ? 'Falta configurar Supabase para entrar a Mi altar. Sigue las instrucciones de mixi-app/SUPABASE.md.'
      : errorCarga);
  }
  const seccion = v === 'explorar' ? '#explorar' : v === 'proyecto' ? '#acerca-del-proyecto' : null;
  if (nueva) {
    if (!seccion) scrollTo(0, 0);
    // Si se baja a una sección, la vista aparece sin desplazarse para que el salto llegue justo.
    if (!mismaVista) {
      $('#vista').animate(seccion ? [{ opacity: 0 }, { opacity: 1 }]
        : [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }],
        { duration: 900, easing: 'cubic-bezier(.2,.7,.2,1)' });
    }
  }
  // Solo se baja a la sección al llegar a la ruta, no cada vez que se vuelven a pintar los datos.
  // Se espera a las tipografías: si cambian el alto del título, el salto quedaría corrido.
  if (seccion && (nueva || seccionMostrada !== location.hash)) {
    seccionMostrada = location.hash;
    const suave = nueva && mismaVista && !movimientoReducido.matches;
    document.fonts.ready.then(() => setTimeout(() =>
      $(seccion).scrollIntoView({ block: 'start', behavior: suave ? 'smooth' : 'instant' }), 50));
  } else if (!seccion) {
    seccionMostrada = null;
  }
}

function pintarColeccion() {
  const lista = $('#perfiles');
  const nuevo = $('.perfil-tarjeta.nueva', lista);
  const perfiles = perfilesVisibles();
  nuevo.hidden = !usuarioActual;
  nuevo.querySelector('[data-campo="accion"]').textContent = perfiles.length
    ? 'Añadir otro altar' : 'Crear mi primer altar';
  $('#perfiles-vacio').hidden = !usuarioActual || perfiles.length > 0;
  $$('.perfil-tarjeta:not(.nueva)', lista).forEach(n => n.remove());
  lista.prepend(...perfiles.map(p => {
    const n = clon('t-perfil');
    n.href = '#/perfil/' + p.id;
    n.style.setProperty('--h', p.hue);
    n.classList.toggle('referencia', !!p.soloLectura);
    retrato($('.retrato', n), p);
    llenar(n, {
      nombre: p.nombre, anios: fecha(p.partida), frase: p.frase,
      recuerdos: cuenta(p.objetos.length, 'recuerdos'),
      referencia: p.soloLectura ? 'Ejemplo de referencia · solo lectura' : ''
    });
    return n;
  }));
}

function asegurarAltaresPublicos() {
  if (!altaresPublicosListos && !altaresPublicosPromesa) altaresPublicosPromesa = cargarAltaresPublicos();
}

function altaresLocalesPublicos() {
  return perfilesVisibles().filter(p => !p.soloLectura && !p.privado);
}

// Las estrellas del cielo compartido: los altares públicos y, si hay sesión, los propios ya ubicados.
function altaresDelCielo() {
  const perfilesPorClave = new Map(perfilesVisibles().map(p => [claveAltar(usuarioActual?.id, p.id), p]));
  const remotos = altaresPublicos.filter(altar => !perfilesPorClave.get(claveAltar(altar.owner_id, altar.id))?.privado);
  const locales = altaresLocalesPublicos().filter(p => puntoCieloValido(p.puntoCielo)).map(p => ({
    id: p.id, owner_id: usuarioActual.id, nombre: p.nombre, x: p.puntoCielo.x, y: p.puntoCielo.y
  }));
  const idsLocales = new Set(locales.map(altar => claveAltar(altar.owner_id, altar.id)));
  return [
    ...remotos.filter(altar => !idsLocales.has(claveAltar(altar.owner_id, altar.id))),
    ...locales
  ];
}

// Las uniones de la constelación se trazan una tras otra cuando el cielo está a la vista, como si
// las estrellas se fueran uniendo. Cada unión se traza una sola vez por visita: si el cielo se vuelve
// a pintar, las ya trazadas siguen completas, las que iban a medio camino continúan y solo las
// nuevas (por ejemplo, al ubicar un altar) se suman al final.
const DURACION_UNION = 1100;
const unionesInicio = new Map(); // clave de la unión → instante en que empieza a trazarse
let lineasUniones = [], ultimaUnion = -Infinity, cuadroUniones = 0, cieloALaVista = false;

function programarUniones(ahora) {
  const paso = Math.min(550, Math.max(140, 8000 / lineasUniones.length));
  for (const { clave } of lineasUniones) {
    if (unionesInicio.has(clave)) continue;
    ultimaUnion = Math.max(ahora + 300, ultimaUnion + paso);
    unionesInicio.set(clave, ultimaUnion);
  }
}

function avanzarUniones(ahora) {
  cancelAnimationFrame(cuadroUniones);
  if (cieloALaVista) programarUniones(ahora);
  let enCamino = false;
  for (const union of lineasUniones) {
    const inicio = unionesInicio.get(union.clave);
    const avance = movimientoReducido.matches ? 1
      : inicio === undefined ? 0 : Math.min(1, Math.max(0, (ahora - inicio) / DURACION_UNION));
    if (inicio !== undefined && avance < 1) enCamino = true;
    const t = 1 - (1 - avance) ** 3; // se frena al llegar a la otra estrella
    union.linea.setAttribute('x2', union.x1 + (union.x2 - union.x1) * t);
    union.linea.setAttribute('y2', union.y1 + (union.y2 - union.y1) * t);
    union.linea.style.visibility = avance > 0 ? '' : 'hidden';
  }
  cuadroUniones = enCamino ? requestAnimationFrame(avanzarUniones) : 0;
}

function trazarConstelacion(svg, altares) {
  const puntos = [...altares].sort((a, b) =>
    Number(a.x) - Number(b.x) || Number(a.y) - Number(b.y)
      || `${a.owner_id}:${a.id}`.localeCompare(`${b.owner_id}:${b.id}`));
  const conectados = new Set([0]);
  const espacioSvg = 'http://www.w3.org/2000/svg';
  lineasUniones = [];

  while (conectados.size < puntos.length) {
    let masCercano = null;
    let distanciaMinima = Infinity;
    for (const i of conectados) {
      for (let j = 0; j < puntos.length; j++) {
        if (conectados.has(j)) continue;
        const dx = Number(puntos[i].x) - Number(puntos[j].x);
        const dy = Number(puntos[i].y) - Number(puntos[j].y);
        const distancia = dx * dx + dy * dy;
        if (distancia < distanciaMinima) {
          distanciaMinima = distancia;
          masCercano = [i, j];
        }
      }
    }

    if (!masCercano) break;
    const [i, j] = masCercano;
    const desde = puntos[i], hasta = puntos[j];
    const linea = document.createElementNS(espacioSvg, 'line');
    linea.classList.add('cielo-conexion');
    linea.style.visibility = 'hidden';
    svg.append(linea);
    // La línea crece desde la estrella que ya estaba unida hacia la nueva. Sus extremos los pone
    // ubicarEstrellas, en el lugar donde cada estrella se muestra.
    lineasUniones.push({
      linea,
      desde: claveAltar(desde.owner_id, desde.id), hasta: claveAltar(hasta.owner_id, hasta.id),
      x1: 0, y1: 0, x2: 0, y2: 0,
      clave: [`${desde.x},${desde.y}`, `${hasta.x},${hasta.y}`].sort().join('|')
    });
    conectados.add(j);
  }
}

// Cada estrella se guarda en % del cielo, y el cielo de un celular es alto y angosto, mientras que
// el de un computador es ancho y bajo: dos estrellas bien separadas en una pantalla pueden quedar
// encimadas en la otra. Al mostrarlas, las que quedan a menos de SEPARACION_ESTRELLAS píxeles se
// apartan lo justo para que se pueda tocar cada una; el punto guardado no cambia. Se reacomodan
// cada vez que el cielo cambia de tamaño (ver el ResizeObserver de más abajo).
const SEPARACION_ESTRELLAS = 44;
let estrellasPintadas = []; // { clave, estrella, x, y }: el botón de cada altar y su punto guardado

function separarEstrellas(puntos, ancho, alto) {
  const enPantalla = puntos.map(p => ({ ...p, x: p.x / 100 * ancho, y: p.y / 100 * alto }))
    .sort((a, b) => a.clave.localeCompare(b.clave)); // el mismo orden da el mismo resultado
  // Mismos márgenes que al elegir un punto (ver el clic en #cielo).
  const xMin = .04 * ancho, xMax = .96 * ancho, yMin = .08 * alto, yMax = .92 * alto;
  for (let vuelta = 0; vuelta < 120; vuelta++) {
    let encimadas = false;
    for (let i = 0; i < enPantalla.length; i++) {
      for (let j = i + 1; j < enPantalla.length; j++) {
        const a = enPantalla[i], b = enPantalla[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        if (Math.abs(dx) >= SEPARACION_ESTRELLAS || Math.abs(dy) >= SEPARACION_ESTRELLAS) continue;
        let distancia = Math.hypot(dx, dy);
        if (distancia >= SEPARACION_ESTRELLAS - .5) continue;
        encimadas = true;
        if (distancia < .01) { // en el mismo punto: se apartan en una dirección fija
          dx = Math.cos(j * 2.4);
          dy = Math.sin(j * 2.4);
          distancia = 1;
        }
        const empuje = (SEPARACION_ESTRELLAS - distancia) / 2 / distancia;
        a.x -= dx * empuje; a.y -= dy * empuje;
        b.x += dx * empuje; b.y += dy * empuje;
      }
    }
    for (const p of enPantalla) {
      p.x = Math.min(xMax, Math.max(xMin, p.x));
      p.y = Math.min(yMax, Math.max(yMin, p.y));
    }
    if (!encimadas) break;
  }
  return new Map(enPantalla.map(p => [p.clave, { x: p.x / ancho * 100, y: p.y / alto * 100 }]));
}

function ubicarEstrellas() {
  const area = $('#cielo-estrellas');
  const ancho = area.clientWidth, alto = area.clientHeight;
  // Con el cielo oculto no hay tamaño que medir: se usan los puntos guardados.
  const lugares = ancho && alto
    ? separarEstrellas(estrellasPintadas, ancho, alto)
    : new Map(estrellasPintadas.map(p => [p.clave, { x: p.x, y: p.y }]));
  for (const { clave, estrella } of estrellasPintadas) {
    const { x, y } = lugares.get(clave);
    estrella.style.left = `${+x.toFixed(3)}%`;
    estrella.style.top = `${+y.toFixed(3)}%`;
    // Cerca de los bordes, el nombre se corre hacia adentro para que no quede cortado.
    if (x < 20) estrella.dataset.lado = 'inicio';
    else if (x > 80) estrella.dataset.lado = 'fin';
    else delete estrella.dataset.lado;
  }
  for (const union of lineasUniones) {
    ({ x: union.x1, y: union.y1 } = lugares.get(union.desde));
    ({ x: union.x2, y: union.y2 } = lugares.get(union.hasta));
    union.linea.setAttribute('x1', union.x1);
    union.linea.setAttribute('y1', union.y1);
  }
  avanzarUniones(performance.now());
}

new ResizeObserver(() => {
  const area = $('#cielo-estrellas');
  if (area.clientWidth && area.clientHeight) ubicarEstrellas();
}).observe($('#cielo-estrellas'));

new IntersectionObserver(([entrada]) => {
  cieloALaVista = entrada.isIntersecting;
  if (cieloALaVista) avanzarUniones(performance.now());
}, { threshold: .25 }).observe($('#cielo'));

function pintarCielo() {
  const cielo = $('#cielo'), estrellas = $('#cielo-estrellas'), selector = $('#altar-explorar');
  const altares = altaresDelCielo();
  estrellas.replaceChildren();
  const conexiones = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  conexiones.classList.add('cielo-conexiones');
  conexiones.setAttribute('viewBox', '0 0 100 100');
  conexiones.setAttribute('preserveAspectRatio', 'none');
  conexiones.setAttribute('aria-hidden', 'true');
  trazarConstelacion(conexiones, altares);
  estrellas.append(conexiones);
  estrellasPintadas = [];
  for (const altar of altares) {
    const estrella = document.createElement('button');
    estrella.type = 'button';
    estrella.className = 'cielo-estrella';
    estrella.dataset.altar = altar.id;
    estrella.dataset.ownerId = altar.owner_id;
    estrella.setAttribute('aria-label', `Altar de ${altar.nombre}`);
    estrella.setAttribute('aria-pressed', String(claveAltar(altar.owner_id, altar.id) === altarSeleccionado));
    const nombre = document.createElement('span');
    nombre.className = 'cielo-nombre';
    nombre.textContent = altar.nombre;
    // Indicación que solo se ve en celulares, tras el primer toque (ver el clic en #cielo).
    const abrir = document.createElement('span');
    abrir.className = 'cielo-abrir';
    abrir.setAttribute('aria-hidden', 'true');
    abrir.textContent = texto('estrella-abrir');
    estrella.append(nombre, abrir);
    estrellas.append(estrella);
    estrellasPintadas.push({
      clave: claveAltar(altar.owner_id, altar.id), estrella, x: Number(altar.x), y: Number(altar.y)
    });
  }
  ubicarEstrellas();
  cielo.setAttribute('aria-label', altares.length
    ? `Cielo estrellado con ${altares.length} altares ubicados. Selecciona una estrella para ver su nombre. Para ubicar un altar, elígelo en el menú, pulsa Elegir un punto y haz clic en el cielo.`
    : 'Cielo estrellado sin altares ubicados todavía. Para ubicar un altar, elígelo en el menú, pulsa Elegir un punto y haz clic en el cielo.');
  const seleccionado = altares.find(altar => claveAltar(altar.owner_id, altar.id) === altarSeleccionado);
  if (seleccionado) {
    $('#cielo-seleccion').textContent =
      `Altar de ${seleccionado.nombre} · su ubicación es simbólica y no muestra una dirección.`;
  } else {
    altarSeleccionado = null;
    $('#cielo-seleccion').textContent = altares.length
      ? 'Cada estrella guarda un lugar de memoria.'
      : 'Todavía no hay altares ubicados en este cielo.';
  }

  const disponibles = usuarioActual && estado ? perfilesVisibles().filter(p => !p.soloLectura) : [];
  selector.replaceChildren();
  const opcionInicial = document.createElement('option');
  opcionInicial.value = '';
  opcionInicial.disabled = true;
  opcionInicial.selected = true;
  opcionInicial.textContent = usuarioActual
    ? disponibles.length ? 'Elige un altar' : 'No tienes altares'
    : clienteSupabase ? 'Inicia sesión o crea una cuenta' : 'Exploración pública';
  selector.append(opcionInicial);
  for (const perfil of disponibles) {
    const opcion = document.createElement('option');
    opcion.value = perfil.id;
    opcion.textContent = perfil.nombre;
    selector.append(opcion);
  }
  selector.disabled = disponibles.length === 0;
  $('#cielo-ubicar').disabled = disponibles.length === 0;
  // Sin cuenta no se puede guardar una estrella: el panel lo dice y ofrece entrar o crearla.
  $('#cielo-cuenta').hidden = !!usuarioActual;
  $('#cielo-acciones').hidden = !usuarioActual;
  if (!disponibles.length && usuarioActual) {
    $('#cielo-mensaje').textContent = 'Crea un altar en Mi altar para elegir un punto y mostrarlo en este cielo.';
  }
  if (altares.length === 0) {
    $('#cielo-seleccion').textContent = 'Todavía no hay altares ubicados en este cielo.';
  }
  pintarCuentaCielo();
}

function mostrarAltarExplorado(id, ownerId) {
  const propio = usuarioActual?.id === ownerId
    ? perfilesVisibles().find(p => p.id === id && !p.soloLectura && !p.privado)
    : null;
  const publico = altaresPublicos.find(altar => altar.id === id && altar.owner_id === ownerId);
  const nombre = propio?.nombre || publico?.nombre;
  if (!nombre) return;

  // Los altares propios se muestran con los datos de la cuenta; los demás se piden a Supabase,
  // así cualquier visitante, con o sin cuenta, puede ver el altar.
  const token = ++tokenAltarExplorado;
  pintarFichaExplorada(propio, nombre, propio ? '' : 'Cargando el altar…', !!propio);
  if (!propio) void cargarAltarPublico(id, ownerId, nombre, token);

  altarMensajesActual = ownerId ? { ownerId, altarId: id } : null;
  $('#mensajes-publicos-titulo').textContent = `Deja un mensaje para ${nombre}`;
  $('#mensajes-publicos-lista').replaceChildren();
  $('#mensajes-publicos-lista').hidden = true;
  $('#mensajes-publicos-desliza').hidden = true;
  $('#mensaje-publico-estado').textContent = '';
  configurarFormularioMensajesPublicos();
  if (altarMensajesActual) void cargarMensajesPublicos(altarMensajesActual);
  else $('#mensaje-publico-estado').textContent = 'Los mensajes están disponibles para altares públicos.';

  const dialogo = $('#d-explorar-altar');
  dialogo.dataset.origen = vistaActual;
  if (!dialogo.open) dialogo.showModal();
}

async function cargarAltarPublico(id, ownerId, nombre, token) {
  try {
    if (!clienteSupabase) throw new Error('Falta la configuración de Supabase.');
    const { data, error } = await clienteSupabase.rpc('get_public_altar', { p_owner_id: ownerId, p_altar_id: id });
    if (error) throw error;
    if (token !== tokenAltarExplorado) return;
    if (!data || typeof data !== 'object' || typeof data.nombre !== 'string') {
      throw new Error('El altar ya no está disponible en el cielo.');
    }
    const perfil = {
      ...data,
      objetos: Array.isArray(data.objetos) ? data.objetos.filter(o => o && typeof o.id === 'string') : []
    };
    pintarFichaExplorada(perfil, perfil.nombre || nombre, '', false);
  } catch (error) {
    if (token !== tokenAltarExplorado) return;
    console.error('No se pudo cargar la información pública del altar.', error);
    pintarFichaExplorada(null, nombre, 'No se pudo cargar la información de este altar. Inténtalo de nuevo más tarde.', false);
  }
}

// Rellena el desplegable de Explorar. Sin perfil solo muestra el nombre y el aviso.
// Los recuerdos llevan a su página solo en los altares propios: los ajenos no tienen esa ruta.
function textoRecuerdo(valor) {
  if (typeof valor === 'string') return valor.trim();
  if (Array.isArray(valor)) {
    return valor
      .filter(parrafo => typeof parrafo === 'string')
      .map(parrafo => parrafo.trim())
      .filter(Boolean)
      .join('\n\n');
  }
  return '';
}

function historiaRecuerdo(objeto) {
  const historia = textoRecuerdo(objeto.historia);
  const descripcion = textoRecuerdo(objeto.descripcion) || textoRecuerdo(objeto.description);
  return [...new Set([descripcion, historia].filter(Boolean))].join('\n\n');
}

// Las historias del relicario se ven recortadas a unas líneas: «Leer más» aparece solo
// cuando el texto no cabe. Se revisa cada vez que cambia su tamaño (al abrir la ventana,
// al cargar el altar o al girar el celular).
const observadorHistorias = new ResizeObserver(entradas => {
  for (const { target } of entradas) {
    const detalle = target.closest('.explorar-pieza-detalle');
    if (!detalle || detalle.classList.contains('abierta')) continue;
    $('.explorar-pieza-mas', detalle).hidden = target.scrollHeight <= target.clientHeight + 1;
  }
});

function pintarFichaExplorada(perfil, nombre, aviso, propio) {
  $('#explorar-perfil-nombre').textContent = nombre;
  $('#explorar-perfil-fechas').textContent = perfil
    ? rango(perfil, fecha) || 'Altar público'
    : 'Altar público · ubicación simbólica';
  const retratoExplorado = $('#explorar-perfil-retrato');
  retratoExplorado.style.setProperty('--h', perfil?.hue ?? 30);
  if (perfil) {
    retrato(retratoExplorado, { ...perfil, nombre });
  } else {
    retratoExplorado.innerHTML = '<span class="inicial" aria-hidden="true"></span>';
    retratoExplorado.firstChild.textContent = nombre.charAt(0);
  }

  const detalles = {
    'explorar-perfil-relacion': perfil?.relacion || '',
    'explorar-perfil-frase': perfil?.frase || '',
    'explorar-perfil-bio': perfil?.bio || '',
    'explorar-perfil-proceso': perfil?.proceso_perdida || ''
  };
  for (const [idDetalle, valor] of Object.entries(detalles)) {
    const elemento = $('#' + idDetalle);
    elemento.textContent = valor;
    elemento.hidden = !valor;
  }

  const compartido = $('#explorar-perfil-compartido');
  compartido.textContent = aviso;
  compartido.hidden = !aviso;

  const archivo = $('#explorar-perfil-archivo');
  const vitrina = $('#explorar-vitrina');
  const vacio = $('#explorar-vitrina-vacia');
  archivo.hidden = !perfil;
  observadorHistorias.disconnect();
  if (perfil) {
    const objetos = ordenados(perfil);
    vitrina.replaceChildren(...objetos.map((objeto, indice) => {
      const pieza = clon('t-pieza');
      if (propio) {
        pieza.href = rutaObjeto(perfil, objeto);
      } else {
        pieza.removeAttribute('href');
      }
      visual($('.pieza-visual', pieza), objeto, true);
      const historia = historiaRecuerdo(objeto);
      llenar(pieza, {
        nombre: objeto.nombre,
        fecha: fecha(objeto.fecha) || texto('sin-fecha')
      });
      // La foto, el nombre y la fecha van en el enlace; la historia queda debajo, fuera de él,
      // para que el botón «Leer más» no quede dentro de un enlace.
      const recuerdo = document.createElement('div');
      recuerdo.className = 'explorar-pieza';
      const detalle = document.createElement('div');
      detalle.className = 'explorar-pieza-detalle';
      const historiaEl = document.createElement('span');
      historiaEl.className = 'explorar-pieza-historia';
      historiaEl.id = `explorar-historia-${indice}`;
      historiaEl.textContent = historia || 'Sin historia compartida.';
      const leerMas = document.createElement('button');
      leerMas.type = 'button';
      leerMas.className = 'explorar-pieza-mas';
      leerMas.dataset.accion = 'leer-historia';
      leerMas.setAttribute('aria-controls', historiaEl.id);
      leerMas.setAttribute('aria-expanded', 'false');
      leerMas.textContent = texto('historia-leer-mas');
      leerMas.hidden = true;
      detalle.append(historiaEl, leerMas);
      observadorHistorias.observe(historiaEl);
      recuerdo.append(pieza, detalle);
      return recuerdo;
    }));
    vitrina.hidden = objetos.length === 0;
    vacio.hidden = objetos.length > 0;
    // Cada altar se abre en su primer recuerdo, no donde quedó el anterior.
    requestAnimationFrame(() => { vitrina.scrollLeft = 0; });
  } else {
    vitrina.replaceChildren();
    vitrina.hidden = true;
    vacio.hidden = true;
  }
}

function puntoCieloValido(punto) {
  return punto && coordenada(punto.x, 100) !== null && coordenada(punto.y, 100) !== null;
}

function iniciarUbicacion() {
  const perfil = perfilesVisibles().find(p => p.id === $('#altar-explorar').value);
  if (!perfil || perfil.soloLectura) return;
  altarEnColocacion = perfil.id;
  $('#cielo').classList.add('ubicando');
  $('#cielo-ayuda').textContent = `Haz clic en el cielo para ubicar el altar de ${perfil.nombre}.`;
  $('#cielo-ayuda').hidden = false;
  $('#cielo-mensaje').textContent = `Haz clic en el cielo para ubicar el altar de ${perfil.nombre}.`;
}

function guardarPuntoCielo(x, y) {
  const perfil = perfilesVisibles().find(p => p.id === altarEnColocacion);
  if (!perfil || perfil.soloLectura) {
    altarEnColocacion = null;
    $('#cielo').classList.remove('ubicando');
    $('#cielo-ayuda').hidden = true;
    pintarCielo();
    return;
  }
  perfil.puntoCielo = { x: +x.toFixed(1), y: +y.toFixed(1) };
  delete perfil.privado;
  const nombre = perfil.nombre;
  altarSeleccionado = claveAltar(usuarioActual.id, perfil.id);
  altarEnColocacion = null;
  $('#cielo').classList.remove('ubicando');
  $('#cielo-ayuda').hidden = true;
  $('#cielo-mensaje').textContent = 'El punto es simbólico; no muestra una dirección.';
  guardar();
  pintarCielo();
  $('#cielo-seleccion').textContent = `El altar de ${nombre} ya tiene un lugar en este cielo.`;
  aviso('El altar quedó ubicado en el cielo.');
}

// En pantallas táctiles no hay cursor que muestre el nombre de una estrella al pasar sobre ella:
// el primer toque la enciende y muestra su nombre, y el segundo, sobre la misma, abre su altar.
let punteroCielo = 'mouse';
$('#cielo').addEventListener('pointerdown', e => { punteroCielo = e.pointerType; });

$('#cielo').addEventListener('click', e => {
  const areaEstrellas = $('#cielo-estrellas');
  if (altarEnColocacion && areaEstrellas.contains(e.target)) {
    const rect = areaEstrellas.getBoundingClientRect();
    const x = Math.max(4, Math.min(96, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(8, Math.min(92, ((e.clientY - rect.top) / rect.height) * 100));
    guardarPuntoCielo(x, y);
    return;
  }
  const estrella = e.target.closest('.cielo-estrella');
  if (estrella) {
    const altar = estrella.dataset.altar;
    const ownerId = estrella.dataset.ownerId;
    // e.detail es 0 cuando se activa con el teclado: en ese caso se abre directamente.
    const tactil = e.detail > 0 && punteroCielo === 'touch';
    const yaEncendida = estrella.getAttribute('aria-pressed') === 'true';
    const soloNombre = tactil && !yaEncendida;
    altarSeleccionado = claveAltar(ownerId, altar);
    $$('.cielo-estrella', $('#cielo')).forEach(el => {
      el.setAttribute('aria-pressed', String(el === estrella));
      el.toggleAttribute('data-previa', el === estrella && soloNombre);
    });
    const local = usuarioActual?.id === ownerId
      ? perfilesVisibles().find(p => p.id === altar)
      : null;
    const publico = altaresPublicos.find(p => p.id === altar && p.owner_id === ownerId);
    const nombre = local?.nombre || publico?.nombre || 'este altar';
    $('#cielo-seleccion').textContent =
      `Altar de ${nombre} · su ubicación es simbólica y no muestra una dirección.`;
    if (soloNombre) return;
    mostrarAltarExplorado(altar, ownerId);
    return;
  }
});
$('#altar-explorar').addEventListener('change', () => {
  altarEnColocacion = null;
  $('#cielo').classList.remove('ubicando');
  $('#cielo-ayuda').hidden = true;
  $('#cielo-mensaje').textContent = '';
});
$('#cielo-ubicar').addEventListener('click', iniciarUbicacion);
// El título del panel lo retrae para dejar ver el cielo que tapa, y lo despliega al pulsarlo de nuevo.
$('#cielo-panel-plegar').addEventListener('click', e => {
  const abierto = e.currentTarget.getAttribute('aria-expanded') === 'true';
  e.currentTarget.setAttribute('aria-expanded', String(!abierto));
  $('#cielo-panel').classList.toggle('plegado', abierto);
});
$('#cielo-acceder').addEventListener('click', () => {
  // Así, al iniciar sesión, la página vuelve a bajar a este cielo para ubicar la estrella.
  if (location.hash !== '#/explorar') history.replaceState(null, '', '#/explorar');
  mostrarAcceso();
});
async function cargarAltaresPublicos() {
  try {
    if (clienteSupabase) {
      const { data, error } = await clienteSupabase.rpc('get_public_altars');
      if (error) throw error;
      if (!Array.isArray(data)) throw new Error('El servicio devolvió un formato de altares no válido.');
      altaresPublicos = data.filter(altar => altar && typeof altar.id === 'string'
        && typeof altar.owner_id === 'string'
        && typeof altar.nombre === 'string' && typeof altar.x === 'number' && typeof altar.y === 'number'
        && puntoCieloValido({ x: altar.x, y: altar.y }));
      $('#cielo-mensaje').textContent = altaresPublicos.length
        ? 'Aquí aparecen los altares públicos que ya eligieron su punto.'
        : 'Aún no hay altares públicos ubicados; puedes ser la primera persona en elegir un punto.';
    } else {
      altaresPublicos = [];
      $('#cielo-mensaje').textContent = 'Las estrellas públicas aparecerán aquí cuando haya altares ubicados.';
    }
    errorAltaresPublicos = false;
  } catch (error) {
    console.error('No se pudieron cargar los altares públicos para Explorar.', error);
    altaresPublicos = [];
    errorAltaresPublicos = true;
    $('#cielo-mensaje').textContent = 'No se pudieron cargar los altares públicos. Revisa tu conexión e inténtalo de nuevo.';
  }
  altaresPublicosListos = true;
  pintarCielo();
  if (altaresPublicos.length === 0) {
    $('#cielo-seleccion').textContent = 'Todavía no hay altares ubicados en este cielo.';
  }
}

// ---------- Inicio ----------
// Inicio muestra el cielo de Explorar (pintarCielo). Debajo se cuenta cuántas estrellas
// brillan y se decide adónde lleva «Encender una estrella».
const movimientoReducido = matchMedia('(prefers-reduced-motion: reduce)');

function pintarInicio() {
  asegurarAltaresPublicos();
  pintarCielo();
}

function pintarCuentaCielo() {
  const n = altaresDelCielo().length;
  $('#cielo-inicio-cuenta').textContent = n ? cuenta(n, 'estrellas')
    : !altaresPublicosListos ? texto('cielo-inicio-cargando')
      : errorAltaresPublicos ? texto('cielo-inicio-error') : texto('cielo-inicio-vacio');
  // Quien ya tiene altares sube al cielo a ubicarlos; quien no, empieza por crear uno.
  const tieneAltares = Boolean(usuarioActual && estado) && perfilesVisibles().some(p => !p.soloLectura);
  $('#cielo-inicio-encender').href = tieneAltares ? '#/explorar' : '#/coleccion';
}

function pintarPerfil() {
  const { p } = actual, sec = $('[data-vista=perfil]'), hay = p.objetos.length;
  sec.style.setProperty('--h', p.hue);
  retrato($('.retrato', sec), p);
  llenar(sec, { nombre: p.nombre, relacion: p.relacion || texto('relacion-vacia'), fechas: rango(p, fecha) || texto('fechas-vacias'), frase: p.frase, bio: p.bio, proceso_perdida: p.proceso_perdida });
  $('#perfil-referencia').hidden = !p.soloLectura;
  $('.perfil-cabecera .acciones', sec).hidden = !!p.soloLectura;
  $('.archivo-barra .herramientas', sec).hidden = !!p.soloLectura;
  $('#vacio [data-accion="nuevo-objeto"]').hidden = !!p.soloLectura;
  $('#vacio').hidden = hay > 0;
  const vit = $('#vitrina');
  vit.hidden = !hay;
  const objetos = ordenados(p);
  vit.dataset.cantidad = String(objetos.length);
  const piezas = objetos.map(o => {
    const n = clon('t-pieza');
    n.href = rutaObjeto(p, o);
    visual($('.pieza-visual', n), o, true);
    llenar(n, {
      nombre: o.nombre,
      fecha: fecha(o.fecha) || texto('sin-fecha')
    });
    return n;
  });
  vit.replaceChildren(...piezas);
  // Otro altar parte por su primer recuerdo; al volver al mismo se conserva el lugar.
  if (vit.dataset.altar !== p.id) vit.scrollLeft = 0;
  vit.dataset.altar = p.id;
}

function configurarFormularioMensajesPublicos() {
  const permiteEnviar = Boolean(altarMensajesActual && clienteSupabase && usuarioActual);
  $('#mensaje-publico-texto').disabled = !permiteEnviar;
  $('#mensaje-publico-remitente').disabled = !permiteEnviar;
  $('#enviar-mensaje-publico').hidden = !permiteEnviar;
  $('#iniciar-sesion-mensaje').hidden = !altarMensajesActual || !clienteSupabase || !!usuarioActual;
  $('#iniciar-sesion-mensaje').disabled = !altarMensajesActual || !clienteSupabase;
}

function pintarMensajesPublicos(mensajes) {
  const lista = $('#mensajes-publicos-lista');
  lista.replaceChildren(...mensajes.map(mensaje => {
    const item = document.createElement('div');
    item.className = 'mensaje-hijo-item';
    // Quien no firmó aparece como «Anónimo» (también los mensajes anteriores a la firma).
    const autor = mensaje.autor?.trim() || texto('mensaje-anonimo');
    const panel = document.createElement('article');
    panel.className = 'mensaje-hijo-panel';
    panel.setAttribute('aria-label', `Mensaje de ${autor}`);
    const contenido = document.createElement('p');
    contenido.className = 'mensaje-hijo-contenido';
    contenido.textContent = mensaje.texto;
    const fechaMensaje = document.createElement('time');
    fechaMensaje.className = 'mensaje-hijo-fecha';
    fechaMensaje.dateTime = mensaje.fecha;
    fechaMensaje.textContent = new Intl.DateTimeFormat('es-CL', {
      dateStyle: 'long',
      timeZone: 'UTC'
    }).format(new Date(mensaje.fecha));
    const remitente = document.createElement('p');
    remitente.className = 'mensaje-hijo-remitente';
    remitente.textContent = autor;
    const pie = document.createElement('footer');
    pie.className = 'mensaje-hijo-pie';
    pie.append(remitente, fechaMensaje);
    panel.append(contenido, pie);
    item.append(panel);
    if (mensaje.can_delete) {
      const botonEliminar = document.createElement('button');
      botonEliminar.type = 'button';
      botonEliminar.className = 'mensaje-hijo-eliminar';
      botonEliminar.dataset.accion = 'eliminar-mensaje-publico';
      botonEliminar.dataset.mensajeId = mensaje.id;
      botonEliminar.textContent = 'Eliminar mensaje';
      item.append(botonEliminar);
    }
    return item;
  }));
  // La lista está oculta cuando se acaba de abrir un altar: se parte por el primer mensaje, no
  // donde quedó el altar anterior. Al publicar o eliminar uno se conserva el lugar.
  const recienAbierto = lista.hidden;
  lista.hidden = mensajes.length === 0;
  if (recienAbierto) lista.scrollLeft = 0;
  // Se leen de a uno deslizando hacia el lado; el aviso solo aparece si hay más de uno.
  $('#mensajes-publicos-desliza').hidden = mensajes.length < 2;
}

async function cargarMensajesPublicos(altar) {
  const token = ++tokenCargaMensajes;
  const estadoMensaje = $('#mensaje-publico-estado');
  if (!clienteSupabase) {
    estadoMensaje.textContent = 'Los mensajes no están disponibles en este momento.';
    return;
  }
  estadoMensaje.textContent = 'Cargando mensajes…';
  try {
    const { data, error } = await clienteSupabase.rpc('get_public_altar_messages', {
      p_owner_id: altar.ownerId,
      p_altar_id: altar.altarId
    });
    if (error) throw error;
    if (token !== tokenCargaMensajes || altarMensajesActual !== altar) return;
    if (!Array.isArray(data)) throw new Error('El servicio devolvió un formato de mensajes no válido.');
    const mensajes = data.filter(mensaje => mensaje && typeof mensaje.id === 'string'
      && typeof mensaje.texto === 'string' && typeof mensaje.fecha === 'string'
      && (mensaje.autor == null || typeof mensaje.autor === 'string')
      && Number.isFinite(Date.parse(mensaje.fecha)) && typeof mensaje.can_delete === 'boolean');
    pintarMensajesPublicos(mensajes);
    estadoMensaje.textContent = '';
  } catch (error) {
    if (token !== tokenCargaMensajes || altarMensajesActual !== altar) return;
    console.error('No se pudieron cargar los mensajes públicos del altar.', error);
    estadoMensaje.textContent = 'No se pudieron cargar los mensajes. Inténtalo de nuevo.';
  }
}

async function eliminarMensajePublico(mensajeId) {
  const altar = altarMensajesActual;
  if (!altar || !usuarioActual || !clienteSupabase) return;
  const estadoMensaje = $('#mensaje-publico-estado');
  estadoMensaje.textContent = 'Eliminando mensaje…';
  try {
    const { error } = await clienteSupabase.rpc('delete_public_altar_message', {
      p_owner_id: altar.ownerId,
      p_altar_id: altar.altarId,
      p_message_id: mensajeId
    });
    if (error) throw error;
    if (altarMensajesActual !== altar) return;
    await cargarMensajesPublicos(altar);
    estadoMensaje.textContent = 'Mensaje eliminado.';
  } catch (error) {
    console.error('No se pudo eliminar el mensaje público del altar.', error);
    if (altarMensajesActual === altar) estadoMensaje.textContent = 'No se pudo eliminar el mensaje. Inténtalo de nuevo.';
  }
}

function pintarObjeto() {
  const { p, o } = actual, sec = $('[data-vista=objeto]'), lista = ordenados(p), i = lista.indexOf(o), n = lista.length;
  llenar(sec, {
    nombre: o.nombre, perfil: p.nombre,
    fecha: fecha(o.fecha) || texto('sin-fecha'),
    historia: historiaRecuerdo(o) || texto('sin-historia'),
    posicion: texto('posicion', { n: i + 1, total: n })
  });
  $('#enlace-perfil').href = '#/perfil/' + p.id;
  const pedestal = $('#pedestal');
  visual(pedestal, o);
  pedestal.classList.toggle('con-foto', !!o.foto && !o.video);
  pedestal.classList.toggle('con-video', !!o.video);
  if (o.video) cargarVideo(pedestal, o.video, o);
  $('.objeto-nav', sec).hidden = n < 2;
  $('#anterior').href = rutaObjeto(p, lista[(i - 1 + n) % n]);
  $('#siguiente').href = rutaObjeto(p, lista[(i + 1) % n]);
  $('#foto-texto').textContent = texto((o.foto || o.video) ? 'foto-cambiar' : 'foto-subir');
  $('.objeto-texto .acciones', sec).hidden = !!p.soloLectura;

}

// ---------- Ventanas ----------
// Rellena el formulario, lo abre y al cerrarse llama a alCerrar(datos, botón que se usó).
function abrir(d, valores, alCerrar) {
  const f = $('form', d);
  f.reset();
  for (const el of f.elements) {
    if (!el.name || el.type === 'file') continue;
    if (el.type === 'radio') el.checked = el.value === valores[el.name];
    else if (el.type === 'checkbox') el.checked = Boolean(valores[el.name]);
    else el.value = valores[el.name] ?? '';
  }
  $$('[type=file]', f).forEach(input => {
    input.dataset.foto = valores.foto || '';
    input.dataset.video = valores.video?.name || '';
    ajustesFoto.delete(input);
    mostrarArchivo(input);
  });
  d.returnValue = '';
  d.onclose = async () => {
    const datos = Object.fromEntries(new FormData(f));
    for (const el of $$('input[type=checkbox][name]', f)) datos[el.name] = el.checked;
    const inputFoto = $('[type=file][name=foto]', f);
    const archivo = inputFoto?.files[0];
    if (archivo && esArchivoVideo(archivo)) {
      datos.videoArchivo = archivo;
      delete datos.foto;
    } else if (archivo && ajustesFoto.has(inputFoto)) datos.foto = ajustesFoto.get(inputFoto);
    else if (archivo) datos.foto = await leerFoto(archivo);
    else if (inputFoto?.dataset.foto) datos.foto = inputFoto.dataset.foto;
    else delete datos.foto;
    await alCerrar(datos, d.returnValue);
  };
  d.showModal();
}
function mostrarArchivo(input) {
  const previa = input.nextElementSibling;
  previa.replaceChildren();
  if (input.files[0]) {
    previa.textContent = esArchivoVideo(input.files[0])
      ? `Video seleccionado: ${input.files[0].name}` : input.files[0].name;
  } else if (input.dataset.foto) {
    previa.append(Object.assign(document.createElement('img'), { src: input.dataset.foto }));
  } else if (input.dataset.video) {
    previa.textContent = `Video guardado: ${input.dataset.video}`;
  } else {
    previa.textContent = input.accept.includes('video') ? 'Selecciona una foto o un video' : texto('elegir-imagen');
  }
}
function leerFoto(archivo) {
  return new Promise(listo => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 800 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = img.width * k;
      c.height = img.height * k;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      listo(c.toDataURL('image/jpeg', 0.8));
    };
    img.src = URL.createObjectURL(archivo);
  });
}

const ajustesFoto = new Map();
let editorFotoActual = null;

function ajustarFoto(archivo, retrato, alGuardar, alCancelar) {
  if (!archivo) return;
  const dialogo = $('#d-ajustar-foto');
  const marco = $('#editor-foto');
  const imagen = $('#editor-foto-imagen');
  const zoom = $('#editor-foto-zoom');
  const botonGuardar = $('[value="ok"]', dialogo);
  const url = URL.createObjectURL(archivo);

  marco.classList.toggle('retrato', retrato);
  zoom.value = '1';
  botonGuardar.disabled = true;
  imagen.src = url;
  editorFotoActual = { dialogo, marco, imagen, zoom, url, zoomReal: 1, offsetX: 0, offsetY: 0, natural: null, drag: null, recorte: null, alGuardar, alCancelar };

  imagen.onload = () => {
    const estado = editorFotoActual;
    if (!estado) return;
    estado.natural = { width: imagen.naturalWidth, height: imagen.naturalHeight };
    estado.offsetX = 0;
    estado.offsetY = 0;
    actualizarEditorFoto();
    botonGuardar.disabled = false;
  };
  imagen.onerror = () => {
    const estado = editorFotoActual;
    if (!estado) return;
    URL.revokeObjectURL(url);
    editorFotoActual = null;
    estado.alCancelar?.();
    dialogo.close();
    aviso('No se pudo abrir esta imagen. Prueba con otro archivo.');
  };
  dialogo.returnValue = '';
  dialogo.showModal();
}

function actualizarEditorFoto() {
  const estado = editorFotoActual;
  if (!estado?.natural) return;
  const { marco, imagen, natural, zoomReal } = estado;
  const rect = marco.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const base = Math.max(rect.width / natural.width, rect.height / natural.height);
  const ancho = natural.width * base * zoomReal;
  const alto = natural.height * base * zoomReal;
  const limiteX = Math.max(0, (ancho - rect.width) / 2);
  const limiteY = Math.max(0, (alto - rect.height) / 2);
  estado.offsetX = Math.max(-limiteX, Math.min(limiteX, estado.offsetX));
  estado.offsetY = Math.max(-limiteY, Math.min(limiteY, estado.offsetY));
  imagen.style.width = `${ancho}px`;
  imagen.style.height = `${alto}px`;
  imagen.style.transform = `translate(calc(-50% + ${estado.offsetX}px), calc(-50% + ${estado.offsetY}px))`;
}

function recortarFotoEditor() {
  const estado = editorFotoActual;
  if (!estado?.natural) return null;
  const { marco, imagen, natural, zoomReal, offsetX, offsetY } = estado;
  const rect = marco.getBoundingClientRect();
  const base = Math.max(rect.width / natural.width, rect.height / natural.height) * zoomReal;
  const anchoRender = natural.width * base;
  const altoRender = natural.height * base;
  const xRender = rect.width / 2 + offsetX - anchoRender / 2;
  const yRender = rect.height / 2 + offsetY - altoRender / 2;
  const fuenteX = Math.max(0, -xRender / anchoRender * natural.width);
  const fuenteY = Math.max(0, -yRender / altoRender * natural.height);
  const fuenteAncho = Math.min(natural.width - fuenteX, rect.width / anchoRender * natural.width);
  const fuenteAlto = Math.min(natural.height - fuenteY, rect.height / altoRender * natural.height);

  const salida = document.createElement('canvas');
  salida.width = retratoMarcoActivo() ? 466 : 800;
  salida.height = retratoMarcoActivo() ? 683 : 1000;
  const contexto = salida.getContext('2d');
  contexto.drawImage(imagen, fuenteX, fuenteY, fuenteAncho, fuenteAlto, 0, 0, salida.width, salida.height);
  return salida.toDataURL('image/jpeg', 0.84);
}

function retratoMarcoActivo() {
  return !!editorFotoActual?.marco.classList.contains('retrato');
}

$('#d-ajustar-foto form').addEventListener('submit', e => {
  const estado = editorFotoActual;
  if (!estado || e.submitter?.value !== 'ok') return;
  e.preventDefault();
  estado.recorte = recortarFotoEditor();
  if (estado.recorte) estado.dialogo.close('ok');
});

$('#editor-foto-zoom').addEventListener('input', e => {
  if (!editorFotoActual) return;
  editorFotoActual.zoomReal = +e.target.value;
  actualizarEditorFoto();
});
$('#editor-foto').addEventListener('pointerdown', e => {
  if (!editorFotoActual) return;
  editorFotoActual.drag = { x: e.clientX, y: e.clientY, offsetX: editorFotoActual.offsetX, offsetY: editorFotoActual.offsetY };
  e.currentTarget.setPointerCapture(e.pointerId);
  e.currentTarget.classList.add('arrastrando');
});
$('#editor-foto').addEventListener('pointermove', e => {
  const estado = editorFotoActual;
  if (!estado?.drag) return;
  estado.offsetX = estado.drag.offsetX + e.clientX - estado.drag.x;
  estado.offsetY = estado.drag.offsetY + e.clientY - estado.drag.y;
  actualizarEditorFoto();
});
$('#editor-foto').addEventListener('pointerup', e => {
  if (!editorFotoActual) return;
  editorFotoActual.drag = null;
  e.currentTarget.classList.remove('arrastrando');
});
$('#d-ajustar-foto').addEventListener('close', () => {
  const estado = editorFotoActual;
  if (!estado) return;
  if ($('#d-ajustar-foto').returnValue === 'ok') {
    if (estado.recorte) estado.alGuardar(estado.recorte);
  } else if (estado.alCancelar) {
    estado.alCancelar();
  }
  URL.revokeObjectURL(estado.url);
  editorFotoActual = null;
});
$('#cancelar-ajustar-foto').addEventListener('click', () => {
  $('#d-ajustar-foto').returnValue = 'cancelar';
  $('#d-ajustar-foto').close();
});
// clave = comienzo de los textos "-titulo", "-texto" y "-boton" del bloque de textos.
function confirmar(clave, datos, accion) {
  const d = $('#d-confirmar');
  $('h2', d).textContent = texto(clave + '-titulo', datos);
  $('p', d).textContent = texto(clave + '-texto', datos);
  $('[value=ok]', d).textContent = texto(clave + '-boton', datos);
  abrir(d, {}, (_, valor) => valor === 'ok' && accion());
}

let borradorNuevoPerfil = null;

function formPerfil(p) {
  const d = $('#d-perfil');
  $('h2', d).textContent = texto(p ? 'perfil-editar' : 'perfil-nuevo');
  abrir(d, p || borradorNuevoPerfil || {}, (datos, valor) => {
    if (valor !== 'ok') {
      if (!p) borradorNuevoPerfil = datos;
      return;
    }
    const tonos = [350, 20, 42, 95, 150, 190, 215, 260, 300];
    if (!p) {
      estado.perfiles.push(p = { id: uid(), hue: tonos[Math.random() * tonos.length | 0], foto: '', objetos: [], conexiones: [], mensajes: [] });
      borradorNuevoPerfil = null;
    }
    Object.assign(p, datos);
    guardar();
    ir('#/perfil/' + p.id);
  });
}

async function guardarDatosObjeto(p, objeto, datos, archivoVideo) {
  const nuevo = !objeto;
  const o = objeto || { id: uid(), foto: '', nombre: datos.nombre, ...posicionLibre(p) };
  const anterior = objeto ? { ...objeto } : null;
  const usuarioId = usuarioActual?.id;
  let videoNuevo = null;

  try {
    if (archivoVideo) videoNuevo = await subirVideo(archivoVideo, p.id, o.id);
    if (usuarioActual?.id !== usuarioId) throw new Error('La sesión cambió. Vuelve a iniciar sesión e inténtalo otra vez.');

    if (nuevo) p.objetos.push(o);
    Object.assign(o, datos);
    if ('historia' in datos) {
      o.historia = textoRecuerdo(datos.historia);
      delete o.descripcion;
      delete o.description;
    }
    if (videoNuevo) {
      o.foto = '';
      o.video = videoNuevo;
    } else if (datos.foto) {
      delete o.video;
    }

    await guardar();
    if (errorRespaldo) {
      if (anterior) {
        for (const clave of Object.keys(o)) delete o[clave];
        Object.assign(o, anterior);
      }
      else p.objetos = p.objetos.filter(x => x !== o);
      if (videoNuevo) {
        try {
          await borrarVideoStorage(videoNuevo);
        } catch (errorLimpieza) {
          console.error('No se pudo limpiar el video después de un error.', errorLimpieza);
        }
      }
      render();
      return;
    }

    if (anterior?.video && (videoNuevo || datos.foto)) {
      await borrarVideosGuardados([anterior.video]);
    }
    render();
    aviso(texto('aviso-guardado'));
  } catch (error) {
    if (anterior) {
      for (const clave of Object.keys(o)) delete o[clave];
      Object.assign(o, anterior);
    } else {
      p.objetos = p.objetos.filter(x => x !== o);
    }
    if (videoNuevo) {
      try {
        await borrarVideoStorage(videoNuevo);
      } catch (errorLimpieza) {
        console.error('No se pudo limpiar el video después de un error.', errorLimpieza);
      }
    }
    console.error('No se pudo guardar el recuerdo.', error);
    aviso(error.message || 'No se pudo guardar el recuerdo.');
    render();
  }
}

async function reemplazarMedioObjeto(o, medio) {
  await guardarDatosObjeto(actual.p, o, medio.foto ? { foto: medio.foto } : {}, medio.videoArchivo);
}

function formObjeto(o) {
  const { p } = actual, d = $('#d-objeto');
  $('h2', d).textContent = texto(o ? 'recuerdo-editar' : 'recuerdo-nuevo');
  abrir(d, { ...o, nombre: o?.nombre || '', historia: historiaRecuerdo(o || {}) }, async (datos, valor) => {
    if (valor !== 'ok') return;
    const archivoVideo = datos.videoArchivo;
    delete datos.videoArchivo;
    await guardarDatosObjeto(p, o, datos, archivoVideo);
  });
}

$('#iniciar-sesion-mensaje').addEventListener('click', () => mostrarAcceso());

$('#form-mensaje-publico').addEventListener('submit', async e => {
  e.preventDefault();
  const formulario = e.currentTarget;
  const campo = formulario.elements.mensaje;
  const campoRemitente = formulario.elements.remitente;
  const estadoMensaje = $('#mensaje-publico-estado');
  const contenido = campo.value.trim();
  const remitente = campoRemitente.value.trim();
  campo.setCustomValidity(contenido ? '' : 'Escribe un mensaje antes de enviarlo.');
  if (!formulario.reportValidity()) return;
  if (!altarMensajesActual || !usuarioActual || !clienteSupabase) {
    estadoMensaje.textContent = 'Inicia sesión para dejar un mensaje en este altar.';
    return;
  }

  const altar = altarMensajesActual;
  const boton = formulario.querySelector('button[type="submit"]');
  boton.disabled = true;
  campo.disabled = true;
  campoRemitente.disabled = true;
  estadoMensaje.textContent = 'Publicando tu mensaje…';
  try {
    const { error } = await clienteSupabase.rpc('add_public_altar_message', {
      p_owner_id: altar.ownerId,
      p_altar_id: altar.altarId,
      p_text: contenido,
      p_author_name: remitente || null
    });
    if (error) throw error;
    if (altarMensajesActual !== altar) return;
    // Solo se vacía el mensaje: la firma queda escrita para el próximo.
    campo.value = '';
    estadoMensaje.textContent = 'Tu mensaje quedó publicado.';
    await cargarMensajesPublicos(altar);
    // Los mensajes van del más antiguo al más nuevo: se desliza hasta el recién publicado.
    const lista = $('#mensajes-publicos-lista');
    if (altarMensajesActual === altar) {
      lista.scrollTo({ left: lista.scrollWidth, behavior: movimientoReducido.matches ? 'instant' : 'smooth' });
    }
  } catch (error) {
    console.error('No se pudo publicar el mensaje en el altar.', error);
    if (altarMensajesActual === altar) estadoMensaje.textContent = 'No se pudo publicar el mensaje. Inténtalo de nuevo.';
  } finally {
    boton.disabled = false;
    campo.disabled = !usuarioActual;
    campoRemitente.disabled = !usuarioActual;
  }
});

// Busca una posición inicial para un recuerdo nuevo.
function posicionLibre(p) {
  let mejor, distancia = -1;
  for (let i = 0; i < 40; i++) {
    const x = 14 + Math.random() * 72, y = 16 + Math.random() * 62;
    const d = Math.min(...p.objetos.map(o => Math.hypot(o.x - x, o.y - y)));
    if (d > distancia) { distancia = d; mejor = { x: +x.toFixed(1), y: +y.toFixed(1) }; }
  }
  return mejor;
}

// ---------- Botones con data-accion ----------
const acciones = {
  'nuevo-perfil': () => formPerfil(),
  'editar-perfil': () => formPerfil(actual.p),
  'eliminar-perfil': () => confirmar('borrar-perfil', { nombre: actual.p.nombre }, () => {
      const videos = actual.p.objetos.map(o => o.video).filter(Boolean);
      estado.perfiles = estado.perfiles.filter(x => x !== actual.p);
      guardar();
      void colaRespaldo.then(async () => {
        if (!errorRespaldo) await borrarVideosGuardados(videos);
      }).finally(() => ir('#/coleccion'));
    }),
  'nuevo-objeto': () => formObjeto(),
  'editar-objeto': () => formObjeto(actual.o),
  'eliminar-objeto': () => {
    const { p, o } = actual;
    confirmar('borrar-recuerdo', { nombre: o.nombre }, () => {
      p.objetos = p.objetos.filter(x => x !== o);
      p.conexiones = p.conexiones.filter(c => c.a !== o.id && c.b !== o.id);
      guardar();
      void colaRespaldo.then(async () => {
        if (!errorRespaldo && o.video) await borrarVideosGuardados([o.video]);
      }).finally(() => ir('#/perfil/' + p.id));
    });
  },
  'leer-historia': el => {
    const abierta = el.closest('.explorar-pieza-detalle').classList.toggle('abierta');
    el.setAttribute('aria-expanded', String(abierta));
    el.textContent = texto(abierta ? 'historia-leer-menos' : 'historia-leer-mas');
  },
  'eliminar-mensaje-publico': el => {
    confirmar('borrar-mensaje', {}, () => {
      void eliminarMensajePublico(el.dataset.mensajeId);
    });
  },
};

document.addEventListener('click', e => {
  if (e.target.matches('dialog') || e.target.closest('[data-cerrar]')) {
    const dialog = e.target.closest('dialog');
    if (dialog.querySelector('[value=ok]')?.disabled) return;
    return dialog.close();
  }
  const el = e.target.closest('[data-accion]');
  if (!el) return;
  const soloLectura = new Set(['editar-perfil', 'eliminar-perfil', 'unir', 'nuevo-objeto', 'editar-objeto', 'eliminar-objeto']);
  if (actual.p?.soloLectura && soloLectura.has(el.dataset.accion)) return;
  acciones[el.dataset.accion]?.(el);
});
document.addEventListener('change', e => {
  if (e.target.closest('.campo-imagen')) {
    const input = e.target;
    mostrarArchivo(input);
    const archivo = input.files[0];
    if (!archivo) return;
    ajustesFoto.delete(input);
    if (esArchivoVideo(archivo)) {
      if (!input.closest('#d-objeto')) {
        input.value = '';
        mostrarArchivo(input);
        aviso('Los videos se pueden añadir a los recuerdos, no al retrato del altar.');
      }
      return;
    }
    if (!archivo.type.startsWith('image/')) {
      input.value = '';
      mostrarArchivo(input);
      aviso('El archivo seleccionado no es una imagen compatible.');
      return;
    }
    ajustarFoto(archivo, input.closest('#d-perfil') !== null, recorte => {
      ajustesFoto.set(input, recorte);
      const previa = input.nextElementSibling;
      previa.replaceChildren(Object.assign(document.createElement('img'), { src: recorte }));
    }, () => {
      input.value = '';
      mostrarArchivo(input);
    });
  }
});
$('#foto-objeto').addEventListener('change', async e => {
  if (actual.p?.soloLectura) return;
  const archivo = e.target.files[0];
  if (!archivo) return;
  const objeto = actual.o;
  if (esArchivoVideo(archivo)) {
    e.target.value = '';
    await reemplazarMedioObjeto(objeto, { videoArchivo: archivo });
    return;
  }
  if (!archivo.type.startsWith('image/')) {
    e.target.value = '';
    aviso('El archivo seleccionado no es una imagen compatible.');
    return;
  }
  ajustarFoto(archivo, false, recorte => {
    e.target.value = '';
    void reemplazarMedioObjeto(objeto, { foto: recorte });
  }, () => {
    e.target.value = '';
  });
});

// ---------- Deslizar las listas con mouse ----------
// Los recuerdos y los mensajes se recorren hacia el lado. Con el dedo o el trackpad eso lo hace el
// navegador, pero un mouse con rueda solo baja y sube: aquí se pueden tomar y arrastrar, y si la
// lista tiene flechas, también avanzar de a uno.
function hacerDeslizable(lista, flechas) {
  let inicio = null, arrastrando = false, destino = null, espera;
  const puntos = () => [...lista.children].map(el => el.offsetLeft - lista.firstElementChild.offsetLeft);
  const masCercano = () => puntos().reduce((mejor, x, i, todos) =>
    Math.abs(x - lista.scrollLeft) < Math.abs(todos[mejor] - lista.scrollLeft) ? i : mejor, 0);
  // Hasta dónde se puede avanzar: en Mi altar se ven tres recuerdos a la vez, así que la lista
  // termina antes de que el último llegue al borde. Es 0 si caben todos.
  const ultimo = () => Math.max(0, puntos().findIndex(x => x >= lista.scrollWidth - lista.clientWidth - 1));

  function actualizar() {
    const total = lista.children.length, fin = ultimo(), visibles = total - fin;
    lista.classList.toggle('deslizable', lista.scrollWidth > lista.clientWidth + 1);
    if (!flechas) return;
    flechas.hidden = fin === 0;
    if (fin === 0) return;
    const i = destino ?? masCercano();
    $('[data-campo="posicion"]', flechas).textContent = texto('posicion', {
      n: visibles > 1 ? `${i + 1}–${i + visibles}` : i + 1, total
    });
    // aria-disabled en vez de disabled: así la flecha no pierde el foco del teclado al llegar al final.
    $('[data-paso="-1"]', flechas).setAttribute('aria-disabled', String(i === 0));
    $('[data-paso="1"]', flechas).setAttribute('aria-disabled', String(i === fin));
  }
  // Al detenerse la lista se devuelve el ajuste a cada recuerdo, que se suelta mientras se arrastra.
  function esperarQuietud() {
    clearTimeout(espera);
    espera = setTimeout(() => {
      if (arrastrando) return;
      destino = null;
      lista.classList.remove('arrastrando');
      actualizar();
    }, 150);
  }
  function irA(i) {
    destino = Math.min(i, ultimo());
    lista.scrollTo({ left: puntos()[destino], behavior: movimientoReducido.matches ? 'instant' : 'smooth' });
    actualizar();
    esperarQuietud();
  }

  lista.addEventListener('scroll', () => { actualizar(); esperarQuietud(); }, { passive: true });
  new ResizeObserver(actualizar).observe(lista);
  new MutationObserver(() => { destino = null; actualizar(); }).observe(lista, { childList: true });
  flechas?.addEventListener('click', e => {
    const paso = Number(e.target.closest('[data-paso]')?.dataset.paso);
    if (!paso) return;
    const i = (destino ?? masCercano()) + paso;
    if (i >= 0 && i <= ultimo()) irA(i);
  });

  // Sin esto el navegador arrastraría la foto o el enlace en vez de la lista.
  lista.addEventListener('dragstart', e => e.preventDefault());
  lista.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || !lista.classList.contains('deslizable')) return;
    if (e.target.closest('video[controls]')) return; // la barra del video también se arrastra
    inicio = { x: e.clientX, y: e.clientY, scroll: lista.scrollLeft };
  });
  lista.addEventListener('pointermove', e => {
    if (!inicio) return;
    if (!(e.buttons & 1)) return soltar();
    const dx = e.clientX - inicio.x;
    if (!arrastrando) {
      // Un temblor de la mano sigue siendo un clic, y un gesto vertical no mueve la lista.
      if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(e.clientY - inicio.y)) return;
      arrastrando = true;
      destino = null;
      lista.setPointerCapture(e.pointerId);
      lista.classList.add('arrastrando');
      getSelection().removeAllRanges();
    }
    lista.scrollLeft = inicio.scroll - dx;
  });
  function soltar() {
    if (arrastrando) {
      arrastrando = false;
      // El clic que sigue al arrastre no debe abrir el recuerdo ni cerrar la ventana.
      const anular = e => { e.preventDefault(); e.stopPropagation(); };
      document.addEventListener('click', anular, { capture: true, once: true });
      setTimeout(() => document.removeEventListener('click', anular, { capture: true }));
      // Se sigue hasta el recuerdo siguiente en el sentido del arrastre; si fue corto, se vuelve.
      const avance = lista.scrollLeft - inicio.scroll, todos = puntos();
      let i = masCercano();
      if (avance > 40) i = todos.findIndex(x => x >= lista.scrollLeft - 1);
      if (avance < -40) i = todos.findLastIndex(x => x <= lista.scrollLeft + 1);
      irA(i < 0 ? masCercano() : i);
    }
    inicio = null;
  }
  lista.addEventListener('pointerup', soltar);
  lista.addEventListener('pointercancel', soltar);
  actualizar();
}
hacerDeslizable($('#explorar-vitrina'), $('#explorar-vitrina-flechas'));
hacerDeslizable($('#mensajes-publicos-lista'), $('#mensajes-publicos-flechas'));
hacerDeslizable($('#vitrina'), $('#vitrina-flechas'));

// ---------- Navegación ----------
const ir = h => (location.hash === h ? render() : (location.hash = h));
const desplegableExplorar = $('#d-explorar-altar');
desplegableExplorar.querySelector('.perfil-desplegable-cerrar').addEventListener('click', () => {
  desplegableExplorar.close();
});
desplegableExplorar.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  desplegableExplorar.close();
});
addEventListener('hashchange', () => {
  if (location.hash && !location.hash.startsWith('#/')) return;
  render(true);
});
// Un enlace a la ruta en la que ya se está («Encender una estrella» otra vez, INICIO más abajo)
// no cambia el hash ni dispara hashchange: igual se vuelve a llevar a su sección.
document.addEventListener('click', e => {
  const enlace = e.target.closest('a[href^="#/"]');
  if (!enlace || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (enlace.getAttribute('href') !== (location.hash || '#/')) return;
  e.preventDefault();
  render(true);
});

// ---------- Barra fija ----------
// La barra queda arriba al bajar (position: sticky en styles.css). Su alto cambia en
// celulares o al iniciar sesión, así que se mide para que los saltos y el foco no
// queden tapados; con la página desplazada recibe una sombra suave.
const barraSuperior = $('.barra');
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--alto-barra', `${barraSuperior.offsetHeight}px`);
}).observe(barraSuperior);
const marcarBarraDesplazada = () => barraSuperior.classList.toggle('desplazada', scrollY > 4);
addEventListener('scroll', marcarBarraDesplazada, { passive: true });
marcarBarraDesplazada();

// ---------- Aviso ----------
let avisoTimer;
function aviso(texto) {
  const a = $('#aviso');
  a.textContent = texto;
  a.classList.add('visible');
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => a.classList.remove('visible'), 3200);
}

let sesionActual = null, modoRecuperacion = false, modoRegistro = false;
let cargaCuentaId = null, cargaCuentaPromesa = null;

function mostrarAcceso(mensaje = '') {
  $('#form-acceso').hidden = !clienteSupabase;
  if (!$('#acceso').open) $('#acceso').showModal();
  $('#acceso-mensaje').textContent = mensaje;
}

function mostrarSitio() {
  authLista = true;
  errorCarga = '';
  configurarFormularioMensajesPublicos();
  $('#cuenta-correo').textContent = usuarioActual.email || '';
  $('#cuenta-correo').hidden = false;
  $('#cerrar-sesion').hidden = false;
  $('#seguir-explorando').hidden = false;
  if ($('#acceso').open) $('#acceso').close();
  render(true);
}

async function cargarCuenta(session) {
  if (!session) {
    sesionActual = null;
    usuarioActual = null;
    estado = null;
    configurarFormularioMensajesPublicos();
    modoRecuperacion = false;
    modoRegistro = false;
    $('#form-acceso').hidden = false;
    $('#form-nueva-clave').hidden = true;
    $('#crear-cuenta').hidden = false;
    $('#crear-cuenta').textContent = 'Crear cuenta';
    $('#recuperar-clave').hidden = false;
    $('#entrar').textContent = 'Iniciar sesión';
    $('#acceso h1').textContent = 'Iniciar sesión';
    $('#reintentar-carga').hidden = true;
    $('#cerrar-sesion-acceso').hidden = true;
    $('#cuenta-correo').hidden = true;
    $('#cerrar-sesion').hidden = true;
    authLista = true;
    errorCarga = '';
    if ($('#acceso').open && !modoRecuperacion) $('#acceso').close();
    render(true);
    return;
  }
  sesionActual = session;
  usuarioActual = session.user;
  if (modoRecuperacion) return;
  if (estado && estado.usuarioId === session.user.id) return;
  if (cargaCuentaId === session.user.id) return cargaCuentaPromesa;

  const userId = session.user.id;
  cargaCuentaId = userId;
  if (location.hash === '#/coleccion' || $('#acceso').open) {
    mostrarAcceso('Cargando tu respaldo…');
    $('#form-acceso').hidden = true;
    $('#reintentar-carga').hidden = true;
  }
  cargaCuentaPromesa = (async () => {
    try {
      const { data, error } = await clienteSupabase.from('user_backups')
        .select('payload').eq('user_id', userId).maybeSingle();
      if (error) throw error;
      if (sesionActual?.user?.id !== userId) return;
      let perfiles;
      if (data) {
        if (data.payload?.version !== 1 || !Array.isArray(data.payload.perfiles)
          || data.payload.perfiles.some(p => !perfilValido(p))) {
          throw new Error('El respaldo de esta cuenta tiene un formato que no se reconoce.');
        }
        perfiles = data.payload.perfiles;
      } else {
        perfiles = [];
        const { error: errorInicial } = await clienteSupabase.from('user_backups').upsert({
          user_id: userId,
          payload: { version: 1, perfiles },
          updated_at: new Date().toISOString()
        }, { onConflict: 'user_id' });
        if (errorInicial) throw errorInicial;
      }
      if (sesionActual?.user?.id !== userId) return;
      perfiles.forEach(perfil => { delete perfil.nombre_madre; });
      estado = { firma, usuarioId: userId, perfiles };
      authLista = true;
      errorRespaldo = false;
      void guardar();
      $('#estado-respaldo').textContent = 'Respaldo sincronizado.';
      actualizarImportacionLocal();
      mostrarSitio();
    } catch (error) {
      console.error('No se pudo cargar el respaldo de la cuenta.', error);
      if (sesionActual?.user?.id === userId) {
        estado = null;
        authLista = true;
        errorCarga = 'No se pudo cargar el respaldo. Revisa la conexión y vuelve a intentarlo.';
        if ($('#acceso').open || location.hash === '#/coleccion') {
          mostrarAcceso(errorCarga);
          $('#reintentar-carga').hidden = false;
          $('#cerrar-sesion-acceso').hidden = false;
        } else render(true);
      }
    } finally {
      if (cargaCuentaId === userId) {
        cargaCuentaId = null;
        cargaCuentaPromesa = null;
      }
    }
  })();
  return cargaCuentaPromesa;
}

function mostrarErrorAcceso(error) {
  console.error('Falló la operación de cuenta.', error);
  $('#acceso-mensaje').textContent = error.message || 'No se pudo completar la operación. Inténtalo de nuevo.';
}

if (!clienteSupabase) {
  authLista = true;
  $('#form-acceso').hidden = true;
  $('#reintentar-carga').hidden = true;
  render(true);
} else {
  clienteSupabase.auth.getSession().then(({ data, error }) => {
    if (error) throw error;
    return cargarCuenta(data.session);
  }).catch(error => {
    mostrarErrorAcceso(error);
    errorCarga = error.message || 'No se pudo comprobar la sesión. Inténtalo de nuevo.';
    authLista = true;
    render(true);
  });

  clienteSupabase.auth.onAuthStateChange((event, session) => {
    if (event === 'INITIAL_SESSION') return;
    if (event === 'PASSWORD_RECOVERY') {
      modoRecuperacion = true;
      sesionActual = session;
      usuarioActual = session?.user || null;
      estado = null;
      mostrarAcceso('Escribe una nueva contraseña para tu cuenta.');
      $('#form-acceso').hidden = true;
      $('#form-nueva-clave').hidden = false;
      $('#seguir-explorando').hidden = true;
      return;
    }
    if (event === 'SIGNED_OUT') {
      void cargarCuenta(null);
      return;
    }
    if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
      setTimeout(() => { void cargarCuenta(session); }, 0);
    }
  });
}

$('#crear-cuenta').addEventListener('click', () => {
  modoRegistro = !modoRegistro;
  $('#entrar').textContent = modoRegistro ? 'Crear cuenta' : 'Iniciar sesión';
  $('#crear-cuenta').textContent = modoRegistro ? 'Ya tengo una cuenta' : 'Crear cuenta';
  $('#recuperar-clave').hidden = modoRegistro;
  $('#campo-clave input').autocomplete = modoRegistro ? 'new-password' : 'current-password';
  $('#acceso h1').textContent = modoRegistro ? 'Crear cuenta' : 'Iniciar sesión';
  $('#acceso-mensaje').textContent = modoRegistro
    ? 'Usa una contraseña de al menos 8 caracteres; considera usar mayúsculas, minúsculas y números.'
    : '';
});

$('#form-acceso').addEventListener('submit', async e => {
  e.preventDefault();
  if (!clienteSupabase) return;
  const formulario = e.currentTarget;
  const email = formulario.elements.email.value.trim();
  const password = formulario.elements.password.value;
  const boton = $('#entrar');
  boton.disabled = true;
  try {
    if (modoRegistro) {
      const { data, error } = await clienteSupabase.auth.signUp({
        email, password,
        options: { emailRedirectTo: location.origin + location.pathname }
      });
      if (error) throw error;
      if (data.session) await cargarCuenta(data.session);
      else $('#acceso-mensaje').textContent = 'Cuenta creada, para confirmar revisa tu correo.';
    } else {
      const { data, error } = await clienteSupabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await cargarCuenta(data.session);
    }
  } catch (error) {
    mostrarErrorAcceso(error);
  } finally {
    boton.disabled = false;
  }
});

$('#recuperar-clave').addEventListener('click', async () => {
  if (!clienteSupabase) return;
  const email = $('#form-acceso').elements.email.value.trim();
  if (!email) {
    $('#acceso-mensaje').textContent = 'Escribe tu correo electrónico y vuelve a intentarlo.';
    $('#form-acceso').elements.email.focus();
    return;
  }
  try {
    const { error } = await clienteSupabase.auth.resetPasswordForEmail(email, {
      redirectTo: location.origin + location.pathname
    });
    if (error) throw error;
    $('#acceso-mensaje').textContent = 'Si existe una cuenta con ese correo, recibirás instrucciones para recuperar el acceso.';
  } catch (error) {
    mostrarErrorAcceso(error);
  }
});

$('#form-nueva-clave').addEventListener('submit', async e => {
  e.preventDefault();
  if (!clienteSupabase) return;
  try {
    const password = e.currentTarget.elements.password.value;
    const { data, error } = await clienteSupabase.auth.updateUser({ password });
    if (error) throw error;
    modoRecuperacion = false;
    $('#form-acceso').hidden = false;
    $('#form-nueva-clave').hidden = true;
    await cargarCuenta(data.session || sesionActual);
  } catch (error) {
    mostrarErrorAcceso(error);
  }
});

$('#reintentar-carga').addEventListener('click', async () => {
  if (!clienteSupabase) return;
  try {
    const { data, error } = await clienteSupabase.auth.getSession();
    if (error) throw error;
    await cargarCuenta(data.session);
  } catch (error) {
    mostrarErrorAcceso(error);
  }
});

$('#cerrar-sesion').addEventListener('click', async () => {
  if (!clienteSupabase) return;
  if (estado) {
    await guardar();
    await colaRespaldo;
    if (errorRespaldo) return;
  }
  try {
    location.hash = '#/explorar';
    const { error } = await clienteSupabase.auth.signOut();
    if (error) throw error;
  } catch (error) {
    console.error('No se pudo cerrar la sesión.', error);
    aviso('No se pudo cerrar la sesión. Inténtalo de nuevo.');
  }
});

$('#cerrar-sesion-acceso').addEventListener('click', async () => {
  try {
    const { error } = await clienteSupabase.auth.signOut();
    if (error) throw error;
  } catch (error) {
    console.error('No se pudo cerrar la sesión.', error);
    $('#acceso-mensaje').textContent = error.message || 'No se pudo cerrar la sesión. Inténtalo de nuevo.';
  }
});

$('#reintentar-respaldo').addEventListener('click', () => { void guardar(); });
$('#importar-datos-locales').addEventListener('click', () => { void importarDatosLocales(); });

$('#seguir-explorando').addEventListener('click', () => {
  location.hash = '#/explorar';
  $('#acceso').close();
});
$('#acceso').addEventListener('cancel', e => {
  if (modoRecuperacion) e.preventDefault();
});
$('#acceso').addEventListener('close', () => {
  $('#seguir-explorando').hidden = false;
  if (!usuarioActual && location.hash === '#/coleccion') location.hash = '#/explorar';
});
