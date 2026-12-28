# Changelog — Provintec Prospect Finder

Formato: [versión] — fecha. Versionado semántico (MAYOR.MENOR.PARCHE).

## [0.7.1] — 2026-12-28
### Cambiado
- Las claves de Serper, Exa, Tavily y Gemini se ponen en un solo archivo: `js/claves.js`. Si se borran
  los datos del navegador, la app las vuelve a tomar de ahí.
- `js/claves.js` está en `.gitignore`.

## [0.7.0] — 2026-12-28
Mejores resultados de búsqueda.

### Agregado
- **Exa** como motor de empresas y de personas ("Motores e IA"). Para los contactos se consulta antes
  que Google: trae el puesto actual y su cuota se renueva cada mes, a diferencia de la de Serper.
- **Recorrido por cantón**: al elegir una provincia se busca en cada cantón. Opción "Mi territorio"
  (Alajuela, Limón y Sarapiquí). Avisa cuántas consultas gastará, muestra el avance y se puede detener.
- Si una empresa ya existe, se completan sus datos vacíos en lugar de duplicarla.
- Cantones que faltaban en Alajuela: Sarchí, San Mateo, Upala, Los Chiles, Guatuso y Río Cuarto.

### Cambiado
- Google Maps: términos cortos y hasta 3 páginas cuando la primera no trae empresas nuevas.
- El cantón sale de la dirección, reconociendo distritos (Aguas Zarcas → San Carlos). Lo que está en
  otra provincia se descarta en lugar de guardarse con la provincia del filtro.
- El subsector se asigna según el término buscado, no con la categoría de Google Maps.
- "Probar conexiones" informa cada motor por separado.
- El botón Detener también funciona en la búsqueda de contactos por lote.

## [0.6.0] — 2026-12-28
Persistencia en base de datos.

### Agregado
- Los datos pasan de `localStorage` (unos 5 MB) a **IndexedDB**, la base de datos del navegador.
  Cada empresa es un registro y sólo se escribe lo que cambia, en una transacción.
- Migración automática al abrir por primera vez. Los datos de la versión anterior no se borran.
- Aviso si la app está abierta en dos pestañas: ya no se sobrescriben los cambios de la otra.
- Estado del guardado en el pie de página y aviso al cerrar con cambios sin guardar.

### Cambiado
- El guardado vive en `js/storage.js`, separado del resto, para agregar SQLite en la versión de
  escritorio sin cambiar la interfaz ni las búsquedas.

## [0.5.1] — 2026-12-28
Protección de los datos antes de automatizar los envíos.

### Agregado
- **Respaldo** (menú): descarga un archivo .json con empresas, contactos, historial, descartados,
  plantillas, campos y datos del asesor. Al restaurar muestra el contenido antes de reemplazar y
  permite deshacer. Indicador ámbar si han pasado más de 7 días sin respaldo.
- Franja roja permanente si el navegador no pudo guardar, con botones para descargar un respaldo
  y reintentar. Antes el error sólo quedaba en la consola.

### Corregido
- Si un dato guardado está dañado, se conserva una copia y se avisa, en lugar de reemplazarlo en
  silencio por los datos de ejemplo.
- "Probar conexiones" usa las claves escritas en la ventana, no las guardadas anteriormente.

### Pendiente
- Las claves de Serper y Tavily siguen en `js/store.js` por la etapa de desarrollo. Quitarlas antes de
  distribuir la app.

## [0.5.0] — 2026-12-23
Rediseño con la identidad de provinteccr.com y diseño responsivo.

### Cambiado
- Paleta, tipografía y logo de Provintec: rojo #E3221D, gris #54544B, texto #363636, fondo #F1F1F1;
  títulos en Exo 2 y texto en Arimo; botones en mayúsculas con esquinas rectas.
- Cabecera blanca con el logo oficial y franja roja de navegación, como en el sitio corporativo.
- Celular y tableta: menú plegable, filtros plegables, lista de tarjetas en lugar de la tabla
  (con selección, orden y acceso directo a ficha, editar y eliminar), barra de selección fija
  abajo y ventanas a pantalla completa. Textos de botones abreviados en pantallas pequeñas.
- Botones de guardar y acciones principales unificados en el rojo de la marca.
- Estilos compilados localmente (`css/tailwind.css`) e íconos de Font Awesome incluidos en
  `assets/vendor/`: la interfaz ya no depende de CDN para verse bien (sí Google Fonts y SheetJS).

### Seguridad
- Se quitó una clave de Serper que aparecía escrita en la etiqueta de la ventana "Motores e IA".

## [0.4.1] — 2026-12-23
### Agregado
- Botón **Info asesor** en la cabecera, con indicador verde/ámbar según esté completo: nombre completo,
  cargo en Provintec y WhatsApp (obligatorios), correo corporativo y LinkedIn personal (opcionales).
  Valida que el WhatsApp sea un celular de Costa Rica y muestra la vista previa de la firma.
- Datos de Provintec en `Config.COMPANY_INFO` (sitio web y LinkedIn corporativo), iguales para todos
  los asesores; se muestran sólo para consulta en Info asesor.
- Variables de plantilla `{asesorWhatsApp}`, `{asesorLinkedin}`, `{linkedinProvintec}` y `{webProvintec}`.
  La firma incluye WhatsApp, correo, sitio web y LinkedIn de Provintec.

### Cambiado
- Si faltan datos del asesor al redactar, se abre Info asesor y, al guardar, se continúa con el mensaje.
- Los datos del asesor salen de la ventana de plantillas (que pasa a llamarse "Plantillas").
- Los datos guardados en v0.4.0 se migran solos (`telefono` → `whatsapp`); `{asesorTelefono}` sigue
  funcionando en plantillas existentes.

## [0.4.0] — 2026-12-23
Fase 2 de 3: plantillas, vista previa y registro de envíos.

### Agregado
- **Plantillas y Firma** (botón en la cabecera): tus datos de asesor para la firma y editor de
  plantillas por canal (correo, LinkedIn, WhatsApp) y por rol, con variables como `{saludo}`,
  `{primerNombre}`, `{empresa}`, `{cargo}` y `{firma}`. Crear, duplicar, eliminar (con deshacer)
  y restaurar las originales.
- 10 plantillas iniciales: correo por cada rol más una general, invitación de LinkedIn para
  decisores y para áreas técnicas, y seguimientos por WhatsApp tras llamada y tras visita.
- **Redactar mensaje** en cada tarjeta de contacto: elige el canal según la prioridad
  correo → LinkedIn → WhatsApp (primero los canales directos a la persona; el correo general
  de la empresa queda de último), carga la plantilla del rol y permite editar antes de copiar.
- Avisos en la vista previa: datos faltantes, correo general en lugar del personal, teléfono fijo
  para WhatsApp, límite de ~300 caracteres de LinkedIn y contacto reciente (últimos 7 días).
- **Registrar como enviado**: guarda fecha, canal, contacto, destino y texto en el historial de la
  ficha; el primer registro cambia el estado de "Nuevo" a "Contactado". Con deshacer.
- Marca **No contactar** por contacto: bloquea redactar y registrar, y se conserva en búsquedas nuevas.
- Excel: columnas "No contactar" por rol, "Último contacto" y "Contactos registrados".

## [0.3.0] — 2026-12-23
Fase 1 de 3: eliminar resultados erróneos.

### Agregado
- Selección múltiple en la tabla (casilla por fila y por página) con barra "Eliminar seleccionadas".
- Ventana de eliminación con motivo: oferta laboral, no es cliente potencial, fuera de territorio,
  empresa cerrada, duplicado u otro.
- Lista de **Descartados**: lo eliminado con "No volver a mostrar" ya no aparece en búsquedas
  (por nombre exacto, dominio propio o URL de origen). Se puede restaurar o vaciar.
- **Deshacer** en el aviso después de eliminar empresas, limpiar un contacto o descartar un candidato.
- En la ficha: botón para limpiar un contacto equivocado (su perfil de LinkedIn no se vuelve a sugerir
  para esa empresa) y botón para descartar candidatos alternativos.
- Versión visible en el pie de página (`Config.APP_VERSION`).

### Cambiado
- El botón de basurero ya no usa la confirmación del navegador: abre la ventana de eliminación.
- Los duplicados no se agregan a Descartados (bloquearían también la empresa que se conserva).

## [0.2.0] — 2026-12-23
### Agregado
- Filtro de ruido en búsquedas: ofertas laborales, reclutadoras, noticias, redes, directorios y
  categorías de Google Maps fuera del perfil (`js/filters.js`).
- Nuevo buscador de contactos con validación de empresa, cargo, nivel, país y descarte de
  estudiantes, reclutadores y ex-empleados (`js/contact-finder.js`).
- Roles de decisores: Gerente General / Propietario y Proveeduría / Compras.
- Cargo, confianza, origen y candidatos alternativos por contacto.

### Cambiado
- Lo editado a mano no se sobrescribe en búsquedas nuevas; lo automático se reemplaza si hay algo mejor.
- Exportación e importación de Excel genéricas por rol.

## [0.1.0] — 2026-12-23
### Cambiado
- Separación del archivo único en `index.html`, `css/` y `js/` por capas (Config, Store, Services, UI).
