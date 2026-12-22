from contextlib import asynccontextmanager
import html
import io
import json
import mimetypes
import re
import uuid

from fastapi import BackgroundTasks, FastAPI, File, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
import segno

from app import auth, cannon_web, catalogo, config, db, sesiones, tenant


@asynccontextmanager
async def lifespan(app_instance):
    db.init_db()
    conn = db.get_connection()
    try:
        total = conn.execute("SELECT COUNT(*) AS c FROM productos").fetchone()["c"]
        if total == 0 and config.EXCEL_PATH.exists():
            res = catalogo.importar_excel_a_sqlite(conn, config.EXCEL_PATH)
            print(f"[Cannon Web] Catálogo inicial importado: {res['total_skus']} SKUs ({res['productos_unicos']} productos)")
    finally:
        conn.close()
    yield


app = FastAPI(
    title="Cannon Web",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan,
)


@app.middleware("http")
async def agregar_headers_privacidad(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Robots-Tag"] = "noindex, nofollow, noarchive"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


mimetypes.add_type("application/wasm", ".wasm")

if config.STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(config.STATIC_DIR)), name="static")


@app.get("/robots.txt", response_class=PlainTextResponse)
def robots_txt():
    return "User-agent: *\nDisallow: /\n"


@app.get("/api/tenant-config")
def get_tenant_config():
    return JSONResponse(
        content=tenant.get_public_tenant_config(),
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/manifest.webmanifest")
def manifest_webmanifest():
    tcfg = tenant.load_tenant_config()
    pwa = tcfg.get("pwa", {})
    manifest = {
        "name": pwa.get("name") or "Cotizador Web",
        "short_name": pwa.get("shortName") or "Cotizador",
        "description": pwa.get("description") or "Cotizador y catálogo comercial",
        "start_url": "/",
        "scope": "/",
        "display": "standalone",
        "orientation": "portrait",
        "background_color": pwa.get("backgroundColor") or "#f6f8fc",
        "theme_color": pwa.get("manifestThemeColor") or pwa.get("themeColor") or "#1b4d89",
        "lang": "es-CL",
        "icons": [
            {"src": "/static/icon.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any"},
            {"src": "/static/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any maskable"},
            {"src": "/static/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"},
        ],
    }
    return JSONResponse(
        content=manifest,
        media_type="application/manifest+json",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/sw.js")
def service_worker():
    return FileResponse(
        str(config.STATIC_DIR / "sw.js"),
        media_type="application/javascript",
        headers={
            "Cache-Control": "no-cache",
            "Service-Worker-Allowed": "/",
        },
    )


@app.get("/apple-touch-icon.png")
def apple_touch_icon():
    return FileResponse(str(config.STATIC_DIR / "apple-touch-icon.png"), media_type="image/png")


@app.get("/")
def raiz():
    index_file = config.STATIC_DIR / "index.html"
    if index_file.exists():
        return FileResponse(str(index_file), headers={"Cache-Control": "no-cache"})
    return JSONResponse({"ok": True, "servicio": "Cannon Web"})


@app.get("/carteles")
def pagina_carteles(request: Request):
    conn = db.get_connection()
    try:
        try:
            auth.obtener_usuario_actual(request, conn)
        except HTTPException:
            return RedirectResponse(url="/", status_code=status.HTTP_302_FOUND)
    finally:
        conn.close()
    archivo = config.STATIC_DIR / "carteles.html"
    if not archivo.exists():
        raise HTTPException(status_code=404, detail="Generador de carteles no disponible.")
    return FileResponse(str(archivo))


@app.get("/api/qr.svg")
def generar_qr_svg(request: Request, data=""):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
    finally:
        conn.close()
    texto = str(data or "").strip()
    if not texto or len(texto) > 300:
        raise HTTPException(status_code=400, detail="Texto QR inválido.")
    qr = segno.make(texto, error="m")
    buf = io.BytesIO()
    qr.save(buf, kind="svg", xmldecl=False, border=1, scale=4, dark="#111111", light="#ffffff")
    return Response(
        content=buf.getvalue(),
        media_type="image/svg+xml",
        headers={"Cache-Control": "public, max-age=86400"},
    )


def _calcular_oferta_cannon(precio_normal, descuento):
    return tenant.calcular_precio_oferta(precio_normal, descuento)


def _formato_clp(valor):
    return tenant.formatear_moneda(valor)


@app.get("/p/{sku}", response_class=HTMLResponse)
def ficha_publica_producto(sku):
    tcfg = tenant.load_tenant_config()
    branding = tcfg.get("branding", {})
    tema = tcfg.get("theme", {})
    brand_title = html.escape(branding.get("name") or "Tienda")
    ficha_footer = html.escape(branding.get("fichaFooter") or "Confirmar precios en caja")
    color_primary = html.escape(tema.get("fichaPrimary") or "#0f2d52")
    color_title = html.escape(tema.get("fichaTitle") or "#0c2340")
    color_accent = html.escape(tema.get("fichaAccent") or "#1f4e79")
    color_badge = html.escape(tema.get("fichaBadge") or "#c00000")

    sku_limpio = str(sku or "").strip()
    if not sku_limpio or len(sku_limpio) > 40:
        return HTMLResponse("<h1>Producto no encontrado</h1>", status_code=404)

    conn = db.get_connection()
    try:
        prod = conn.execute(
            """
            SELECT sku, nombre, categoria, plaza_codigo, precio_normal, descuento
            FROM productos
            WHERE UPPER(sku) = UPPER(?) AND estado = 'activo' AND revision_estado != 'rechazado'
            LIMIT 1
            """,
            (sku_limpio,),
        ).fetchone()
        if not prod:
            return HTMLResponse(
                f"""<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
                <meta name="viewport" content="width=device-width,initial-scale=1">
                <meta name="robots" content="noindex,nofollow">
                <title>Producto no encontrado — {brand_title}</title>
                <style>body{{font-family:system-ui,sans-serif;background:#f4f6f9;color:#111;display:grid;place-items:center;min-height:100vh;margin:0;padding:20px;text-align:center}}.box{{background:#fff;padding:28px 22px;border-radius:16px;max-width:380px;box-shadow:0 6px 24px rgba(0,0,0,.08)}}</style>
                </head><body><div class="box"><h1 style="font-size:1.25rem;margin:0 0 8px;color:{color_primary}">Producto no disponible</h1><p style="margin:0;color:#555;font-size:.95rem">Consulta con un vendedor en tienda.</p></div></body></html>""",
                status_code=404,
            )

        plazas = conn.execute(
            """
            SELECT sku, plaza_codigo, precio_normal, descuento
            FROM productos
            WHERE nombre = ? AND categoria = ? AND estado = 'activo' AND revision_estado != 'rechazado'
            ORDER BY plaza_codigo ASC
            """,
            (prod["nombre"], prod["categoria"]),
        ).fetchall()
    finally:
        conn.close()

    plazas_ord = sorted(
        plazas,
        key=lambda r: (
            float(r["precio_normal"] or 0),
            tenant.ordenar_variante_peso(r["plaza_codigo"], tcfg),
            r["plaza_codigo"],
        ),
    )

    nombre_esc = html.escape(prod["nombre"])
    cat_esc = html.escape(prod["categoria"])
    sku_esc = html.escape(prod["sku"])

    filas_html = []
    for p in plazas_ord:
        plaza_txt = html.escape(catalogo.formatear_plaza(p["plaza_codigo"]))
        p_sku = html.escape(p["sku"])
        normal = float(p["precio_normal"])
        dcto = float(p["descuento"] or 0)
        oferta = tenant.calcular_precio_oferta(normal, dcto, tcfg)
        es_actual = p["sku"].upper() == prod["sku"].upper()
        row_cls = "row active" if es_actual else "row"
        badge_dcto = f'<span class="badge">-{int(round(dcto))}%</span>' if dcto > 0 else ""
        antes_html = f'<span class="antes">{tenant.formatear_moneda(normal, tcfg)}</span>' if dcto > 0 else ""
        filas_html.append(
            f'<div class="{row_cls}">'
            f'<div class="plaza-col"><strong>{plaza_txt}</strong><small>{p_sku}</small></div>'
            f'<div class="price-col">{badge_dcto}{antes_html}<span class="ahora">{tenant.formatear_moneda(oferta, tcfg)}</span></div>'
            f"</div>"
        )

    documento = f"""<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <title>{nombre_esc} — {brand_title}</title>
  <style>
    *{{box-sizing:border-box}}
    body{{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#eef2f6;color:#141a22;padding:16px}}
    .wrap{{max-width:480px;margin:0 auto}}
    .card{{background:#fff;border-radius:18px;padding:20px;box-shadow:0 8px 28px rgba(15,45,82,.1);border:1px solid #dbe3ec}}
    .brand{{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}}
    .cat{{background:#e8f0f8;color:{color_primary};font-size:.75rem;font-weight:700;padding:4px 10px;border-radius:999px;text-transform:uppercase}}
    .sku-tag{{font-family:ui-monospace,Consolas,monospace;font-size:.78rem;color:#52606d}}
    h1{{font-size:1.3rem;line-height:1.25;margin:0 0 16px;color:{color_title}}}
    .list{{display:flex;flex-direction:column;gap:10px}}
    .row{{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 14px;border-radius:12px;border:1px solid #e2e8f0;background:#fafbfd}}
    .row.active{{border-color:{color_accent};background:#f0f7ff}}
    .plaza-col{{display:flex;flex-direction:column;gap:2px}}
    .plaza-col strong{{font-size:.98rem;color:{color_primary}}}
    .plaza-col small{{font-family:ui-monospace,Consolas,monospace;font-size:.72rem;color:#64748b}}
    .price-col{{display:flex;flex-direction:column;align-items:flex-end;gap:2px}}
    .badge{{background:{color_badge};color:#fff;font-size:.72rem;font-weight:800;padding:2px 7px;border-radius:999px}}
    .antes{{font-size:.82rem;color:#64748b;text-decoration:line-through}}
    .ahora{{font-size:1.25rem;font-weight:900;color:{color_title}}}
    .foot{{margin-top:16px;text-align:center;font-size:.78rem;font-weight:700;letter-spacing:.08em;color:#475569;text-transform:uppercase}}
  </style>
</head>
<body>
  <main class="wrap">
    <section class="card">
      <div class="brand">
        <span class="cat">{cat_esc}</span>
        <span class="sku-tag">SKU {sku_esc}</span>
      </div>
      <h1>{nombre_esc}</h1>
      <div class="list">{''.join(filas_html)}</div>
      <p class="foot">{ficha_footer}</p>
    </section>
  </main>
</body>
</html>"""
    return HTMLResponse(content=documento)


@app.get("/api/health")
def health():
    conn = db.get_connection()
    try:
        total_skus = conn.execute(
            "SELECT COUNT(*) AS c FROM productos WHERE estado = 'activo'"
        ).fetchone()["c"]
        version = db.get_config(conn, "catalogo_version", "0")
    finally:
        conn.close()
    return {"ok": True, "skus_activos": total_skus, "catalogo_version": int(version or 0)}


@app.post("/api/login")
async def login(request: Request, response: Response):
    ip = auth.obtener_ip_cliente(request)
    auth.verificar_rate_limit(ip)

    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="JSON inválido.")

    clave = str(payload.get("clave") or "").strip()
    alias = str(payload.get("alias") or "").strip()

    if not clave or not alias:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Debes ingresar tu nombre/alias y la clave.",
        )

    if len(alias) > 40:
        alias = alias[:40]

    conn = db.get_connection()
    try:
        rol = auth.determinar_rol_por_clave(conn, clave)
        if not rol:
            auth.registrar_intento_fallido(ip)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Clave incorrecta.",
            )

        auth.limpiar_intentos_fallidos(ip)
        dispositivo = request.headers.get("User-Agent", "")
        sesion_id = sesiones.crear_sesion(conn, alias=alias, rol=rol, dispositivo=dispositivo, ip=ip)
        token = auth.firmar_sesion(sesion_id)
    finally:
        conn.close()

    # Cookie host-only (sin domain), HttpOnly, SameSite=Strict
    response.set_cookie(
        key=config.COOKIE_NAME,
        value=token,
        max_age=config.SESION_MAX_AGE,
        httponly=True,
        secure=config.COOKIE_SECURE,
        samesite="strict",
        path="/",
    )
    return {"ok": True, "alias": alias, "rol": rol, "token": token}


@app.post("/api/logout")
def logout(request: Request, response: Response):
    token = auth.extraer_token_sesion(request)
    if token:
        sid = auth.leer_cookie_sesion(token)
        if sid:
            conn = db.get_connection()
            try:
                sesiones.desactivar_sesion(conn, sid)
            finally:
                conn.close()
    response.delete_cookie(key=config.COOKIE_NAME, path="/")
    return {"ok": True}


@app.get("/api/me")
def me(request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        return {"alias": sesion["alias"], "rol": sesion["rol"]}
    finally:
        conn.close()


@app.get("/api/catalogo")
def get_catalogo(request: Request):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
        return catalogo.obtener_catalogo(conn)
    finally:
        conn.close()


@app.get("/uploads/{filepath:path}")
def servir_upload(filepath):
    rel = str(filepath or "").strip().lstrip("/")
    if not rel or "\\" in rel or ".." in rel.split("/"):
        raise HTTPException(status_code=404, detail="Archivo no encontrado.")
    uploads_root = config.UPLOADS_DIR.resolve()
    ruta = (uploads_root / rel).resolve()
    if uploads_root not in ruta.parents or not ruta.is_file():
        raise HTTPException(status_code=404, detail="Archivo no encontrado.")
    return FileResponse(
        str(ruta),
        headers={"Cache-Control": "public, max-age=604800"},
    )


@app.get("/api/catalog")
def get_catalog_v2(request: Request):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
        version = db.get_config(conn, "catalogo_version", "0")
        seq = db.get_config(conn, "catalogo_etag_seq", "0")
        total = conn.execute(
            "SELECT COUNT(*) AS c FROM productos WHERE estado = 'activo' AND revision_estado != 'rechazado'"
        ).fetchone()["c"]
        etag = f'"cannon-v{version}-s{seq}-n{total}"'
        if request.headers.get("if-none-match") == etag:
            return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers={"ETag": etag})
        data = catalogo.obtener_catalogo_v2(conn)
        return JSONResponse(content=data, headers={"ETag": etag})
    finally:
        conn.close()


@app.put("/api/products/{product_id}/store-offer")
async def put_store_offer(product_id, request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="JSON inválido.")
        try:
            price = float(body.get("price"))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Precio de oferta inválido.")
        if price <= 0:
            raise HTTPException(status_code=400, detail="El precio debe ser mayor a 0.")
        note = str(body.get("note") or "").strip()[:120]
        catalogo.guardar_oferta_tienda(conn, product_id, price, nota=note, autor=sesion["alias"])
        return {"ok": True}
    finally:
        conn.close()


@app.delete("/api/products/{product_id}/store-offer")
def delete_store_offer(product_id, request: Request):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
        catalogo.eliminar_oferta_tienda(conn, product_id)
        return {"ok": True}
    finally:
        conn.close()


@app.put("/api/variants/{sku}/availability")
async def put_variant_availability(sku, request: Request):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
        if not tenant.external_web_enabled():
            raise HTTPException(
                status_code=status.HTTP_501_NOT_IMPLEMENTED,
                detail="Búsqueda web externa no habilitada para esta tienda.",
            )
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="JSON inválido.")
        agotado = bool(body.get("outOfStock"))
        actualizado = catalogo.actualizar_disponibilidad_sku(conn, sku, agotado)
        return {"ok": True, "actualizado": actualizado}
    finally:
        conn.close()


@app.put("/api/products/{product_id}/size-availability")
async def put_size_availability(product_id, request: Request):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
        if not tenant.external_web_enabled():
            raise HTTPException(
                status_code=status.HTTP_501_NOT_IMPLEMENTED,
                detail="Búsqueda web externa no habilitada para esta tienda.",
            )
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="JSON inválido.")
        size_label = str(body.get("size") or "").strip()
        if not size_label:
            raise HTTPException(status_code=400, detail="Medida/talla requerida.")
        agotado = bool(body.get("outOfStock"))
        count = catalogo.actualizar_disponibilidad_talla(conn, product_id, size_label, agotado)
        return {"ok": True, "actualizados": count}
    finally:
        conn.close()


@app.post("/api/products/{product_id}/photo")
async def post_product_photo(product_id, request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        ctype = (request.headers.get("content-type") or "").lower()

        if "multipart/form-data" in ctype:
            form = await request.form()
            archivo = form.get("file")
            if not archivo or not hasattr(archivo, "read"):
                raise HTTPException(status_code=400, detail="Archivo de imagen requerido.")
            nombre_orig = str(getattr(archivo, "filename", "") or "").lower()
            ext = "." + nombre_orig.rsplit(".", 1)[-1] if "." in nombre_orig else ""
            if ext not in (".jpg", ".jpeg", ".png", ".webp"):
                raise HTTPException(status_code=400, detail="Formato permitido: jpg, png o webp.")
            contenido = await archivo.read()
            if not contenido or len(contenido) > 8 * 1024 * 1024:
                raise HTTPException(status_code=400, detail="Imagen vacía o mayor a 8 MB.")

            slug = re.sub(r"[^a-z0-9-]+", "-", str(product_id).lower()).strip("-")[:48] or "producto"
            nombre_archivo = f"{slug}_{uuid.uuid4().hex[:8]}{ext}"
            config.UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
            (config.UPLOADS_DIR / nombre_archivo).write_bytes(contenido)
            photo_url = f"/uploads/{nombre_archivo}"
            catalogo.guardar_foto_producto(conn, product_id, photo_url, autor=sesion["alias"])
            return {"ok": True, "photoUrl": photo_url}

        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="JSON o archivo inválido.")
        url_str = str(body.get("url") or "").strip()
        if not url_str.startswith(("https://", "http://", "/uploads/", "data:image/")):
            raise HTTPException(status_code=400, detail="URL de imagen inválida.")
        catalogo.guardar_foto_producto(conn, product_id, url_str, autor=sesion["alias"])
        return {"ok": True, "photoUrl": url_str}
    finally:
        conn.close()


@app.delete("/api/products/{product_id}/photo")
def delete_product_photo(product_id, request: Request):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
        catalogo.eliminar_foto_producto(conn, product_id)
        return {"ok": True}
    finally:
        conn.close()


def _headers_dir():
    carpeta = config.UPLOADS_DIR / "headers"
    carpeta.mkdir(parents=True, exist_ok=True)
    return carpeta


def _leer_headers_meta(carpeta):
    meta_file = carpeta / "headers_meta.json"
    if not meta_file.is_file():
        return {}
    try:
        data = json.loads(meta_file.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _guardar_headers_meta(carpeta, meta):
    meta_file = carpeta / "headers_meta.json"
    meta_file.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")


@app.get("/api/sign-headers")
def listar_sign_headers(request: Request):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
    finally:
        conn.close()
    carpeta = _headers_dir()
    meta = _leer_headers_meta(carpeta)
    permitidas = (".jpg", ".jpeg", ".png", ".webp")
    items = []
    for p in sorted(carpeta.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
        if not p.is_file() or p.suffix.lower() not in permitidas:
            continue
        info = meta.get(p.name) or {}
        items.append({
            "id": p.name,
            "name": str(info.get("name") or p.stem),
            "url": f"/uploads/headers/{p.name}",
            "createdAt": info.get("createdAt") or "",
        })
    return {"headers": items}


@app.post("/api/sign-headers")
async def subir_sign_header(request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
    finally:
        conn.close()
    form = await request.form()
    archivo = form.get("file")
    if not archivo or not hasattr(archivo, "read"):
        raise HTTPException(status_code=400, detail="Archivo de imagen requerido.")
    nombre_orig = str(getattr(archivo, "filename", "") or "").strip()
    ext = "." + nombre_orig.lower().rsplit(".", 1)[-1] if "." in nombre_orig else ""
    if ext not in (".jpg", ".jpeg", ".png", ".webp"):
        raise HTTPException(status_code=400, detail="Formato permitido: jpg, png o webp.")
    contenido = await archivo.read()
    if not contenido or len(contenido) > 8 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Imagen vacía o mayor a 8 MB.")

    nombre_mostrar = str(form.get("name") or "").strip()[:60]
    if not nombre_mostrar:
        stem = nombre_orig.rsplit(".", 1)[0] if "." in nombre_orig else nombre_orig
        nombre_mostrar = (stem.replace("_", " ").replace("-", " ").strip() or "Encabezado campaña")[:60]

    slug = re.sub(r"[^a-z0-9]+", "-", nombre_mostrar.lower()).strip("-")[:32] or "header"
    file_id = f"{slug}_{uuid.uuid4().hex[:8]}{ext}"
    carpeta = _headers_dir()
    (carpeta / file_id).write_bytes(contenido)
    meta = _leer_headers_meta(carpeta)
    created_at = db.ahora_iso()
    meta[file_id] = {
        "name": nombre_mostrar,
        "createdAt": created_at,
        "autor": sesion["alias"],
    }
    _guardar_headers_meta(carpeta, meta)
    return {
        "ok": True,
        "header": {
            "id": file_id,
            "name": nombre_mostrar,
            "url": f"/uploads/headers/{file_id}",
            "createdAt": created_at,
        },
    }


@app.delete("/api/sign-headers/{header_id}")
def eliminar_sign_header(header_id, request: Request):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
    finally:
        conn.close()
    hid = str(header_id or "").strip()
    if not hid or not re.fullmatch(r"[a-zA-Z0-9._-]+", hid) or hid == "headers_meta.json":
        raise HTTPException(status_code=400, detail="Identificador inválido.")
    carpeta = _headers_dir().resolve()
    target = (carpeta / hid).resolve()
    if carpeta not in target.parents or not target.is_file():
        raise HTTPException(status_code=404, detail="Encabezado no encontrado.")
    target.unlink(missing_ok=True)
    meta = _leer_headers_meta(carpeta)
    if hid in meta:
        meta.pop(hid, None)
        _guardar_headers_meta(carpeta, meta)
    return {"ok": True}


@app.get("/api/sync/status")
def sync_cannon_web_status(request: Request):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
        if not tenant.external_web_enabled():
            return {
                "ok": True,
                "enabled": False,
                "status": "disabled",
                "lastWebSyncAt": "",
                "lastWebSyncCount": 0,
                "lastWebSyncError": "",
            }
        estado = cannon_web.obtener_estado_sync_web(conn)
        return {"ok": True, **estado}
    finally:
        conn.close()


@app.post("/api/sync/cannon-web")
async def sync_cannon_web_run(request: Request):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
        if not tenant.external_web_enabled():
            raise HTTPException(
                status_code=status.HTTP_501_NOT_IMPLEMENTED,
                detail="Sincronización web externa no habilitada para esta tienda.",
            )
        res = await cannon_web.sincronizar_catalogo_web_masivo(conn)
        if not res.get("ok"):
            return JSONResponse(status_code=status.HTTP_502_BAD_GATEWAY, content=res)
        return res
    finally:
        conn.close()


@app.post("/api/catalogo/manual")
async def crear_producto_manual(request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        try:
            payload = await request.json()
        except Exception:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="JSON inválido.")

        nombre = str(payload.get("nombre") or "").strip()
        categoria = str(payload.get("categoria") or "Otros").strip()
        plaza_codigo = str(payload.get("plaza_codigo") or payload.get("plaza") or "Única").strip()
        try:
            precio_normal = float(payload.get("precio_normal"))
            descuento = float(payload.get("descuento") or 0)
        except (TypeError, ValueError):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Precio o descuento inválido.")

        if not nombre or precio_normal <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Nombre y precio mayor a 0 son obligatorios.",
            )

        sku = catalogo.agregar_producto_manual(
            conn,
            nombre=nombre,
            categoria=categoria,
            plaza_codigo=plaza_codigo,
            precio_normal=precio_normal,
            descuento=descuento,
            autor=sesion["alias"],
        )
        return {"ok": True, "sku": sku}
    finally:
        conn.close()


@app.post("/api/catalogo/imagen")
async def guardar_imagen_catalogo(request: Request):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
        if not tenant.external_web_enabled():
            raise HTTPException(
                status_code=status.HTTP_501_NOT_IMPLEMENTED,
                detail="Búsqueda web externa no habilitada para esta tienda.",
            )
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="JSON inválido")
        sku = str(body.get("sku") or "").strip().upper()
        image_url = str(body.get("image_url") or "").strip()
        if not sku or not image_url.startswith(("https://", "http://")):
            raise HTTPException(status_code=400, detail="SKU o image_url inválidos")
        actualizado = catalogo.guardar_imagen_producto(conn, sku, image_url)
        return {"ok": True, "actualizado": actualizado}
    finally:
        conn.close()


async def _revalidar_en_segundo_plano(sku, nombre, plaza):
    resultados = await cannon_web.consultar_cannonhome_vivo(sku=sku, nombre=nombre, plaza=plaza)
    if resultados:
        conn = db.get_connection()
        try:
            for r in resultados:
                cannon_web.guardar_precio_web(conn, r, plaza=plaza)
        finally:
            conn.close()


@app.get("/api/web")
async def consultar_web(
    request: Request,
    background_tasks: BackgroundTasks,
    sku="",
    nombre="",
    plaza="",
    forzar=0,
    solo_consulta=0,
):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
        if not tenant.external_web_enabled():
            raise HTTPException(
                status_code=status.HTTP_501_NOT_IMPLEMENTED,
                detail="Búsqueda web externa no habilitada para esta tienda.",
            )
        try:
            res = await cannon_web.consultar_con_cache(
                conn,
                sku=sku,
                nombre=nombre,
                plaza=plaza,
                forzar=bool(forzar),
                actualizar_catalogo=not bool(solo_consulta),
            )
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"No se pudo consultar cannonhome.cl: {exc}",
            )

        if res.get("revalidar") and not bool(solo_consulta):
            background_tasks.add_task(_revalidar_en_segundo_plano, sku, nombre, plaza)
        return res
    finally:
        conn.close()


# --- Endpoints exclusivos de Administrador ---

@app.get("/api/admin/sesiones")
def admin_listar_sesiones(request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        auth.exigir_admin(sesion)
        return {"sesiones": sesiones.listar_sesiones_activas(conn)}
    finally:
        conn.close()


@app.delete("/api/admin/sesiones/{sesion_id}")
def admin_expulsar_sesion(sesion_id, request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        auth.exigir_admin(sesion)
        ok = sesiones.desactivar_sesion(conn, sesion_id)
        if not ok:
            raise HTTPException(status_code=404, detail="Sesión no encontrada.")
        return {"ok": True}
    finally:
        conn.close()


@app.get("/api/admin/clave-actual")
def admin_clave_actual(request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        auth.exigir_admin(sesion)
        clave = auth.obtener_clave_usuario_actual(conn)
        return {"clave_actual": clave, "visible": bool(clave)}
    finally:
        conn.close()


@app.post("/api/admin/rotar-clave")
async def admin_rotar_clave(request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        auth.exigir_admin(sesion)
        payload = await request.json()
        nueva_clave = str(payload.get("nueva_clave") or "").strip()
        if len(nueva_clave) < 4:
            raise HTTPException(status_code=400, detail="La clave debe tener al menos 4 caracteres.")
        auth.rotar_clave_usuario(conn, nueva_clave)
        cerradas = sesiones.desactivar_sesiones_usuario(conn)
        return {"ok": True, "sesiones_cerradas": cerradas}
    finally:
        conn.close()


@app.post("/api/admin/catalogo")
async def admin_subir_catalogo(request: Request, archivo: UploadFile = File(...)):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        auth.exigir_admin(sesion)
        if not archivo.filename or not archivo.filename.lower().endswith(".xlsx"):
            raise HTTPException(status_code=400, detail="El archivo debe ser .xlsx")

        contenido = await archivo.read()
        if len(contenido) > 15 * 1024 * 1024:
            raise HTTPException(status_code=400, detail="Archivo excede 15 MB.")

        db.respaldar_excel()
        config.EXCEL_PATH.parent.mkdir(parents=True, exist_ok=True)
        config.EXCEL_PATH.write_bytes(contenido)
        res = catalogo.importar_excel_a_sqlite(conn, config.EXCEL_PATH)
        return {"ok": True, **res}
    finally:
        conn.close()


@app.get("/api/admin/catalogo/descargar")
def admin_descargar_catalogo(request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        auth.exigir_admin(sesion)
        data_bytes = catalogo.exportar_catalogo_excel_bytes(conn)
        tcfg = tenant.load_tenant_config()
        raw_filename = tcfg.get("branding", {}).get("downloadFilename") or "Catalogo_Actual.xlsx"
        safe_filename = re.sub(r'[^a-zA-Z0-9._-]+', "_", str(raw_filename)).strip("_") or "Catalogo_Actual.xlsx"
        return Response(
            content=data_bytes,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{safe_filename}"'},
        )
    finally:
        conn.close()


@app.get("/api/admin/revision")
def admin_listar_revision(request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        auth.exigir_admin(sesion)
        return {"pendientes": catalogo.listar_pendientes_revision(conn)}
    finally:
        conn.close()


@app.post("/api/admin/revision/{sku}")
async def admin_resolver_revision(sku, request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        auth.exigir_admin(sesion)
        payload = await request.json()
        accion = str(payload.get("accion") or "").strip()
        ok = catalogo.resolver_revision_manual(conn, sku, accion, payload)
        if not ok:
            raise HTTPException(status_code=404, detail="Producto manual no encontrado o acción inválida.")
        return {"ok": True}
    finally:
        conn.close()


@app.get("/api/admin/campana")
def admin_get_campana(request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        auth.exigir_admin(sesion)
        return {
            "campana_activa": db.get_config(conn, "campana_activa", "true") == "true",
            "campana_nombre": db.get_config(conn, "campana_nombre", config.CAMPANA_NOMBRE_DEFAULT),
            "campana_fin": db.get_config(conn, "campana_fin", config.CAMPANA_FIN_DEFAULT),
            "ttl_normal_horas": int(db.get_config(conn, "ttl_normal_horas", "12") or 12),
        }
    finally:
        conn.close()


@app.post("/api/admin/campana")
async def admin_set_campana(request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        auth.exigir_admin(sesion)
        payload = await request.json()
        if "campana_activa" in payload:
            db.set_config(conn, "campana_activa", "true" if payload["campana_activa"] else "false")
        if "campana_nombre" in payload:
            db.set_config(conn, "campana_nombre", str(payload["campana_nombre"]).strip())
        if "campana_fin" in payload:
            db.set_config(conn, "campana_fin", str(payload["campana_fin"]).strip())
        if "ttl_normal_horas" in payload:
            db.set_config(conn, "ttl_normal_horas", str(max(1, int(payload["ttl_normal_horas"]))))
        conn.commit()
        return {"ok": True}
    finally:
        conn.close()


@app.get("/api/admin/historial-web")
def admin_historial_web(request: Request):
    conn = db.get_connection()
    try:
        sesion = auth.obtener_usuario_actual(request, conn)
        auth.exigir_admin(sesion)
        filas = conn.execute(
            "SELECT * FROM historial_precios ORDER BY id DESC LIMIT 50"
        ).fetchall()
        guardados = conn.execute(
            """
            SELECT sku, nombre, plaza, precio_normal, precio_oferta,
                   descuento, encontrado_por, revisado_en
            FROM precios_web
            ORDER BY revisado_en DESC
            LIMIT 40
            """
        ).fetchall()
        total_guardados = conn.execute(
            "SELECT COUNT(*) AS n FROM precios_web"
        ).fetchone()["n"]
        return {
            "historial": [dict(f) for f in filas],
            "guardados": [dict(g) for g in guardados],
            "total_guardados": total_guardados,
        }
    finally:
        conn.close()
