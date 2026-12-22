import copy
import json
import os
from pathlib import Path

from app import config

DEFAULT_TENANT_CONFIG = {
    "branding": {
        "slug": "cannon",
        "name": "Cannon Home",
        "shortName": "Cannon",
        "brandName": "Cannon",
        "branch": "Mall Florida Center",
        "branchShort": "Florida Center",
        "tagline": "Consulta de Precios",
        "clientNotice": "Precios vigentes hoy en Cannon Home · Mall Florida Center · Sujeto a disponibilidad en sala.",
        "fichaFooter": "Confirmar precios en caja",
        "posterLogoUrl": "/static/logo-cartel.png",
        "downloadFilename": "Catalogo_Cannon_Actual.xlsx",
    },
    "pwa": {
        "name": "Cannon Web — Cotizador",
        "shortName": "Cannon",
        "description": "Cotizador y catálogo comercial Cannon",
        "themeColor": "#8B2635",
        "manifestThemeColor": "#1b4d89",
        "backgroundColor": "#f6f8fc",
    },
    "theme": {
        "primaryLight": "#A6192E",
        "primaryDark": "#D94457",
        "primaryHoverLight": "#8E1426",
        "primaryHoverDark": "#E5586A",
        "primaryContainerLight": "#FCE8EB",
        "primaryContainerDark": "#5D1924",
        "onPrimaryContainerLight": "#72101F",
        "onPrimaryContainerDark": "#FFDADF",
        "fichaPrimary": "#0f2d52",
        "fichaTitle": "#0c2340",
        "fichaAccent": "#1f4e79",
        "fichaBadge": "#c00000",
    },
    "currency": {
        "code": "CLP",
        "symbol": "$",
        "thousandsSeparator": ".",
        "spaceAfterSymbol": True,
    },
    "pricing": {
        "roundingRule": "cannon_90",
        "storeSourceLabel": "Navidad",
        "webSourceLabel": "Solo Web",
    },
    "variants": {
        "mode": "plazas",
        "defaultLabel": "Única",
        "order": {
            "1.0": 1,
            "1.5": 2,
            "2.0": 3,
            "2.5": 4,
            "3.0": 5,
            "40x60": 10,
            "50x70": 11,
            "50x90": 12,
            "Visita": 20,
            "Mano": 21,
            "Baño": 22,
            "Sábana": 23,
            "Sábana Baño": 24,
            "Única": 99,
        },
        "aliases": {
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
        },
    },
    "signs": {
        "defaultHeaderLine1": "ESTA NAVIDAD",
        "defaultHeaderLine2": "REGALA CANNON",
        "defaultBrandSubtitle": "Cannon Home",
        "qrTitle": "ESCANEA EL QR",
        "qrSubtitle": "Y CONSULTA TU PRECIO",
        "qrFooter": "con el código de barra del producto.",
        "footerNote": "CONFIRMAR PRECIOS EN CAJA",
    },
    "catalog": {
        "preferredSheetNames": ["Catálogo Cannon", "Resumen General"],
        "defaultProductFallback": "Producto Cannon Home",
    },
    "features": {
        "externalWebLookup": {
            "enabled": True,
            "provider": "cannonhome",
            "label": "cannonhome.cl",
            "searchUrlTemplate": "https://cannonhome.cl/catalogsearch/result/?q={sku}",
        },
        "storeStock": True,
        "campaignMode": True,
        "signs": True,
    },
}

# Se reemplazan estos diccionarios completos cuando el JSON de tienda los define
_REPLACE_KEYS = {"order", "aliases", "preferredSheetNames"}
_tenant_cache = {"key": None, "config": None}


def _deep_merge(base, override):
    resultado = copy.deepcopy(base)
    if not isinstance(override, dict):
        return resultado
    for k, v in override.items():
        if k in _REPLACE_KEYS:
            resultado[k] = copy.deepcopy(v)
        elif isinstance(v, dict) and isinstance(resultado.get(k), dict):
            resultado[k] = _deep_merge(resultado[k], v)
        else:
            resultado[k] = copy.deepcopy(v)
    return resultado


def _resolver_ruta_tenant(path=None):
    if path:
        return Path(path)
    env_path = os.getenv("TENANT_CONFIG_PATH")
    if env_path:
        return Path(env_path)
    return Path(config.TENANT_CONFIG_PATH)


def load_tenant_config(path=None):
    """Carga y cachea la configuración de la tienda activa según ruta y mtime."""
    ruta = _resolver_ruta_tenant(path)
    if not ruta.is_file():
        return copy.deepcopy(DEFAULT_TENANT_CONFIG)

    stat = ruta.stat()
    cache_key = (str(ruta.resolve()), stat.st_mtime_ns)
    if _tenant_cache["key"] == cache_key and _tenant_cache["config"] is not None:
        return copy.deepcopy(_tenant_cache["config"])

    data = json.loads(ruta.read_text(encoding="utf-8"))
    merged = _deep_merge(DEFAULT_TENANT_CONFIG, data)
    _tenant_cache["key"] = cache_key
    _tenant_cache["config"] = merged
    return copy.deepcopy(merged)


def get_public_tenant_config(tenant_cfg=None):
    cfg = copy.deepcopy(tenant_cfg) if tenant_cfg is not None else load_tenant_config()
    cfg["publicBaseUrl"] = config.PUBLIC_BASE_URL
    return cfg


def calcular_precio_oferta(precio_normal, descuento, tenant_cfg=None):
    if not descuento or descuento <= 0:
        return int(round(float(precio_normal)))
    cfg = tenant_cfg if tenant_cfg is not None else load_tenant_config()
    raw = float(precio_normal) * (1.0 - (float(descuento) / 100.0))
    rule = str(cfg.get("pricing", {}).get("roundingRule") or "standard").strip().lower()
    if rule == "cannon_90":
        return max(0, int(round(raw / 100.0) * 100 - 10))
    if rule == "round_100":
        return max(0, int(round(raw / 100.0) * 100))
    if rule == "round_10":
        return max(0, int(round(raw / 10.0) * 10))
    return max(0, int(round(raw)))


def formatear_variante(codigo, tenant_cfg=None):
    cfg = tenant_cfg if tenant_cfg is not None else load_tenant_config()
    variants = cfg.get("variants", {})
    raw = str(codigo or "").strip()
    if not raw:
        return variants.get("defaultLabel") or "Única"
    clave = " ".join(raw.lower().split())
    aliases = variants.get("aliases") or {}
    if clave in aliases:
        return aliases[clave]
    return raw


def ordenar_variante_peso(codigo, tenant_cfg=None):
    cfg = tenant_cfg if tenant_cfg is not None else load_tenant_config()
    order_map = cfg.get("variants", {}).get("order") or {}
    return order_map.get(str(codigo or "").strip(), 50)


def formatear_moneda(valor, tenant_cfg=None):
    cfg = tenant_cfg if tenant_cfg is not None else load_tenant_config()
    currency = cfg.get("currency", {})
    symbol = currency.get("symbol", "$")
    sep = currency.get("thousandsSeparator", ".")
    space = " " if currency.get("spaceAfterSymbol", True) else ""
    numero = f"{int(round(valor)):,}".replace(",", sep)
    return f"{symbol}{space}{numero}"


def external_web_enabled(tenant_cfg=None):
    cfg = tenant_cfg if tenant_cfg is not None else load_tenant_config()
    return bool(cfg.get("features", {}).get("externalWebLookup", {}).get("enabled", False))
