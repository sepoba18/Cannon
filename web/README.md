# Cannon Web (PWA v32)

Cotizador comercial, catálogo en tiempo real, stock referencial y Estudio de Carteles para productos Cannon, servido como Progressive Web App (PWA) privada con respaldo offline, proxy GraphQL hacia `cannonhome.cl` y capa fallback en Cloudflare Workers.

> **Documentación centralizada:** revisa el índice completo en [`docs/README.md`](../docs/README.md), la arquitectura y endpoints en [`docs/arquitectura.md`](../docs/arquitectura.md), la guía para vendedores en [`docs/guia-vendedores.md`](../docs/guia-vendedores.md) y el runbook de operación en [`docs/operacion-y-despliegue.md`](../docs/operacion-y-despliegue.md).

## Arquitectura

```mermaid
flowchart LR
    U["Teléfonos (iPhone / Android)"] -->|HTTPS| CF["Cloudflare (c.spirifly.app)"]
    CF -->|Tunnel| T["cloudflared"]
    T --> API["FastAPI :8090 (127.0.0.1)"]
    API --> DB["SQLite (catálogo + sesiones + caché web)"]
    API --> TEN["tenants/cannon.json"]
    API -->|Proxy GraphQL| CH["cannonhome.cl/graphql"]
    CF -.->|Respaldo| FB["cloudflare-fallback (Worker + snapshot)"]
```

## Características principales

- **Privacidad y aislamiento:** `X-Robots-Tag: noindex, nofollow`, `robots.txt` restrictivo, cookies `HttpOnly` + `SameSite=Strict` host-only, rate limiting por IP (5 intentos / 15 min) y cero scripts de analítica o anuncios.
- **PWA Offline y escáner ZXing-WASM:** Service Worker (`sw.js`, `cannon-shell-v32`) con respaldo en caché del catálogo y shell de la app, más lector de códigos de barra ZXing-WASM compatible con iOS y Android.
- **Proxy `cannonhome.cl`:** búsqueda en vivo por **SKU → nombre + plaza → nombre** con caché SQLite *stale-while-revalidate* y modo campaña.
- **Stock referencial de sala:** importación y consulta de stock referencial mediante `scripts/importar_stock_tienda.py`.
- **Estudio de Carteles imprimibles:** editor visual, generación de PDF con tipografía Montserrat y código QR hacia la ficha `/p/{sku}`.
- **Motor de configuración desacoplado:** parámetros de marca, moneda, redondeo, variantes y carteles externalizados en `app/tenant.py` y `tenants/cannon.json` (configurable mediante `TENANT_CONFIG_PATH`).
- **Capa fallback en Cloudflare Workers:** respaldo en `cloudflare-fallback/` alimentado por snapshots generados con `scripts/export_snapshot_local.py`.
- **Panel Administrador:** sesiones activas, expulsión, rotación de clave compartida, carga/descarga de Excel con respaldo automático y revisión silenciosa de productos manuales.

## Estructura de carpetas

```text
web/
├── app/                   # Backend FastAPI (main, auth, sesiones, catalogo, cannon_web, db, config, tenant)
├── static/                # Frontend PWA, carteles, PDF export, tenant-runtime.js, ZXing-WASM, sw.js
├── tenants/               # Configuraciones por tienda (cannon.json, demo_boutique.json)
├── scripts/               # Scripts operativos (run_local, sync_precios_web, importar_stock_tienda, export_snapshot_local)
├── deploy/                # Configuración systemd y cloudflared
├── cloudflare-fallback/   # Worker de respaldo en Cloudflare + suite Vitest
└── tests/                 # Suite pytest (test_backend.py, test_tenant_desacople.py)
```

## Instalación local

```bash
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
cp .env.example .env
python scripts/run_local.py
```

## Pruebas

Backend Python (desde `web/`):

```bash
pytest -v
```

Worker fallback (desde `web/cloudflare-fallback/`):

```bash
cd cloudflare-fallback
npm run typecheck
npm test
```
