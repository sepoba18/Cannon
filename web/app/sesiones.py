import uuid
from datetime import datetime, timedelta, timezone

from app.db import ahora_iso


def crear_sesion(conn, alias, rol, dispositivo="", ip=""):
    sesion_id = uuid.uuid4().hex
    ts = ahora_iso()
    conn.execute(
        """
        INSERT INTO sesiones (id, alias, rol, dispositivo, ip, creado_en, ultimo_acceso, activa)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1)
        """,
        (sesion_id, alias.strip(), rol, dispositivo[:200], ip[:64], ts, ts),
    )
    conn.commit()
    return sesion_id


def obtener_sesion_activa(conn, sesion_id):
    row = conn.execute(
        "SELECT id, alias, rol, dispositivo, ip, creado_en, ultimo_acceso FROM sesiones WHERE id = ? AND activa = 1",
        (sesion_id,),
    ).fetchone()
    if not row:
        return None
    conn.execute(
        "UPDATE sesiones SET ultimo_acceso = ? WHERE id = ?",
        (ahora_iso(), sesion_id),
    )
    conn.commit()
    return dict(row)


def desactivar_sesion(conn, sesion_id):
    cur = conn.execute("UPDATE sesiones SET activa = 0 WHERE id = ?", (sesion_id,))
    conn.commit()
    return cur.rowcount > 0


def desactivar_sesiones_usuario(conn):
    """Cierra todas las sesiones con rol usuario (usado al rotar clave compartida)."""
    cur = conn.execute("UPDATE sesiones SET activa = 0 WHERE rol = 'usuario' AND activa = 1")
    conn.commit()
    return cur.rowcount


def listar_sesiones_activas(conn, minutos_online=5):
    filas = conn.execute(
        """
        SELECT id, alias, rol, dispositivo, ip, creado_en, ultimo_acceso
        FROM sesiones
        WHERE activa = 1
        ORDER BY ultimo_acceso DESC
        """
    ).fetchall()

    limite = datetime.now(timezone.utc) - timedelta(minutes=minutos_online)
    resultado = []
    for f in filas:
        item = dict(f)
        try:
            ultimo = datetime.fromisoformat(item["ultimo_acceso"])
            item["online"] = ultimo >= limite
        except ValueError:
            item["online"] = False
        resultado.append(item)
    return resultado
