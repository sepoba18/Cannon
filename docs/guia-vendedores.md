# Guía rápida para vendedores y equipo de tienda

Guía simple para usar **Cannon Web (`c.spirifly.app`)** y la **App Android (`v2.8`)** en el día a día, sin tecnicismos.

---

## 1. Entrar e instalar la Web (`c.spirifly.app`)

1. Abre **`https://c.spirifly.app`** en el navegador de tu teléfono o PC.
2. Inicia sesión con la **clave de equipo** entregada en tienda.

### Dejarla como app en la pantalla de inicio

- **iPhone (Safari):**
  1. Toca el botón **Compartir** (cuadrado con flecha hacia arriba).
  2. Baja y toca **Agregar a inicio**.
  3. Confirma con **Agregar**. Quedará el ícono **Cannon** listo para abrir en pantalla completa.
- **Android (Chrome):**
  1. Toca el menú **`⋮`** arriba a la derecha.
  2. Elige **Instalar app** o **Agregar a la pantalla principal**.
  3. Confirma con **Instalar**.

---

## 2. Buscar productos y escanear códigos de barra

- **Por texto:** usa la barra superior para buscar por **nombre**, **color**, **medida** o **SKU**.
- **Por categoría:** usa las pestañas horizontales (*Todas*, *Quilts*, *Sábanas*, etc.) para filtrar rápido.
- **Solo Disponibles:** activa el chip **Solo Disponibles** para ver únicamente productos con stock referencial cargado para sala.
- **Escáner con cámara:** toca el botón **Escanear** junto al buscador.
  - Apunta al código de barras del producto (compatible con **iPhone y Android** mediante `ZXing-WASM`).
  - Si hay poca luz o el código es pequeño, usa los controles de **linterna** o **zoom** dentro del escáner.
  - Si la cámara no lee un código antiguo, puedes escribir el número manualmente en el mismo cuadro.

---

## 3. Entender precios de tienda vs `cannonhome.cl`

- **Lista principal (tienda / campaña):** es el precio de referencia de la campaña activa en sala (por ejemplo, lista Navidad o Cyber).
- **Consulta web en vivo (`cannonhome.cl`):** muestra el precio y descuento publicado en la tienda online para comparar rápido frente a dudas del cliente.
- **Modo Solo Web (aviso superior):** si activas precios de `cannonhome.cl`, verás un banner amarillo/informativo arriba con el botón **Volver a Navidad** (o la campaña activa) para regresar a la lista de tienda en un toque.
- **Stock referencial:** sirve como guía rápida de disponibilidad en sala (`Mall Florida Center`). Siempre confirma existencia física antes de cerrar un pedido crítico.

---

## 4. Usar el Modo Cliente

Cuando quieras mostrarle el precio al cliente directamente desde tu teléfono o tablet sin mostrar herramientas internas:

1. Abre el producto que estás cotizando.
2. Toca **Modo Cliente**.
3. La pantalla muestra una ficha limpia y clara para girar el dispositivo hacia el cliente y revisar precio y oferta sin distracciones.

---

## 5. Armar una cotización en el Carrito y exportar PDF

1. Agrega uno o varios productos desde el catálogo o desde el detalle.
2. Abre la pestaña **Carrito** (en la barra inferior en teléfono o menú lateral en PC).
3. Revisa cantidades y el total actualizado.
4. Usa la opción de **Exportar cotización PDF** si necesitas guardar o enviar un resumen formal al cliente.

---

## 6. Estudio de Carteles imprimibles (`/carteles`)

1. Toca la pestaña **Carteles** en la navegación (o abre **`https://c.spirifly.app/carteles`**).
2. Elige **1. Tamaño y diseño** (hoja Carta y cabecera personalizada o de texto).
3. En **2. Productos en este cartel**, agrega los productos que quieres destacar.
4. Revisa la vista previa y usa **Imprimir** o **Exportar PDF**. Cada cartel incluye tipografía clara (**Montserrat**) y un **código QR** que apunta a la ficha `/p/{sku}`.

---

## 7. Usar la App Android (`v2.8`)

La APK nativa complementa la web cuando prefieres trabajar directo desde Android:

- **Cotizador:** busca por nombre o escanea el SKU, elige la **plaza/medida** con los chips, aplica un descuento rápido (`10%` a `50%`) o manual, y revisa al instante **Precio Base**, **Ahorro**, **Precio Final** y la **comparativa contra `cannonhome.cl`**.
- **Catálogo:** listado visual con **miniaturas y caché offline de fotos**, búsqueda rápida por nombre o SKU y botones para agregar/editar productos locales.
- **Escáner vertical:** lector integrado (`ZXing`) para códigos de barra en posición vertical.
- **Copiar SKU:** toca el SKU en el cotizador o en la tarjeta para copiarlo en 1 toque.
- **Sincronización:** usa el botón de sincronizar en el encabezado para traer la lista más reciente desde `c.spirifly.app`.

---

## 8. Preguntas frecuentes

- **¿Qué pasa si se cae el internet o no hay señal en bodega?**  
  La Web guarda el catálogo y la pantalla principal en caché offline (*Service Worker*), y además existe una capa de respaldo en Cloudflare si el servidor local no responde. La App Android también conserva caché local.
- **¿Por qué un precio no coincide con el que recordó un compañero?**  
  Toca la píldora de estado (**Al día** / **Sincronizar**) en el encabezado para forzar la actualización con el servidor y verifica que no esté activado el **Modo Solo Web**.
- **¿Puedo cambiar entre modo claro y oscuro?**  
  Sí. En PC usa el botón **Modo oscuro** en la barra lateral; en teléfono abre **Ajustes** para cambiar tema y tamaño de texto.
- **¿Qué hago si me pide iniciar sesión otra vez?**  
  Vuelve a ingresar la clave de equipo vigente (por seguridad, el administrador puede rotar la clave o cerrar sesiones antiguas).
