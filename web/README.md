# Cannon Web (PWA)

Cotizador comercial y catálogo en tiempo real para productos Cannon, servido como Progressive Web App (PWA) privada con respaldo offline y proxy GraphQL hacia `cannonhome.cl`.

## Arquitectura

```mermaid
flowchart LR
    U["Teléfonos (iPhone / Android)"] -->|HTTPS| CF["Cloudflare Tunnel (c.spirifly.app)"]
    CF --> API["FastAPI :8090 (127.0.0.1)"]
    API --> DB["SQLite (catálogo + sesiones + caché web)"]
    API -->|Proxy GraphQL| CH["cannonhome.cl/graphql"]
```

## Características principales

- **Privacidad y aislamiento:** `X-Robots-Tag: noindex, nofollow`, `robots.txt` restrictivo, cookies `HttpOnly` + `SameSite=Strict` host-only, rate limiting por IP (5 intentos / 15 min) y cero scripts de analítica o anuncios.
- **PWA Offline:** Service Worker (`sw.js`) con respaldo en caché del catálogo y shell de la app.
- **Proxy `cannonhome.cl`:** Búsqueda en vivo por SKU exacto y por nombre normalizado con caché SQLite *stale-while-revalidate* y modo campaña.
- **Panel Administrador:** Sesiones activas, expulsión, rotación de clave compartida, carga/descarga de Excel con respaldo automático y revisión silenciosa de productos manuales.

## Instalación local

```bash
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
cp .env.example .env
python scripts/run_local.py
```

## Pruebas

```bash
pytest -v
```
