from contextlib import asynccontextmanager

from fastapi import BackgroundTasks, FastAPI, File, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from app import auth, cannon_web, catalogo, config, db, sesiones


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


if config.STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(config.STATIC_DIR)), name="static")


@app.get("/robots.txt", response_class=PlainTextResponse)
def robots_txt():
    return "User-agent: *\nDisallow: /\n"


@app.get("/manifest.webmanifest")
def manifest_webmanifest():
    return FileResponse(
        str(config.STATIC_DIR / "manifest.webmanifest"),
        media_type="application/manifest+json",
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
        return FileResponse(str(index_file))
    return JSONResponse({"ok": True, "servicio": "Cannon Web"})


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
    return {"ok": True, "alias": alias, "rol": rol}


@app.post("/api/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(config.COOKIE_NAME)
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
):
    conn = db.get_connection()
    try:
        auth.obtener_usuario_actual(request, conn)
        try:
            res = await cannon_web.consultar_con_cache(
                conn, sku=sku, nombre=nombre, plaza=plaza, forzar=bool(forzar)
            )
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"No se pudo consultar cannonhome.cl: {exc}",
            )

        if res.get("revalidar"):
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
        return Response(
            content=data_bytes,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": 'attachment; filename="Catalogo_Cannon_Actual.xlsx"'},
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
