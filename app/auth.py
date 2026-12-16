import time
from collections import defaultdict

import bcrypt
from fastapi import HTTPException, Request, status
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

from app import config
from app.db import get_config, set_config
from app.sesiones import obtener_sesion_activa

_intentos_fallidos = defaultdict(list)


def _serializer():
    return URLSafeTimedSerializer(config.SECRET_KEY, salt="cannon-session-v1")


def hash_clave(clave_plana):
    return bcrypt.hashpw(clave_plana.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verificar_hash(clave_plana, clave_hash):
    if not clave_plana or not clave_hash:
        return False
    try:
        return bcrypt.checkpw(clave_plana.encode("utf-8"), clave_hash.encode("utf-8"))
    except ValueError:
        return False


def obtener_ip_cliente(request):
    cf_ip = request.headers.get("CF-Connecting-IP")
    if cf_ip:
        return cf_ip.strip()
    forwarded = request.headers.get("X-Forwarded-For")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "desconocida"


def verificar_rate_limit(ip):
    ahora = time.monotonic()
    ventana = config.RATE_LIMIT_VENTANA_SEG
    recientes = [t for t in _intentos_fallidos[ip] if ahora - t < ventana]
    _intentos_fallidos[ip] = recientes
    if len(recientes) >= config.RATE_LIMIT_MAX_INTENTOS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Demasiados intentos fallidos. Intenta nuevamente en 15 minutos.",
        )


def registrar_intento_fallido(ip):
    _intentos_fallidos[ip].append(time.monotonic())


def limpiar_intentos_fallidos(ip):
    _intentos_fallidos.pop(ip, None)


def determinar_rol_por_clave(conn, clave_plana):
    """Compara la clave contra admin y usuario (prioriza BD si fue rotada, si no usa .env)."""
    hash_admin = get_config(conn, "clave_admin_hash") or config.CLAVE_ADMIN_HASH
    hash_usuario = get_config(conn, "clave_usuario_hash") or config.CLAVE_USUARIO_HASH

    if verificar_hash(clave_plana, hash_admin):
        return "admin"
    if verificar_hash(clave_plana, hash_usuario):
        return "usuario"
    return None


def rotar_clave_usuario(conn, nueva_clave_plana):
    nuevo_hash = hash_clave(nueva_clave_plana)
    set_config(conn, "clave_usuario_hash", nuevo_hash)
    set_config(conn, "clave_usuario_visible", nueva_clave_plana)
    conn.commit()


def obtener_clave_usuario_actual(conn):
    return get_config(conn, "clave_usuario_visible", "") or ""


def firmar_sesion(sesion_id):
    return _serializer().dumps({"sid": sesion_id})


def leer_cookie_sesion(token):
    try:
        data = _serializer().loads(token, max_age=config.SESION_MAX_AGE)
        return data.get("sid")
    except (BadSignature, SignatureExpired):
        return None


def extraer_token_sesion(request):
    token = request.cookies.get(config.COOKIE_NAME)
    if token:
        return token
    auth_header = request.headers.get("Authorization", "")
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip() or None
    return None


def obtener_usuario_actual(request, conn):
    token = extraer_token_sesion(request)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesión no iniciada.",
        )
    sesion_id = leer_cookie_sesion(token)
    if not sesion_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesión expirada o inválida.",
        )
    sesion = obtener_sesion_activa(conn, sesion_id)
    if not sesion:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesión cerrada o revocada.",
        )
    return sesion


def exigir_admin(sesion):
    if sesion.get("rol") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Se requiere acceso de administrador.",
        )
    return sesion
