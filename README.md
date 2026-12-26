# Cannon — Catálogo Comercial, Cotizador Móvil (Android v2.8) y PWA Web (v32)

<p align="center">
  <img src="https://img.shields.io/badge/Android-v2.8-3DDC84?style=for-the-badge&logo=android&logoColor=white" alt="Android v2.8" />
  <img src="https://img.shields.io/badge/Java-11+-ED8B00?style=for-the-badge&logo=openjdk&logoColor=white" alt="Java 11+" />
  <img src="https://img.shields.io/badge/UI-Material_Design_3-757575?style=for-the-badge&logo=materialdesign&logoColor=white" alt="Material 3" />
  <img src="https://img.shields.io/badge/Gradle-Kotlin_DSL-02303A?style=for-the-badge&logo=gradle&logoColor=white" alt="Gradle" />
  <img src="https://img.shields.io/badge/Web_PWA-v32-1F4E79?style=for-the-badge&logo=fastapi&logoColor=white" alt="Web PWA v32" />
  <img src="https://img.shields.io/badge/Python-3.12-3776AB?style=for-the-badge&logo=python&logoColor=white" alt="Python 3.12" />
  <img src="https://img.shields.io/badge/Fallback-Cloudflare_Workers-F38020?style=for-the-badge&logo=cloudflare&logoColor=white" alt="Cloudflare Workers Fallback" />
</p>

Monorepo para vendedores y equipos de tienda del rubro descanso y hogar (colchones, camas, plumones, sábanas, almohadas, toallas, alfombras y más). Permite consultar el catálogo oficial, escanear códigos de barra/SKU, comparar precios en vivo contra `cannonhome.cl`, revisar stock referencial, generar carteles con QR y calcular cotizaciones al instante en pesos chilenos (CLP).

> **Estructura Monorepo:** este repositorio reúne los componentes internos de **Cannon (`c.spirifly.app`)** en `main`:
> - **[`android/`](android/)** — App nativa Android (**v2.8**, Java 11+ / Material 3) con miniaturas y caché persistente de fotos vía Glide 4.16.0, escáner ZXing 4.3.0 y sincronización en vivo con `c.spirifly.app`.
> - **[`web/`](web/)** — Cannon Web PWA (**v32**, FastAPI + SQLite) con escáner ZXing-WASM iOS/Android, consulta en vivo `cannonhome.cl`, stock referencial Mall Florida Center, Estudio de Carteles PDF+QR con Montserrat, configuración desacoplada por tienda en `tenants/` y capa fallback en `cloudflare-fallback/`.

> **Nota de aislamiento SaaS:** la variante SaaS multi-tienda externa vive en un repositorio separado (`multitienda-saas`) para mantener `c.spirifly.app` completamente aislada e intacta.

---

## Características Principales

### App Android (`android/` — v2.8)

- **Cotizador Interactivo en Tiempo Real:** búsqueda predictiva por nombre de producto, selección dinámica de plazas y medidas mediante `ChipGroup`, y cálculo instantáneo de **Precio Base**, **Ahorro** y **Precio Final** (`CotizadorEngine`).
- **Escáner SKU y Copia Rápida en 1 Toque:** lector de códigos de barra en orientación vertical (`ZXing 4.3.0` + `PortraitCaptureActivity`) y copia directa al portapapeles.
- **Catálogo Visual con Caché de Fotos:** listado en `RecyclerView` con miniaturas y caché persistente de imágenes vía `Glide 4.16.0`, filtros por categoría, búsqueda en vivo y alta/edición local.
- **Sincronización con Cannon Web (`c.spirifly.app`):** sincronización en vivo con la API oficial (`CannonApiSyncManager`), caché offline y respaldo de importación desde Excel (`ExcelCatalogParser`).
- **Comparativa en Vivo con `cannonhome.cl`:** consulta de precios, descuentos y disponibilidad web (`CannonWebClient`).

### Cannon Web PWA (`web/` — v32)

- **PWA Offline y Escáner ZXing-WASM:** app instalable en iOS y Android con Service Worker (`cannon-shell-v32`) y lector de códigos de barra directo desde el navegador.
- **Consulta Web + Stock Referencial:** proxy hacia `cannonhome.cl/graphql` con caché SQLite *stale-while-revalidate* e integración de stock referencial Mall Florida Center.
- **Estudio de Carteles PDF + QR:** editor visual para imprimir carteles con tipografía Montserrat y código QR hacia la ficha `/p/{sku}`.
- **Configuración Desacoplada y Fallback Cloudflare:** motor por tienda (`app/tenant.py` + `tenants/`) y Worker de respaldo en `cloudflare-fallback/` con snapshots locales.

Revisa la documentación completa de backend, fallback y pruebas en [`web/README.md`](web/README.md).

---

## Documentación Completa (`docs/`)

Toda la documentación del proyecto está centralizada en **[`docs/`](docs/README.md)**:

- **[Guía para Vendedores](docs/guia-vendedores.md)** — uso diario de Web y APK en lenguaje simple (instalación, escáner, Modo Cliente, Carrito PDF y Carteles).
- **[Arquitectura](docs/arquitectura.md)** — diagrama del sistema, módulos backend/frontend, endpoints API y frontera con `multitienda-saas`.
- **[Operación y Despliegue](docs/operacion-y-despliegue.md)** — entorno local, servicios Ubuntu (`systemd` / `cloudflared`), scripts, fallback Cloudflare y pruebas.
- **[App Android](docs/android.md)** — clases Java, layouts XML, dependencias y compilación debug/release firmada.

---

## Estructura del Proyecto

```text
Cannon/
├── android/                           # App Android nativa (Gradle Kotlin DSL + Java 11+)
│   └── app/src/main/java/com/example/cannon/
│       ├── MainActivity.java
│       ├── CannonApiSyncManager.java
│       ├── CannonWebClient.java
│       ├── CatalogRepository.java
│       ├── CatalogAdapter.java
│       ├── CotizadorEngine.java
│       ├── ExcelCatalogParser.java
│       ├── PortraitCaptureActivity.java
│       └── ProductoItem.java
└── web/                               # Cannon Web PWA v32 (FastAPI + SQLite + Carteles QR)
    ├── app/                           # Backend Python (main, auth, sesiones, catalogo, cannon_web, db, config, tenant)
    ├── static/                        # Frontend PWA, carteles, runtime tenant, vendor ZXing-WASM, sw.js
    ├── tenants/                       # Configuraciones desacopladas por tienda (cannon.json, demo_boutique.json)
    ├── scripts/                       # Utilidades (run_local, sync_precios_web, importar_stock_tienda, export_snapshot_local)
    ├── deploy/                        # systemd + cloudflared
    ├── cloudflare-fallback/           # Worker de respaldo Cloudflare + tests Vitest
    └── tests/                         # Suite pytest (test_backend.py, test_tenant_desacople.py)
```

---

## Requisitos y Compilación (Android)

- **Android Studio** (o Gradle CLI con **Java 11+**)
- **Android SDK:** `minSdk 23` · `targetSdk 36` · `compileSdk 36`

1. Clonar el repositorio:
   ```bash
   git clone https://github.com/sepoba18/Cannon.git
   ```
2. Abrir la carpeta `android/` en **Android Studio** y esperar la sincronización de Gradle, o compilar por consola:
   ```powershell
   cd android
   .\gradlew.bat assembleDebug
   ```
3. Instalar y ejecutar en un dispositivo Android físico o emulador.

Para levantar o probar la versión web y la capa fallback, revisa [`web/README.md`](web/README.md).

---

## Autor

Desarrollado por **Sebastián Orellana** ([@sepoba18](https://github.com/sepoba18)).
