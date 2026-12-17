package com.example.cannon;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Cliente de sincronización unificada contra Cannon Web (https://c.spirifly.app).
 * Reemplaza a Azure para compartir la misma base de datos SQLite entre Web y APK.
 */
public class CannonApiSyncManager {

    private static final String PREFS_NAME = "CannonPrefs";
    private static final String KEY_API_URL = "cannon_api_url";
    private static final String KEY_API_TOKEN = "cannon_api_token";
    private static final String KEY_API_ALIAS = "cannon_api_alias";
    private static final String KEY_API_ROL = "cannon_api_rol";
    private static final String KEY_LAST_SYNC = "cannon_api_last_sync";
    private static final String KEY_CAMPANA_ACTIVA = "cannon_campana_activa";
    private static final String KEY_CAMPANA_NOMBRE = "cannon_campana_nombre";
    private static final String KEY_CAMPANA_FIN = "cannon_campana_fin";
    private static final String KEY_WEB_CACHE_PREFIX = "cannon_web_cache_";

    private static final int TIMEOUT_MS = 12000;
    private static final int MAX_JSON_CHARS = 15 * 1024 * 1024;
    public static final String DEFAULT_API_URL =
            BuildConfig.CANNON_API_BASE_URL != null && !BuildConfig.CANNON_API_BASE_URL.isEmpty()
                    ? BuildConfig.CANNON_API_BASE_URL
                    : "https://c.spirifly.app";

    public static class CampanaInfo {
        public final boolean activa;
        public final String nombre;
        public final String fin; // yyyy-MM-dd o vacío

        public CampanaInfo(boolean activa, String nombre, String fin) {
            this.activa = activa;
            this.nombre = nombre != null ? nombre : "";
            this.fin = fin != null ? fin.trim() : "";
        }

        public boolean estaVigenteHoy() {
            if (!activa || fin.isEmpty()) return false;
            String hoy = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
            return hoy.compareTo(fin) <= 0;
        }
    }

    public interface LoginCallback {
        void onIniciando();
        void onSuccess(String alias, String rol);
        void onError(String mensajeError, boolean esErrorConexion);
    }

    public interface SyncCallback {
        void onIniciando();
        void onSuccess(
                HashMap<String, HashMap<String, Double>> precios,
                HashMap<String, Double> descuentos,
                HashMap<String, HashMap<String, Double>> descuentosPorPlaza,
                HashMap<String, ExcelCatalogParser.SkuInfo> skuMap,
                CampanaInfo campana,
                String horaSync);
        void onSesionRequerida(String motivo);
        void onError(String mensajeError, boolean esErrorConexion);
    }

    public interface ManualUploadCallback {
        void onSuccess(String skuGenerado);
        void onError(String detalle);
    }

    private final Context context;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    public CannonApiSyncManager(Context context) {
        this.context = context.getApplicationContext();
    }

    public String getBaseUrl() {
        SharedPreferences sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String url = sp.getString(KEY_API_URL, "");
        if (url == null || url.trim().isEmpty()) {
            return DEFAULT_API_URL;
        }
        String clean = url.trim();
        while (clean.endsWith("/")) {
            clean = clean.substring(0, clean.length() - 1);
        }
        return clean;
    }

    public void guardarBaseUrl(String url) {
        String clean = url != null ? url.trim() : DEFAULT_API_URL;
        while (clean.endsWith("/")) {
            clean = clean.substring(0, clean.length() - 1);
        }
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_API_URL, clean)
                .apply();
    }

    public String getToken() {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_API_TOKEN, "");
    }

    public boolean tieneSesion() {
        String t = getToken();
        return t != null && !t.isEmpty();
    }

    public String getAlias() {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_API_ALIAS, "");
    }

    public String getRol() {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_API_ROL, "usuario");
    }

    public boolean esAdmin() {
        return tieneSesion() && "admin".equalsIgnoreCase(getRol());
    }

    public String getUltimaSincronizacion() {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_LAST_SYNC, "");
    }

    public void limpiarSesion() {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .remove(KEY_API_TOKEN)
                .remove(KEY_API_ROL)
                .apply();
    }

    public CampanaInfo getCampanaInfo() {
        SharedPreferences sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean activa = sp.getBoolean(KEY_CAMPANA_ACTIVA, false);
        String nombre = sp.getString(KEY_CAMPANA_NOMBRE, "");
        String fin = sp.getString(KEY_CAMPANA_FIN, "");
        return new CampanaInfo(activa, nombre, fin);
    }

    /**
     * Regla de vigencia compartida con Cannon Web:
     * 1. Si hay campaña activa con fecha de término (ej. 2026-12-31) y hoy <= fin:
     *    los precios del catálogo/caché se consideran vigentes sin consultar cannonhome.cl.
     * 2. Si NO hay fecha de término de promoción:
     *    los descuentos duran de Lunes a Jueves (si fue validado entre Lun-Jue de esta semana, está vigente).
     *    Desde Viernes a Domingo vence el ciclo Lun-Jue y vuelve a validar.
     */
    public boolean debeConsultarWebAutomaticamente(String sku, boolean existeEnCatalogo) {
        if (!existeEnCatalogo) {
            return true;
        }
        CampanaInfo campana = getCampanaInfo();
        String hoyStr = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());

        if (campana.activa && !campana.fin.isEmpty() && hoyStr.compareTo(campana.fin) <= 0) {
            return false;
        }

        if (sku == null || sku.trim().isEmpty()) {
            return true;
        }

        SharedPreferences sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String ultimaFecha = sp.getString(KEY_WEB_CACHE_PREFIX + sku.trim().toUpperCase(Locale.ROOT), "");
        if (ultimaFecha == null || ultimaFecha.isEmpty()) {
            return true;
        }

        // Si ya pasó la fecha de campaña y la validación era de durante/antes de la campaña, revalidar
        if (!campana.fin.isEmpty() && hoyStr.compareTo(campana.fin) > 0 && ultimaFecha.compareTo(campana.fin) <= 0) {
            return true;
        }

        // Regla Lunes a Jueves cuando no hay fecha de término vigente
        Calendar calHoy = Calendar.getInstance();
        int dow = calHoy.get(Calendar.DAY_OF_WEEK); // Sun=1, Mon=2..Thu=5, Fri=6, Sat=7
        if (dow >= Calendar.MONDAY && dow <= Calendar.THURSDAY) {
            Calendar calLunes = (Calendar) calHoy.clone();
            calLunes.set(Calendar.DAY_OF_WEEK, Calendar.MONDAY);
            String lunesStr = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(calLunes.getTime());
            return ultimaFecha.compareTo(lunesStr) < 0;
        }

        // Viernes a Domingo: vence lo validado en Lun-Jue; solo vigente si ya se validó hoy
        return !ultimaFecha.equals(hoyStr);
    }

    public void registrarValidacionWebHoy(String sku) {
        if (sku == null || sku.trim().isEmpty()) return;
        String hoyStr = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_WEB_CACHE_PREFIX + sku.trim().toUpperCase(Locale.ROOT), hoyStr)
                .apply();
    }

    public void login(String alias, String clave, LoginCallback callback) {
        final String aliasLimpio = alias != null ? alias.trim() : "";
        final String claveLimpia = clave != null ? clave.trim() : "";
        if (aliasLimpio.isEmpty() || claveLimpia.isEmpty()) {
            if (callback != null) {
                callback.onError("Ingresa tu nombre/alias y la clave compartida.", false);
            }
            return;
        }
        if (callback != null) {
            callback.onIniciando();
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(getBaseUrl() + "/api/login");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(TIMEOUT_MS);
                conn.setReadTimeout(TIMEOUT_MS);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                conn.setRequestProperty("Accept", "application/json");

                JSONObject payload = new JSONObject();
                payload.put("alias", aliasLimpio);
                payload.put("clave", claveLimpia);

                byte[] body = payload.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body);
                }

                int code = conn.getResponseCode();
                String respStr = leerStream(code >= 400 ? conn.getErrorStream() : conn.getInputStream());

                if (code == 200) {
                    JSONObject obj = new JSONObject(respStr);
                    String token = obj.optString("token", "");
                    String rol = obj.optString("rol", "usuario");
                    if (token.isEmpty()) {
                        mainHandler.post(() -> {
                            if (callback != null) callback.onError("El servidor no devolvió token de sesión.", false);
                        });
                        return;
                    }
                    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                            .edit()
                            .putString(KEY_API_TOKEN, token)
                            .putString(KEY_API_ALIAS, aliasLimpio)
                            .putString(KEY_API_ROL, rol)
                            .apply();
                    mainHandler.post(() -> {
                        if (callback != null) callback.onSuccess(aliasLimpio, rol);
                    });
                } else {
                    String detalle = "Clave incorrecta o error HTTP " + code;
                    try {
                        JSONObject errObj = new JSONObject(respStr);
                        if (errObj.has("detail")) {
                            detalle = errObj.getString("detail");
                        }
                    } catch (Exception ignored) {}
                    final String msg = detalle;
                    mainHandler.post(() -> {
                        if (callback != null) callback.onError(msg, false);
                    });
                }
            } catch (Exception e) {
                final String msg = "Sin conexión con " + getBaseUrl();
                mainHandler.post(() -> {
                    if (callback != null) callback.onError(msg, true);
                });
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    public void sincronizar(SyncCallback callback) {
        String token = getToken();
        if (token == null || token.isEmpty()) {
            if (callback != null) {
                callback.onSesionRequerida("Inicia sesión con la clave compartida para sincronizar.");
            }
            return;
        }
        String baseUrl = getBaseUrl();
        if (!baseUrl.toLowerCase(Locale.ROOT).startsWith("https://")) {
            if (callback != null) {
                callback.onError("Seguridad: La URL debe utilizar HTTPS.", false);
            }
            return;
        }

        if (callback != null) {
            callback.onIniciando();
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(baseUrl + "/api/catalogo");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(TIMEOUT_MS);
                conn.setReadTimeout(20000);
                conn.setRequestProperty("Accept", "application/json");
                conn.setRequestProperty("Authorization", "Bearer " + token);

                int code = conn.getResponseCode();
                if (code == 401 || code == 403) {
                    limpiarSesion();
                    mainHandler.post(() -> {
                        if (callback != null) {
                            callback.onSesionRequerida("Tu sesión expiró o la clave fue rotada. Vuelve a ingresar.");
                        }
                    });
                    return;
                }
                if (code != 200) {
                    final int c = code;
                    mainHandler.post(() -> {
                        if (callback != null) callback.onError("Error del servidor (HTTP " + c + ")", false);
                    });
                    return;
                }

                String jsonStr = leerStream(conn.getInputStream());
                JSONObject root = new JSONObject(jsonStr);

                JSONObject campObj = root.optJSONObject("campana");
                boolean campActiva = campObj != null && campObj.optBoolean("activa", false);
                String campNombre = campObj != null ? campObj.optString("nombre", "") : "";
                String campFin = campObj != null ? campObj.optString("fin", "") : "";
                final CampanaInfo campana = new CampanaInfo(campActiva, campNombre, campFin);

                HashMap<String, HashMap<String, Double>> precios = new HashMap<>();
                HashMap<String, Double> descuentos = new HashMap<>();
                HashMap<String, HashMap<String, Double>> descuentosPorPlaza = new HashMap<>();
                HashMap<String, ExcelCatalogParser.SkuInfo> skuMap = new HashMap<>();

                JSONArray productos = root.optJSONArray("productos");
                if (productos != null) {
                    for (int i = 0; i < productos.length(); i++) {
                        JSONObject prod = productos.getJSONObject(i);
                        String nombre = prod.optString("nombre", "").trim();
                        if (nombre.isEmpty()) continue;

                        JSONArray plazasArr = prod.optJSONArray("plazas");
                        if (plazasArr == null || plazasArr.length() == 0) continue;

                        HashMap<String, Double> mapPlazas = precios.get(nombre);
                        if (mapPlazas == null) {
                            mapPlazas = new HashMap<>();
                            precios.put(nombre, mapPlazas);
                        }
                        HashMap<String, Double> mapDctoPlazas = descuentosPorPlaza.get(nombre);
                        if (mapDctoPlazas == null) {
                            mapDctoPlazas = new HashMap<>();
                            descuentosPorPlaza.put(nombre, mapDctoPlazas);
                        }

                        double primerDcto = 0.0;
                        boolean primerSet = false;

                        for (int j = 0; j < plazasArr.length(); j++) {
                            JSONObject pObj = plazasArr.getJSONObject(j);
                            String sku = pObj.optString("sku", "").trim().toUpperCase(Locale.ROOT);
                            String plaza = pObj.optString("plaza", "").trim();
                            if (plaza.isEmpty()) {
                                plaza = pObj.optString("plaza_codigo", "Única").trim();
                            }
                            if (plaza.isEmpty()) plaza = "Única";

                            double precioNormal = pObj.optDouble("precio_normal", 0.0);
                            double dcto = pObj.optDouble("descuento", 0.0);
                            if (precioNormal <= 0.0) continue;

                            mapPlazas.put(plaza, precioNormal);
                            mapDctoPlazas.put(plaza, Math.max(0.0, Math.min(100.0, dcto)));
                            if (!primerSet) {
                                primerDcto = dcto;
                                primerSet = true;
                            }
                            if (!sku.isEmpty()) {
                                String imageUrl = pObj.optString("image_url", "").trim();
                                skuMap.put(sku, new ExcelCatalogParser.SkuInfo(nombre, plaza, imageUrl));
                            }
                        }

                        if (!mapPlazas.isEmpty()) {
                            descuentos.put(nombre, Math.max(0.0, Math.min(100.0, primerDcto)));
                        } else {
                            precios.remove(nombre);
                            descuentosPorPlaza.remove(nombre);
                        }
                    }
                }

                String horaSync = new SimpleDateFormat("dd/MM HH:mm", Locale.getDefault()).format(new Date());
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                        .edit()
                        .putString(KEY_LAST_SYNC, horaSync)
                        .putBoolean(KEY_CAMPANA_ACTIVA, campana.activa)
                        .putString(KEY_CAMPANA_NOMBRE, campana.nombre)
                        .putString(KEY_CAMPANA_FIN, campana.fin)
                        .apply();

                mainHandler.post(() -> {
                    if (callback != null) {
                        callback.onSuccess(precios, descuentos, descuentosPorPlaza, skuMap, campana, horaSync);
                    }
                });
            } catch (Exception e) {
                final String msg = e.getMessage() != null ? e.getMessage() : "Error de conexión";
                mainHandler.post(() -> {
                    if (callback != null) callback.onError(msg, true);
                });
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    public void subirProductoManual(
            String nombre,
            String categoria,
            String plazaCodigo,
            double precioNormal,
            double descuento,
            ManualUploadCallback callback) {
        String token = getToken();
        if (token == null || token.isEmpty()) {
            if (callback != null) callback.onError("Sin sesión activa en Cannon Web");
            return;
        }
        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(getBaseUrl() + "/api/catalogo/manual");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(TIMEOUT_MS);
                conn.setReadTimeout(TIMEOUT_MS);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                conn.setRequestProperty("Accept", "application/json");
                conn.setRequestProperty("Authorization", "Bearer " + token);

                JSONObject payload = new JSONObject();
                payload.put("nombre", nombre);
                payload.put("categoria", categoria != null && !categoria.isEmpty() ? categoria : "Otros");
                payload.put("plaza_codigo", plazaCodigo != null && !plazaCodigo.isEmpty() ? plazaCodigo : "Única");
                payload.put("precio_normal", precioNormal);
                payload.put("descuento", descuento);

                byte[] body = payload.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body);
                }

                int code = conn.getResponseCode();
                String respStr = leerStream(code >= 400 ? conn.getErrorStream() : conn.getInputStream());
                if (code == 200) {
                    JSONObject obj = new JSONObject(respStr);
                    String sku = obj.optString("sku", "");
                    mainHandler.post(() -> {
                        if (callback != null) callback.onSuccess(sku);
                    });
                } else {
                    mainHandler.post(() -> {
                        if (callback != null) callback.onError("HTTP " + code);
                    });
                }
            } catch (Exception e) {
                mainHandler.post(() -> {
                    if (callback != null) callback.onError("Sin conexión con Cannon Web");
                });
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    public interface JsonCallback {
        void onSuccess(JSONObject data);
        void onError(String detalle);
    }

    public void verificarRolActual(JsonCallback callback) {
        ejecutarJsonRequest("GET", "/api/me", null, new JsonCallback() {
            @Override
            public void onSuccess(JSONObject data) {
                String rol = data.optString("rol", "usuario");
                String alias = data.optString("alias", "");
                SharedPreferences.Editor ed = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit();
                ed.putString(KEY_API_ROL, rol);
                if (!alias.isEmpty()) ed.putString(KEY_API_ALIAS, alias);
                ed.apply();
                if (callback != null) callback.onSuccess(data);
            }

            @Override
            public void onError(String detalle) {
                if (callback != null) callback.onError(detalle);
            }
        });
    }

    public void obtenerCampanaAdmin(JsonCallback cb) {
        ejecutarJsonRequest("GET", "/api/admin/campana", null, cb);
    }

    public void guardarCampanaAdmin(boolean activa, String nombre, String fin, JsonCallback cb) {
        try {
            JSONObject body = new JSONObject();
            body.put("campana_activa", activa);
            body.put("campana_nombre", nombre != null ? nombre.trim() : "");
            body.put("campana_fin", fin != null ? fin.trim() : "");
            if (activa && fin != null && !fin.trim().isEmpty()) {
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                        .edit()
                        .putBoolean(KEY_CAMPANA_ACTIVA, true)
                        .putString(KEY_CAMPANA_NOMBRE, nombre != null ? nombre.trim() : "")
                        .putString(KEY_CAMPANA_FIN, fin.trim())
                        .apply();
            } else if (!activa) {
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                        .edit()
                        .putBoolean(KEY_CAMPANA_ACTIVA, false)
                        .apply();
            }
            ejecutarJsonRequest("POST", "/api/admin/campana", body, cb);
        } catch (Exception e) {
            if (cb != null) cb.onError(e.getMessage());
        }
    }

    public void listarRevisionAdmin(JsonCallback cb) {
        ejecutarJsonRequest("GET", "/api/admin/revision", null, cb);
    }

    public void resolverRevisionAdmin(String sku, String accion, JsonCallback cb) {
        try {
            JSONObject body = new JSONObject();
            body.put("accion", accion);
            ejecutarJsonRequest("POST", "/api/admin/revision/" + sku, body, cb);
        } catch (Exception e) {
            if (cb != null) cb.onError(e.getMessage());
        }
    }

    public void listarSesionesAdmin(JsonCallback cb) {
        ejecutarJsonRequest("GET", "/api/admin/sesiones", null, cb);
    }

    public void expulsarSesionAdmin(String sesionId, JsonCallback cb) {
        ejecutarJsonRequest("DELETE", "/api/admin/sesiones/" + sesionId, null, cb);
    }

    public void obtenerClaveActualAdmin(JsonCallback cb) {
        ejecutarJsonRequest("GET", "/api/admin/clave-actual", null, cb);
    }

    public void rotarClaveAdmin(String nuevaClave, JsonCallback cb) {
        try {
            JSONObject body = new JSONObject();
            body.put("nueva_clave", nuevaClave);
            ejecutarJsonRequest("POST", "/api/admin/rotar-clave", body, cb);
        } catch (Exception e) {
            if (cb != null) cb.onError(e.getMessage());
        }
    }

    public void obtenerHistorialWebAdmin(JsonCallback cb) {
        ejecutarJsonRequest("GET", "/api/admin/historial-web", null, cb);
    }

    public void subirExcelAdmin(String nombreArchivo, byte[] bytesExcel, JsonCallback cb) {
        String token = getToken();
        if (token == null || token.isEmpty()) {
            if (cb != null) cb.onError("Sin sesión activa");
            return;
        }
        executor.execute(() -> {
            HttpURLConnection conn = null;
            String boundary = "----CannonExcelBoundary" + System.currentTimeMillis();
            try {
                URL url = new URL(getBaseUrl() + "/api/admin/catalogo");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(TIMEOUT_MS);
                conn.setReadTimeout(30000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);

                String safeName = (nombreArchivo != null && !nombreArchivo.isEmpty()) ? nombreArchivo : "catalogo.xlsx";
                String header = "--" + boundary + "\r\n"
                        + "Content-Disposition: form-data; name=\"archivo\"; filename=\"" + safeName + "\"\r\n"
                        + "Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n";
                String footer = "\r\n--" + boundary + "--\r\n";

                try (OutputStream os = conn.getOutputStream()) {
                    os.write(header.getBytes(StandardCharsets.UTF_8));
                    os.write(bytesExcel);
                    os.write(footer.getBytes(StandardCharsets.UTF_8));
                }

                int code = conn.getResponseCode();
                String resp = leerStream(code >= 400 ? conn.getErrorStream() : conn.getInputStream());
                if (code == 200) {
                    JSONObject obj = new JSONObject(resp);
                    mainHandler.post(() -> {
                        if (cb != null) cb.onSuccess(obj);
                    });
                } else {
                    String err = extraerDetalleError(resp, "HTTP " + code);
                    mainHandler.post(() -> {
                        if (cb != null) cb.onError(err);
                    });
                }
            } catch (Exception e) {
                final String msg = e.getMessage() != null ? e.getMessage() : "Error subiendo Excel";
                mainHandler.post(() -> {
                    if (cb != null) cb.onError(msg);
                });
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private void ejecutarJsonRequest(String method, String path, JSONObject body, JsonCallback cb) {
        String token = getToken();
        if (token == null || token.isEmpty()) {
            if (cb != null) cb.onError("Sin sesión activa");
            return;
        }
        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(getBaseUrl() + path);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod(method);
                conn.setConnectTimeout(TIMEOUT_MS);
                conn.setReadTimeout(TIMEOUT_MS);
                conn.setRequestProperty("Accept", "application/json");
                conn.setRequestProperty("Authorization", "Bearer " + token);

                if (body != null) {
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                    byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(bytes);
                    }
                }

                int code = conn.getResponseCode();
                String resp = leerStream(code >= 400 ? conn.getErrorStream() : conn.getInputStream());
                if (code >= 200 && code < 300) {
                    JSONObject obj = resp.isEmpty() ? new JSONObject() : new JSONObject(resp);
                    mainHandler.post(() -> {
                        if (cb != null) cb.onSuccess(obj);
                    });
                } else {
                    String err = extraerDetalleError(resp, "HTTP " + code);
                    mainHandler.post(() -> {
                        if (cb != null) cb.onError(err);
                    });
                }
            } catch (Exception e) {
                final String msg = e.getMessage() != null ? e.getMessage() : "Sin conexión con Cannon Web";
                mainHandler.post(() -> {
                    if (cb != null) cb.onError(msg);
                });
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private static String extraerDetalleError(String respStr, String fallback) {
        try {
            JSONObject obj = new JSONObject(respStr);
            if (obj.has("detail")) return obj.getString("detail");
        } catch (Exception ignored) {}
        return fallback;
    }

    public void guardarImagenEnServidor(String sku, String imageUrl) {
        final String skuClean = sku != null ? sku.trim().toUpperCase(Locale.ROOT) : "";
        final String urlClean = imageUrl != null ? imageUrl.trim() : "";
        if (skuClean.isEmpty() || urlClean.isEmpty()) return;
        final String token = getToken();
        if (token.isEmpty()) return;

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(getBaseUrl() + "/api/catalogo/imagen");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(TIMEOUT_MS);
                conn.setReadTimeout(TIMEOUT_MS);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                conn.setRequestProperty("Authorization", "Bearer " + token);

                JSONObject payload = new JSONObject();
                payload.put("sku", skuClean);
                payload.put("image_url", urlClean);
                byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    public void shutdown() {
        executor.shutdownNow();
    }

    private static String leerStream(InputStream is) throws Exception {
        if (is == null) return "";
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                if (sb.length() + line.length() > MAX_JSON_CHARS) {
                    throw new IllegalStateException("La respuesta excede el tamaño máximo permitido");
                }
                sb.append(line);
            }
            return sb.toString();
        }
    }
}
