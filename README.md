# Cannon — Catálogo Comercial y Cotizador Móvil (v2.5)

<p align="center">
  <img src="https://img.shields.io/badge/Plataforma-Android-3DDC84?style=for-the-badge&logo=android&logoColor=white" alt="Android" />
  <img src="https://img.shields.io/badge/Lenguaje-Java_17-ED8B00?style=for-the-badge&logo=openjdk&logoColor=white" alt="Java 17" />
  <img src="https://img.shields.io/badge/UI-Material_Design_3-757575?style=for-the-badge&logo=materialdesign&logoColor=white" alt="Material 3" />
  <img src="https://img.shields.io/badge/Gradle-Kotlin_DSL-02303A?style=for-the-badge&logo=gradle&logoColor=white" alt="Gradle" />
  <img src="https://img.shields.io/badge/Versi%C3%B3n-v2.5-1F4E79?style=for-the-badge" alt="v2.5" />
</p>

Aplicación móvil nativa para Android pensada para vendedores y equipos de tienda del rubro descanso y hogar (colchones, camas, plumones, sábanas, almohadas, toallas, alfombras y más). Permite consultar el catálogo oficial, escanear códigos de barra/SKU, comparar precios en vivo contra `cannonhome.cl` y calcular cotizaciones al instante en pesos chilenos (CLP).

> **Estructura Monorepo:** este repositorio reúne ambos proyectos en `main`:
> - **[`android/`](android/)** — App nativa Android (v2.5, Java 17 / Material 3)
> - **[`web/`](web/)** — Cannon Web PWA (`c.spirifly.app`, FastAPI + SQLite + Carteles QR)

---

## Características Principales (App Android)

- **Cotizador Interactivo en Tiempo Real:**
  - Búsqueda predictiva por nombre de producto.
  - Selección dinámica de plazas y medidas mediante `ChipGroup`.
  - Aplicación de descuentos rápidos, oficial o porcentaje personalizado con cálculo instantáneo de **Precio Base**, **Ahorro** y **Precio Final** (`CotizadorEngine`).
- **Escáner SKU y Copia Rápida en 1 Toque:**
  - Lector de códigos de barra en orientación vertical (`ZXing` + `PortraitCaptureActivity`).
  - Visualización destacada del **SKU activo** en el cotizador y por tarjeta en el catálogo, con copia directa al portapapeles al tocarlo.
- **Sincronización con Cannon Web (`c.spirifly.app`):**
  - Sincronización en vivo con la API oficial (`CannonApiSyncManager`), caché local offline y respaldo de importación desde archivos Excel (`ExcelCatalogParser`).
- **Comparativa en Vivo con `cannonhome.cl`:**
  - Consulta de precios, descuentos y disponibilidad web (`CannonWebClient`) para contrastar con el catálogo de tienda.
- **Catálogo Visual y Gestión Local:**
  - Listado en `RecyclerView` con filtros por categoría, búsqueda en vivo por nombre o SKU, y creación/edición de productos locales.

---

## Estructura del Proyecto

```text
Cannon/
├── android/                           # App Android nativa (Gradle + Java 17)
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
└── web/                               # Cannon Web PWA (FastAPI + SQLite + Carteles QR)
    ├── app/                           # Backend Python, auth, sesiones, proxy GraphQL
    ├── static/                        # Frontend PWA + generador de carteles QR
    ├── deploy/                        # systemd + cloudflared
    └── tests/                         # Suite pytest
```

---

## Requisitos y Compilación (Android)

- **Android Studio** (o Gradle CLI con **Java 17**)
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

Para levantar o probar la versión web, revisa [`web/README.md`](web/README.md).

---

## Autor

Desarrollado por **Sebastián Orellana** ([@sepoba18](https://github.com/sepoba18)).
