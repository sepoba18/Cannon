# App Android (`android/`)

Documentación técnica de la aplicación nativa **Cannon** para Android.

---

## 1. Ficha de la aplicación

| Propiedad | Valor actual (`android/app/build.gradle.kts`) |
| :--- | :--- |
| `applicationId` / `namespace` | `com.example.cannon` |
| `versionName` | `2.8` |
| `versionCode` | `10` |
| `minSdk` | `23` |
| `targetSdk` / `compileSdk` | `36` |
| Compatibilidad Java | `Java 11` |
| `BuildConfig.CANNON_API_BASE_URL` | `https://c.spirifly.app` |
| Release optimizado | `isMinifyEnabled = true`, `isShrinkResources = true` |

### Dependencias principales

- **Material Design 3** (`androidx.appcompat`, `material`, `androidx.core.ktx`).
- **Escáner de códigos de barra:** `com.journeyapps:zxing-android-embedded:4.3.0`.
- **Imágenes y caché persistente:** `com.github.bumptech.glide:glide:4.16.0`.
- **Pruebas:** `junit`, `org.json:json:20240303`, `androidx.test.ext:junit`, `espresso-core`.

---

## 2. Clases Java (`android/app/src/main/java/com/example/cannon/`)

| Clase | Responsabilidad |
| :--- | :--- |
| `MainActivity.java` | Pantalla principal con navegación inferior (**Cotizador**, **Catálogo**, **Admin**), escáner, comparativa web, visor de fotos y diálogos. |
| `CannonApiSyncManager.java` | Autenticación, sincronización en vivo con `c.spirifly.app`, gestión de sesiones, campaña, revisión manual y carga de Excel. |
| `CannonWebClient.java` | Cliente HTTP para consultas en vivo contra `cannonhome.cl` (vía backend/proxy). |
| `CatalogRepository.java` | Persistencia local y caché offline de productos, plazas y descuentos. |
| `CatalogAdapter.java` | Adaptador `RecyclerView` del catálogo con miniaturas Glide, copia rápida de SKU y acciones de edición. |
| `CotizadorEngine.java` | Lógica de cálculo de precios (Precio Base, Ahorro, Precio Final). |
| `ExcelCatalogParser.java` | Respaldo para importar catálogo desde archivos Excel. |
| `PortraitCaptureActivity.java` | Actividad de cámara ZXing bloqueada en orientación vertical. |
| `ProductoItem.java` | Modelo de datos de producto, variantes/plazas, SKU e imagen. |

---

## 3. Layouts XML (`android/app/src/main/res/layout/`)

| Archivo | Uso |
| :--- | :--- |
| `activity_main.xml` | Contenedor principal: encabezado con estado nube, Cotizador, Catálogo, Admin, FAB y barra de navegación inferior. |
| `dialog_add_product.xml` | Formulario para crear o editar un producto local con sus plazas y precios. |
| `dialog_product_image.xml` | Visor ampliado de fotografía de producto. |
| `item_catalog_product.xml` | Tarjeta de producto dentro del `RecyclerView` del catálogo. |
| `item_dialog_plaza.xml` | Fila dinámica de plaza/precio dentro del diálogo de producto. |

---

## 4. Compilación

Desde `android/`:

### Debug (pruebas rápidas)

```powershell
.\gradlew.bat assembleDebug
```

### Release firmada

La firma de release se lee exclusivamente desde **`android/local.properties`** (no versionado en Git):

```properties
cannon.release.storeFile=RUTA_AL_KEYSTORE.jks
cannon.release.storePassword=TU_CLAVE_STORE
cannon.release.keyAlias=TU_ALIAS
cannon.release.keyPassword=TU_CLAVE_KEY
```

Con esas propiedades presentes y el archivo `.jks` existente, Gradle activa automáticamente `signingConfigs.release`:

```powershell
.\gradlew.bat assembleRelease
```

> **Seguridad:** nunca subas el archivo `.jks` ni `local.properties` a GitHub. El respaldo privado de la firma se guarda fuera del repositorio en Google Drive (`Antigravity_Docs/Cannon App/Respaldo_Firma_Release/`).

---

## 5. Checklist de publicación de nueva versión APK

1. Incrementar `versionCode` y actualizar `versionName` en `android/app/build.gradle.kts`.
2. Verificar compilación y pruebas (`.\gradlew.bat assembleDebug` y `.\gradlew.bat assembleRelease`).
3. Probar en teléfono físico: login, sincronización, escáner vertical, fotos con Glide y comparativa web.
4. Copiar la APK firmada a Google Drive (`Antigravity_Docs/Cannon App/Cannon_v<X.Y>_release.apk`).
5. Actualizar la versión indicada en `README.md`, `docs/README.md` y este documento.
