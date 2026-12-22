import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

DATA_DIR = Path(os.getenv("DATA_DIR", str(BASE_DIR / "data")))
RESPALDOS_DIR = DATA_DIR / "respaldos"
UPLOADS_DIR = DATA_DIR / "uploads"
DB_PATH = DATA_DIR / "cannon.db"
EXCEL_PATH = Path(os.getenv("EXCEL_PATH", str(DATA_DIR / "precios.xlsx")))
STATIC_DIR = BASE_DIR / "static"
TENANTS_DIR = BASE_DIR / "tenants"
TENANT_CONFIG_PATH = Path(os.getenv("TENANT_CONFIG_PATH", str(TENANTS_DIR / "cannon.json")))
PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL", "https://c.spirifly.app").rstrip("/")

SECRET_KEY = os.getenv("SECRET_KEY", "dev-secret-cambiar-en-produccion")
CLAVE_USUARIO_HASH = os.getenv("CLAVE_USUARIO_HASH", "")
CLAVE_ADMIN_HASH = os.getenv("CLAVE_ADMIN_HASH", "")

COOKIE_NAME = "cannon_session"
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"
SESION_DURACION_DIAS = 30
SESION_MAX_AGE = SESION_DURACION_DIAS * 24 * 60 * 60

RATE_LIMIT_MAX_INTENTOS = 5
RATE_LIMIT_VENTANA_SEG = 15 * 60

CAMPANA_ACTIVA_DEFAULT = os.getenv("CAMPANA_ACTIVA", "true").lower() == "true"
CAMPANA_NOMBRE_DEFAULT = os.getenv("CAMPANA_NOMBRE", "Esta Navidad regala Cannon")
CAMPANA_FIN_DEFAULT = os.getenv("CAMPANA_FIN", "2026-12-31")
