import importlib
from pathlib import Path

from fastapi.testclient import TestClient

from app import auth, config, tenant


def _crear_app_tenant(tmp_path, monkeypatch, tenant_file):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "RESPALDOS_DIR", tmp_path / "respaldos")
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "test_tenant.db")
    monkeypatch.setattr(config, "EXCEL_PATH", tmp_path / "inexistente.xlsx")
    monkeypatch.setattr(config, "TENANT_CONFIG_PATH", Path(tenant_file))
    monkeypatch.delenv("TENANT_CONFIG_PATH", raising=False)
    monkeypatch.setattr(config, "CLAVE_USUARIO_HASH", auth.hash_clave("clave-user"))
    monkeypatch.setattr(config, "CLAVE_ADMIN_HASH", auth.hash_clave("clave-admin"))
    monkeypatch.setattr(config, "SECRET_KEY", "test-secret-tenant")
    monkeypatch.setattr(config, "COOKIE_SECURE", False)
    auth._intentos_fallidos.clear()

    import app.main as main_mod
    importlib.reload(main_mod)
    return main_mod.app


def test_default_cannon_tenant_config_y_redondeo(tmp_path, monkeypatch):
    app = _crear_app_tenant(tmp_path, monkeypatch, config.TENANTS_DIR / "cannon.json")
    with TestClient(app) as client:
        r_cfg = client.get("/api/tenant-config")
        assert r_cfg.status_code == 200
        cfg = r_cfg.json()
        assert cfg["branding"]["slug"] == "cannon"
        assert cfg["branding"]["name"] == "Cannon Home"
        assert cfg["pricing"]["roundingRule"] == "cannon_90"
        assert cfg["features"]["externalWebLookup"]["enabled"] is True

        r_manifest = client.get("/manifest.webmanifest")
        assert r_manifest.status_code == 200
        assert r_manifest.json()["short_name"] == "Cannon"

        assert tenant.calcular_precio_oferta(50000, 20) == 39990
        assert tenant.formatear_variante("King") == "2.5"
        assert tenant.formatear_variante("1½ Plaza") == "1.5"

        r_login = client.post("/api/login", json={"clave": "clave-user", "alias": "Ana"})
        assert r_login.status_code == 200
        r_add = client.post(
            "/api/catalogo/manual",
            json={
                "nombre": "Sábana Prueba Cannon",
                "categoria": "Sábanas",
                "plaza_codigo": "2.0",
                "precio_normal": 50000,
                "descuento": 20,
            },
        )
        assert r_add.status_code == 200
        sku = r_add.json()["sku"]

        r_ficha = client.get(f"/p/{sku}")
        assert r_ficha.status_code == 200
        assert "Cannon Home" in r_ficha.text
        assert "$ 39.990" in r_ficha.text


def test_demo_boutique_renderiza_otra_tienda_sin_tocar_codigo(tmp_path, monkeypatch):
    app = _crear_app_tenant(tmp_path, monkeypatch, config.TENANTS_DIR / "demo_boutique.json")
    with TestClient(app) as client:
        r_cfg = client.get("/api/tenant-config")
        assert r_cfg.status_code == 200
        cfg = r_cfg.json()
        assert cfg["branding"]["slug"] == "demo-boutique"
        assert cfg["branding"]["name"] == "Norte Sur Vestuario"
        assert cfg["pricing"]["roundingRule"] == "standard"
        assert cfg["variants"]["mode"] == "free"
        assert cfg["features"]["externalWebLookup"]["enabled"] is False

        r_manifest = client.get("/manifest.webmanifest")
        assert r_manifest.status_code == 200
        manifest = r_manifest.json()
        assert manifest["short_name"] == "Norte Sur"
        assert manifest["theme_color"] == "#1D5B79"

        assert tenant.calcular_precio_oferta(50000, 20) == 40000
        assert tenant.formatear_variante("M") == "M"
        assert tenant.formatear_variante("King") == "King"

        r_login = client.post("/api/login", json={"clave": "clave-admin", "alias": "Dueño"})
        assert r_login.status_code == 200
        r_add = client.post(
            "/api/catalogo/manual",
            json={
                "nombre": "Chaqueta Impermeable Austral",
                "categoria": "Abrigos",
                "plaza_codigo": "M",
                "precio_normal": 50000,
                "descuento": 20,
            },
        )
        assert r_add.status_code == 200
        sku = r_add.json()["sku"]

        r_cat = client.get("/api/catalog")
        assert r_cat.status_code == 200
        data_cat = r_cat.json()
        assert data_cat["meta"]["store"] == "Norte Sur Vestuario"
        assert data_cat["meta"]["tenantSlug"] == "demo-boutique"
        assert data_cat["meta"]["roundingRule"] == "standard"
        prod = data_cat["products"][0]
        assert prod["brand"] == "Norte Sur"
        assert prod["variants"][0]["size"] == "M"
        assert prod["variants"][0]["promoPrice"] == 40000

        r_ficha = client.get(f"/p/{sku}")
        assert r_ficha.status_code == 200
        html_ficha = r_ficha.text
        assert "Norte Sur Vestuario" in html_ficha
        assert "#1D5B79" in html_ficha
        assert "$ 40.000" in html_ficha
        assert ">M<" in html_ficha
        assert "Cannon" not in html_ficha

        r_sync_status = client.get("/api/sync/status")
        assert r_sync_status.status_code == 200
        assert r_sync_status.json()["enabled"] is False
        assert r_sync_status.json()["status"] == "disabled"

        assert client.get("/api/web?sku=TEST").status_code == 501
        assert client.post("/api/sync/cannon-web").status_code == 501

        r_dl = client.get("/api/admin/catalogo/descargar")
        assert r_dl.status_code == 200
        assert "Catalogo_demo-boutique_Actual.xlsx" in r_dl.headers.get("content-disposition", "")


def test_reglas_redondeo_adicionales():
    assert tenant.calcular_precio_oferta(10000, 15, {"pricing": {"roundingRule": "round_100"}}) == 8500
    assert tenant.calcular_precio_oferta(9999, 10, {"pricing": {"roundingRule": "round_10"}}) == 9000
    assert tenant.calcular_precio_oferta(50000, 0, {"pricing": {"roundingRule": "cannon_90"}}) == 50000
