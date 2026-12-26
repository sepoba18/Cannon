# Operación y despliegue (`c.spirifly.app`)

Runbook para levantar Cannon Web en local, operar el servidor Ubuntu en producción, mantener el respaldo en Cloudflare y ejecutar las pruebas.

---

## 1. Desarrollo local

Desde la carpeta `web/`:

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
Copy-Item .env.example .env
.venv\Scripts\python scripts/run_local.py
```

### Variables relevantes en `web/.env.example`

- Variables base de autenticación, sesión, cookies (`COOKIE_SECURE`) y campaña (`CAMPANA_ACTIVA`, `CAMPANA_NOMBRE`, `CAMPANA_FIN`).
- Opcionales (Fase 1):
  - `TENANT_CONFIG_PATH=tenants/cannon.json`
  - `PUBLIC_BASE_URL=https://c.spirifly.app`

> No subas archivos `.env` ni credenciales reales al repositorio Git.

---

## 2. Producción en servidor Ubuntu (`web/deploy/`)

La infraestructura de producción se define en `web/deploy/`:

| Archivo | Propósito |
| :--- | :--- |
| `cannon-web.service` | Servicio `systemd` que ejecuta FastAPI en `127.0.0.1:8090`. |
| `cannon-sync.service` | Tarea puntual que sincroniza precios/datos desde `cannonhome.cl`. |
| `cannon-sync.timer` | Temporizador `systemd` que programa la sincronización diaria automática. |
| `cloudflared-config.yml` | Configuración del túnel Cloudflare hacia `c.spirifly.app`. |
| `setup_servidor.py` | Script de apoyo para preparar el servidor. |

Comandos útiles en el servidor Ubuntu (vía SSH):

```bash
systemctl status cannon-web.service cannon-sync.timer
journalctl -u cannon-web.service -n 50 --no-pager
journalctl -u cannon-sync.service -n 50 --no-pager
```

---

## 3. Scripts operativos (`web/scripts/`)

| Script | Para qué sirve |
| :--- | :--- |
| `run_local.py` | Levanta el servidor local de desarrollo. |
| `sync_precios_web.py` | Ejecuta la sincronización de precios contra `cannonhome.cl`. |
| `importar_stock_tienda.py` | Importa el archivo CSV de stock referencial de sala hacia SQLite. |
| `export_snapshot_local.py` | Exporta un snapshot local del catálogo para alimentar la capa fallback en Cloudflare. |

---

## 4. Capa fallback en Cloudflare (`web/cloudflare-fallback/`)

En caso de caída del servidor local o corte de internet en casa/servidor, el Worker de respaldo en `web/cloudflare-fallback/` sirve un snapshot de consulta.

- Alimentado por `web/scripts/export_snapshot_local.py`.
- Incluye suite de pruebas propia con Vitest (`test/index.test.ts`).

---

## 5. Operación diaria desde el Panel Administrador

Disponible en la Web (`Admin`) y en la pestaña de administración de la App Android:

- **Subir nuevo catálogo (`.xlsx`):** reemplaza la base vigente dejando respaldo automático; también permite **descargar** el Excel actual.
- **Campaña promocional:** activar/desactivar campaña con nombre y fecha de término.
- **Productos manuales pendientes:** aprobar o descartar SKUs agregados manualmente desde tienda.
- **Sesiones activas:** inspeccionar dispositivos conectados y expulsar sesiones antiguas.
- **Clave de equipo:** consultar la clave vigente o rotarla cuando cambie el equipo.

---

## 6. Verificación y pruebas

### Backend Python (desde `web/`)

```powershell
pytest -v
```

Suites incluidas en `web/tests/`: `test_backend.py` y `test_tenant_desacople.py`.

### Worker fallback (desde `web/cloudflare-fallback/`)

```powershell
npm run typecheck
npm test
```
