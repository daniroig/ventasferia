# Registro de libros (app para Android)

App web instalable (PWA). Se usa desde Chrome en Android y se instala como una app más.
Escanea el ISBN con la cámara, acepta códigos manuales de 6 dígitos, guarda fecha y hora
de cada entrada y exporta a Excel (.xlsx) con las columnas
Libro, Clave (ISBN o ID), Precio, Tipo (E o T), Título, Autor, Fecha, Hora y Fecha_Hora_Export.

## Cómo ponerla en el móvil (sin programar)

La cámara solo funciona si la app está en una dirección https, así que hay que subir
esta carpeta a un alojamiento gratuito. La opción más rápida:

### Opción A: Netlify Drop (1 minuto)
1. En el ordenador, abre https://app.netlify.com/drop
2. Arrastra la carpeta `isbn-app` (descomprimida) a la página.
3. Te da una dirección tipo `https://nombre-aleatorio.netlify.app`. Ábrela en el móvil.

### Opción B: GitHub Pages
1. Crea un repositorio público en github.com y sube todos los archivos de esta carpeta.
2. En Settings > Pages, elige la rama `main` y la carpeta `/ (root)`.
3. Abre la dirección que te muestra en el móvil.

## Instalar en el móvil
1. Abre la dirección en Chrome para Android.
2. Menú (tres puntos) > "Instalar aplicación" o "Añadir a pantalla de inicio".
3. Al pulsar "Activar cámara" por primera vez, acepta el permiso de cámara.

## Uso
- **Entrada**: hay un único campo "ISBN / Código". Por defecto está en modo escáner: activa la cámara con el botón de debajo de la imagen y apunta al código de barras; suena un pitido y el ISBN aparece en el campo. Si tocas el campo, se vacía y puedes teclear un código de 6 dígitos (si lo dejas vacío y sales, vuelve al modo escáner). Debajo van el precio (opcional) y el interruptor de pago: **E** = Efectivo (por defecto) y **T** = Tarjeta; cada toque alterna entre ambos. Pulsa **Añadir** para guardar. Tras añadir, el campo, el precio y el interruptor (que vuelve a E) quedan listos para el siguiente libro. "Último registro" solo muestra lo último guardado.
- **Registros**: arriba, en una línea, el número de libros, el total en Efectivo (tipo E), el total en Tarjeta (tipo T) y el Total (suma de ambos). Debajo, la lista. Para cambiar el precio, el E/T o borrar un registro, primero toca la fila para seleccionarla (se marca con un borde de color); los controles de las demás filas están bloqueados. Tocar fuera de las filas o cambiar de pestaña quita la selección.
- **Exp.New**: genera un Excel solo con los registros que aún no se habían exportado y a todos les anota la misma Fecha_Hora_Export (el instante de la pulsación).
- **Exp.Full**: genera un Excel con todos los registros y todos los campos. No cambia el estado de exportación.
- **Tit/Aut**: busca el título y el autor de los registros con ISBN que aún no los tienen. Necesita internet.
  (Los archivos Excel se guardan en la carpeta Descargas del móvil.)

## Título y autor
Al añadir un libro con ISBN, la app consulta en segundo plano Google Books y, si no lo encuentra, Open Library (ambos gratuitos y sin clave). El resultado aparece en "Último registro", en cada fila de la lista (en una línea, con el título cortado si es largo) y en el Excel. Si no hay conexión o el libro no está en esas bases de datos, el registro se guarda igual y puedes probar más tarde con el botón Tit/Aut. Los códigos de 6 dígitos no tienen título. Los registros que ya se exportaron con Exp.New no se vuelven a incluir en Exp.New al completarles el título: usa Exp.Full.

## Novedades de la versión 2.0
- **Precio desde el inventario:** la app lleva dentro el archivo `inventario.json` (generado a partir de `Inventario_Barcelona.xlsx`). Al leer un ISBN o teclear un código de 6 dígitos busca el libro y rellena el precio (editable). Si el libro tiene también el otro dato (Libro_id o isbn), lo guarda en el registro. Si no está en el inventario, avisa y deja el precio vacío. Solo se usan los libros cuyo estado es «en stock»; si un ISBN está repetido, se usa la primera fila que esté en stock. Si el libro está en el inventario pero con otro estado (vendido, desechado…), avisa y no rellena nada.
- **Excel exportado:** entre Clave y Precio hay tres columnas nuevas con los datos originales del inventario: Libro_id, isbn y Precio_orig. Precio es el precio final (el que se haya cobrado).
- **Autor con Open Library:** si Google Books da el título pero no el autor, se completa con Open Library. Tit/Aut también reintenta los registros que tienen título pero les falta el autor.
- **Compartir al exportar:** tras guardar el Excel en Descargas, se abre el menú de compartir del móvil con el archivo adjunto. Se desactiva con la casilla «Compartir el Excel al exportar» (pestaña Registros).
- **Para actualizar precios:** hay que generar un nuevo `inventario.json` a partir del Excel actualizado, subirlo junto con el resto de archivos y cambiar el nombre de la caché en `sw.js`.
- Atención: `inventario.json` queda publicado en la web; cualquiera con la dirección podría descargarlo.

## Importante
- Los datos se guardan en el propio navegador del móvil, no en internet. Si borras los
  datos de Chrome o desinstalas la app, se pierden: exporta con frecuencia.
- Los datos no se comparten entre dispositivos.
- Para actualizar la app, sube los archivos de nuevo y cambia el nombre de la caché en
  `sw.js` (`libros-2-0` por `libros-2-1`).
