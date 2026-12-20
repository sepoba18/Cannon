import importlib
from pathlib import Path

from fastapi.testclient import TestClient

from app import auth, catalogo, config, db


def _crear_app_aislada(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "RESPALDOS_DIR", tmp_path / "respaldos")
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "test.db")
    monkeypatch.setattr(config, "EXCEL_PATH", Path(r"C:\Users\seban\cannon-web\data\precios.xlsx"))
    monkeypatch.setattr(config, "CLAVE_USUARIO_HASH", auth.hash_clave("clave-user"))
    monkeypatch.setattr(config, "CLAVE_ADMIN_HASH", auth.hash_clave("clave-admin"))
    monkeypatch.setattr(config, "SECRET_KEY", "test-secret-key")
    monkeypatch.setattr(config, "COOKIE_SECURE", False)
    auth._intentos_fallidos.clear()

    import app.main as main_mod
    importlib.reload(main_mod)
    return main_mod.app


def test_importar_excel_real_y_plazas(tmp_path, monkeypatch):
    _crear_app_aislada(tmp_path, monkeypatch)
    db.init_db()
    conn = db.get_connection()
    try:
        res = catalogo.importar_excel_a_sqlite(conn)
        assert res["total_skus"] == 3269
        assert res["productos_unicos"] == 1540

        data = catalogo.obtener_catalogo(conn)
        assert data["total_skus"] == 3269
        assert len(data["categorias"]) == 10
        assert catalogo.formatear_plaza("1.0") == "1.0"
        assert catalogo.formatear_plaza("1.5") == "1.5"
        assert catalogo.formatear_plaza("1½ Plaza") == "1.5"
        assert catalogo.formatear_plaza("2.0") == "2.0"
        assert catalogo.formatear_plaza("2.5") == "2.5"
        assert catalogo.formatear_plaza("King") == "2.5"
        assert catalogo.formatear_plaza("3.0") == "3.0"
        assert catalogo.formatear_plaza("Super King") == "3.0"
        assert catalogo.formatear_plaza("50x70") == "50x70"
        assert catalogo.formatear_plaza("160x230") == "160x230"
    finally:
        conn.close()


def test_privacidad_headers_y_robots(tmp_path, monkeypatch):
    app = _crear_app_aislada(tmp_path, monkeypatch)
    with TestClient(app) as client:
        r_robots = client.get("/robots.txt")
        assert r_robots.status_code == 200
        assert "Disallow: /" in r_robots.text
        assert "noindex" in r_robots.headers.get("X-Robots-Tag", "")

        r_cat = client.get("/api/catalogo")
        assert r_cat.status_code == 401
        assert "noindex" in r_cat.headers.get("X-Robots-Tag", "")


def test_login_roles_catalogo_y_manual(tmp_path, monkeypatch):
    app = _crear_app_aislada(tmp_path, monkeypatch)
    with TestClient(app) as client:
        r_login = client.post("/api/login", json={"clave": "clave-user", "alias": "Pedro"})
        assert r_login.status_code == 200
        assert r_login.json()["rol"] == "usuario"
        set_cookie = r_login.headers.get("set-cookie", "").lower()
        assert "httponly" in set_cookie
        assert "samesite=strict" in set_cookie
        assert "domain=" not in set_cookie

        r_cat = client.get("/api/catalogo")
        assert r_cat.status_code == 200
        body = r_cat.json()
        assert body["total_skus"] == 3269
        primer_prod = body["productos"][0]
        assert "autor" not in primer_prod
        assert "revision_estado" not in primer_prod

        r_manual = client.post(
            "/api/catalogo/manual",
            json={
                "nombre": "Almohada Prueba Manual",
                "categoria": "Almohadas",
                "plaza_codigo": "Única",
                "precio_normal": 19990,
                "descuento": 20,
            },
        )
        assert r_manual.status_code == 200
        assert r_manual.json()["sku"].startswith("MAN-")

        r_cat2 = client.get("/api/catalogo")
        assert r_cat2.json()["total_skus"] == 3270

        r_logout = client.post("/api/logout")
        assert r_logout.status_code == 200
        assert client.get("/api/catalogo").status_code == 401


def test_rate_limit_login(tmp_path, monkeypatch):
    app = _crear_app_aislada(tmp_path, monkeypatch)
    with TestClient(app) as client:
        for _ in range(5):
            r = client.post("/api/login", json={"clave": "mal", "alias": "Bot"})
            assert r.status_code == 401
        r_bloqueado = client.post("/api/login", json={"clave": "clave-user", "alias": "Bot"})
        assert r_bloqueado.status_code == 429


def test_pwa_archivos_y_headers(tmp_path, monkeypatch):
    app = _crear_app_aislada(tmp_path, monkeypatch)
    with TestClient(app) as client:
        r_home = client.get("/")
        assert r_home.status_code == 200
        assert 'name="robots" content="noindex, nofollow"' in r_home.text
        assert "noindex" in r_home.headers.get("X-Robots-Tag", "")

        r_manifest = client.get("/manifest.webmanifest")
        assert r_manifest.status_code == 200
        assert r_manifest.json()["short_name"] == "Cannon"

        r_sw = client.get("/sw.js")
        assert r_sw.status_code == 200
        assert r_sw.headers.get("Service-Worker-Allowed") == "/"

        assert client.get("/apple-touch-icon.png").status_code == 200
        assert client.get("/static/styles.css").status_code == 200
        assert client.get("/static/app.js").status_code == 200


def test_cannon_web_parser_y_cache(tmp_path, monkeypatch):
    from app import cannon_web

    assert cannon_web.construir_termino_busqueda("Sab 300H CN", "2.5") == "Sabana 300 Hilos king"
    assert cannon_web.construir_termino_busqueda("Alm Visco", "Única") == "Almohada Visco"

    sample_graphql = {
        "data": {
            "products": {
                "items": [
                    {
                        "name": "Sabana 300 Hilos King Blanca",
                        "sku": "SAB300KING",
                        "url_key": "sabana-300-hilos-king",
                        "stock_status": "IN_STOCK",
                        "price_range": {
                            "minimum_price": {
                                "regular_price": {"value": 69990},
                                "final_price": {"value": 41990},
                                "discount": {"percent_off": 40},
                            }
                        },
                    }
                ]
            }
        }
    }
    res = cannon_web.parsear_respuesta_graphql(sample_graphql, sku_esperado="SAB300KING", plaza_preferida="2.5")
    assert len(res) == 1
    assert res[0]["encontrado_por"] == "sku"
    assert res[0]["precio_oferta"] == 41990

    # Verificar guardado en SQLite + historial al cambiar precio
    _crear_app_aislada(tmp_path, monkeypatch)
    db.init_db()
    conn = db.get_connection()
    try:
        cannon_web.guardar_precio_web(conn, res[0], plaza="2.5")
        actualizado = {**res[0], "precio_oferta": 39990}
        cannon_web.guardar_precio_web(conn, actualizado, plaza="2.5")
        hist = conn.execute("SELECT * FROM historial_precios").fetchall()
        assert len(hist) == 1
        assert hist[0]["precio_oferta_anterior"] == 41990
        assert hist[0]["precio_oferta_nuevo"] == 39990
    finally:
        conn.close()


def test_admin_endpoints_y_permisos(tmp_path, monkeypatch):
    app = _crear_app_aislada(tmp_path, monkeypatch)
    with TestClient(app) as client:
        # Usuario normal no puede acceder a admin
        client.post("/api/login", json={"clave": "clave-user", "alias": "Vendedor"})
        assert client.get("/api/admin/sesiones").status_code == 403

        # Vendedor agrega producto manual
        r_man = client.post(
            "/api/catalogo/manual",
            json={
                "nombre": "Frazada Test",
                "categoria": "Otros",
                "plaza_codigo": "2.0",
                "precio_normal": 25000,
                "descuento": 10,
            },
        )
        sku_man = r_man.json()["sku"]

        # Admin inicia sesión
        client.post("/api/login", json={"clave": "clave-admin", "alias": "Jefe"})
        r_rev = client.get("/api/admin/revision")
        assert r_rev.status_code == 200
        assert len(r_rev.json()["pendientes"]) == 1

        # Aprobar manual
        assert client.post(f"/api/admin/revision/{sku_man}", json={"accion": "aprobar"}).status_code == 200
        assert len(client.get("/api/admin/revision").json()["pendientes"]) == 0

        # Descargar Excel
        r_xlsx = client.get("/api/admin/catalogo/descargar")
        assert r_xlsx.status_code == 200
        assert len(r_xlsx.content) > 5000

        # Rotar clave usuario cierra sesiones de usuario y permite consultar clave actual como admin
        r_rot = client.post("/api/admin/rotar-clave", json={"nueva_clave": "nueva-clave-2027"})
        assert r_rot.status_code == 200
        assert r_rot.json()["sesiones_cerradas"] >= 1
        r_clave = client.get("/api/admin/clave-actual")
        assert r_clave.status_code == 200
        assert r_clave.json()["clave_actual"] == "nueva-clave-2027"
        assert r_clave.json()["visible"] is True


def test_bearer_token_para_android(tmp_path, monkeypatch):
    app = _crear_app_aislada(tmp_path, monkeypatch)
    with TestClient(app) as client:
        r_login = client.post("/api/login", json={"clave": "clave-user", "alias": "Android"})
        assert r_login.status_code == 200
        token = r_login.json().get("token")
        assert token
        client.cookies.clear()

        r_cat = client.get("/api/catalogo", headers={"Authorization": f"Bearer {token}"})
        assert r_cat.status_code == 200
        assert r_cat.json()["total_skus"] == 3269

        r_logout = client.post("/api/logout", headers={"Authorization": f"Bearer {token}"})
        assert r_logout.status_code == 200
        assert client.get("/api/catalogo", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_regla_vigencia_campana_y_lunes_a_jueves():
    from datetime import datetime
    from app import cannon_web

    # 1. Campaña activa hasta 2026-12-31: revisado el 2026-12-10 sigue fresco el 2026-12-28
    assert cannon_web._esta_fresco(
        "2026-12-10T10:00:00",
        ttl_horas=12,
        campana_fin="2026-12-31",
        campana_activa=True,
        ahora_ref=datetime(2026, 12, 28, 15, 0),
    )
    # Al día siguiente (2027-01-01) vence para revalidar
    assert not cannon_web._esta_fresco(
        "2026-12-10T10:00:00",
        ttl_horas=12,
        campana_fin="2026-12-31",
        campana_activa=True,
        ahora_ref=datetime(2027, 1, 1, 10, 0),
    )

    # 2. Sin fecha de campaña: dura de Lunes a Jueves
    # Lunes 2026-12-14 -> Jueves 2026-12-17 sigue fresco
    assert cannon_web._esta_fresco(
        "2026-12-14T09:00:00",
        ttl_horas=12,
        campana_fin="",
        campana_activa=False,
        ahora_ref=datetime(2026, 12, 17, 20, 0),
    )
    # Viernes 2026-12-18 vence el descuento de lunes a jueves
    assert not cannon_web._esta_fresco(
        "2026-12-14T09:00:00",
        ttl_horas=12,
        campana_fin="",
        campana_activa=False,
        ahora_ref=datetime(2026, 12, 18, 9, 0),
    )
    # Lunes siguiente (2026-12-21): lo revisado la semana anterior está vencido
    assert not cannon_web._esta_fresco(
        "2026-12-16T12:00:00",
        ttl_horas=12,
        campana_fin="",
        campana_activa=False,
        ahora_ref=datetime(2026, 12, 21, 9, 0),
    )


def test_carteles_protegido_y_ficha_publica_qr(tmp_path, monkeypatch):
    app = _crear_app_aislada(tmp_path, monkeypatch)
    with TestClient(app) as client:
        # Sin sesión: /carteles redirige a / y /api/qr.svg da 401
        r_cart_anon = client.get("/carteles", follow_redirects=False)
        assert r_cart_anon.status_code == 302
        assert r_cart_anon.headers.get("location") == "/"
        assert client.get("/api/qr.svg?data=TEST").status_code == 401

        # Ficha pública /p/{sku} NO requiere login y respeta noindex
        r_ficha = client.get("/p/AFECHP008BCAA")
        assert r_ficha.status_code == 200
        assert "noindex" in r_ficha.headers.get("X-Robots-Tag", "")
        assert "Alfombra EC Block Azul" in r_ficha.text
        assert "$ 11.990" in r_ficha.text

        # SKU inexistente -> 404
        assert client.get("/p/SKU_INEXISTENTE_999").status_code == 404

        # Con sesión: /carteles y /api/qr.svg funcionan
        r_login = client.post("/api/login", json={"clave": "clave-user", "alias": "Vendedor"})
        assert r_login.status_code == 200

        r_cart = client.get("/carteles")
        assert r_cart.status_code == 200
        assert "Generador de Carteles" in r_cart.text

        r_qr = client.get("/api/qr.svg?data=https://c.spirifly.app/p/AFECHP008BCAA")
        assert r_qr.status_code == 200
        assert "image/svg+xml" in r_qr.headers.get("content-type", "")
        assert "<svg" in r_qr.text


def test_api_v2_catalog_ofertas_disponibilidad_y_fotos(tmp_path, monkeypatch):
    app = _crear_app_aislada(tmp_path, monkeypatch)
    uploads_dir = tmp_path / "uploads"
    monkeypatch.setattr(config, "UPLOADS_DIR", uploads_dir)

    with TestClient(app) as client:
        # Requiere autenticación
        assert client.get("/api/catalog").status_code == 401
        assert client.get("/static/auth-admin.js").status_code == 200
        assert client.get("/static/assets/print/logo-cannon-home.jpg").status_code == 200

        # Login usuario
        assert client.post("/api/login", json={"clave": "clave-user", "alias": "Florida"}).status_code == 200

        r_cat = client.get("/api/catalog")
        assert r_cat.status_code == 200
        etag1 = r_cat.headers.get("etag")
        assert etag1
        body = r_cat.json()
        assert body["meta"]["totalSkus"] == 3269
        assert len(body["categories"]) == 10
        assert len(body["products"]) > 0

        # If-None-Match -> 304
        r_304 = client.get("/api/catalog", headers={"If-None-Match": etag1})
        assert r_304.status_code == 304

        primer_prod = body["products"][0]
        prod_id = primer_prod["id"]
        primera_var = primer_prod["variants"][0]
        sku = primera_var["sku"]
        size = primera_var["size"]

        # 1. Oferta tienda PUT / DELETE
        r_put_offer = client.put(
            f"/api/products/{prod_id}/store-offer",
            json={"price": 14990, "note": "Oferta Florida"},
        )
        assert r_put_offer.status_code == 200
        r_cat2 = client.get("/api/catalog")
        assert r_cat2.headers.get("etag") != etag1
        assert r_cat2.json()["storeOffers"][prod_id] == {"price": 14990, "note": "Oferta Florida"}

        assert client.delete(f"/api/products/{prod_id}/store-offer").status_code == 200
        assert prod_id not in client.get("/api/catalog").json()["storeOffers"]

        # 2. Disponibilidad por SKU y por talla
        assert client.put(f"/api/variants/{sku}/availability", json={"outOfStock": True}).status_code == 200
        cat_out = client.get("/api/catalog").json()
        assert cat_out["outOfStock"].get(sku.upper()) is True

        assert client.put(
            f"/api/products/{prod_id}/size-availability",
            json={"size": size, "outOfStock": False},
        ).status_code == 200
        cat_in = client.get("/api/catalog").json()
        assert sku.upper() not in cat_in["outOfStock"]

        # 3. Foto multipart + /uploads/{filepath:path} + visibilidad en /api/catalogo (Android) + DELETE
        cat_subdir = uploads_dir / "catalog"
        cat_subdir.mkdir(parents=True, exist_ok=True)
        (cat_subdir / "sample.webp").write_bytes(b"RIFF\x00\x00\x00\x00WEBPVP8 ")
        assert client.get("/uploads/catalog/sample.webp").status_code == 200
        assert client.get("/uploads/../test.db").status_code == 404

        png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01"
        r_photo = client.post(
            f"/api/products/{prod_id}/photo",
            files={"file": ("foto.png", png_bytes, "image/png")},
        )
        assert r_photo.status_code == 200
        photo_url = r_photo.json()["photoUrl"]
        assert photo_url.startswith("/uploads/")
        assert client.get(photo_url).status_code == 200
        assert client.get("/api/catalog").json()["customPhotos"][prod_id] == photo_url

        # Android (/api/catalogo) debe recibir la URL pública absoluta
        android_cat = client.get("/api/catalogo").json()
        encontrada = False
        for p in android_cat["productos"]:
            for pl in p["plazas"]:
                if pl["sku"] == sku:
                    assert pl["image_url"] == f"{config.PUBLIC_BASE_URL}{photo_url}"
                    encontrada = True
        assert encontrada

        assert client.delete(f"/api/products/{prod_id}/photo").status_code == 200
        assert prod_id not in client.get("/api/catalog").json()["customPhotos"]


def test_sign_headers_crud_y_seguridad(tmp_path, monkeypatch):
    app = _crear_app_aislada(tmp_path, monkeypatch)
    uploads_dir = tmp_path / "uploads"
    monkeypatch.setattr(config, "UPLOADS_DIR", uploads_dir)

    with TestClient(app) as client:
        assert client.get("/api/sign-headers").status_code == 401
        assert client.post("/api/login", json={"clave": "clave-user", "alias": "Editor"}).status_code == 200

        # Lista inicial vacía
        r_list = client.get("/api/sign-headers")
        assert r_list.status_code == 200
        assert r_list.json()["headers"] == []

        # Subir encabezado PNG válido
        png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01"
        r_up = client.post(
            "/api/sign-headers",
            data={"name": "Cyber Cannon 2027"},
            files={"file": ("cyber.png", png_bytes, "image/png")},
        )
        assert r_up.status_code == 200
        hdr = r_up.json()["header"]
        assert hdr["name"] == "Cyber Cannon 2027"
        assert hdr["url"].startswith("/uploads/headers/")
        assert client.get(hdr["url"]).status_code == 200

        # Aparece en el listado
        headers = client.get("/api/sign-headers").json()["headers"]
        assert len(headers) == 1
        assert headers[0]["id"] == hdr["id"]

        # Validación path traversal bloqueada
        assert client.delete("/api/sign-headers/..%2Ftest.db").status_code in (400, 404)
        assert client.delete("/api/sign-headers/headers_meta.json").status_code == 400

        # Eliminación explícita funciona
        assert client.delete(f"/api/sign-headers/{hdr['id']}").status_code == 200
        assert client.get("/api/sign-headers").json()["headers"] == []


def test_sync_web_masivo_preserva_excel_y_maneja_error(tmp_path, monkeypatch):
    import asyncio
    from app import cannon_web

    app = _crear_app_aislada(tmp_path, monkeypatch)
    db.init_db()
    conn = db.get_connection()
    try:
        ts = db.ahora_iso()
        conn.execute(
            """
            INSERT INTO productos (
                sku, nombre, nombre_normalizado, categoria, plaza_codigo,
                precio_normal, descuento, origen, estado, revision_estado,
                image_url, creado_en, actualizado_en
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'excel', 'activo', 'aprobado', '', ?, ?)
            """,
            ("SKU-NAV-1", "Quilt Navidad", "quilt navidad", "Quilts", "2.0", 50000, 30, ts, ts),
        )
        conn.execute(
            """
            INSERT INTO productos (
                sku, nombre, nombre_normalizado, categoria, plaza_codigo,
                precio_normal, descuento, origen, estado, revision_estado,
                image_url, creado_en, actualizado_en
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'excel', 'activo', 'aprobado', '', ?, ?)
            """,
            ("ALCNBLA01A57Z", "Almohada Down Alternative 50x70", "almohada down", "Almohadas", "Única", 19990, 0, ts, ts),
        )
        conn.commit()

        async def fake_gql_ok(http_client, query, variables=None, timeout=15.0):
            return {
                "data": {
                    "products": {
                        "items": [
                            {
                                "sku": "SKU-NAV-1",
                                "name": "Quilt Navidad Web",
                                "url_key": "quilt-navidad",
                                "stock_status": "IN_STOCK",
                                "image": {"url": "https://cannonhome.cl/media/quilt.jpg"},
                                "price_range": {
                                    "minimum_price": {
                                        "regular_price": {"value": 59990},
                                        "final_price": {"value": 44990},
                                        "discount": {"percent_off": 25},
                                    }
                                },
                            },
                            {
                                "sku": "ALCNBLA01A57Z",
                                "name": "Almohada Down Web",
                                "url_key": "almohada-down",
                                "stock_status": "IN_STOCK",
                                "image": {"url": "https://cannonhome.cl/media/alm.jpg"},
                                "price_range": {
                                    "minimum_price": {
                                        "regular_price": {"value": 24990},
                                        "final_price": {"value": 24990},
                                        "discount": {"percent_off": 0},
                                    }
                                },
                            },
                        ]
                    }
                }
            }

        monkeypatch.setattr(cannon_web, "_ejecutar_graphql", fake_gql_ok)
        res = asyncio.run(cannon_web.sincronizar_catalogo_web_masivo(conn))
        assert res["ok"] is True
        assert res["status"] == "ok"
        assert res["skus_updated"] == 2
        assert res["photos_added"] == 1  # solo SKU-NAV-1, protege especial tienda

        # No sobrescribe descuento Excel de Navidad
        prod = conn.execute("SELECT precio_normal, descuento, image_url FROM productos WHERE sku = 'SKU-NAV-1'").fetchone()
        assert prod["precio_normal"] == 50000
        assert prod["descuento"] == 30
        assert prod["image_url"] == "https://cannonhome.cl/media/quilt.jpg"

        # Sí actualiza precios_web
        pw = conn.execute("SELECT precio_normal, precio_oferta FROM precios_web WHERE sku = 'SKU-NAV-1'").fetchone()
        assert pw["precio_normal"] == 59990
        assert pw["precio_oferta"] == 44990

        # Guarda última fecha y al fallar NO borra precios_web ni web_sync_last_at
        last_ok_at = db.get_config(conn, "web_sync_last_at")
        assert last_ok_at

        async def fake_gql_fail(http_client, query, variables=None, timeout=15.0):
            raise RuntimeError("Timeout cannonhome.cl")

        monkeypatch.setattr(cannon_web, "_ejecutar_graphql", fake_gql_fail)
        res_err = asyncio.run(cannon_web.sincronizar_catalogo_web_masivo(conn))
        assert res_err["ok"] is False
        assert res_err["status"] == "error"
        assert db.get_config(conn, "web_sync_last_at") == last_ok_at
        assert conn.execute("SELECT COUNT(*) AS n FROM precios_web").fetchone()["n"] == 2
    finally:
        conn.close()

    with TestClient(app) as client:
        assert client.get("/api/sync/status").status_code == 401
        assert client.post("/api/login", json={"clave": "clave-user", "alias": "Jefa"}).status_code == 200
        st = client.get("/api/sync/status")
        assert st.status_code == 200
        assert st.json()["lastWebSyncStatus"] == "error"
        assert st.json()["lastWebSyncCount"] == 2
        cat = client.get("/api/catalog").json()
        assert "lastWebSyncAt" in cat
        assert cat["lastWebSyncStatus"] == "error"


def test_importar_stock_tienda_csv_y_catalogo_v2(tmp_path, monkeypatch):
    app = _crear_app_aislada(tmp_path, monkeypatch)
    db.init_db()
    conn = db.get_connection()
    try:
        ts = db.ahora_iso()
        conn.executemany(
            """
            INSERT INTO productos (
                sku, nombre, nombre_normalizado, categoria, plaza_codigo,
                precio_normal, descuento, origen, estado, revision_estado,
                autor, image_url, agotado, creado_en, actualizado_en
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'activo', 'aprobado', NULL, '', 0, ?, ?)
            """,
            [
                ("SKU-DISP-DUP", "Almohada Prueba", "almohada prueba", "Almohadas", "50x70", 19990, 30, "excel", ts, ts),
                ("SKU-CON-TOUT", "Quilt Transferencia", "quilt transferencia", "Quilts", "2.0", 79990, 20, "excel", ts, ts),
                ("SKU-AUSENTE", "Sabana Ausente", "sabana ausente", "Sábanas", "2.5", 59990, 10, "excel", ts, ts),
                ("MAN-12345678", "Producto Manual", "producto manual", "Otros", "Única", 14990, 0, "manual", ts, ts),
            ],
        )
        conn.commit()
    finally:
        conn.close()

    with TestClient(app) as client:
        assert client.post("/api/login", json={"clave": "clave-user", "alias": "Vendedora"}).status_code == 200
        r_before = client.get("/api/catalog")
        assert r_before.status_code == 200
        etag_before = r_before.headers.get("etag")

        csv_sample = """""
tienda,sku,activo,descripcion,stock,transfer_in,transfer_out,precio
MALL FLORIDA CENTER,SKU-DISP-DUP,SI,Almohada Prueba 50*70,12,0,4,29990
MALL FLORIDA CENTER,SKU-DISP-DUP,SI,Almohada Prueba 50*70,12,0,28,29990
MALL FLORIDA CENTER,SKU-CON-TOUT,SI,Quilt Transferencia 2.0,0,0,5,79990
MALL FLORIDA CENTER,AFECH03GMEEXB,SI,Alfombra EXB 160*230,1,0,0,0
MALL FLORIDA CENTER,PVSMZZ0102230,SI,Bolsa kraft C/Logo 110gr,252,0,0,120
MALL FLORIDA CENTER,SKU-NO-EN-BD,SI,Producto Nuevo No Excel,7,0,0,19990
MALL FLORIDA CENTER,PVCNZZ002STMZ,SI,Bolsa Vacuum Storage CN 90*120,16,0,0,3990
MALL FLORIDA CENTER,PRECL01FPEA27,SI,Bolso EC Canvas Paradisus,9,0,0,28990
Total,,,,309,0,37,
Grand total (sum): ,,,,309,0,37,
"""
        conn = db.get_connection()
        try:
            res = catalogo.importar_stock_tienda_csv(conn, csv_sample, fecha_reporte="2026-12-20")
        finally:
            conn.close()

        assert res["filas_csv"] == 8
        assert res["ignorados_filtro"] == 2
        assert res["disponibles_en_bd"] == 1
        assert res["agotados_en_bd"] == 2
        assert res["unidades_totales_bd"] == 12
        skus_no_bd = {x["sku"] for x in res["no_en_bd_con_stock"]}
        assert skus_no_bd == {"SKU-NO-EN-BD", "PVCNZZ002STMZ", "PRECL01FPEA27"}

        r_after = client.get("/api/catalog", headers={"If-None-Match": etag_before})
        assert r_after.status_code == 200
        assert r_after.headers.get("etag") != etag_before
        body = r_after.json()
        assert body["storeStockUpdatedAt"] == "2026-12-20"
        assert body["storeStockSource"] == "Mall Florida Center"
        assert body["meta"]["storeStockUpdatedAt"] == "2026-12-20"

        variants = {v["sku"]: v for p in body["products"] for v in p["variants"]}
        # SKU duplicado: NO se suma (12, no 24) y preserva precio/descuento Excel
        assert variants["SKU-DISP-DUP"]["storeStock"] == 12
        assert variants["SKU-DISP-DUP"]["stock"] == 12
        assert variants["SKU-DISP-DUP"]["outOfStock"] is False
        assert variants["SKU-DISP-DUP"]["pvp"] == 19990
        assert variants["SKU-DISP-DUP"]["promoPrice"] == 13990
        # SKU con stock=0 y transfer_out>0 queda agotado
        assert variants["SKU-CON-TOUT"]["storeStock"] == 0
        assert variants["SKU-CON-TOUT"]["outOfStock"] is True
        # SKU ausente en CSV queda agotado
        assert variants["SKU-AUSENTE"]["storeStock"] == 0
        assert variants["SKU-AUSENTE"]["outOfStock"] is True
        # Producto manual queda intacto
        assert variants["MAN-12345678"]["outOfStock"] is False
        assert variants["MAN-12345678"]["storeStock"] is None

        # Override manual sigue funcionando en ambos sentidos
        r_mark_out = client.put("/api/variants/SKU-DISP-DUP/availability", json={"outOfStock": True})
        assert r_mark_out.status_code == 200
        cat2 = client.get("/api/catalog").json()
        assert "SKU-DISP-DUP" in cat2["outOfStock"]

        r_mark_in = client.put("/api/variants/SKU-AUSENTE/availability", json={"outOfStock": False})
        assert r_mark_in.status_code == 200
        cat3 = client.get("/api/catalog").json()
        assert "SKU-AUSENTE" not in cat3["outOfStock"]


