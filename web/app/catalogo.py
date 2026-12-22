import csv
import io
import re
import unicodedata
import uuid
from pathlib import Path

import openpyxl

from app import config, tenant
from app.db import ahora_iso, get_config, set_config

PLAZAS_ETIQUETAS = {
    "1.0": "1.0",
    "1": "1.0",
    "1 plaza": "1.0",
    "1.0 plaza": "1.0",
    "1.0 plazas": "1.0",
    "1.5": "1.5",
    "1,5": "1.5",
    "1½": "1.5",
    "1½ plaza": "1.5",
    "1½ plazas": "1.5",
    "1.5 plaza": "1.5",
    "1.5 plazas": "1.5",
    "2.0": "2.0",
    "2": "2.0",
    "2 plaza": "2.0",
    "2 plazas": "2.0",
    "2.0 plaza": "2.0",
    "2.0 plazas": "2.0",
    "2.5": "2.5",
    "2,5": "2.5",
    "2.5 plaza": "2.5",
    "2.5 plazas": "2.5",
    "king": "2.5",
    "3.0": "3.0",
    "3": "3.0",
    "3 plaza": "3.0",
    "3 plazas": "3.0",
    "3.0 plaza": "3.0",
    "3.0 plazas": "3.0",
    "super king": "3.0",
    "superking": "3.0",
    "súper king": "3.0",
    "unica": "Única",
    "única": "Única",
}


def normalizar_texto(texto):
    if not texto:
        return ""
    limpio = unicodedata.normalize("NFD", str(texto).strip().lower())
    sin_acentos = "".join(c for c in limpio if unicodedata.category(c) != "Mn")
    return " ".join(sin_acentos.split())


def _slugify(texto):
    limpio = normalizar_texto(texto)
    slug = re.sub(r"[^a-z0-9]+", "-", limpio).strip("-")
    return slug or "item"


def _calcular_oferta_cannon(precio_normal, descuento):
    return tenant.calcular_precio_oferta(precio_normal, descuento)


def _bump_etag_seq(conn):
    seq = int(get_config(conn, "catalogo_etag_seq", "0") or 0) + 1
    set_config(conn, "catalogo_etag_seq", str(seq))
    return seq


def formatear_plaza(plaza_codigo):
    return tenant.formatear_variante(plaza_codigo)


def _parsear_numero(valor, permitir_miles_punto=True):
    if valor is None:
        return None
    if isinstance(valor, (int, float)):
        return float(valor)
    texto = str(valor).replace("$", "").replace("%", "").replace(" ", "").strip()
    if not texto:
        return None
    if "." in texto and "," in texto:
        if texto.find(".") < texto.find(","):
            texto = texto.replace(".", "").replace(",", ".")
        else:
            texto = texto.replace(",", "")
    elif "," in texto:
        idx = texto.find(",")
        if len(texto) - idx == 4 and "," not in texto[idx + 1:]:
            texto = texto.replace(",", "")
        else:
            texto = texto.replace(",", ".")
    elif "." in texto:
        if texto.count(".") > 1:
            texto = texto.replace(".", "")
        elif permitir_miles_punto and (len(texto) - texto.find(".")) == 4:
            texto = texto.replace(".", "")
    try:
        return float(texto)
    except ValueError:
        return None


def _detectar_columnas(header_cells):
    mapa = {}
    for idx, val in enumerate(header_cells):
        titulo = str(val or "").strip().upper()
        if "SKU" in titulo or "CODIGO" in titulo or "CÓDIGO" in titulo:
            mapa["sku"] = idx
        elif any(k in titulo for k in ("PRODUCTO", "ARTICULO", "ARTÍCULO", "NOMBRE")):
            mapa["producto"] = idx
        elif "CATEGOR" in titulo:
            mapa["categoria"] = idx
        elif any(k in titulo for k in ("PLAZA", "MEDIDA", "TALLA", "VARIANTE", "TAMAÑO", "TAMANO")):
            mapa["plaza"] = idx
        elif any(k in titulo for k in ("PRECIO", "NORMAL")):
            mapa["precio"] = idx
        elif any(k in titulo for k in ("DESCUENTO", "DCTO", "%")):
            mapa["descuento"] = idx
    return mapa


def importar_excel_a_sqlite(conn, excel_path=None):
    """Importa el catálogo Excel a SQLite sin sobrescribir productos manuales."""
    ruta = Path(excel_path) if excel_path else config.EXCEL_PATH
    if not ruta.exists():
        raise FileNotFoundError(f"No se encontró el archivo Excel en {ruta}")

    wb = openpyxl.load_workbook(str(ruta), read_only=True, data_only=True)
    try:
        tcfg = tenant.load_tenant_config()
        hojas_preferidas = tcfg.get("catalog", {}).get("preferredSheetNames") or []
        ws = None
        for hoja in hojas_preferidas:
            if hoja in wb.sheetnames:
                ws = wb[hoja]
                break
        if ws is None:
            ws = wb.active

        filas_iter = ws.iter_rows(values_only=True)
        try:
            encabezado = next(filas_iter)
        except StopIteration:
            raise ValueError("La planilla Excel está vacía")

        cols = _detectar_columnas(encabezado)
        idx_sku = cols.get("sku", 0)
        idx_prod = cols.get("producto", 1)
        idx_cat = cols.get("categoria", 2)
        idx_plaza = cols.get("plaza", 3)
        idx_precio = cols.get("precio", 4)
        idx_dcto = cols.get("descuento", 5)

        ts = ahora_iso()
        skus_vistos = set()
        registros = []

        for row in filas_iter:
            max_idx = max(idx_sku, idx_prod, idx_precio)
            if len(row) <= max_idx or row[idx_prod] is None:
                continue

            nombre = str(row[idx_prod]).strip()
            if not nombre or nombre.lower() == "producto":
                continue

            raw_sku = row[idx_sku] if len(row) > idx_sku else None
            sku = str(raw_sku).strip() if raw_sku is not None else ""
            if not sku:
                continue

            cat_val = row[idx_cat] if len(row) > idx_cat else None
            categoria = str(cat_val).strip() if cat_val else "Otros"

            plaza_val = row[idx_plaza] if len(row) > idx_plaza else None
            plaza_codigo = str(plaza_val).strip() if plaza_val is not None and str(plaza_val).strip() else "Única"

            precio = _parsear_numero(row[idx_precio], permitir_miles_punto=isinstance(row[idx_precio], str))
            if precio is None or precio <= 0:
                continue

            dcto = 0.0
            if len(row) > idx_dcto and row[idx_dcto] is not None:
                raw_dcto = row[idx_dcto]
                es_texto_pct = isinstance(raw_dcto, str) and "%" in raw_dcto
                dcto_val = _parsear_numero(raw_dcto, permitir_miles_punto=False)
                if dcto_val is not None:
                    if 0.0 < dcto_val < 1.0 and not es_texto_pct:
                        dcto = dcto_val * 100.0
                    else:
                        dcto = dcto_val
                    dcto = round(max(0.0, min(100.0, dcto)), 1)

            skus_vistos.add(sku)
            registros.append((
                sku,
                nombre,
                normalizar_texto(nombre),
                categoria,
                plaza_codigo,
                round(precio, 2),
                dcto,
                "excel",
                "activo",
                "aprobado",
                None,
                ts,
                ts,
            ))
    finally:
        wb.close()

    if not registros:
        raise ValueError("No se encontraron filas válidas en el Excel")

    # Upsert preservando productos manuales si hubiera colisión improbable de SKU
    conn.executemany(
        """
        INSERT INTO productos (
            sku, nombre, nombre_normalizado, categoria, plaza_codigo,
            precio_normal, descuento, origen, estado, revision_estado,
            autor, creado_en, actualizado_en
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(sku) DO UPDATE SET
            nombre = excluded.nombre,
            nombre_normalizado = excluded.nombre_normalizado,
            categoria = excluded.categoria,
            plaza_codigo = excluded.plaza_codigo,
            precio_normal = excluded.precio_normal,
            descuento = excluded.descuento,
            estado = 'activo',
            actualizado_en = excluded.actualizado_en
        WHERE productos.origen = 'excel'
        """,
        registros,
    )

    # Marcar como descontinuados los SKU de origen excel que ya no vienen
    skus_existentes = {
        r["sku"]
        for r in conn.execute("SELECT sku FROM productos WHERE origen = 'excel' AND estado = 'activo'")
    }
    descontinuados = skus_existentes - skus_vistos
    if descontinuados:
        conn.executemany(
            "UPDATE productos SET estado = 'descontinuado', actualizado_en = ? WHERE sku = ?",
            [(ts, s) for s in descontinuados],
        )

    version_actual = int(get_config(conn, "catalogo_version", "0") or 0) + 1
    set_config(conn, "catalogo_version", str(version_actual))
    set_config(conn, "catalogo_actualizado_en", ts)
    conn.commit()

    productos_unicos = conn.execute(
        "SELECT COUNT(DISTINCT nombre) AS total FROM productos WHERE estado = 'activo'"
    ).fetchone()["total"]

    return {
        "total_skus": len(registros),
        "descontinuados": len(descontinuados),
        "productos_unicos": productos_unicos,
        "version": version_actual,
        "actualizado_en": ts,
    }


def _resolver_url_publica(url):
    s = str(url or "").strip()
    if not s:
        return ""
    if s.startswith("/uploads/"):
        return f"{config.PUBLIC_BASE_URL}{s}"
    return s


def guardar_imagen_producto(conn, sku, image_url):
    """Guarda o actualiza la URL de imagen de un producto por SKU en SQLite."""
    sku_clean = str(sku or "").strip().upper()
    url_clean = str(image_url or "").strip()
    if not sku_clean or not url_clean:
        return False
    cur = conn.execute(
        "UPDATE productos SET image_url = ?, actualizado_en = ? WHERE UPPER(sku) = ?",
        (url_clean, ahora_iso(), sku_clean),
    )
    _bump_etag_seq(conn)
    conn.commit()
    return cur.rowcount > 0


def obtener_catalogo(conn):
    """Construye el catálogo agrupado por producto para la API pública de usuarios."""
    filas = conn.execute(
        """
        SELECT sku, nombre, nombre_normalizado, categoria, plaza_codigo, precio_normal, descuento, image_url
        FROM productos
        WHERE estado = 'activo' AND revision_estado != 'rechazado'
        ORDER BY nombre ASC, plaza_codigo ASC
        """
    ).fetchall()

    fotos_rows = conn.execute("SELECT producto_id, photo_url FROM fotos_producto").fetchall()
    custom_photos = {r["producto_id"]: r["photo_url"] for r in fotos_rows if r["photo_url"]}

    productos_map = {}
    categorias_set = set()

    for f in filas:
        clave = f"{f['nombre']}||{f['categoria']}"
        categorias_set.add(f["categoria"])
        prod_id = _construir_producto_id(f["categoria"], f["nombre"])
        foto_final = custom_photos.get(prod_id) or (f["image_url"] or "")
        if clave not in productos_map:
            productos_map[clave] = {
                "nombre": f["nombre"],
                "nombre_normalizado": f["nombre_normalizado"],
                "categoria": f["categoria"],
                "plazas": [],
            }
        productos_map[clave]["plazas"].append({
            "sku": f["sku"],
            "plaza_codigo": f["plaza_codigo"],
            "plaza": formatear_plaza(f["plaza_codigo"]),
            "precio_normal": f["precio_normal"],
            "descuento": f["descuento"],
            "image_url": _resolver_url_publica(foto_final),
        })

    return {
        "version": int(get_config(conn, "catalogo_version", "0") or 0),
        "actualizado_en": get_config(conn, "catalogo_actualizado_en", ""),
        "campana": {
            "activa": get_config(conn, "campana_activa", "true") == "true",
            "nombre": get_config(conn, "campana_nombre", config.CAMPANA_NOMBRE_DEFAULT),
            "fin": get_config(conn, "campana_fin", config.CAMPANA_FIN_DEFAULT),
        },
        "categorias": sorted(categorias_set),
        "total_productos": len(productos_map),
        "total_skus": len(filas),
        "productos": list(productos_map.values()),
    }


def agregar_producto_manual(conn, nombre, categoria, plaza_codigo, precio_normal, descuento, autor):
    """Agrega un producto manual visible al instante y en cola de revisión silenciosa."""
    ts = ahora_iso()
    sku = f"MAN-{uuid.uuid4().hex[:8].upper()}"
    conn.execute(
        """
        INSERT INTO productos (
            sku, nombre, nombre_normalizado, categoria, plaza_codigo,
            precio_normal, descuento, origen, estado, revision_estado,
            autor, creado_en, actualizado_en
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', 'activo', 'pendiente', ?, ?, ?)
        """,
        (
            sku,
            nombre.strip(),
            normalizar_texto(nombre),
            categoria.strip() or "Otros",
            plaza_codigo.strip() or "Única",
            round(float(precio_normal), 2),
            round(max(0.0, min(100.0, float(descuento))), 1),
            autor,
            ts,
            ts,
        ),
    )
    version_actual = int(get_config(conn, "catalogo_version", "0") or 0) + 1
    set_config(conn, "catalogo_version", str(version_actual))
    conn.commit()
    return sku


def listar_pendientes_revision(conn):
    filas = conn.execute(
        """
        SELECT sku, nombre, categoria, plaza_codigo, precio_normal, descuento, autor, creado_en
        FROM productos
        WHERE origen = 'manual' AND estado = 'activo' AND revision_estado = 'pendiente'
        ORDER BY creado_en DESC
        """
    ).fetchall()
    return [
        {**dict(f), "plaza": formatear_plaza(f["plaza_codigo"])}
        for f in filas
    ]


def resolver_revision_manual(conn, sku, accion, datos=None):
    """Aprueba, edita o rechaza un producto manual desde el panel admin."""
    row = conn.execute(
        "SELECT sku FROM productos WHERE sku = ? AND origen = 'manual'",
        (sku,),
    ).fetchone()
    if not row:
        return False

    ts = ahora_iso()
    if accion == "aprobar":
        conn.execute(
            "UPDATE productos SET revision_estado = 'aprobado', actualizado_en = ? WHERE sku = ?",
            (ts, sku),
        )
    elif accion == "rechazar":
        conn.execute(
            "UPDATE productos SET estado = 'rechazado', revision_estado = 'rechazado', actualizado_en = ? WHERE sku = ?",
            (ts, sku),
        )
    elif accion == "editar" and datos:
        nombre = str(datos.get("nombre") or "").strip()
        categoria = str(datos.get("categoria") or "Otros").strip()
        plaza_codigo = str(datos.get("plaza_codigo") or "Única").strip()
        precio = float(datos.get("precio_normal"))
        dcto = round(max(0.0, min(100.0, float(datos.get("descuento") or 0))), 1)
        conn.execute(
            """
            UPDATE productos
            SET nombre = ?, nombre_normalizado = ?, categoria = ?, plaza_codigo = ?,
                precio_normal = ?, descuento = ?, revision_estado = 'aprobado', actualizado_en = ?
            WHERE sku = ?
            """,
            (nombre, normalizar_texto(nombre), categoria, plaza_codigo, round(precio, 2), dcto, ts, sku),
        )
    else:
        return False

    version_actual = int(get_config(conn, "catalogo_version", "0") or 0) + 1
    set_config(conn, "catalogo_version", str(version_actual))
    conn.commit()
    return True


def exportar_catalogo_excel_bytes(conn):
    """Genera un archivo .xlsx en memoria con todos los SKUs activos."""
    from io import BytesIO

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Catálogo Cannon"
    ws.append(["SKU", "Producto", "Categoría", "Plaza", "Precio Normal", "Descuento (%)", "Origen"])

    filas = conn.execute(
        """
        SELECT sku, nombre, categoria, plaza_codigo, precio_normal, descuento, origen
        FROM productos
        WHERE estado = 'activo' AND revision_estado != 'rechazado'
        ORDER BY categoria ASC, nombre ASC, plaza_codigo ASC
        """
    ).fetchall()

    for f in filas:
        ws.append([
            f["sku"],
            f["nombre"],
            f["categoria"],
            f["plaza_codigo"],
            f["precio_normal"],
            f["descuento"],
            f["origen"],
        ])

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()


def _construir_producto_id(categoria, nombre):
    return f"{_slugify(categoria)}-{_slugify(nombre)}"


def _es_articulo_ignorado_stock(sku, descripcion, precio):
    sku_up = str(sku or "").strip().upper()
    desc_norm = normalizar_texto(descripcion)
    if precio is None or precio <= 0:
        return True
    if sku_up.endswith("EXB") or " exb " in f" {desc_norm} ":
        return True
    if sku_up.startswith(("PVSMZZ", "PRECPB")) or sku_up == "PVCNZZ016A60A":
        return True
    if desc_norm.startswith(("bolsa kraft", "bolsa papel", "bolsa showroom", "paper bag")):
        return True
    return False


def importar_stock_tienda_csv(conn, csv_source, fecha_reporte=None, tienda=None):
    """Actualiza stock referencial y agotados en tienda sin modificar precios ni descuentos."""
    if isinstance(csv_source, Path) or (
        isinstance(csv_source, str) and "\n" not in csv_source and Path(csv_source).is_file()
    ):
        raw_text = Path(csv_source).read_text(encoding="utf-8-sig")
    else:
        raw_text = str(csv_source or "").lstrip("\ufeff")

    lineas = raw_text.splitlines()
    idx_header = None
    for i, linea in enumerate(lineas):
        limpia = linea.strip().strip('"').strip()
        if not limpia:
            continue
        cols_low = [c.strip().lower() for c in limpia.split(",")]
        if "sku" in cols_low and "stock" in cols_low:
            idx_header = i
            break
    if idx_header is None:
        raise ValueError("No se encontró el encabezado con columnas 'sku' y 'stock'.")

    csv_limpio = "\n".join(lineas[idx_header:])
    reader = csv.DictReader(io.StringIO(csv_limpio))

    filas_csv = 0
    ignorados_filtro = 0
    stock_por_sku = {}
    desc_por_sku = {}
    tienda_detectada = str(tienda or "").strip()

    for raw_row in reader:
        row = {str(k or "").strip().lower(): (v or "").strip() for k, v in raw_row.items() if k is not None}
        tienda_val = row.get("tienda", "")
        tienda_low = tienda_val.lower()
        if tienda_low.startswith("total") or tienda_low.startswith("grand total"):
            continue
        sku_up = row.get("sku", "").upper()
        if not sku_up:
            continue
        activo_val = row.get("activo", "")
        if activo_val and activo_val.upper() == "NO":
            continue

        filas_csv += 1
        descripcion = row.get("descripcion", "")
        stock_num = _parsear_numero(row.get("stock"), permitir_miles_punto=False)
        stock_val = max(0, int(round(stock_num))) if stock_num is not None else 0
        precio_num = _parsear_numero(row.get("precio"), permitir_miles_punto=True)
        precio_val = float(precio_num) if precio_num is not None else 0.0

        if _es_articulo_ignorado_stock(sku_up, descripcion, precio_val):
            ignorados_filtro += 1
            continue

        if not tienda_detectada and tienda_val:
            tienda_detectada = tienda_val.title()

        # En el ERP un SKU puede repetirse por múltiples transfer_out: NO sumar stock.
        if sku_up in stock_por_sku:
            if stock_val > stock_por_sku[sku_up]:
                stock_por_sku[sku_up] = stock_val
        else:
            stock_por_sku[sku_up] = stock_val
            desc_por_sku[sku_up] = descripcion

    ts = ahora_iso()
    fecha_final = str(fecha_reporte or "").strip() or ts
    tienda_final = tienda_detectada or "Mall Florida Center"

    skus_bd = [
        r["sku"]
        for r in conn.execute(
            """
            SELECT sku FROM productos
            WHERE estado = 'activo' AND revision_estado != 'rechazado' AND origen != 'manual'
            """
        ).fetchall()
    ]
    skus_bd_upper = {s.upper() for s in skus_bd}

    disponibles = []
    agotados = []
    unidades_totales_bd = 0
    for sku in skus_bd:
        qty = stock_por_sku.get(sku.upper(), 0)
        if qty > 0:
            disponibles.append((qty, ts, sku))
            unidades_totales_bd += qty
        else:
            agotados.append((0, ts, sku))

    no_en_bd_con_stock = sorted(
        [
            {"sku": sku_up, "stock": qty, "descripcion": desc_por_sku.get(sku_up, "")}
            for sku_up, qty in stock_por_sku.items()
            if qty > 0 and sku_up not in skus_bd_upper
        ],
        key=lambda x: (-x["stock"], x["sku"]),
    )

    if disponibles:
        conn.executemany(
            "UPDATE productos SET stock_tienda = ?, agotado = 0, actualizado_en = ? WHERE sku = ?",
            disponibles,
        )
    if agotados:
        conn.executemany(
            "UPDATE productos SET stock_tienda = ?, agotado = 1, actualizado_en = ? WHERE sku = ?",
            agotados,
        )

    set_config(conn, "stock_tienda_actualizado_en", fecha_final)
    set_config(conn, "stock_tienda_fuente", tienda_final)
    version_actual = int(get_config(conn, "catalogo_version", "0") or 0) + 1
    set_config(conn, "catalogo_version", str(version_actual))
    _bump_etag_seq(conn)
    conn.commit()

    return {
        "tienda": tienda_final,
        "actualizado_en": fecha_final,
        "filas_csv": filas_csv,
        "skus_unicos_csv": len(stock_por_sku),
        "ignorados_filtro": ignorados_filtro,
        "skus_con_stock_csv": sum(1 for q in stock_por_sku.values() if q > 0),
        "disponibles_en_bd": len(disponibles),
        "agotados_en_bd": len(agotados),
        "unidades_totales_bd": unidades_totales_bd,
        "no_en_bd_con_stock": no_en_bd_con_stock,
        "version": version_actual,
    }


def obtener_catalogo_v2(conn):
    """Construye el catálogo enriquecido para la nueva interfaz web."""
    filas = conn.execute(
        """
        SELECT p.sku, p.nombre, p.nombre_normalizado, p.categoria, p.plaza_codigo,
               p.precio_normal, p.descuento, p.image_url, p.agotado, p.stock_tienda,
               pw.precio_oferta AS web_price, pw.stock AS web_stock
        FROM productos p
        LEFT JOIN (
            SELECT UPPER(sku) AS sku_upper, MAX(precio_oferta) AS precio_oferta, MAX(stock) AS stock
            FROM precios_web
            GROUP BY UPPER(sku)
        ) pw ON UPPER(p.sku) = pw.sku_upper
        WHERE p.estado = 'activo' AND p.revision_estado != 'rechazado'
        ORDER BY p.categoria ASC, p.nombre ASC, p.precio_normal ASC, p.plaza_codigo ASC
        """
    ).fetchall()

    ofertas_rows = conn.execute(
        "SELECT producto_id, precio_oferta, nota FROM ofertas_tienda"
    ).fetchall()
    store_offers = {
        r["producto_id"]: {
            "price": int(round(float(r["precio_oferta"]))),
            "note": r["nota"] or "",
        }
        for r in ofertas_rows
    }

    fotos_rows = conn.execute(
        "SELECT producto_id, photo_url FROM fotos_producto"
    ).fetchall()
    custom_photos = {r["producto_id"]: r["photo_url"] for r in fotos_rows if r["photo_url"]}

    tcfg = tenant.load_tenant_config()
    branding = tcfg.get("branding", {})
    brand_name = branding.get("brandName") or "Cannon"
    store_name = branding.get("name") or "Cannon Home"
    tenant_slug = branding.get("slug") or "cannon"
    rounding_rule = tcfg.get("pricing", {}).get("roundingRule") or "standard"

    categorias_map = {}
    productos_map = {}
    out_of_stock = {}

    for f in filas:
        cat_label = str(f["categoria"] or "Otros").strip() or "Otros"
        cat_id = _slugify(cat_label)
        if cat_id not in categorias_map:
            categorias_map[cat_id] = cat_label

        prod_id = _construir_producto_id(cat_label, f["nombre"])
        if prod_id not in productos_map:
            productos_map[prod_id] = {
                "id": prod_id,
                "name": f["nombre"],
                "category": cat_id,
                "brand": brand_name,
                "image": custom_photos.get(prod_id, ""),
                "hasPacks": False,
                "defaultStoreOffer": store_offers.get(prod_id),
                "description": {"summary": "", "highlights": [], "specs": []},
                "variants": [],
            }

        sku_upper = str(f["sku"] or "").strip().upper()
        agotado = bool(f["agotado"])
        if agotado and sku_upper:
            out_of_stock[sku_upper] = True

        raw_store_stock = f["stock_tienda"]
        store_stock = int(raw_store_stock) if raw_store_stock is not None else None

        img_url = str(f["image_url"] or "").strip()
        if img_url and not productos_map[prod_id]["image"]:
            productos_map[prod_id]["image"] = img_url

        pvp = int(round(float(f["precio_normal"] or 0)))
        dcto = float(f["descuento"] or 0)
        promo_price = _calcular_oferta_cannon(pvp, dcto)
        web_price_raw = f["web_price"]
        web_price = int(round(float(web_price_raw))) if web_price_raw and float(web_price_raw) > 0 else promo_price

        productos_map[prod_id]["variants"].append({
            "sku": f["sku"],
            "color": "Único",
            "hex": "#D8CFC4",
            "size": formatear_plaza(f["plaza_codigo"]),
            "stock": 0 if agotado else (store_stock if store_stock and store_stock > 0 else 1),
            "storeStock": store_stock,
            "outOfStock": agotado,
            "isOutOfStock": agotado,
            "pvp": pvp,
            "promoPrice": promo_price,
            "webPrice": web_price,
            "image": img_url,
            "gallery": [img_url] if img_url else [],
        })

    version = int(get_config(conn, "catalogo_version", "0") or 0)
    actualizado_en = get_config(conn, "catalogo_actualizado_en", "") or ahora_iso()
    campana_activa = get_config(conn, "campana_activa", "true") == "true"
    campana_nombre = get_config(conn, "campana_nombre", config.CAMPANA_NOMBRE_DEFAULT)
    stock_tienda_actualizado_en = get_config(conn, "stock_tienda_actualizado_en", "") or ""
    stock_tienda_fuente = get_config(conn, "stock_tienda_fuente", "") or ""

    max_web_row = conn.execute("SELECT MAX(revisado_en) AS last_sync FROM precios_web").fetchone()
    web_sync_last_at = get_config(conn, "web_sync_last_at", "") or (
        max_web_row["last_sync"] if max_web_row and max_web_row["last_sync"] else ""
    )
    last_sync_at = web_sync_last_at or actualizado_en
    try:
        web_sync_count = int(get_config(conn, "web_sync_last_count", "0") or 0)
    except ValueError:
        web_sync_count = 0
    if web_sync_count == 0:
        row_wc = conn.execute("SELECT COUNT(*) AS n FROM precios_web").fetchone()
        web_sync_count = int(row_wc["n"] if row_wc else 0)
    web_sync_status = get_config(conn, "web_sync_last_status", "idle") or "idle"
    web_sync_error = get_config(conn, "web_sync_last_error", "") or ""

    categories = [
        {"id": cid, "label": label}
        for cid, label in sorted(categorias_map.items(), key=lambda x: x[1])
    ]
    products = list(productos_map.values())

    return {
        "meta": {
            "catalogBuildId": f"sqlite-v{version}",
            "store": store_name,
            "tenantSlug": tenant_slug,
            "roundingRule": rounding_rule,
            "promoCampaign": campana_nombre if campana_activa else "",
            "updatedAt": actualizado_en,
            "sourceSummary": f"{len(products)} productos · {len(filas)} códigos",
            "totalFamilies": len(products),
            "totalSkus": len(filas),
            "version": version,
            "storeStockUpdatedAt": stock_tienda_actualizado_en,
            "storeStockSource": stock_tienda_fuente,
        },
        "categories": categories,
        "products": products,
        "storeOffers": store_offers,
        "customPhotos": custom_photos,
        "outOfStock": out_of_stock,
        "storeStockUpdatedAt": stock_tienda_actualizado_en,
        "storeStockSource": stock_tienda_fuente,
        "lastSyncAt": last_sync_at,
        "lastWebSyncAt": web_sync_last_at,
        "lastWebSyncCount": web_sync_count,
        "lastWebSyncStatus": web_sync_status,
        "lastWebSyncError": web_sync_error,
        "lastCatalogUpdatedAt": actualizado_en,
    }


def guardar_oferta_tienda(conn, producto_id, precio_oferta, nota="", autor=None):
    ts = ahora_iso()
    conn.execute(
        """
        INSERT INTO ofertas_tienda (producto_id, precio_oferta, nota, autor, actualizado_en)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(producto_id) DO UPDATE SET
            precio_oferta = excluded.precio_oferta,
            nota = excluded.nota,
            autor = excluded.autor,
            actualizado_en = excluded.actualizado_en
        """,
        (str(producto_id).strip(), round(float(precio_oferta)), str(nota or "").strip(), autor, ts),
    )
    _bump_etag_seq(conn)
    conn.commit()
    return True


def eliminar_oferta_tienda(conn, producto_id):
    cur = conn.execute("DELETE FROM ofertas_tienda WHERE producto_id = ?", (str(producto_id).strip(),))
    _bump_etag_seq(conn)
    conn.commit()
    return cur.rowcount > 0


def actualizar_disponibilidad_sku(conn, sku, agotado):
    sku_clean = str(sku or "").strip().upper()
    if not sku_clean:
        return False
    cur = conn.execute(
        "UPDATE productos SET agotado = ?, actualizado_en = ? WHERE UPPER(sku) = ?",
        (1 if agotado else 0, ahora_iso(), sku_clean),
    )
    _bump_etag_seq(conn)
    conn.commit()
    return cur.rowcount > 0


def actualizar_disponibilidad_talla(conn, producto_id, size_label, agotado):
    pid_target = str(producto_id or "").strip()
    size_target = str(size_label or "").strip().lower()
    if not pid_target or not size_target:
        return 0
    filas = conn.execute(
        "SELECT sku, nombre, categoria, plaza_codigo FROM productos WHERE estado = 'activo' AND revision_estado != 'rechazado'"
    ).fetchall()
    skus_objetivo = [
        f["sku"]
        for f in filas
        if _construir_producto_id(f["categoria"], f["nombre"]) == pid_target
        and formatear_plaza(f["plaza_codigo"]).strip().lower() == size_target
    ]
    if not skus_objetivo:
        return 0
    ts = ahora_iso()
    flag = 1 if agotado else 0
    conn.executemany(
        "UPDATE productos SET agotado = ?, actualizado_en = ? WHERE sku = ?",
        [(flag, ts, s) for s in skus_objetivo],
    )
    _bump_etag_seq(conn)
    conn.commit()
    return len(skus_objetivo)


def guardar_foto_producto(conn, producto_id, photo_url, autor=None):
    ts = ahora_iso()
    conn.execute(
        """
        INSERT INTO fotos_producto (producto_id, photo_url, autor, actualizado_en)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(producto_id) DO UPDATE SET
            photo_url = excluded.photo_url,
            autor = excluded.autor,
            actualizado_en = excluded.actualizado_en
        """,
        (str(producto_id).strip(), str(photo_url).strip(), autor, ts),
    )
    version_actual = int(get_config(conn, "catalogo_version", "0") or 0) + 1
    set_config(conn, "catalogo_version", str(version_actual))
    _bump_etag_seq(conn)
    conn.commit()
    return True


def eliminar_foto_producto(conn, producto_id):
    cur = conn.execute("DELETE FROM fotos_producto WHERE producto_id = ?", (str(producto_id).strip(),))
    version_actual = int(get_config(conn, "catalogo_version", "0") or 0) + 1
    set_config(conn, "catalogo_version", str(version_actual))
    _bump_etag_seq(conn)
    conn.commit()
    return cur.rowcount > 0
