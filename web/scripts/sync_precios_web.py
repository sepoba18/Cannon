import asyncio
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from app import cannon_web, db  # noqa: E402


async def ejecutar():
    db.init_db()
    conn = db.get_connection()
    try:
        res = await cannon_web.sincronizar_catalogo_web_masivo(conn)
        print(
            f"[cannon-sync] status={res.get('status')} "
            f"actualizados={res.get('skus_updated')}/{res.get('skus_requested')} "
            f"cambios={res.get('prices_changed')} fotos_nuevas={res.get('photos_added')} "
            f"lotes_fallidos={res.get('failed_batches', 0)} error={res.get('error')!r}"
        )
        return 0 if res.get("ok") else 1
    finally:
        conn.close()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(ejecutar()))
