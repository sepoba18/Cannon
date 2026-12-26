# Arquitectura de Cannon

Visión consolidada del monorepo interno **Cannon** (**Android `v2.8`** + **Web PWA `v32`** en `c.spirifly.app`).

---

## 1. Diagrama general

```mermaid
flowchart LR
    A["App Android (v2.8)"] -->|HTTPS| CF["Cloudflare (c.spirifly.app)"]
    P["Web PWA (iOS / Android / PC)"] -->|HTTPS| CF
    CF -->|Tunnel| T["cloudflared"]
    T --> API["FastAPI :8090 (127.0.0.1)"]
    API --> DB["SQLite (catálogo + sesiones + caché web)"]
    API --> TEN["web/tenants/cannon.json"]
    API -->|Proxy GraphQL| CH["cannonhome.cl/graphql"]
    CF -.->|Respaldo| FB["web/cloudflare-fallback (Worker + snapshot)"]
```

---

## 2. Backend Web (`web/app/`)

| Módulo | Responsabilidad |
| :--- | :--- |
| `main.py` | Aplicación FastAPI, rutas HTML/PWA, endpoints de catálogo, ofertas, stock, fotos, carteles, QR, sincronización y administración. |
| `auth.py` | Validación de clave compartida, cookies `HttpOnly` + `SameSite=Strict` host-only y rate limiting por IP (5 intentos / 15 min). |
| `sesiones.py` | Gestión persistente de sesiones activas y revocación/expulsión desde el panel Admin. |
| `catalogo.py` | Lectura/escritura de catálogo en SQLite, importación/exportación Excel, ofertas de tienda, disponibilidad/stock y cola de revisión manual. |
| `cannon_web.py` | Proxy GraphQL hacia `cannonhome.cl` con resolución **SKU → nombre + plaza → nombre**, normalización y caché *stale-while-revalidate*. |
| `db.py` | Conexión, esquema y helpers SQLite. |
| `config.py` | Carga de variables de entorno (`.env`) y valores por defecto. |
| `tenant.py` | Motor de configuración desacoplado (Fase 1): marca, colores, moneda, redondeo, variantes y parámetros de carteles vía `TENANT_CONFIG_PATH`. |

---

## 3. Frontend PWA (`web/static/`) y configuración (`web/tenants/`)

| Archivo | Rol |
| :--- | :--- |
| `index.html`, `app.js`, `styles.css` | SPA/PWA principal: Catálogo, buscador, filtros, stock, detalle, Modo Cliente, Carrito, escáner, Ajustes y modales. |
| `auth-admin.css`, `auth-admin.js` | Pantalla de login y Panel Administrador (sesiones, Excel, campaña, rotación de clave y revisión manual). |
| `carteles.html`, `carteles.css`, `carteles.js` | Estudio de Carteles imprimibles (hojas Carta, cabeceras personalizables y QR hacia `/p/{sku}`). |
| `sign-pdf.js`, `pdf-export.js` | Generación de PDF para carteles y cotizaciones (con tipografía Montserrat). |
| `sync-bridge.js` | Puente de sincronización entre catálogo local, servidor y estado visual. |
| `tenant-runtime.js` | Aplicación dinámica de marca, textos, colores y título desde `/api/tenant-config`. |
| `sound.js` | Feedback sonoro opcional para escáner/acciones. |
| `sw.js` | Service Worker offline (`cannon-shell-v32`). |
| `manifest.webmanifest`, `icon*.png`, `icon.svg`, `apple-touch-icon.png` | Metadatos e íconos instalables en iOS/Android. |
| `web/tenants/cannon.json` | Configuración oficial de Cannon (`Mall Florida Center`). |
| `web/tenants/demo_boutique.json` | Configuración de demostración para verificar el desacople multi-rubro (Fase 1). |

---

## 4. Endpoints principales (`web/app/main.py`)

### Público / PWA / Configuración
| Método | Ruta | Propósito |
| :--- | :--- | :--- |
| `GET` | `/robots.txt` | Bloqueo de indexación (`noindex, nofollow`). |
| `GET` | `/api/tenant-config` | Entrega la configuración activa del tenant (`tenant.py`). |
| `GET` | `/manifest.webmanifest` | Manifiesto PWA dinámico según tenant. |
| `GET` | `/sw.js` | Service Worker sin caché agresiva de navegador. |
| `GET` | `/apple-touch-icon.png` | Ícono táctil para iOS. |
| `GET` | `/` | Interfaz principal PWA. |
| `GET` | `/carteles` | Estudio de Carteles imprimibles. |
| `GET` | `/api/qr.svg` | Generación de código QR SVG. |
| `GET` | `/p/{sku}` | Ficha pública/directa por SKU (destino de QR). |
| `GET` | `/api/health` | Estado del servicio y resumen de catálogo. |

### Autenticación
| Método | Ruta | Propósito |
| :--- | :--- | :--- |
| `POST` | `/api/login` | Inicio de sesión con clave compartida. |
| `POST` | `/api/logout` | Cierre de sesión actual. |
| `GET` | `/api/me` | Información de sesión y rol actual. |

### Catálogo, Stock, Fotos, Carteles y Sync
| Método | Ruta | Propósito |
| :--- | :--- | :--- |
| `GET` | `/api/catalogo` | Catálogo para sincronización/clientes (incluye App Android). |
| `GET` | `/api/catalog` | Catálogo extendido consumido por la PWA. |
| `GET` | `/uploads/{filepath:path}` | Archivos subidos (fotos y cabeceras de carteles). |
| `GET` | `/api/web` | Consulta en vivo / caché hacia `cannonhome.cl`. |
| `PUT` / `DELETE` | `/api/products/{product_id}/store-offer` | Crear/actualizar o quitar oferta exclusiva de tienda. |
| `PUT` | `/api/variants/{sku}/availability` | Actualizar disponibilidad por SKU. |
| `PUT` | `/api/products/{product_id}/size-availability` | Actualizar disponibilidad por medida/plaza. |
| `POST` / `DELETE` | `/api/products/{product_id}/photo` | Subir o eliminar foto de producto. |
| `GET` / `POST` / `DELETE` | `/api/sign-headers` · `/api/sign-headers/{header_id}` | Gestión de cabeceras personalizadas para carteles. |
| `GET` | `/api/sync/status` | Estado de la última sincronización web. |
| `POST` | `/api/sync/cannon-web` | Dispara sincronización contra `cannonhome.cl`. |
| `POST` | `/api/catalogo/manual` | Registro de producto manual (entra a revisión). |
| `POST` | `/api/catalogo/imagen` | Carga de imagen asociada al catálogo. |

### Administración
| Método | Ruta | Propósito |
| :--- | :--- | :--- |
| `GET` / `DELETE` | `/api/admin/sesiones` · `/api/admin/sesiones/{sesion_id}` | Listar y expulsar sesiones activas. |
| `GET` | `/api/admin/clave-actual` | Ver clave compartida vigente. |
| `POST` | `/api/admin/rotar-clave` | Rotar clave de equipo. |
| `POST` | `/api/admin/catalogo` | Cargar nuevo catálogo `.xlsx` con respaldo automático. |
| `GET` | `/api/admin/catalogo/descargar` | Descargar catálogo vigente en Excel. |
| `GET` / `POST` | `/api/admin/revision` · `/api/admin/revision/{sku}` | Revisar y resolver productos manuales pendientes. |
| `GET` / `POST` | `/api/admin/campana` | Consultar y actualizar campaña promocional. |
| `GET` | `/api/admin/historial-web` | Historial de cambios/consultas desde `cannonhome.cl`. |

---

## 5. App Android (`android/`)

Aplicación nativa Java 11 / Material 3 que consume `https://c.spirifly.app` (`BuildConfig.CANNON_API_BASE_URL`), mantiene caché local offline, muestra miniaturas con Glide 4.16.0 y escanea códigos de barra con ZXing 4.3.0. Detalle completo en [android.md](android.md).

---

## 6. Frontera y aislamiento con `multitienda-saas`

La versión comercial SaaS multi-tienda externa vive en un **repositorio separado (`multitienda-saas`)** con Cloudflare Workers + D1 + R2 propios.

- **Nunca** comparte base de datos SQLite/D1, Worker, KV, bucket R2, cookies ni dominio con `c.spirifly.app`.
- Este repositorio (`Cannon`) mantiene únicamente la herramienta interna gratuita de Cannon (y la configuración base desacoplada de Fase 1 en `web/tenants/`).
