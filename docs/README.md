# Documentación de Cannon

Índice central de toda la documentación del monorepo interno **Cannon (`c.spirifly.app`)** en la rama `main`.

> **Estado actual:** Android **`v2.8`** (`versionCode 10`) · Web PWA **`v32`** (`cannon-shell-v32`) · Rama única local: **`main`**.  
> **Aislamiento SaaS:** la variante multi-tienda externa vive en un repositorio separado (`multitienda-saas`). `c.spirifly.app` y este repositorio son exclusivamente internos de Cannon.

---

## Mapa de documentos

| Documento | Para quién es | Qué cubre |
| :--- | :--- | :--- |
| [guia-vendedores.md](guia-vendedores.md) | Vendedores y compañeros de tienda | Cómo entrar e instalar la Web, buscar/escanear, leer precios y stock, usar Modo Cliente, Carrito PDF, Estudio de Carteles y la App Android `v2.8`. |
| [arquitectura.md](arquitectura.md) | Desarrollo y mantención | Diagrama del sistema, módulos de `web/app/` y `web/static/`, configuración `tenants/`, endpoints reales de la API, capa fallback y frontera con `multitienda-saas`. |
| [operacion-y-despliegue.md](operacion-y-despliegue.md) | Administración técnica y soporte | Entorno local, servicios `systemd` y `cloudflared` en Ubuntu, scripts operativos, panel Admin, respaldo Cloudflare y pruebas automatizadas. |
| [android.md](android.md) | Desarrollo Android | Estructura de `android/`, clases Java, layouts XML, dependencias (`ZXing`, `Glide`, Material 3), compilación debug/release firmada y checklist de versiones APK. |

---

## Enlaces rápidos del repositorio

- [README principal del monorepo](../README.md) — resumen general y compilación rápida Android.
- [README de Cannon Web](../web/README.md) — resumen rápido, instalación y pruebas de `web/`.
- [Configuración de tienda por defecto (`cannon.json`)](../web/tenants/cannon.json) — branding, moneda y parámetros desacoplados (Fase 1).
- [Ejemplo de variables de entorno (`web/.env.example`)](../web/.env.example) — plantilla de configuración del backend.

---

## Organización de archivos

- **Código y documentación técnica viva:** en este repositorio (`main`), centralizada en `docs/`.
- **Respaldos externos, APKs release, Excels y credenciales privadas:** en Google Drive (`Antigravity_Docs/Cannon App/`), nunca dentro de Git.
