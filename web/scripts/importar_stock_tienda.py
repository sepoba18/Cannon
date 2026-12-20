import argparse
import json
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from app import catalogo, db  # noqa: E402


def main():
    parser = argparse.ArgumentParser(
        description="Importa un CSV de stock de tienda en SQLite sin modificar precios ni descuentos."
    )
    parser.add_argument("csv_path", help="Ruta al archivo CSV exportado desde ERP.")
    parser.add_argument(
        "--fecha",
        default="",
        help="Fecha del reporte de stock (ej. 2026-12-20). Por defecto usa la hora UTC actual.",
    )
    parser.add_argument(
        "--tienda",
        default="Mall Florida Center",
        help="Nombre visible de la tienda (por defecto: Mall Florida Center).",
    )
    args = parser.parse_args()

    ruta_csv = Path(args.csv_path)
    if not ruta_csv.is_file():
        print(f"[stock-import] Error: no existe el archivo {ruta_csv}", file=sys.stderr)
        return 1

    db.init_db()
    respaldo = db.respaldar_bd()
    if respaldo:
        print(f"[stock-import] Respaldo previo creado: {respaldo}")

    conn = db.get_connection()
    try:
        res = catalogo.importar_stock_tienda_csv(
            conn,
            ruta_csv,
            fecha_reporte=args.fecha or None,
            tienda=args.tienda or None,
        )
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0
    finally:
        conn.close()


if __name__ == "__main__":
    raise SystemExit(main())
