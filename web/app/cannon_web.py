import asyncio
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import quote_plus

import httpx

from app.catalogo import normalizar_texto
from app.db import ahora_iso, get_config, set_config

GRAPHQL_ENDPOINT = "https://cannonhome.cl/graphql"
TIMEOUT_SEG = 8.0
PRODUCT_FIELDS = (
    "items { name sku url_key stock_status small_image { url } image { url } "
    "price_range { minimum_price { regular_price { value } final_price { value } discount { percent_off } } } }"
)

STOPWORDS_BUSQUEDA = {
    "plaza", "plazas", "king", "super", "unica",
    "del", "las", "los", "con", "para", "room",
}

TIPOS_PRODUCTO = [
    "funda plumon", "cubrecolchon", "room spray",
    "plumon", "sabana", "quilt", "cubrecama", "almohada",
    "topper", "toalla", "alfombra", "funda", "frazada", "cojin",
    "piecera", "difusor", "spray", "vela", "bata", "pantufla",
    "colchon", "cama", "respaldo", "velador", "manta", "cortina",
    "mantel", "protector",
]

# Caché breve en memoria (10 min) para consultas por nombre/SKU repetidas
_mem_cache = {}
MEM_CACHE_TTL_SEG = 600


def _escapar_graphql(texto):
    if not texto:
        return ""
    return (
        texto.replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("\r", "\\r")
        .replace("\n", "\\n")
        .replace("\t", "\\t")
    )


def normalizar_plaza_para_busqueda(plaza):
    if not plaza:
        return ""
    p = str(plaza).strip().lower()
    if not p or p in ("única", "unica"):
        return ""
    mapa = {
        "1.0": "1 plaza",
        "1": "1 plaza",
        "1.5": "1.5 plazas",
        "2.0": "2 plazas",
        "2": "2 plazas",
        "2.5": "king",
        "3.0": "super king",
        "3": "super king",
    }
    return mapa.get(p, str(plaza).strip())


def construir_termino_busqueda(nombre_producto, plaza=""):
    """Expande abreviaturas internas de Cannon para buscar en cannonhome.cl."""
    if not nombre_producto:
        return ""
    limpio = str(nombre_producto)
    limpio = re.sub(r"(?i)\b(\d{3,4})\s*H\b", r"\1 Hilos", limpio)
    limpio = re.sub(r"(?i)\b100%(?:\s*Alg\b)?", " ", limpio)
    limpio = re.sub(r"(?i)\b(CN|RS|AF|EC|BCF|WW|STWSH)\b", " ", limpio)
    limpio = re.sub(r"(?i)\b[AWSVOI]\d{2}\b", " ", limpio)
    limpio = re.sub(r"(?i)\bAlm\b\.?", "Almohada", limpio)
    limpio = re.sub(r"(?i)\bSab\b\.?", "Sabana", limpio)
    limpio = re.sub(r"(?i)\bFda\s*P\b\.?", "Funda Plumon", limpio)
    limpio = re.sub(r"(?i)\bQ\b\.?", "Quilt", limpio)
    limpio = re.sub(r"(?i)\b(ESTMP|ESTAMP)\b\.?", "Estampado", limpio)
    limpio = re.sub(r"(?i)\bPLUM\b\.?", "Pluma", limpio)
    limpio = re.sub(r"[^\w\s.]", " ", limpio)
    limpio = re.sub(r"(?<!\d)\.|\.(?!\d)", " ", limpio)
    limpio = re.sub(r"\s+", " ", limpio).strip()

    plaza_norm = normalizar_plaza_para_busqueda(plaza)
    if plaza_norm and plaza_norm.lower() not in limpio.lower():
        limpio = f"{limpio} {plaza_norm}".strip()
    return limpio


def _detectar_tipo_producto(loc_norm):
    if "cubre colchon" in loc_norm:
        return "cubrecolchon"
    for t in TIPOS_PRODUCTO:
        if t in loc_norm:
            return t
    return None


def _coincide_tipo_producto(tipo_detectado, web_norm):
    if tipo_detectado == "funda plumon":
        return "funda" in web_norm and "plumon" in web_norm
    if tipo_detectado == "cubrecolchon":
        return "cubrecolchon" in web_norm or "cubre colchon" in web_norm
    if tipo_detectado in ("quilt", "cubrecama"):
        return "quilt" in web_norm or "cubrecama" in web_norm
    if tipo_detectado == "room spray":
        return "spray" in web_norm
    return tipo_detectado in web_norm


def _es_token_de_tipo(tok, tipo_detectado, palabras_tipo):
    if tipo_detectado == "cubrecolchon" and tok in ("cubre", "colchon"):
        return True
    for t in palabras_tipo:
        if tok in (t, f"{t}s", f"{t}es"):
            return True
    return False


def _contar_coincidencias_tokens(loc_norm, web_norm, tipo_detectado):
    palabras_tipo = tipo_detectado.split() if tipo_detectado else []
    tokens = loc_norm.split()
    significativos = 0
    coincidencias = 0
    for tok in tokens:
        if len(tok) < 3 or tok in STOPWORDS_BUSQUEDA:
            continue
        if _es_token_de_tipo(tok, tipo_detectado, palabras_tipo):
            continue
        significativos += 1
        if tok in web_norm or (len(tok) >= 5 and tok.endswith("s") and tok[:-1] in web_norm):
            coincidencias += 1
    return significativos, coincidencias


def _coincide_plaza_en_nombre(nombre_web, plaza_preferida):
    if not nombre_web or not plaza_preferida:
        return False
    n = normalizar_texto(nombre_web)
    p = normalizar_texto(plaza_preferida)
    if p in n:
        return True
    if p in ("1.0", "1"):
        return "1 plaza" in n
    if p == "1.5":
        return "1.5" in n or "1,5" in n
    if p in ("2.0", "2"):
        return "2 plaza" in n
    if p in ("2.5", "king"):
        return "king" in n and "super king" not in n
    if p in ("3.0", "super king"):
        return "super king" in n
    return False


def parsear_respuesta_graphql(data_json, sku_esperado="", nombre_esperado="", plaza_preferida="", max_resultados=3):
    """Parsea y puntúa los resultados GraphQL de cannonhome.cl devolviendo hasta 3 coincidencias."""
    if not isinstance(data_json, dict):
        return []
    items = (((data_json.get("data") or {}).get("products") or {}).get("items")) or []
    if not items:
        return []

    sku_target = str(sku_esperado or "").strip().upper()
    validar_nombre = not sku_target and bool(str(nombre_esperado or "").strip())
    loc_norm = normalizar_texto(construir_termino_busqueda(nombre_esperado, "")) if validar_nombre else ""
    tipo_detectado = _detectar_tipo_producto(loc_norm) if validar_nombre else None

    candidatos = []
    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            continue
        item_sku = str(item.get("sku") or "").strip().upper()
        item_name = str(item.get("name") or "").strip()

        if sku_target and item_sku != sku_target:
            continue

        token_matches = 0
        if validar_nombre:
            web_norm = normalizar_texto(item_name)
            if not loc_norm or not web_norm:
                continue
            if tipo_detectado and not _coincide_tipo_producto(tipo_detectado, web_norm):
                continue
            signif, coinc = _contar_coincidencias_tokens(loc_norm, web_norm, tipo_detectado)
            if tipo_detectado is None and signif == 0:
                continue
            if coinc < min(2, signif):
                continue
            token_matches = coinc

        price_range = item.get("price_range") or {}
        min_price = price_range.get("minimum_price") or {}
        if not min_price:
            continue

        regular = float((min_price.get("regular_price") or {}).get("value") or 0)
        final = float((min_price.get("final_price") or {}).get("value") or 0)
        if regular <= 0 and final > 0:
            regular = final
        if final <= 0 and regular > 0:
            final = regular
        if regular <= 0 and final <= 0:
            continue

        dcto = float((min_price.get("discount") or {}).get("percent_off") or 0)
        if dcto <= 0 and regular > final:
            dcto = ((regular - final) / regular) * 100.0

        url_key = str(item.get("url_key") or "").strip()
        if url_key:
            url_prod = f"https://cannonhome.cl/{url_key}.html"
        else:
            q = item_sku or item_name
            url_prod = f"https://cannonhome.cl/catalogsearch/result/?q={quote_plus(q)}"

        stock_ok = str(item.get("stock_status") or "").upper() == "IN_STOCK"

        image_url = ""
        img_obj = item.get("image")
        if isinstance(img_obj, dict):
            image_url = str(img_obj.get("url") or "").strip()
        if not image_url:
            small_obj = item.get("small_image")
            if isinstance(small_obj, dict):
                image_url = str(small_obj.get("url") or "").strip()
        if "placeholder" in image_url:
            image_url = ""

        puntaje = 0
        if sku_target and item_sku == sku_target:
            puntaje += 1000
        if _coincide_plaza_en_nombre(item_name, plaza_preferida):
            puntaje += 50
        if validar_nombre:
            puntaje += 20 * token_matches
        if stock_ok:
            puntaje += 15
        puntaje += max(0, 15 - idx)

        candidatos.append((
            puntaje,
            {
                "sku": item_sku,
                "nombre": item_name,
                "url": url_prod,
                "image_url": image_url,
                "precio_normal": round(regular),
                "precio_oferta": round(final),
                "descuento": round(dcto, 1),
                "stock": stock_ok,
                "encontrado_por": "sku" if (sku_target and item_sku == sku_target) else "nombre",
            },
        ))

    candidatos.sort(key=lambda x: x[0], reverse=True)
    return [c[1] for c in candidatos[:max_resultados]]


async def _ejecutar_graphql(client, query, variables=None, timeout=TIMEOUT_SEG):
    payload = {"query": query}
    if variables is not None:
        payload["variables"] = variables
    resp = await client.post(
        GRAPHQL_ENDPOINT,
        json=payload,
        headers={
            "Content-Type": "application/json; charset=UTF-8",
            "Accept": "application/json",
            "User-Agent": "CannonWebProxy/1.0",
        },
        timeout=timeout,
    )
    resp.raise_for_status()
    return resp.json()


async def consultar_cannonhome_vivo(sku="", nombre="", plaza=""):
    """Ejecuta la búsqueda 1:1 en cannonhome.cl: SKU -> nombre+plaza -> nombre."""
    sku_limpio = str(sku or "").strip().upper()
    nombre_limpio = str(nombre or "").strip()
    plaza_limpia = str(plaza or "").strip()

    if not sku_limpio and not nombre_limpio:
        return []

    async with httpx.AsyncClient() as client:
        if sku_limpio:
            q_sku = f'{{ products(filter: {{ sku: {{ eq: "{_escapar_graphql(sku_limpio)}" }} }}) {{ {PRODUCT_FIELDS} }} }}'
            data_sku = await _ejecutar_graphql(client, q_sku)
            res = parsear_respuesta_graphql(data_sku, sku_esperado=sku_limpio, plaza_preferida=plaza_limpia, max_resultados=1)
            if res:
                return res

        termino_plaza = ""
        if nombre_limpio:
            termino_plaza = construir_termino_busqueda(nombre_limpio, plaza_limpia)
            if termino_plaza:
                q_nom = f'{{ products(search: "{_escapar_graphql(termino_plaza)}", sort: {{ relevance: DESC }}, pageSize: 15) {{ {PRODUCT_FIELDS} }} }}'
                data_nom = await _ejecutar_graphql(client, q_nom)
                res = parsear_respuesta_graphql(data_nom, nombre_esperado=nombre_limpio, plaza_preferida=plaza_limpia, max_resultados=3)
                if res:
                    return res

        if nombre_limpio:
            termino_sin = construir_termino_busqueda(nombre_limpio, "")
            if termino_sin and termino_sin.lower() != termino_plaza.lower():
                q_sin = f'{{ products(search: "{_escapar_graphql(termino_sin)}", sort: {{ relevance: DESC }}, pageSize: 15) {{ {PRODUCT_FIELDS} }} }}'
                data_sin = await _ejecutar_graphql(client, q_sin)
                res = parsear_respuesta_graphql(data_sin, nombre_esperado=nombre_limpio, plaza_preferida=plaza_limpia, max_resultados=3)
                if res:
                    return res

    return []


def _ttl_horas_efectivo(conn):
    campana_activa = get_config(conn, "campana_activa", "true") == "true"
    campana_fin = get_config(conn, "campana_fin", "")
    hoy = datetime.now().strftime("%Y-%m-%d")
    if campana_activa and campana_fin and hoy <= campana_fin:
        return 24
    try:
        return max(1, int(get_config(conn, "ttl_normal_horas", "12") or 12))
    except ValueError:
        return 12


def _esta_fresco(revisado_en_iso, ttl_horas, campana_fin="", campana_activa=True, ahora_ref=None):
    if not revisado_en_iso:
        return False
    try:
        revisado = datetime.fromisoformat(revisado_en_iso)
    except ValueError:
        return False

    ahora_local = ahora_ref or datetime.now()
    if revisado.tzinfo is not None:
        revisado_local = revisado.astimezone(ahora_local.tzinfo)
    else:
        revisado_local = revisado

    hoy_str = ahora_local.strftime("%Y-%m-%d")
    revisado_fecha_str = revisado_local.strftime("%Y-%m-%d")

    # 1. Si hay campaña con fecha de término configurada
    if campana_activa and campana_fin:
        if hoy_str <= campana_fin:
            # Mientras dure la campaña, el precio validado se mantiene vigente sin volver a consultar
            return True
        # Al pasar la fecha de término, todo lo revisado hasta esa fecha se marca vencido
        if revisado_fecha_str <= campana_fin:
            return False

    # 2. Sin fecha de término de promoción: los descuentos duran de lunes a jueves
    weekday = ahora_local.weekday()  # 0=Lunes .. 3=Jueves, 4=Viernes .. 6=Domingo
    if weekday <= 3:
        lunes_semana = (ahora_local - timedelta(days=weekday)).date()
        return revisado_local.date() >= lunes_semana

    # Viernes a Domingo: si venía de lunes-jueves (o antes del viernes), vence
    viernes_semana = (ahora_local - timedelta(days=weekday - 4)).date()
    if revisado_local.date() < viernes_semana:
        return False

    if ahora_ref is not None:
        ahora_cmp = ahora_ref if revisado.tzinfo is None else ahora_ref.astimezone(revisado.tzinfo)
        return (ahora_cmp - revisado) < timedelta(hours=ttl_horas)
    ahora_utc = datetime.now(timezone.utc)
    revisado_utc = revisado if revisado.tzinfo is not None else revisado.replace(tzinfo=timezone.utc)
    return (ahora_utc - revisado_utc) < timedelta(hours=ttl_horas)


def guardar_precio_web(conn, item, plaza=""):
    """Guarda o actualiza el precio web en SQLite y registra cambios en historial_precios."""
    ts = ahora_iso()
    sku = item["sku"]
    anterior = conn.execute(
        "SELECT precio_normal, precio_oferta FROM precios_web WHERE sku = ?",
        (sku,),
    ).fetchone()

    if anterior:
        if anterior["precio_normal"] != item["precio_normal"] or anterior["precio_oferta"] != item["precio_oferta"]:
            conn.execute(
                """
                INSERT INTO historial_precios (
                    sku, precio_normal_anterior, precio_normal_nuevo,
                    precio_oferta_anterior, precio_oferta_nuevo, detectado_en
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    sku,
                    anterior["precio_normal"],
                    item["precio_normal"],
                    anterior["precio_oferta"],
                    item["precio_oferta"],
                    ts,
                ),
            )

    conn.execute(
        """
        INSERT INTO precios_web (
            sku, nombre, plaza, precio_normal, precio_oferta,
            descuento, stock, url, encontrado_por, revisado_en
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(sku) DO UPDATE SET
            nombre = excluded.nombre,
            plaza = excluded.plaza,
            precio_normal = excluded.precio_normal,
            precio_oferta = excluded.precio_oferta,
            descuento = excluded.descuento,
            stock = excluded.stock,
            url = excluded.url,
            encontrado_por = excluded.encontrado_por,
            revisado_en = excluded.revisado_en
        """,
        (
            sku,
            item["nombre"],
            plaza,
            item["precio_normal"],
            item["precio_oferta"],
            item["descuento"],
            1 if item["stock"] else 0,
            item["url"],
            item["encontrado_por"],
            ts,
        ),
    )
    conn.commit()


# SKUs con precio especial fijo en tienda (no se sobrescriben con cannonhome.cl)
PRECIOS_ESPECIALES_TIENDA = {
    "ALCNBLA01A57Z": {
        "nombre": "Almohada Down Alternative 50x70",
        "precio_1": 19990,
        "precio_2": 25990,
        "etiqueta": "1× $19.990 · 2× $25.990",
    },
    "ALRSGDA01A57Z": {
        "nombre": "Almohada Royal Supreme 50x70",
        "precio_1": 25990,
        "precio_2": 30990,
        "etiqueta": "1× $25.990 · 2× $30.990",
    },
}


def sincronizar_precio_en_catalogo(conn, item, sku_consulta="", plaza=""):
    """Sincroniza el precio de cannonhome.cl en la tabla principal productos de SQLite."""
    sku_item = str(item.get("sku") or "").strip().upper()
    sku_obj = str(sku_consulta or sku_item).strip().upper()
    if not sku_obj:
        return False

    image_url = str(item.get("image_url") or "").strip()
    if image_url:
        conn.execute(
            "UPDATE productos SET image_url = ? WHERE UPPER(sku) = ? AND (image_url IS NULL OR image_url = '')",
            (image_url, sku_obj),
        )
        conn.commit()

    # Respetar precios especiales definidos para tienda
    if sku_obj in PRECIOS_ESPECIALES_TIENDA or sku_item in PRECIOS_ESPECIALES_TIENDA:
        return False

    precio_web = float(item.get("precio_normal") or 0)
    dcto_web = float(item.get("descuento") or 0)
    if precio_web <= 0:
        return False

    ts = ahora_iso()
    row = conn.execute(
        "SELECT sku, precio_normal, descuento FROM productos WHERE UPPER(sku) = ?",
        (sku_obj,),
    ).fetchone()

    if row:
        # Solo actualizar si el resultado corresponde al mismo SKU consultado
        if sku_consulta and sku_item and sku_item != sku_obj and item.get("encontrado_por") != "sku":
            return False
        if float(row["precio_normal"]) == precio_web and float(row["descuento"]) == dcto_web:
            return False
        conn.execute(
            """
            UPDATE productos
            SET precio_normal = ?, descuento = ?, actualizado_en = ?
            WHERE sku = ?
            """,
            (precio_web, dcto_web, ts, row["sku"]),
        )
        conn.commit()
        return True

    # Si no estaba en el catálogo Excel y fue encontrado por SKU exacto, guardarlo en SQLite
    if item.get("encontrado_por") == "sku" and sku_item:
        nombre = str(item.get("nombre") or sku_item).strip()
        plaza_cod = str(plaza or "Única").strip() or "Única"
        conn.execute(
            """
            INSERT INTO productos (
                sku, nombre, nombre_normalizado, categoria, plaza_codigo,
                precio_normal, descuento, origen, estado, revision_estado,
                autor, creado_en, actualizado_en
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'web', 'activo', 'aprobado', 'cannonhome.cl', ?, ?)
            ON CONFLICT(sku) DO UPDATE SET
                precio_normal = excluded.precio_normal,
                descuento = excluded.descuento,
                actualizado_en = excluded.actualizado_en
            """,
            (
                sku_item,
                nombre,
                normalizar_texto(nombre),
                "Web",
                plaza_cod,
                precio_web,
                dcto_web,
                ts,
                ts,
            ),
        )
        conn.commit()
        return True

    return False


async def consultar_con_cache(conn, sku="", nombre="", plaza="", forzar=False, actualizar_catalogo=True):
    """Flujo stale-while-revalidate: caché SQLite + memoria 10 min + consulta en vivo."""
    sku_limpio = str(sku or "").strip().upper()
    ttl_horas = _ttl_horas_efectivo(conn)
    campana_activa = get_config(conn, "campana_activa", "true") == "true"
    campana_fin = get_config(conn, "campana_fin", "")

    if sku_limpio and not forzar:
        row = conn.execute("SELECT * FROM precios_web WHERE sku = ?", (sku_limpio,)).fetchone()
        if row:
            dato = {
                "sku": row["sku"],
                "nombre": row["nombre"],
                "url": row["url"],
                "precio_normal": row["precio_normal"],
                "precio_oferta": row["precio_oferta"],
                "descuento": row["descuento"],
                "stock": bool(row["stock"]),
                "encontrado_por": row["encontrado_por"] or "sku",
                "revisado_en": row["revisado_en"],
            }
            actualizado = False
            if actualizar_catalogo:
                actualizado = sincronizar_precio_en_catalogo(conn, dato, sku_consulta=sku_limpio, plaza=plaza)
            if _esta_fresco(row["revisado_en"], ttl_horas, campana_fin=campana_fin, campana_activa=campana_activa):
                return {"resultados": [dato], "cache": "fresco", "revalidar": False, "catalogo_actualizado": actualizado}
            return {"resultados": [dato], "cache": "vencido", "revalidar": True, "catalogo_actualizado": actualizado}

    mem_key = f"{sku_limpio}|{normalizar_texto(nombre)}|{normalizar_texto(plaza)}"
    if not forzar and mem_key in _mem_cache:
        ts_mem, cached_res = _mem_cache[mem_key]
        if time.monotonic() - ts_mem < MEM_CACHE_TTL_SEG:
            return {"resultados": cached_res, "cache": "memoria", "revalidar": False, "catalogo_actualizado": False}

    resultados = await consultar_cannonhome_vivo(sku=sku_limpio, nombre=nombre, plaza=plaza)
    catalogo_actualizado = False
    if resultados:
        for r in resultados:
            guardar_precio_web(conn, r, plaza=plaza)
            if actualizar_catalogo:
                if sincronizar_precio_en_catalogo(conn, r, sku_consulta=sku_limpio, plaza=plaza):
                    catalogo_actualizado = True
            else:
                image_url = str(r.get("image_url") or "").strip()
                sku_obj = str(sku_limpio or r.get("sku") or "").strip().upper()
                if image_url and sku_obj and sku_obj not in PRECIOS_ESPECIALES_TIENDA:
                    conn.execute(
                        "UPDATE productos SET image_url = ? WHERE UPPER(sku) = ? AND (image_url IS NULL OR image_url = '')",
                        (image_url, sku_obj),
                    )
                    conn.commit()
        _mem_cache[mem_key] = (time.monotonic(), resultados)

    return {"resultados": resultados, "cache": "vivo", "revalidar": False, "catalogo_actualizado": catalogo_actualizado}


BATCH_SKU_QUERY = (
    "query($skus: [String!]) { "
    "products(filter: { sku: { in: $skus } }, pageSize: 50) { "
    f"{PRODUCT_FIELDS} "
    "} }"
)

_sync_lock = threading.Lock()
_sync_running = False


def _bump_catalogo_etag(conn):
    try:
        seq = int(get_config(conn, "catalogo_etag_seq", "0") or 0)
    except ValueError:
        seq = 0
    set_config(conn, "catalogo_etag_seq", str(seq + 1))


def obtener_estado_sync_web(conn):
    """Devuelve metadatos resumidos de la última sincronización real con cannonhome.cl."""
    last_at = get_config(conn, "web_sync_last_at", "") or ""
    if not last_at:
        row = conn.execute("SELECT MAX(revisado_en) AS last_sync FROM precios_web").fetchone()
        last_at = (row["last_sync"] if row and row["last_sync"] else "") or ""
    try:
        count = int(get_config(conn, "web_sync_last_count", "0") or 0)
    except ValueError:
        count = 0
    if count == 0:
        row_c = conn.execute("SELECT COUNT(*) AS n FROM precios_web").fetchone()
        count = int(row_c["n"] if row_c else 0)
    try:
        photos = int(get_config(conn, "web_sync_last_photos", "0") or 0)
    except ValueError:
        photos = 0
    try:
        changed = int(get_config(conn, "web_sync_last_changed", "0") or 0)
    except ValueError:
        changed = 0
    return {
        "lastWebSyncAt": last_at,
        "lastWebSyncCount": count,
        "lastWebSyncPhotos": photos,
        "lastWebSyncChanged": changed,
        "lastWebSyncStatus": get_config(conn, "web_sync_last_status", "idle") or "idle",
        "lastWebSyncError": get_config(conn, "web_sync_last_error", "") or "",
        "lastWebSyncAttemptAt": get_config(conn, "web_sync_last_attempt_at", "") or "",
        "syncRunning": _sync_running,
    }


def _guardar_lote_precios_web(conn, items, plaza_por_sku, ts):
    """Persiste un lote de resultados de cannonhome.cl sin sobrescribir descuentos del Excel."""
    if not items:
        return 0, 0, 0

    skus_lote = [it["sku"] for it in items if it.get("sku")]
    previos = {}
    if skus_lote:
        placeholders = ",".join("?" for _ in skus_lote)
        filas = conn.execute(
            f"SELECT sku, precio_normal, precio_oferta FROM precios_web WHERE sku IN ({placeholders})",
            skus_lote,
        ).fetchall()
        for f in filas:
            previos[str(f["sku"]).upper()] = (f["precio_normal"], f["precio_oferta"])

    actualizados = 0
    cambios_precio = 0
    fotos_nuevas = 0

    for item in items:
        sku = str(item.get("sku") or "").strip().upper()
        if not sku:
            continue
        prev = previos.get(sku)
        if prev is not None:
            if prev[0] != item["precio_normal"] or prev[1] != item["precio_oferta"]:
                cambios_precio += 1
                conn.execute(
                    """
                    INSERT INTO historial_precios (
                        sku, precio_normal_anterior, precio_normal_nuevo,
                        precio_oferta_anterior, precio_oferta_nuevo, detectado_en
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (sku, prev[0], item["precio_normal"], prev[1], item["precio_oferta"], ts),
                )
        else:
            cambios_precio += 1

        conn.execute(
            """
            INSERT INTO precios_web (
                sku, nombre, plaza, precio_normal, precio_oferta,
                descuento, stock, url, encontrado_por, revisado_en
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(sku) DO UPDATE SET
                nombre = excluded.nombre,
                plaza = excluded.plaza,
                precio_normal = excluded.precio_normal,
                precio_oferta = excluded.precio_oferta,
                descuento = excluded.descuento,
                stock = excluded.stock,
                url = excluded.url,
                encontrado_por = excluded.encontrado_por,
                revisado_en = excluded.revisado_en
            """,
            (
                sku,
                item["nombre"],
                plaza_por_sku.get(sku, ""),
                item["precio_normal"],
                item["precio_oferta"],
                item["descuento"],
                1 if item["stock"] else 0,
                item["url"],
                "sku",
                ts,
            ),
        )
        actualizados += 1

        image_url = str(item.get("image_url") or "").strip()
        if image_url and sku not in PRECIOS_ESPECIALES_TIENDA:
            cur = conn.execute(
                "UPDATE productos SET image_url = ? WHERE UPPER(sku) = ? AND (image_url IS NULL OR image_url = '')",
                (image_url, sku),
            )
            if cur.rowcount and cur.rowcount > 0:
                fotos_nuevas += cur.rowcount

    conn.commit()
    return actualizados, cambios_precio, fotos_nuevas


async def sincronizar_catalogo_web_masivo(conn, chunk_size=40, concurrency=3, max_skus=None, client=None):
    """Consulta precios y fotos faltantes en cannonhome.cl por lotes sin pisar descuentos del Excel."""
    global _sync_running
    with _sync_lock:
        if _sync_running:
            estado = obtener_estado_sync_web(conn)
            return {
                "ok": True,
                "already_running": True,
                "status": "running",
                "source": "cannonhome.cl",
                "updated_at": estado["lastWebSyncAt"],
                "skus_updated": estado["lastWebSyncCount"],
                "skus_requested": 0,
                "photos_added": 0,
                "prices_changed": 0,
                "error": "",
            }
        _sync_running = True

    intento_ts = ahora_iso()
    try:
        filas = conn.execute(
            """
            SELECT sku, plaza_codigo, COALESCE(image_url, '') AS image_url
            FROM productos
            WHERE estado = 'activo' AND revision_estado != 'rechazado'
            ORDER BY CASE WHEN COALESCE(image_url, '') = '' THEN 0 ELSE 1 END, sku ASC
            """
        ).fetchall()

        vistos = set()
        skus_ordenados = []
        plaza_por_sku = {}
        for f in filas:
            sku = str(f["sku"] or "").strip().upper()
            if not sku or sku in vistos:
                continue
            vistos.add(sku)
            skus_ordenados.append(sku)
            plaza_por_sku[sku] = str(f["plaza_codigo"] or "").strip()

        if max_skus and max_skus > 0:
            skus_ordenados = skus_ordenados[: int(max_skus)]

        set_config(conn, "web_sync_last_attempt_at", intento_ts)
        conn.commit()

        if not skus_ordenados:
            set_config(conn, "web_sync_last_status", "ok")
            set_config(conn, "web_sync_last_error", "")
            conn.commit()
            return {
                "ok": True,
                "already_running": False,
                "status": "ok",
                "source": "cannonhome.cl",
                "updated_at": intento_ts,
                "skus_updated": 0,
                "skus_requested": 0,
                "photos_added": 0,
                "prices_changed": 0,
                "error": "",
            }

        step = max(1, min(50, int(chunk_size or 40)))
        chunks = [skus_ordenados[i : i + step] for i in range(0, len(skus_ordenados), step)]
        sem = asyncio.Semaphore(max(1, min(6, int(concurrency or 3))))

        async def _fetch_chunk(http_client, chunk):
            async with sem:
                ultimo_err = None
                for intento in range(2):
                    try:
                        data = await _ejecutar_graphql(
                            http_client,
                            BATCH_SKU_QUERY,
                            variables={"skus": chunk},
                            timeout=15.0,
                        )
                        raw_items = (((data.get("data") or {}).get("products") or {}).get("items")) or []
                        parsed_items = []
                        chunk_set = set(chunk)
                        for raw_item in raw_items:
                            if not isinstance(raw_item, dict):
                                continue
                            raw_sku = str(raw_item.get("sku") or "").strip().upper()
                            if not raw_sku or raw_sku not in chunk_set:
                                continue
                            res = parsear_respuesta_graphql(
                                {"data": {"products": {"items": [raw_item]}}},
                                sku_esperado=raw_sku,
                                plaza_preferida=plaza_por_sku.get(raw_sku, ""),
                                max_resultados=1,
                            )
                            if res:
                                parsed_items.append(res[0])
                        return parsed_items, None
                    except Exception as exc:
                        ultimo_err = str(exc)
                        if intento == 0:
                            await asyncio.sleep(0.4)
                return [], ultimo_err

        owns_client = client is None
        http_client = client or httpx.AsyncClient()
        try:
            resultados_lotes = await asyncio.gather(*[_fetch_chunk(http_client, ch) for ch in chunks])
        finally:
            if owns_client:
                await http_client.aclose()

        total_actualizados = 0
        total_cambios = 0
        total_fotos = 0
        lotes_fallidos = 0
        ultimo_error = ""

        for parsed_items, err in resultados_lotes:
            if err:
                lotes_fallidos += 1
                ultimo_error = err
            if parsed_items:
                act, chg, ph = _guardar_lote_precios_web(conn, parsed_items, plaza_por_sku, intento_ts)
                total_actualizados += act
                total_cambios += chg
                total_fotos += ph

        if total_actualizados == 0 and lotes_fallidos > 0:
            estado_final = "error"
            msg_error = (ultimo_error or "No se pudo conectar con cannonhome.cl")[:240]
            set_config(conn, "web_sync_last_status", estado_final)
            set_config(conn, "web_sync_last_error", msg_error)
            conn.commit()
            prev_at = get_config(conn, "web_sync_last_at", "") or ""
            return {
                "ok": False,
                "already_running": False,
                "status": estado_final,
                "source": "cannonhome.cl",
                "updated_at": prev_at,
                "skus_updated": 0,
                "skus_requested": len(skus_ordenados),
                "photos_added": 0,
                "prices_changed": 0,
                "failed_batches": lotes_fallidos,
                "total_batches": len(chunks),
                "error": msg_error,
            }

        estado_final = "partial" if lotes_fallidos > 0 else "ok"
        msg_error = (f"{lotes_fallidos} de {len(chunks)} lotes fallaron" if lotes_fallidos > 0 else "")
        set_config(conn, "web_sync_last_at", intento_ts)
        set_config(conn, "web_sync_last_count", str(total_actualizados))
        set_config(conn, "web_sync_last_photos", str(total_fotos))
        set_config(conn, "web_sync_last_changed", str(total_cambios))
        set_config(conn, "web_sync_last_status", estado_final)
        set_config(conn, "web_sync_last_error", msg_error)
        if total_cambios > 0 or total_fotos > 0:
            _bump_catalogo_etag(conn)
        conn.commit()

        return {
            "ok": True,
            "already_running": False,
            "status": estado_final,
            "source": "cannonhome.cl",
            "updated_at": intento_ts,
            "skus_updated": total_actualizados,
            "skus_requested": len(skus_ordenados),
            "photos_added": total_fotos,
            "prices_changed": total_cambios,
            "failed_batches": lotes_fallidos,
            "total_batches": len(chunks),
            "error": msg_error,
        }
    finally:
        with _sync_lock:
            _sync_running = False
