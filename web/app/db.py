import shutil
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from app import config


def ahora_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def get_connection(db_path=None):
    ruta = Path(db_path) if db_path else config.DB_PATH
    ruta.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(ruta), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db(db_path=None):
    """Inicializa el esquema SQLite y valores de configuración por defecto."""
    conn = get_connection(db_path)
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS productos (
                sku TEXT PRIMARY KEY,
                nombre TEXT NOT NULL,
                nombre_normalizado TEXT NOT NULL,
                categoria TEXT NOT NULL,
                plaza_codigo TEXT NOT NULL,
                precio_normal REAL NOT NULL,
                descuento REAL NOT NULL DEFAULT 0,
                origen TEXT NOT NULL DEFAULT 'excel',
                estado TEXT NOT NULL DEFAULT 'activo',
                revision_estado TEXT NOT NULL DEFAULT 'aprobado',
                autor TEXT,
                image_url TEXT NOT NULL DEFAULT '',
                agotado INTEGER NOT NULL DEFAULT 0,
                stock_tienda INTEGER,
                creado_en TEXT NOT NULL,
                actualizado_en TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_productos_nombre_norm
                ON productos(nombre_normalizado);
            CREATE INDEX IF NOT EXISTS idx_productos_categoria
                ON productos(categoria);
            CREATE INDEX IF NOT EXISTS idx_productos_estado
                ON productos(estado);

            CREATE TABLE IF NOT EXISTS sesiones (
                id TEXT PRIMARY KEY,
                alias TEXT NOT NULL,
                rol TEXT NOT NULL,
                dispositivo TEXT,
                ip TEXT,
                creado_en TEXT NOT NULL,
                ultimo_acceso TEXT NOT NULL,
                activa INTEGER NOT NULL DEFAULT 1
            );

            CREATE INDEX IF NOT EXISTS idx_sesiones_activa
                ON sesiones(activa, ultimo_acceso);

            CREATE TABLE IF NOT EXISTS configuracion (
                clave TEXT PRIMARY KEY,
                valor TEXT NOT NULL,
                actualizado_en TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS precios_web (
                sku TEXT PRIMARY KEY,
                nombre TEXT,
                plaza TEXT,
                precio_normal REAL,
                precio_oferta REAL,
                descuento REAL,
                stock INTEGER,
                url TEXT,
                encontrado_por TEXT,
                revisado_en TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS historial_precios (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sku TEXT NOT NULL,
                precio_normal_anterior REAL,
                precio_normal_nuevo REAL,
                precio_oferta_anterior REAL,
                precio_oferta_nuevo REAL,
                detectado_en TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ofertas_tienda (
                producto_id TEXT PRIMARY KEY,
                precio_oferta REAL NOT NULL,
                nota TEXT NOT NULL DEFAULT '',
                autor TEXT,
                actualizado_en TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS fotos_producto (
                producto_id TEXT PRIMARY KEY,
                photo_url TEXT NOT NULL,
                autor TEXT,
                actualizado_en TEXT NOT NULL
            );
            """
        )

        cols = {row["name"] for row in conn.execute("PRAGMA table_info(productos)").fetchall()}
        if "image_url" not in cols:
            conn.execute("ALTER TABLE productos ADD COLUMN image_url TEXT NOT NULL DEFAULT ''")
        if "agotado" not in cols:
            conn.execute("ALTER TABLE productos ADD COLUMN agotado INTEGER NOT NULL DEFAULT 0")
        if "stock_tienda" not in cols:
            conn.execute("ALTER TABLE productos ADD COLUMN stock_tienda INTEGER")

        defaults = {
            "campana_activa": "true" if config.CAMPANA_ACTIVA_DEFAULT else "false",
            "campana_nombre": config.CAMPANA_NOMBRE_DEFAULT,
            "campana_fin": config.CAMPANA_FIN_DEFAULT,
            "ttl_normal_horas": "12",
            "catalogo_version": "0",
            "catalogo_actualizado_en": "",
            "catalogo_etag_seq": "0",
            "stock_tienda_actualizado_en": "",
            "stock_tienda_fuente": "",
        }
        ts = ahora_iso()
        for k, v in defaults.items():
            conn.execute(
                "INSERT OR IGNORE INTO configuracion (clave, valor, actualizado_en) VALUES (?, ?, ?)",
                (k, v, ts),
            )
        conn.commit()
    finally:
        conn.close()


def get_config(conn, clave, default=None):
    row = conn.execute("SELECT valor FROM configuracion WHERE clave = ?", (clave,)).fetchone()
    return row["valor"] if row else default


def set_config(conn, clave, valor):
    conn.execute(
        """
        INSERT INTO configuracion (clave, valor, actualizado_en)
        VALUES (?, ?, ?)
        ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en
        """,
        (clave, str(valor), ahora_iso()),
    )


def respaldar_bd(db_path=None, respaldos_dir=None, max_respaldos=14):
    """Crea una copia de seguridad de la base SQLite y conserva los últimos N respaldos."""
    ruta_bd = Path(db_path) if db_path else config.DB_PATH
    if not ruta_bd.exists():
        return None
    carpeta = Path(respaldos_dir) if respaldos_dir else config.RESPALDOS_DIR
    carpeta.mkdir(parents=True, exist_ok=True)
    fecha = datetime.now().strftime("%Y%m%d_%H%M%S")
    destino = carpeta / f"cannon_{fecha}.db"

    origen_conn = sqlite3.connect(str(ruta_bd))
    dest_conn = sqlite3.connect(str(destino))
    try:
        origen_conn.backup(dest_conn)
    finally:
        dest_conn.close()
        origen_conn.close()

    archivos = sorted(carpeta.glob("cannon_*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
    for viejo in archivos[max_respaldos:]:
        viejo.unlink(missing_ok=True)
    return destino


def respaldar_excel(excel_path=None, respaldos_dir=None, max_respaldos=14):
    """Guarda una copia fechada del Excel antes de reemplazarlo."""
    ruta_excel = Path(excel_path) if excel_path else config.EXCEL_PATH
    if not ruta_excel.exists():
        return None
    carpeta = Path(respaldos_dir) if respaldos_dir else config.RESPALDOS_DIR
    carpeta.mkdir(parents=True, exist_ok=True)
    fecha = datetime.now().strftime("%Y%m%d_%H%M%S")
    destino = carpeta / f"precios_{fecha}.xlsx"
    shutil.copy2(ruta_excel, destino)

    archivos = sorted(carpeta.glob("precios_*.xlsx"), key=lambda p: p.stat().st_mtime, reverse=True)
    for viejo in archivos[max_respaldos:]:
        viejo.unlink(missing_ok=True)
    return destino
