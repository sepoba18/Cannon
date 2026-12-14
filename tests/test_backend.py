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
        assert res["total_skus"] == 3513
        assert res["productos_unicos"] == 1619

        data = catalogo.obtener_catalogo(conn)
        assert data["total_skus"] == 3513
        assert len(data["categorias"]) == 10
        assert catalogo.formatear_plaza("1.5") == "1½ Plaza"
        assert catalogo.formatear_plaza("2.5") == "King"
        assert catalogo.formatear_plaza("3.0") == "Super King"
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
        assert body["total_skus"] == 3513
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
        assert r_cat2.json()["total_skus"] == 3514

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

        # Rotar clave usuario cierra sesiones de usuario
        r_rot = client.post("/api/admin/rotar-clave", json={"nueva_clave": "nueva-clave-2027"})
        assert r_rot.status_code == 200
        assert r_rot.json()["sesiones_cerradas"] >= 1
