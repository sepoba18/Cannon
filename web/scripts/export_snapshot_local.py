import argparse
import asyncio
import base64
import hashlib
import json
import os
import secrets
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

DEFAULT_EXCEL = Path(r"G:\Mi unidad\Antigravity_Docs\03_Cannon_App\Precios_Navidad_17.12.2026.xlsx")
DEFAULT_STOCK = Path(r"G:\Mi unidad\Antigravity_Docs\03_Cannon_App\stock_florida_center_2026-12-20.csv")
DEFAULT_SCRATCH = Path(
    r"C:\Users\seban\.gemini\antigravity\brain\2703a8e0-f574-473a-90b9-035f141bba31\scratch"
)
DEFAULT_OUT = DEFAULT_SCRATCH / "kv_seed"
DEFAULT_DB = DEFAULT_SCRATCH / "seed_cannon.db"


def hash_password_pbkdf2(clave_plana, iterations=100000):
    """Genera un verificador PBKDF2-SHA256 compatible con Web Crypto API."""
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", clave_plana.encode("utf-8"), salt, iterations)
    salt_b64 = base64.b64encode(salt).decode("ascii")
    dk_b64 = base64.b64encode(dk).decode("ascii")
    return f"pbkdf2_sha256${iterations}${salt_b64}${dk_b64}"


def exportar_snapshot(excel_path, stock_path, out_dir, temp_db_path, sync_web=False, fecha_stock="2026-12-20"):
    os.environ["DATA_DIR"] = str(temp_db_path.parent)
    from app import cannon_web, catalogo, db

    if temp_db_path.exists():
        # Usamos siempre una copia limpia para no arrastrar datos previos
        temp_db_path.unlink()

    db.init_db(db_path=temp_db_path)
    conn = db.get_connection(db_path=temp_db_path)
    try:
        res_excel = catalogo.importar_excel_a_sqlite(conn, excel_path=excel_path)
        print(
            f"[snapshot] Excel importado: {res_excel['total_skus']} SKUs "
            f"({res_excel['productos_unicos']} productos)"
        )

        if stock_path and stock_path.is_file():
            res_stock = catalogo.importar_stock_tienda_csv(
                conn,
                stock_path,
                fecha_reporte=fecha_stock,
                tienda="Mall Florida Center",
            )
            print(f"[snapshot] Stock importado: {json.dumps(res_stock, ensure_ascii=False)}")
        else:
            print(f"[snapshot] Aviso: no se encontró CSV de stock en {stock_path}")

        db.set_config(conn, "campana_activa", "true")
        db.set_config(conn, "campana_nombre", "Esta Navidad regala Cannon")
        db.set_config(conn, "campana_fin", "2027-01-05")
        conn.commit()

        if sync_web:
            try:
                res_sync = asyncio.run(cannon_web.sincronizar_catalogo_web_masivo(conn))
                print(
                    f"[snapshot] Sync web: ok={res_sync.get('ok')} "
                    f"actualizados={res_sync.get('skus_updated')}/{res_sync.get('skus_requested')} "
                    f"fotos={res_sync.get('photos_added')} error={res_sync.get('error')!r}"
                )
            except Exception as exc:
                print(f"[snapshot] Aviso: falló sync web ({exc}); se mantiene Excel + Stock.")

        catalog_v2 = catalogo.obtener_catalogo_v2(conn)
        catalog_v1 = catalogo.obtener_catalogo(conn)
        sync_status = {"ok": True, **cannon_web.obtener_estado_sync_web(conn)}
        sign_headers = {"headers": []}

        version = int(db.get_config(conn, "catalogo_version", "0") or 0)
        seq = int(db.get_config(conn, "catalogo_etag_seq", "0") or 0)
        skus_activos = conn.execute(
            "SELECT COUNT(*) AS c FROM productos WHERE estado = 'activo' AND revision_estado != 'rechazado'"
        ).fetchone()["c"]
        etag = f'"cannon-v{version}-s{seq}-n{skus_activos}"'
        updated_at = db.get_config(conn, "catalogo_actualizado_en", "") or db.ahora_iso()

        meta = {
            "updated_at": updated_at,
            "etag": etag,
            "skus_activos": skus_activos,
            "catalogo_version": version,
            "source": "seed-local-navidad-2026-12-17+stock-2026-12-20",
            "web_sync_at": sync_status.get("lastWebSyncAt", ""),
        }

        out_dir.mkdir(parents=True, exist_ok=True)
        archivos = {
            "catalog_v2.json": catalog_v2,
            "catalog_v1.json": catalog_v1,
            "sync_status.json": sync_status,
            "sign_headers.json": sign_headers,
            "meta.json": meta,
        }
        for nombre, data in archivos.items():
            ruta = out_dir / nombre
            raw = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
            ruta.write_text(raw, encoding="utf-8")
            print(f"[snapshot] Escrito {ruta.name}: {len(raw.encode('utf-8')):,} bytes")

        return meta
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser(description="Genera un snapshot JSON local para Cloudflare KV.")
    parser.add_argument("--excel", default=str(DEFAULT_EXCEL), help="Ruta al Excel oficial.")
    parser.add_argument("--stock", default=str(DEFAULT_STOCK), help="Ruta al CSV de stock.")
    parser.add_argument("--fecha-stock", default="2026-12-20", help="Fecha YYYY-MM-DD del reporte de stock.")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="Carpeta destino de los JSON.")
    parser.add_argument("--temp-db", default=str(DEFAULT_DB), help="Ruta de BD SQLite temporal.")
    parser.add_argument("--sync-web", action="store_true", help="Enriquecer precios/fotos desde cannonhome.cl.")
    parser.add_argument("--hash-password", default="", help="Genera verificador PBKDF2-SHA256 y termina.")
    args = parser.parse_args()

    if args.hash_password:
        print(hash_password_pbkdf2(args.hash_password))
        return 0

    meta = exportar_snapshot(
        excel_path=Path(args.excel),
        stock_path=Path(args.stock) if args.stock else None,
        out_dir=Path(args.out),
        temp_db_path=Path(args.temp_db),
        sync_web=args.sync_web,
        fecha_stock=args.fecha_stock,
    )
    print(f"[snapshot] Listo: {json.dumps(meta, ensure_ascii=False)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
