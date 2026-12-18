package com.example.cannon;

import android.app.DatePickerDialog;
import android.app.Dialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.LayoutInflater;
import android.view.MenuItem;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.widget.ArrayAdapter;
import android.widget.AutoCompleteTextView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import com.bumptech.glide.Glide;
import com.bumptech.glide.load.engine.DiskCacheStrategy;
import com.bumptech.glide.load.resource.drawable.DrawableTransitionOptions;
import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.google.android.material.bottomsheet.BottomSheetBehavior;
import com.google.android.material.bottomsheet.BottomSheetDialog;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.chip.Chip;
import com.google.android.material.chip.ChipGroup;
import com.google.android.material.floatingactionbutton.ExtendedFloatingActionButton;
import com.google.android.material.imageview.ShapeableImageView;
import com.google.android.material.materialswitch.MaterialSwitch;
import com.google.android.material.textfield.TextInputEditText;
import com.google.android.material.textfield.TextInputLayout;
import com.journeyapps.barcodescanner.ScanContract;
import com.journeyapps.barcodescanner.ScanOptions;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

public class MainActivity extends AppCompatActivity {

    // Capas modulares de Datos, Red y Negocio
    private CatalogRepository repository;
    private CannonApiSyncManager syncManager;
    private CannonWebClient webClient;

    // Vistas principales
    private View layoutHeader, scrollCotizador, layoutCatalogo, layoutAdmin;
    private TextView tvHeaderSubtitulo, tvEstadoNube;
    private BottomNavigationView bottomNavigation;
    private ExtendedFloatingActionButton fabAgregarProducto;
    private MaterialButton btnSincronizarNube;
    private MaterialButton btnEscanearSku, btnEscanearSkuCatalogo;
    private TextInputEditText pendingDialogSkuTarget = null;

    // Vistas Admin
    private MaterialSwitch switchAdminCampanaFecha;
    private TextInputLayout tilAdminCampNombre, tilAdminCampFin;
    private TextInputEditText etAdminCampNombre, etAdminCampFin, etAdminNuevaClave;
    private MaterialButton btnAdminRefrescar, btnAdminGuardarCampana, btnAdminSubirExcel, btnAdminRotarClave;
    private TextView tvAdminRevisionTitulo, tvAdminWebResumen, tvAdminClaveActual;
    private LinearLayout layoutAdminRevisionList, layoutAdminSesionesList;

    private final ActivityResultLauncher<String[]> excelPickerLauncher = registerForActivityResult(
            new ActivityResultContracts.OpenDocument(),
            uri -> {
                if (uri != null) {
                    subirExcelDesdeUri(uri);
                }
            }
    );

    // Lanzador del Escáner de Códigos de Barras / QR con Cámara
    private final ActivityResultLauncher<ScanOptions> barcodeLauncher = registerForActivityResult(
            new ScanContract(),
            result -> {
                if (result.getContents() != null) {
                    String skuEscaneado = result.getContents().trim().toUpperCase(Locale.ROOT);
                    if (pendingDialogSkuTarget != null) {
                        TextInputEditText target = pendingDialogSkuTarget;
                        pendingDialogSkuTarget = null;
                        target.setText(skuEscaneado);
                        if (target.getText() != null) {
                            target.setSelection(target.getText().length());
                        }
                        Toast.makeText(this, "SKU escaneado: " + skuEscaneado, Toast.LENGTH_SHORT).show();
                    } else {
                        procesarSkuEscaneado(skuEscaneado);
                    }
                } else {
                    pendingDialogSkuTarget = null;
                }
            }
    );

    // Vistas Cotizador
    private AutoCompleteTextView autoProducto;
    private LinearLayout layoutSelectorPlaza;
    private ChipGroup chipGroupPlazas, chipGroupCategorias;
    private ShapeableImageView ivProductoResultado;
    private String imagenProductoActualUrl = "";
    private TextView tvResumenProducto, tvResumenPlaza, tvResumenSku, tvPrecioBase, tvBadgeDescuento, tvAhorro, tvPrecioFinal;
    private TextInputEditText etDescuento;
    private MaterialButton btnFijarDescuentoLocal;
    private MaterialButton btnVerTodosLosProductos, btnAgregarProductoCotizador, btnEditarProductoCotizador;

    // Vistas Comparativa Web (cannonhome.cl)
    private LinearLayout layoutComparativaWeb, layoutAccionesWeb;
    private TextView tvEstadoWeb, tvNombreWeb, tvCompSistemaFinal, tvCompSistemaDcto, tvCompSistemaNormal;
    private TextView tvCompWebFinal, tvCompWebDcto, tvCompWebNormal, tvCompDiferencia;
    private MaterialButton btnUsarDescuentoWeb, btnGuardarDescuentoWeb, btnVerEnWeb, btnRegistrarSkuDesdeWeb, btnConsultarWebManual;

    // Vistas Catálogo
    private RecyclerView rvCatalogo;
    private CatalogAdapter adapterCatalogo;
    private TextInputEditText etBuscarCatalogo;
    private TextView tvContadorProductos;

    // Estado actual de cotización
    private String productoSeleccionado = "";
    private String plazaSeleccionada = "";
    private String skuActivo = "";
    private double precioSeleccionado = 0.0;
    private String categoriaFiltroActual = "Todos";
    private boolean actualizandoControlesDescuento = false;
    private boolean modoSoloWeb = false;
    private long consultaWebSeq = 0L;
    private CannonWebClient.WebProductInfo ultimaInfoWeb = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView())
                .setAppearanceLightStatusBars(false);

        // Inicializar módulos de arquitectura
        repository = new CatalogRepository(this);
        syncManager = new CannonApiSyncManager(this);
        webClient = new CannonWebClient();

        inicializarVistas();
        configurarInsetsSistema();
        configurarNavegacion();
        configurarCotizador();
        configurarCatalogo();
        configurarFiltroCategorias();

        // Si ya hay sesión iniciada en Cannon Web, sincronización silenciosa de inicio y verificar rol
        if (syncManager.tieneSesion()) {
            syncManager.verificarRolActual(new CannonApiSyncManager.JsonCallback() {
                @Override
                public void onSuccess(JSONObject data) {
                    actualizarVisibilidadAdmin();
                }

                @Override
                public void onError(String detalle) { }
            });
            ejecutarSincronizacion(true);
        }
    }

    private void inicializarVistas() {
        layoutHeader = findViewById(R.id.layoutHeader);
        scrollCotizador = findViewById(R.id.scrollCotizador);
        layoutCatalogo = findViewById(R.id.layoutCatalogo);
        layoutAdmin = findViewById(R.id.layoutAdmin);
        tvHeaderSubtitulo = findViewById(R.id.tvHeaderSubtitulo);
        bottomNavigation = findViewById(R.id.bottomNavigation);
        fabAgregarProducto = findViewById(R.id.fabAgregarProducto);

        // Cotizador
        autoProducto = findViewById(R.id.autoCompleteProducto);
        layoutSelectorPlaza = findViewById(R.id.layoutSelectorPlaza);
        chipGroupPlazas = findViewById(R.id.chipGroupPlazas);
        chipGroupCategorias = findViewById(R.id.chipGroupCategorias);
        tvResumenProducto = findViewById(R.id.tvResumenProducto);
        ivProductoResultado = findViewById(R.id.ivProductoResultado);
        if (ivProductoResultado != null) {
            ivProductoResultado.setOnClickListener(v -> mostrarDialogoImagenProducto());
        }
        tvResumenPlaza = findViewById(R.id.tvResumenPlaza);
        tvResumenSku = findViewById(R.id.tvResumenSku);
        if (tvResumenSku != null) {
            tvResumenSku.setOnClickListener(v -> copiarSkuAlPortapapeles(skuActivo));
        }
        tvPrecioBase = findViewById(R.id.tvPrecioBase);
        tvBadgeDescuento = findViewById(R.id.tvBadgeDescuento);
        tvAhorro = findViewById(R.id.tvAhorro);
        tvPrecioFinal = findViewById(R.id.tvPrecioFinal);
        etDescuento = findViewById(R.id.etDescuento);
        btnFijarDescuentoLocal = findViewById(R.id.btnFijarDescuentoLocal);
        btnVerTodosLosProductos = findViewById(R.id.btnVerTodosLosProductos);
        btnAgregarProductoCotizador = findViewById(R.id.btnAgregarProductoCotizador);
        btnEditarProductoCotizador = findViewById(R.id.btnEditarProductoCotizador);
        btnEditarProductoCotizador.setVisibility(View.GONE);

        // Comparativa Web
        layoutComparativaWeb = findViewById(R.id.layoutComparativaWeb);
        layoutAccionesWeb = findViewById(R.id.layoutAccionesWeb);
        tvEstadoWeb = findViewById(R.id.tvEstadoWeb);
        tvNombreWeb = findViewById(R.id.tvNombreWeb);
        tvCompSistemaFinal = findViewById(R.id.tvCompSistemaFinal);
        tvCompSistemaDcto = findViewById(R.id.tvCompSistemaDcto);
        tvCompSistemaNormal = findViewById(R.id.tvCompSistemaNormal);
        tvCompWebFinal = findViewById(R.id.tvCompWebFinal);
        tvCompWebDcto = findViewById(R.id.tvCompWebDcto);
        tvCompWebNormal = findViewById(R.id.tvCompWebNormal);
        tvCompDiferencia = findViewById(R.id.tvCompDiferencia);
        btnUsarDescuentoWeb = findViewById(R.id.btnUsarDescuentoWeb);
        btnGuardarDescuentoWeb = findViewById(R.id.btnGuardarDescuentoWeb);
        btnVerEnWeb = findViewById(R.id.btnVerEnWeb);
        btnRegistrarSkuDesdeWeb = findViewById(R.id.btnRegistrarSkuDesdeWeb);
        btnConsultarWebManual = findViewById(R.id.btnConsultarWebManual);
        if (btnConsultarWebManual != null) {
            btnConsultarWebManual.setOnClickListener(v -> consultarWebEnVivo(true));
        }

        // Panel Admin
        switchAdminCampanaFecha = findViewById(R.id.switchAdminCampanaFecha);
        tilAdminCampNombre = findViewById(R.id.tilAdminCampNombre);
        tilAdminCampFin = findViewById(R.id.tilAdminCampFin);
        etAdminCampNombre = findViewById(R.id.etAdminCampNombre);
        etAdminCampFin = findViewById(R.id.etAdminCampFin);
        etAdminNuevaClave = findViewById(R.id.etAdminNuevaClave);
        btnAdminRefrescar = findViewById(R.id.btnAdminRefrescar);
        btnAdminGuardarCampana = findViewById(R.id.btnAdminGuardarCampana);
        btnAdminSubirExcel = findViewById(R.id.btnAdminSubirExcel);
        btnAdminRotarClave = findViewById(R.id.btnAdminRotarClave);
        tvAdminRevisionTitulo = findViewById(R.id.tvAdminRevisionTitulo);
        tvAdminWebResumen = findViewById(R.id.tvAdminWebResumen);
        tvAdminClaveActual = findViewById(R.id.tvAdminClaveActual);
        layoutAdminRevisionList = findViewById(R.id.layoutAdminRevisionList);
        layoutAdminSesionesList = findViewById(R.id.layoutAdminSesionesList);
        configurarPanelAdmin();

        // Catálogo
        rvCatalogo = findViewById(R.id.rvCatalogo);
        etBuscarCatalogo = findViewById(R.id.etBuscarCatalogo);
        tvContadorProductos = findViewById(R.id.tvContadorProductos);
        btnSincronizarNube = findViewById(R.id.btnSincronizarNube);
        tvEstadoNube = findViewById(R.id.tvEstadoNube);

        btnSincronizarNube.setOnClickListener(v -> ejecutarSincronizacion(false));
        btnSincronizarNube.setOnLongClickListener(v -> {
            mostrarDialogoLoginCannonWeb();
            return true;
        });
        if (tvEstadoWeb != null) {
            tvEstadoWeb.setOnClickListener(v -> consultarWebEnVivo(true));
        }
        actualizarEstadoNubeVisual();

        // Botones de Escaneo de SKU con Cámara
        btnEscanearSku = findViewById(R.id.btnEscanearSku);
        if (btnEscanearSku != null) {
            btnEscanearSku.setOnClickListener(v -> iniciarEscaneoCamara());
        }

        btnEscanearSkuCatalogo = findViewById(R.id.btnEscanearSkuCatalogo);
        if (btnEscanearSkuCatalogo != null) {
            btnEscanearSkuCatalogo.setOnClickListener(v -> iniciarEscaneoCamara());
        }

        fabAgregarProducto.setOnClickListener(v -> mostrarDialogoProducto(null, null));
    }

    private void configurarInsetsSistema() {
        if (layoutHeader != null) {
            final int baseTop = layoutHeader.getPaddingTop();
            final int baseBottom = layoutHeader.getPaddingBottom();
            final int baseLeft = layoutHeader.getPaddingLeft();
            final int baseRight = layoutHeader.getPaddingRight();
            ViewCompat.setOnApplyWindowInsetsListener(layoutHeader, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
                v.setPadding(baseLeft + bars.left, Math.max(baseTop, bars.top + 14), baseRight + bars.right, baseBottom);
                return windowInsets;
            });
        }
        if (bottomNavigation != null) {
            ViewCompat.setOnApplyWindowInsetsListener(bottomNavigation, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
                v.setPadding(bars.left, v.getPaddingTop(), bars.right, bars.bottom);
                return windowInsets;
            });
        }
    }

    private void configurarNavegacion() {
        actualizarVisibilidadAdmin();
        bottomNavigation.setOnItemSelectedListener(item -> {
            int id = item.getItemId();
            if (id == R.id.nav_calculator) {
                scrollCotizador.setVisibility(View.VISIBLE);
                layoutCatalogo.setVisibility(View.GONE);
                if (layoutAdmin != null) layoutAdmin.setVisibility(View.GONE);
                fabAgregarProducto.setVisibility(View.GONE);
                tvHeaderSubtitulo.setText("Cotizador Comercial");
                return true;
            } else if (id == R.id.nav_catalog) {
                scrollCotizador.setVisibility(View.GONE);
                layoutCatalogo.setVisibility(View.VISIBLE);
                if (layoutAdmin != null) layoutAdmin.setVisibility(View.GONE);
                fabAgregarProducto.setVisibility(View.VISIBLE);
                tvHeaderSubtitulo.setText("Catálogo de Productos");
                actualizarListaCatalogo();
                return true;
            } else if (id == R.id.nav_admin) {
                scrollCotizador.setVisibility(View.GONE);
                layoutCatalogo.setVisibility(View.GONE);
                if (layoutAdmin != null) layoutAdmin.setVisibility(View.VISIBLE);
                fabAgregarProducto.setVisibility(View.GONE);
                tvHeaderSubtitulo.setText("Panel Administrador");
                cargarPanelAdmin();
                return true;
            }
            return false;
        });
    }

    private void actualizarVisibilidadAdmin() {
        if (bottomNavigation == null || syncManager == null) return;
        MenuItem adminItem = bottomNavigation.getMenu().findItem(R.id.nav_admin);
        if (adminItem != null) {
            boolean esAdmin = syncManager.esAdmin();
            adminItem.setVisible(esAdmin);
            if (!esAdmin && bottomNavigation.getSelectedItemId() == R.id.nav_admin) {
                bottomNavigation.setSelectedItemId(R.id.nav_calculator);
            }
        }
    }

    private void configurarCotizador() {
        actualizarAdaptadorProductos();

        autoProducto.setThreshold(0);
        autoProducto.setOnClickListener(v -> autoProducto.showDropDown());
        autoProducto.setOnFocusChangeListener((v, hasFocus) -> {
            if (hasFocus) autoProducto.showDropDown();
        });

        autoProducto.setOnItemClickListener((parent, view, position, id) -> {
            String prod = (String) parent.getItemAtPosition(position);
            seleccionarProducto(prod);
            autoProducto.clearFocus();
            hideKeyboard();
        });

        btnVerTodosLosProductos.setOnClickListener(v -> bottomNavigation.setSelectedItemId(R.id.nav_catalog));
        btnAgregarProductoCotizador.setOnClickListener(v -> mostrarDialogoProducto(null, null));
        btnEditarProductoCotizador.setOnClickListener(v -> {
            if (modoSoloWeb) {
                abrirDialogoParaSkuEscaneado();
            } else if (productoSeleccionado != null && !productoSeleccionado.isEmpty()) {
                mostrarDialogoProducto(productoSeleccionado, plazaSeleccionada);
            }
        });
        if (btnRegistrarSkuDesdeWeb != null) {
            btnRegistrarSkuDesdeWeb.setOnClickListener(v -> abrirDialogoParaSkuEscaneado());
        }

        // Escucha cambios en el campo de descuento
        etDescuento.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                if (actualizandoControlesDescuento) return;
                calcularPrecioFinal();
            }
            @Override public void afterTextChanged(Editable s) {}
        });

        // Guardar descuento editado a mano para el producto/plaza actual
        if (btnFijarDescuentoLocal != null) {
            btnFijarDescuentoLocal.setOnClickListener(v -> guardarDescuentoActualManual(obtenerDescuentoActualInput()));
        }

        // Chips rápidos de descuentos (10, 20, 30, 40, 50%)
        int[] chipIds = {
                R.id.chipDcto10, R.id.chipDcto20, R.id.chipDcto30, R.id.chipDcto40, R.id.chipDcto50
        };
        double[] chipVals = {10, 20, 30, 40, 50};
        for (int i = 0; i < chipIds.length; i++) {
            final double val = chipVals[i];
            View chipView = findViewById(chipIds[i]);
            if (chipView != null) {
                chipView.setOnClickListener(v -> {
                    hideKeyboard();
                    if (etDescuento != null) etDescuento.clearFocus();
                    aplicarDescuentoRapido(val);
                });
            }
        }

        // Acciones de la comparativa Web
        if (btnUsarDescuentoWeb != null) {
            btnUsarDescuentoWeb.setOnClickListener(v -> {
                if (ultimaInfoWeb == null) return;
                double dctoWeb = Math.round(ultimaInfoWeb.porcentajeDescuentoWeb);
                aplicarDescuentoRapido(dctoWeb);
                Toast.makeText(this, String.format(Locale.getDefault(), "Aplicado %.0f%% de la web", dctoWeb), Toast.LENGTH_SHORT).show();
            });
        }
        if (btnGuardarDescuentoWeb != null) {
            btnGuardarDescuentoWeb.setOnClickListener(v -> {
                if (ultimaInfoWeb == null) return;
                double dctoWeb = Math.round(ultimaInfoWeb.porcentajeDescuentoWeb);
                aplicarDescuentoRapido(dctoWeb);
                guardarDescuentoActualManual(dctoWeb);
            });
        }
        if (btnVerEnWeb != null) {
            btnVerEnWeb.setOnClickListener(v -> {
                if (ultimaInfoWeb == null || ultimaInfoWeb.urlProducto.isEmpty()) return;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(ultimaInfoWeb.urlProducto)));
                } catch (Exception e) {
                    Toast.makeText(this, "No se pudo abrir el navegador", Toast.LENGTH_SHORT).show();
                }
            });
        }
        if (tvEstadoWeb != null) {
            tvEstadoWeb.setOnClickListener(v -> {
                if (!productoSeleccionado.isEmpty()) {
                    consultarWebParaSeleccionActual();
                }
            });
        }
    }

    private double obtenerDescuentoActualInput() {
        String descStr = etDescuento.getText() != null ? etDescuento.getText().toString().trim() : "";
        if (descStr.isEmpty()) return 0.0;
        try {
            double val = Double.parseDouble(descStr.replace(",", "."));
            return Double.isFinite(val) ? Math.max(0.0, Math.min(100.0, val)) : 0.0;
        } catch (NumberFormatException ignored) {
            return 0.0;
        }
    }

    private static double parsearPrecioChileno(String texto) {
        if (texto == null) return Double.NaN;
        String limpio = texto.replace("$", "").replace(" ", "").trim();
        if (limpio.isEmpty()) return Double.NaN;
        if (limpio.contains(".") && limpio.contains(",")) {
            if (limpio.indexOf('.') < limpio.indexOf(',')) {
                limpio = limpio.replace(".", "").replace(",", ".");
            } else {
                limpio = limpio.replace(",", "");
            }
        } else if (limpio.contains(",")) {
            int idx = limpio.indexOf(',');
            if (limpio.length() - idx == 4 && !limpio.substring(idx + 1).contains(",")) {
                limpio = limpio.replace(",", "");
            } else {
                limpio = limpio.replace(",", ".");
            }
        } else if (limpio.contains(".")) {
            int primer = limpio.indexOf('.');
            int ultimo = limpio.lastIndexOf('.');
            if (primer != ultimo || limpio.length() - primer == 4) {
                limpio = limpio.replace(".", "");
            }
        }
        try {
            return Double.parseDouble(limpio);
        } catch (NumberFormatException ignored) {
            return Double.NaN;
        }
    }

    private void aplicarDescuentoRapido(double porcentaje) {
        double norm = Math.max(0.0, Math.min(100.0, porcentaje));
        actualizandoControlesDescuento = true;
        String textoFormateado = (norm == Math.floor(norm))
                ? String.format(Locale.US, "%.0f", norm)
                : String.format(Locale.US, "%.1f", norm);
        etDescuento.setText(textoFormateado);
        if (etDescuento.getText() != null) {
            etDescuento.setSelection(etDescuento.getText().length());
        }
        actualizandoControlesDescuento = false;
        calcularPrecioFinal();
    }

    private void guardarDescuentoActualManual(double porcentaje) {
        if (productoSeleccionado == null || productoSeleccionado.trim().isEmpty()) {
            Toast.makeText(this, "Selecciona o escanea un producto primero", Toast.LENGTH_SHORT).show();
            return;
        }
        String plazaFinal = (plazaSeleccionada == null || plazaSeleccionada.isEmpty()) ? "Única" : plazaSeleccionada;
        double norm = Math.max(0.0, Math.min(100.0, porcentaje));

        if (modoSoloWeb && precioSeleccionado > 0) {
            repository.guardarOEditarProducto(null, productoSeleccionado, plazaFinal, precioSeleccionado, norm);
            if (!skuActivo.isEmpty()) {
                repository.registrarSkuManual(skuActivo, productoSeleccionado, plazaFinal);
            }
            modoSoloWeb = false;
            if (btnEditarProductoCotizador != null) {
                btnEditarProductoCotizador.setText("Editar");
                btnEditarProductoCotizador.setVisibility(View.VISIBLE);
            }
            if (btnRegistrarSkuDesdeWeb != null) {
                btnRegistrarSkuDesdeWeb.setVisibility(View.GONE);
            }
            actualizarAdaptadorProductos();
        } else {
            repository.guardarDescuentoManual(productoSeleccionado, plazaFinal, norm);
        }

        actualizarListaCatalogo();
        actualizarResumenSkuYManual();
        Toast.makeText(this, String.format(Locale.getDefault(), "✅ Guardado %.0f%% para %s (%s)", norm, productoSeleccionado, plazaFinal), Toast.LENGTH_SHORT).show();
    }

    private void configurarFiltroCategorias() {
        chipGroupCategorias.setOnCheckedStateChangeListener((group, checkedIds) -> {
            if (checkedIds.isEmpty()) {
                categoriaFiltroActual = "Todos";
            } else {
                int checkedId = checkedIds.get(0);
                if (checkedId == R.id.chipCatQuilts) categoriaFiltroActual = "QUILT";
                else if (checkedId == R.id.chipCatSabanas) categoriaFiltroActual = "SAB";
                else if (checkedId == R.id.chipCatPlumones) categoriaFiltroActual = "PLUMON";
                else if (checkedId == R.id.chipCatAlmohadas) categoriaFiltroActual = "ALMOHADA";
                else if (checkedId == R.id.chipCatToppers) categoriaFiltroActual = "TOPPER";
                else if (checkedId == R.id.chipCatCojines) categoriaFiltroActual = "COJIN";
                else categoriaFiltroActual = "Todos";
            }
            actualizarAdaptadorProductos();
        });
    }

    private void actualizarAdaptadorProductos() {
        List<String> productosFiltrados = repository.obtenerNombresPorCategoria(categoriaFiltroActual);
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this,
                android.R.layout.simple_dropdown_item_1line, productosFiltrados);
        autoProducto.setAdapter(adapter);
    }

    private void seleccionarProducto(String nombreProducto) {
        seleccionarProducto(nombreProducto, null, null);
    }

    private void seleccionarProducto(String nombreProducto, String plazaInicialPreferida) {
        seleccionarProducto(nombreProducto, plazaInicialPreferida, null);
    }

    private void seleccionarProducto(String nombreProducto, String plazaInicialPreferida, String skuEscaneadoPreferido) {
        modoSoloWeb = false;
        productoSeleccionado = nombreProducto;
        tvResumenProducto.setText(nombreProducto);
        if (btnEditarProductoCotizador != null) {
            btnEditarProductoCotizador.setText("Editar");
            btnEditarProductoCotizador.setVisibility(View.VISIBLE);
        }
        if (btnRegistrarSkuDesdeWeb != null) {
            btnRegistrarSkuDesdeWeb.setVisibility(View.GONE);
        }

        HashMap<String, Double> plazas = repository.obtenerPlazas(nombreProducto);
        if (plazas == null || plazas.isEmpty()) return;

        chipGroupPlazas.removeAllViews();

        boolean unicaMedida = plazas.size() == 1 &&
                (plazas.containsKey("Única") || nombreProducto.toUpperCase().contains("ALMOHADA"));

        if (unicaMedida) {
            layoutSelectorPlaza.setVisibility(View.GONE);
            plazaSeleccionada = plazas.keySet().iterator().next();
            Double pVal = plazas.get(plazaSeleccionada);
            precioSeleccionado = (pVal != null && Double.isFinite(pVal)) ? pVal : 0.0;
            tvResumenPlaza.setText("Medida: " + plazaSeleccionada);
            aplicarDescuentoDesdeRepositorio(nombreProducto, plazaSeleccionada, skuEscaneadoPreferido);
            actualizarUIPrecio();
            consultarWebParaSeleccionActual();
        } else {
            layoutSelectorPlaza.setVisibility(View.VISIBLE);
            tvResumenPlaza.setText("Selecciona una plaza o medida arriba");

            List<String> listaPlazas = ordenarPlazasCannon(new ArrayList<>(plazas.keySet()));

            String plazaObjetivo = null;
            if (plazaInicialPreferida != null && !plazaInicialPreferida.trim().isEmpty()) {
                for (String pl : listaPlazas) {
                    if (pl.equalsIgnoreCase(plazaInicialPreferida.trim())) {
                        plazaObjetivo = pl;
                        break;
                    }
                }
            }
            if (plazaObjetivo == null && !listaPlazas.isEmpty()) {
                plazaObjetivo = listaPlazas.get(0);
            }

            float density = getResources().getDisplayMetrics().density;
            for (String plaza : listaPlazas) {
                Chip chip = new Chip(this);
                chip.setText(plaza);
                chip.setCheckable(true);
                chip.setClickable(true);
                chip.setCheckedIconVisible(false);
                chip.setChipBackgroundColorResource(R.color.chip_bg_selector);
                chip.setTextColor(ContextCompat.getColorStateList(this, R.color.chip_text_selector));
                chip.setChipStrokeColorResource(R.color.chip_stroke_selector);
                chip.setChipStrokeWidth(density);
                chip.setChipCornerRadius(50f * density);

                if (plaza.equals(plazaObjetivo)) {
                    chip.setChecked(true);
                    plazaSeleccionada = plaza;
                    Double pVal = plazas.get(plaza);
                    precioSeleccionado = (pVal != null && Double.isFinite(pVal)) ? pVal : 0.0;
                    tvResumenPlaza.setText("Plaza: " + plaza);
                    aplicarDescuentoDesdeRepositorio(nombreProducto, plaza, skuEscaneadoPreferido);
                }

                chip.setOnClickListener(v -> {
                    plazaSeleccionada = plaza;
                    Double pVal = plazas.get(plaza);
                    precioSeleccionado = (pVal != null && Double.isFinite(pVal)) ? pVal : 0.0;
                    tvResumenPlaza.setText("Plaza: " + plaza);
                    aplicarDescuentoDesdeRepositorio(nombreProducto, plaza, null);
                    actualizarUIPrecio();
                    consultarWebParaSeleccionActual();
                });

                chipGroupPlazas.addView(chip);
            }
            actualizarUIPrecio();
            consultarWebParaSeleccionActual();
        }
    }

    private void aplicarDescuentoDesdeRepositorio(String nombreProducto, String plaza, String skuPreferido) {
        double desc = repository.obtenerDescuento(nombreProducto, plaza);
        if (skuPreferido != null && !skuPreferido.trim().isEmpty()) {
            skuActivo = skuPreferido.trim().toUpperCase(Locale.ROOT);
        } else {
            skuActivo = repository.obtenerSku(nombreProducto, plaza);
        }
        actualizarResumenSkuYManual();
        aplicarDescuentoRapido(desc);
    }

    private void copiarSkuAlPortapapeles(String sku) {
        if (sku == null || sku.trim().isEmpty()) return;
        String limpio = sku.trim();
        ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (clipboard != null) {
            clipboard.setPrimaryClip(ClipData.newPlainText("SKU Cannon", limpio));
            Toast.makeText(this, "SKU copiado: " + limpio, Toast.LENGTH_SHORT).show();
        }
    }

    private void actualizarResumenSkuYManual() {
        if (tvResumenSku == null) return;
        StringBuilder sb = new StringBuilder();
        if (skuActivo != null && !skuActivo.isEmpty()) {
            sb.append("SKU: ").append(skuActivo).append("  ·  Copiar");
        }
        if (modoSoloWeb) {
            if (sb.length() > 0) sb.append(" • ");
            sb.append("Solo en Web (sin XLSX)");
        } else if (repository.tieneDescuentoManual(productoSeleccionado, plazaSeleccionada)) {
            if (sb.length() > 0) sb.append(" • ");
            sb.append("✏️ % editado manual");
        }
        if (sb.length() > 0) {
            tvResumenSku.setVisibility(View.VISIBLE);
            tvResumenSku.setText(sb.toString());
        } else {
            tvResumenSku.setVisibility(View.GONE);
        }
    }

    private void consultarWebParaSeleccionActual() {
        consultarWebEnVivo(false);
    }

    private void consultarWebEnVivo(boolean forzar) {
        if (layoutComparativaWeb == null || webClient == null) return;
        if (productoSeleccionado == null || productoSeleccionado.isEmpty()) {
            layoutComparativaWeb.setVisibility(View.GONE);
            cargarImagenProducto("");
            return;
        }

        final long seq = ++consultaWebSeq;
        ultimaInfoWeb = null;
        layoutComparativaWeb.setVisibility(View.VISIBLE);
        if (btnRegistrarSkuDesdeWeb != null) {
            btnRegistrarSkuDesdeWeb.setVisibility(modoSoloWeb ? View.VISIBLE : View.GONE);
        }

        final String skuConsulta = skuActivo;
        final String nombreConsulta = modoSoloWeb ? "" : productoSeleccionado;
        final String plazaConsulta = plazaSeleccionada;
        final String serverImgUrl = repository.obtenerImagenUrl(skuConsulta);
        cargarImagenProducto(serverImgUrl);

        if (!forzar && !syncManager.debeConsultarWebAutomaticamente(skuConsulta, !modoSoloWeb)) {
            CannonApiSyncManager.CampanaInfo camp = syncManager.getCampanaInfo();
            String etiquetaVigencia;
            if (camp.estaVigenteHoy()) {
                etiquetaVigencia = "Campaña vigente hasta " + camp.fin;
            } else {
                etiquetaVigencia = "Formato Lunes a Jueves";
            }
            tvEstadoWeb.setText(etiquetaVigencia);
            tvNombreWeb.setVisibility(View.GONE);
            CotizadorEngine.Resultado resLocal = CotizadorEngine.calcular(precioSeleccionado, obtenerDescuentoActualInput());
            tvCompWebFinal.setText(CotizadorEngine.formatearMoneda(resLocal.getPrecioFinal()));
            tvCompWebDcto.setText(String.format(Locale.getDefault(), "-%.0f%% (BD)", resLocal.getPorcentajeDescuento()));
            tvCompWebNormal.setText("Normal: " + CotizadorEngine.formatearMoneda(resLocal.getPrecioBase()));
            tvCompDiferencia.setVisibility(View.VISIBLE);
            tvCompDiferencia.setText("Precio oficial sincronizado (sin consulta web)");
            layoutAccionesWeb.setVisibility(View.GONE);
            if (btnConsultarWebManual != null) btnConsultarWebManual.setVisibility(View.VISIBLE);

            if (serverImgUrl.isEmpty()) {
                webClient.consultarProducto(skuConsulta, nombreConsulta, plazaConsulta, new CannonWebClient.WebCallback() {
                    @Override public void onIniciando() {}
                    @Override public void onResultado(CannonWebClient.WebProductInfo info) {
                        if (seq != consultaWebSeq || info.imageUrl.isEmpty()) return;
                        String skuDestino = !skuConsulta.isEmpty() ? skuConsulta : info.sku;
                        repository.actualizarImagenSku(skuDestino, info.imageUrl);
                        syncManager.guardarImagenEnServidor(skuDestino, info.imageUrl);
                        cargarImagenProducto(info.imageUrl);
                    }
                    @Override public void onNoEncontrado() {}
                    @Override public void onError(String detalle) {}
                });
            }
            return;
        }

        if (btnConsultarWebManual != null) btnConsultarWebManual.setVisibility(View.GONE);
        tvEstadoWeb.setText("Consultando en vivo...");
        tvNombreWeb.setVisibility(View.GONE);
        tvCompWebFinal.setText("...");
        tvCompWebDcto.setText("-");
        tvCompWebNormal.setText("Normal: -");
        tvCompDiferencia.setVisibility(View.GONE);
        layoutAccionesWeb.setVisibility(View.GONE);

        webClient.consultarProducto(skuConsulta, nombreConsulta, plazaConsulta, new CannonWebClient.WebCallback() {
            @Override
            public void onIniciando() {
                if (seq != consultaWebSeq) return;
                tvEstadoWeb.setText("Consultando en vivo...");
            }

            @Override
            public void onResultado(CannonWebClient.WebProductInfo info) {
                if (seq != consultaWebSeq) return;
                ultimaInfoWeb = info;
                if (!info.imageUrl.isEmpty()) {
                    String skuDestino = !skuConsulta.isEmpty() ? skuConsulta : info.sku;
                    if (serverImgUrl.isEmpty()) {
                        repository.actualizarImagenSku(skuDestino, info.imageUrl);
                        syncManager.guardarImagenEnServidor(skuDestino, info.imageUrl);
                    }
                    cargarImagenProducto(info.imageUrl);
                }
                syncManager.registrarValidacionWebHoy(skuConsulta.isEmpty() ? info.sku : skuConsulta);
                String hora = new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date());
                tvEstadoWeb.setText((info.coincidenciaExactaSku ? "SKU Exacto" : "Por Nombre") + " · " + hora);
                if (!info.nombreWeb.isEmpty()) {
                    tvNombreWeb.setVisibility(View.VISIBLE);
                    tvNombreWeb.setText(info.nombreWeb + (info.sku.isEmpty() ? "" : " (" + info.sku + ")"));
                }
                tvCompWebFinal.setText(CotizadorEngine.formatearMoneda(info.precioFinalWeb));
                tvCompWebDcto.setText(String.format(Locale.getDefault(), "-%.0f%% dcto", info.porcentajeDescuentoWeb));
                tvCompWebNormal.setText("Normal: " + CotizadorEngine.formatearMoneda(info.precioNormalWeb));
                layoutAccionesWeb.setVisibility(View.VISIBLE);

                if (modoSoloWeb && precioSeleccionado <= 0) {
                    tvResumenProducto.setText(info.nombreWeb.isEmpty() ? ("SKU " + skuConsulta) : info.nombreWeb);
                    productoSeleccionado = info.nombreWeb.isEmpty() ? ("SKU " + skuConsulta) : info.nombreWeb;
                    plazaSeleccionada = "Única";
                    tvResumenPlaza.setText("Medida: Web cannonhome.cl");
                    precioSeleccionado = info.precioNormalWeb;
                    aplicarDescuentoRapido(Math.round(info.porcentajeDescuentoWeb));
                }

                CotizadorEngine.Resultado resActual = CotizadorEngine.calcular(precioSeleccionado, obtenerDescuentoActualInput());
                actualizarDiferenciaSistemaVsWeb(resActual.getPrecioFinal());
            }

            @Override
            public void onNoEncontrado() {
                if (seq != consultaWebSeq) return;
                ultimaInfoWeb = null;
                tvEstadoWeb.setText("No encontrado");
                tvNombreWeb.setVisibility(View.GONE);
                tvCompWebFinal.setText("-");
                if (!skuConsulta.isEmpty() && !nombreConsulta.isEmpty()) {
                    tvCompWebDcto.setText("No se encontró por SKU ni por nombre");
                } else {
                    tvCompWebDcto.setText("No se encontró en internet");
                }
                tvCompWebNormal.setText("Normal: -");
                tvCompDiferencia.setVisibility(View.GONE);
                layoutAccionesWeb.setVisibility(View.GONE);
                if (modoSoloWeb) {
                    tvResumenProducto.setText("SKU " + skuConsulta + " (no encontrado)");
                    tvResumenPlaza.setText("No se encontró en catálogo ni en internet.");
                    Toast.makeText(MainActivity.this, "No se encontró el producto '" + skuConsulta + "'.", Toast.LENGTH_LONG).show();
                }
            }

            @Override
            public void onError(String detalle) {
                if (seq != consultaWebSeq) return;
                ultimaInfoWeb = null;
                tvEstadoWeb.setText("Sin internet");
                tvNombreWeb.setVisibility(View.GONE);
                tvCompWebFinal.setText("-");
                tvCompWebDcto.setText("Offline");
                tvCompWebNormal.setText("Normal: -");
                tvCompDiferencia.setVisibility(View.GONE);
                layoutAccionesWeb.setVisibility(View.GONE);
            }
        });
    }

    private void actualizarDiferenciaSistemaVsWeb(double precioSistemaFinal) {
        if (tvCompDiferencia == null || ultimaInfoWeb == null || precioSistemaFinal <= 0) {
            if (tvCompDiferencia != null) tvCompDiferencia.setVisibility(View.GONE);
            return;
        }
        double diff = Math.round(precioSistemaFinal - ultimaInfoWeb.precioFinalWeb);
        tvCompDiferencia.setVisibility(View.VISIBLE);
        if (Math.abs(diff) < 10) {
            tvCompDiferencia.setText("Mismo precio final que en cannonhome.cl");
        } else if (diff > 0) {
            tvCompDiferencia.setText("En web está " + CotizadorEngine.formatearMoneda(diff) + " más barato");
        } else {
            tvCompDiferencia.setText("En sistema está " + CotizadorEngine.formatearMoneda(-diff) + " más barato");
        }
    }

    private void actualizarUIPrecio() {
        if (precioSeleccionado <= 0) {
            tvPrecioBase.setText("Normal $0");
            tvPrecioBase.setPaintFlags(tvPrecioBase.getPaintFlags() & (~Paint.STRIKE_THRU_TEXT_FLAG));
            tvBadgeDescuento.setVisibility(View.GONE);
            tvAhorro.setVisibility(View.GONE);
            tvPrecioFinal.setText("$0");
            if (tvCompSistemaFinal != null) tvCompSistemaFinal.setText("$0");
            if (tvCompSistemaDcto != null) tvCompSistemaDcto.setText("0% dcto");
            if (tvCompSistemaNormal != null) tvCompSistemaNormal.setText("Normal: $0");
            return;
        }

        calcularPrecioFinal();
    }

    private void calcularPrecioFinal() {
        if (precioSeleccionado <= 0) return;

        double descuento = obtenerDescuentoActualInput();

        // Delegación del cálculo matemático a CotizadorEngine
        CotizadorEngine.Resultado res = CotizadorEngine.calcular(precioSeleccionado, descuento);

        if (res.getPorcentajeDescuento() > 0) {
            tvPrecioBase.setText(String.format(Locale.getDefault(), "Normal %s", CotizadorEngine.formatearMoneda(res.getPrecioBase())));
            tvPrecioBase.setPaintFlags(tvPrecioBase.getPaintFlags() | Paint.STRIKE_THRU_TEXT_FLAG);

            tvBadgeDescuento.setVisibility(View.VISIBLE);
            tvBadgeDescuento.setText(String.format(Locale.getDefault(), "-%.0f%%", res.getPorcentajeDescuento()));

            tvAhorro.setVisibility(View.VISIBLE);
            tvAhorro.setText(String.format(Locale.getDefault(), "Ahorras %s", CotizadorEngine.formatearMoneda(res.getMontoAhorro())));
        } else {
            tvPrecioBase.setText(String.format(Locale.getDefault(), "Normal %s", CotizadorEngine.formatearMoneda(res.getPrecioBase())));
            tvPrecioBase.setPaintFlags(tvPrecioBase.getPaintFlags() & (~Paint.STRIKE_THRU_TEXT_FLAG));
            tvBadgeDescuento.setVisibility(View.GONE);
            tvAhorro.setVisibility(View.GONE);
        }

        tvPrecioFinal.setText(CotizadorEngine.formatearMoneda(res.getPrecioFinal()));

        if (tvCompSistemaFinal != null) {
            tvCompSistemaFinal.setText(CotizadorEngine.formatearMoneda(res.getPrecioFinal()));
            tvCompSistemaDcto.setText(String.format(Locale.getDefault(), "-%.0f%% dcto", res.getPorcentajeDescuento()));
            tvCompSistemaNormal.setText("Normal: " + CotizadorEngine.formatearMoneda(res.getPrecioBase()));
        }
        actualizarDiferenciaSistemaVsWeb(res.getPrecioFinal());
    }

    private void configurarCatalogo() {
        rvCatalogo.setLayoutManager(new LinearLayoutManager(this));
        adapterCatalogo = new CatalogAdapter(repository.obtenerListaItems(), new CatalogAdapter.OnProductoClickListener() {
            @Override
            public void onCotizar(ProductoItem producto) {
                bottomNavigation.setSelectedItemId(R.id.nav_calculator);
                autoProducto.setText(producto.getNombre(), false);
                seleccionarProducto(producto.getNombre());
                if (scrollCotizador != null) {
                    scrollCotizador.post(() -> scrollCotizador.scrollTo(0, 0));
                }
                autoProducto.clearFocus();
                hideKeyboard();
            }

            @Override
            public void onEditar(ProductoItem producto) {
                mostrarDialogoProducto(producto.getNombre(), null);
            }

            @Override
            public void onVerFoto(ProductoItem producto) {
                String skusRaw = producto.getSkusBusqueda() != null ? producto.getSkusBusqueda().trim() : "";
                String primerSku = !skusRaw.isEmpty() ? skusRaw.split("\\s+")[0] : "";
                mostrarDialogoImagenProducto(producto.getImageUrl(), producto.getNombre(), primerSku);
            }
        });
        rvCatalogo.setAdapter(adapterCatalogo);

        etBuscarCatalogo.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                adapterCatalogo.filtrar(s.toString());
                actualizarTextoContador();
            }
            @Override public void afterTextChanged(Editable s) {}
        });

        actualizarTextoContador();
    }

    private void actualizarListaCatalogo() {
        if (adapterCatalogo != null) {
            adapterCatalogo.actualizarDatos(repository.obtenerListaItems());
            String query = etBuscarCatalogo.getText() != null ? etBuscarCatalogo.getText().toString() : "";
            adapterCatalogo.filtrar(query);
            actualizarTextoContador();
        }
    }

    private void actualizarTextoContador() {
        if (tvContadorProductos == null) return;
        int count = adapterCatalogo != null ? adapterCatalogo.getItemCountFiltrado() : 0;
        tvContadorProductos.setText(String.format(Locale.getDefault(), "%d productos en el catálogo", count));
    }

    private void mostrarDialogoProducto(String productoAEditar, String plazaSugerida) {
        mostrarDialogoProducto(productoAEditar, plazaSugerida, "", "", 0.0);
    }

    private void mostrarDialogoProducto(
            String productoAEditar,
            String plazaSugerida,
            String skuInicial,
            String nombreInicial,
            double precioInicial) {
        BottomSheetDialog dialog = new BottomSheetDialog(this);
        View view = LayoutInflater.from(this).inflate(R.layout.dialog_add_product, null);
        dialog.setContentView(view);
        dialog.getBehavior().setState(BottomSheetBehavior.STATE_EXPANDED);
        dialog.getBehavior().setSkipCollapsed(true);
        dialog.setOnDismissListener(d -> pendingDialogSkuTarget = null);

        TextView tvTitulo = view.findViewById(R.id.tvDialogTitulo);
        TextView tvSubtitulo = view.findViewById(R.id.tvDialogSubtitulo);
        TextInputEditText etNombre = view.findViewById(R.id.etDialogNombre);
        TextInputEditText etDcto = view.findViewById(R.id.etDialogDescuento);
        MaterialButton btnCojines = view.findViewById(R.id.btnDialogCojines);
        LinearLayout layoutPlazasContainer = view.findViewById(R.id.layoutDialogPlazasContainer);
        MaterialButton btnGuardar = view.findViewById(R.id.btnDialogGuardar);
        MaterialButton btnEliminar = view.findViewById(R.id.btnDialogEliminar);

        LinkedHashMap<String, Chip> chipsPlazas = new LinkedHashMap<>();
        chipsPlazas.put("1.0", view.findViewById(R.id.chipPlaza10));
        chipsPlazas.put("1.5", view.findViewById(R.id.chipPlaza15));
        chipsPlazas.put("2.0", view.findViewById(R.id.chipPlaza20));
        chipsPlazas.put("2.5", view.findViewById(R.id.chipPlaza25));
        chipsPlazas.put("3.0", view.findViewById(R.id.chipPlaza30));
        chipsPlazas.put("50 x 70", view.findViewById(R.id.chipPlaza50x70));
        chipsPlazas.put("50 x 90", view.findViewById(R.id.chipPlaza50x90));
        chipsPlazas.put("Única", view.findViewById(R.id.chipPlazaUnica));

        List<View> filasPlazas = new ArrayList<>();
        boolean[] actualizandoChips = {false};

        boolean esEdicion = (productoAEditar != null && !productoAEditar.trim().isEmpty() && repository.existeProducto(productoAEditar));
        final double[] dctoInicialRef = {0.0};
        final HashMap<String, Double> dctosPreviosPorPlaza = new HashMap<>();

        if (esEdicion) {
            tvTitulo.setText("Editar Producto");
            tvSubtitulo.setText("Edita nombre, medidas, precios o escanea el SKU de cada medida");
            btnGuardar.setText("Actualizar Producto");
            etNombre.setText(productoAEditar);

            HashMap<String, Double> plazasDelProducto = repository.obtenerPlazas(productoAEditar);
            List<String> plazasOrdenadas = ordenarPlazasCannon(new ArrayList<>(plazasDelProducto.keySet()));

            String plazaRef = "1.5";
            if (plazaSugerida != null && !plazaSugerida.trim().isEmpty() && plazasDelProducto.containsKey(plazaSugerida.trim())) {
                plazaRef = plazaSugerida.trim();
            } else if (productoAEditar.equals(productoSeleccionado) && plazaSeleccionada != null && plazasDelProducto.containsKey(plazaSeleccionada)) {
                plazaRef = plazaSeleccionada;
            } else if (!plazasOrdenadas.isEmpty()) {
                plazaRef = plazasOrdenadas.get(0);
            }

            double dctoActual = repository.obtenerDescuento(productoAEditar, plazaRef);
            dctoInicialRef[0] = dctoActual;
            etDcto.setText((dctoActual == Math.floor(dctoActual))
                    ? String.format(Locale.US, "%.0f", dctoActual)
                    : String.format(Locale.US, "%.1f", dctoActual));

            btnEliminar.setVisibility(View.VISIBLE);
            btnEliminar.setOnClickListener(v -> confirmarEliminarProducto(productoAEditar, dialog));

            for (String pl : plazasOrdenadas) {
                dctosPreviosPorPlaza.put(pl, repository.obtenerDescuento(productoAEditar, pl));
                Double precioObj = plazasDelProducto.get(pl);
                double p = (precioObj != null && Double.isFinite(precioObj)) ? precioObj : 0.0;
                String skuPl = repository.obtenerSkuExacto(productoAEditar, pl);
                boolean esChipEstandar = contieneChipIgnoreCase(chipsPlazas, pl);
                agregarFilaPlazaDialogo(layoutPlazasContainer, filasPlazas, chipsPlazas, actualizandoChips,
                        pl, !esChipEstandar, p, skuPl, false);
            }
            if (plazasOrdenadas.isEmpty()) {
                agregarFilaPlazaDialogo(layoutPlazasContainer, filasPlazas, chipsPlazas, actualizandoChips,
                        "1.5", false, 0.0, "", false);
            }
        } else {
            tvTitulo.setText("Agregar Producto");
            tvSubtitulo.setText("Escribe el nombre, elige sus plazas/medidas y anota o escanea el SKU y precio de cada una");
            btnGuardar.setText("Guardar en Catálogo");
            btnEliminar.setVisibility(View.GONE);

            if (nombreInicial != null && !nombreInicial.trim().isEmpty()) {
                etNombre.setText(nombreInicial.trim());
            }
            etDcto.setText("0");

            String plazaDefault = (plazaSugerida != null && !plazaSugerida.trim().isEmpty()) ? plazaSugerida.trim() : "1.5";
            boolean esCustom = !contieneChipIgnoreCase(chipsPlazas, plazaDefault);
            agregarFilaPlazaDialogo(layoutPlazasContainer, filasPlazas, chipsPlazas, actualizandoChips,
                    plazaDefault, esCustom, precioInicial, skuInicial != null ? skuInicial : "", false);
        }

        for (Map.Entry<String, Chip> entry : chipsPlazas.entrySet()) {
            final String plazaChip = entry.getKey();
            Chip chip = entry.getValue();
            if (chip == null) continue;
            chip.setOnCheckedChangeListener((buttonView, isChecked) -> {
                if (actualizandoChips[0]) return;
                if (isChecked) {
                    agregarFilaPlazaDialogo(layoutPlazasContainer, filasPlazas, chipsPlazas, actualizandoChips,
                            plazaChip, false, 0.0, "", false);
                } else {
                    quitarFilaFijaDialogo(layoutPlazasContainer, filasPlazas, chipsPlazas, actualizandoChips, plazaChip);
                }
            });
        }

        if (btnCojines != null) {
            btnCojines.setOnClickListener(v -> {
                String skuArrastrado = "";
                if (!esEdicion && filasPlazas.size() == 1) {
                    View unicaFila = filasPlazas.get(0);
                    Object tag = unicaFila.getTag();
                    TextInputEditText etPrecioUnica = unicaFila.findViewById(R.id.etPlazaPrecioItem);
                    TextInputEditText etSkuUnica = unicaFila.findViewById(R.id.etPlazaSkuItem);
                    String precioTxt = etPrecioUnica.getText() != null ? etPrecioUnica.getText().toString().trim() : "";
                    String skuTxt = etSkuUnica.getText() != null ? etSkuUnica.getText().toString().trim() : "";
                    if (tag instanceof String && "1.5".equalsIgnoreCase((String) tag) && precioTxt.isEmpty()) {
                        skuArrastrado = skuTxt;
                        quitarFilaDialogo(unicaFila, layoutPlazasContainer, filasPlazas, chipsPlazas, actualizandoChips);
                    }
                }
                agregarFilaPlazaDialogo(layoutPlazasContainer, filasPlazas, chipsPlazas, actualizandoChips,
                        "", true, 0.0, skuArrastrado, true);
            });
        }

        btnGuardar.setOnClickListener(v -> {
            String nombreNuevo = etNombre.getText() != null ? etNombre.getText().toString().trim() : "";
            String dctoStr = etDcto.getText() != null ? etDcto.getText().toString().trim() : "";

            if (nombreNuevo.isEmpty()) {
                etNombre.setError("Ingresa el nombre");
                etNombre.requestFocus();
                Toast.makeText(this, "Escribe el nombre del producto", Toast.LENGTH_SHORT).show();
                return;
            }
            if (filasPlazas.isEmpty()) {
                Toast.makeText(this, "Selecciona al menos una plaza o medida", Toast.LENGTH_SHORT).show();
                return;
            }

            double dcto = 0.0;
            if (!dctoStr.isEmpty()) {
                try {
                    dcto = Double.parseDouble(dctoStr.replace(",", "."));
                } catch (NumberFormatException e) {
                    Toast.makeText(this, "Porcentaje de descuento inválido", Toast.LENGTH_SHORT).show();
                    return;
                }
                if (!Double.isFinite(dcto) || dcto < 0.0 || dcto > 100.0) {
                    Toast.makeText(this, "El descuento debe estar entre 0 y 100%", Toast.LENGTH_SHORT).show();
                    return;
                }
            }

            boolean descuentoGeneralModificado = !esEdicion || Math.abs(dcto - dctoInicialRef[0]) > 0.001;

            List<CatalogRepository.PlazaEntrada> entradas = new ArrayList<>();
            Set<String> medidasVistas = new HashSet<>();
            Set<String> skusVistos = new HashSet<>();
            for (View fila : filasPlazas) {
                String plaza = obtenerMedidaDeFila(fila);
                if (plaza.isEmpty()) {
                    TextInputEditText etMedidaCustom = fila.findViewById(R.id.etPlazaMedidaCustomItem);
                    etMedidaCustom.setError("Escribe la medida");
                    etMedidaCustom.requestFocus();
                    Toast.makeText(this, "Escribe la medida del cojín a mano (ej: 50 x 50)", Toast.LENGTH_SHORT).show();
                    return;
                }
                if (!medidasVistas.add(plaza.toLowerCase(Locale.ROOT))) {
                    Toast.makeText(this, "La medida '" + plaza + "' está repetida", Toast.LENGTH_SHORT).show();
                    return;
                }

                TextInputEditText etPrecioFila = fila.findViewById(R.id.etPlazaPrecioItem);
                TextInputEditText etSkuFila = fila.findViewById(R.id.etPlazaSkuItem);

                String precioStr = etPrecioFila.getText() != null ? etPrecioFila.getText().toString().trim() : "";
                if (precioStr.isEmpty()) {
                    etPrecioFila.setError("Falta precio");
                    etPrecioFila.requestFocus();
                    Toast.makeText(this, "Ingresa el precio para " + plaza, Toast.LENGTH_SHORT).show();
                    return;
                }

                double precio = parsearPrecioChileno(precioStr);
                if (!Double.isFinite(precio) || precio <= 0.0) {
                    etPrecioFila.setError("Precio inválido");
                    etPrecioFila.requestFocus();
                    Toast.makeText(this, "Ingresa un precio válido mayor a $0 en " + plaza, Toast.LENGTH_SHORT).show();
                    return;
                }

                String sku = etSkuFila.getText() != null ? etSkuFila.getText().toString().trim().toUpperCase(Locale.ROOT) : "";
                if (!sku.isEmpty() && !skusVistos.add(sku)) {
                    etSkuFila.setError("SKU repetido");
                    etSkuFila.requestFocus();
                    Toast.makeText(this, "El SKU " + sku + " está repetido en otra medida", Toast.LENGTH_SHORT).show();
                    return;
                }

                Double dctoPlazaPrevio = null;
                if (!descuentoGeneralModificado) {
                    for (Map.Entry<String, Double> entryD : dctosPreviosPorPlaza.entrySet()) {
                        if (entryD.getKey().equalsIgnoreCase(plaza)) {
                            dctoPlazaPrevio = entryD.getValue();
                            break;
                        }
                    }
                }
                entradas.add(new CatalogRepository.PlazaEntrada(plaza, precio, sku, dctoPlazaPrevio));
            }

            repository.guardarProductoCompleto(esEdicion ? productoAEditar : null, nombreNuevo, dcto, entradas);
            if (!esEdicion && syncManager.tieneSesion()) {
                for (CatalogRepository.PlazaEntrada ent : entradas) {
                    double dctoEnt = ent.descuento != null ? ent.descuento : dcto;
                    syncManager.subirProductoManual(nombreNuevo, "Otros", ent.plaza, ent.precio, dctoEnt, null);
                }
            }
            actualizarAdaptadorProductos();
            actualizarListaCatalogo();

            modoSoloWeb = false;
            autoProducto.setText(nombreNuevo, false);
            seleccionarProducto(nombreNuevo);

            Toast.makeText(this, "✅ Guardado: " + nombreNuevo + " (" + entradas.size() + " medidas)", Toast.LENGTH_SHORT).show();
            dialog.dismiss();
            hideKeyboard();
        });

        dialog.show();
    }

    private void confirmarEliminarProducto(String productoAEditar, BottomSheetDialog dialog) {
        new AlertDialog.Builder(this)
                .setTitle("¿Eliminar producto?")
                .setMessage("¿Deseas eliminar \"" + productoAEditar + "\" del catálogo?")
                .setPositiveButton("Eliminar", (dInterface, which) -> {
                    repository.eliminarProducto(productoAEditar);
                    actualizarAdaptadorProductos();
                    actualizarListaCatalogo();

                    if (productoSeleccionado.equals(productoAEditar)) {
                        productoSeleccionado = "";
                        plazaSeleccionada = "";
                        precioSeleccionado = 0.0;
                        tvResumenProducto.setText("Selecciona un producto");
                        tvResumenPlaza.setText("Plaza: -");
                        if (btnEditarProductoCotizador != null) {
                            btnEditarProductoCotizador.setVisibility(View.GONE);
                        }
                        if (btnRegistrarSkuDesdeWeb != null) {
                            btnRegistrarSkuDesdeWeb.setVisibility(View.GONE);
                        }
                        autoProducto.setText("", false);
                        chipGroupPlazas.removeAllViews();
                        layoutSelectorPlaza.setVisibility(View.GONE);
                        if (tvResumenSku != null) tvResumenSku.setVisibility(View.GONE);
                        if (layoutComparativaWeb != null) layoutComparativaWeb.setVisibility(View.GONE);
                        actualizarUIPrecio();
                    }

                    Toast.makeText(this, "Producto eliminado", Toast.LENGTH_SHORT).show();
                    dialog.dismiss();
                })
                .setNegativeButton("Cancelar", null)
                .show();
    }

    private void agregarFilaPlazaDialogo(
            LinearLayout container,
            List<View> filasPlazas,
            LinkedHashMap<String, Chip> chipsPlazas,
            boolean[] actualizandoChips,
            String plaza,
            boolean esMedidaAMano,
            double precioInicial,
            String skuInicial,
            boolean enfocarMedida) {
        String plazaLimpia = plaza != null ? plaza.trim() : "";
        if (!esMedidaAMano && plazaLimpia.isEmpty()) return;

        if (!esMedidaAMano) {
            for (View existente : filasPlazas) {
                Object tag = existente.getTag();
                if (tag instanceof String && ((String) tag).equalsIgnoreCase(plazaLimpia)) {
                    if (skuInicial != null && !skuInicial.isEmpty()) {
                        TextInputEditText etSku = existente.findViewById(R.id.etPlazaSkuItem);
                        if (etSku != null) etSku.setText(skuInicial.trim().toUpperCase(Locale.ROOT));
                    }
                    sincronizarChipPlazaDialogo(chipsPlazas, actualizandoChips, (String) tag, true);
                    return;
                }
            }
        }

        View fila = LayoutInflater.from(this).inflate(R.layout.item_dialog_plaza, container, false);
        TextView tvPlaza = fila.findViewById(R.id.tvPlazaNombreItem);
        View tilMedidaCustom = fila.findViewById(R.id.tilPlazaMedidaCustomItem);
        TextInputEditText etMedidaCustom = fila.findViewById(R.id.etPlazaMedidaCustomItem);
        TextInputEditText etPrecio = fila.findViewById(R.id.etPlazaPrecioItem);
        TextInputEditText etSku = fila.findViewById(R.id.etPlazaSkuItem);
        MaterialButton btnEscanear = fila.findViewById(R.id.btnPlazaEscanearItem);
        MaterialButton btnQuitar = fila.findViewById(R.id.btnPlazaQuitarItem);

        if (esMedidaAMano) {
            fila.setTag(null);
            tvPlaza.setText("Cojín / Medida a mano");
            tilMedidaCustom.setVisibility(View.VISIBLE);
            if (!plazaLimpia.isEmpty()) {
                etMedidaCustom.setText(plazaLimpia);
            }
            if (enfocarMedida) {
                etMedidaCustom.requestFocus();
            }
        } else {
            fila.setTag(plazaLimpia);
            tvPlaza.setText("Medida / Plaza: " + plazaLimpia);
            tilMedidaCustom.setVisibility(View.GONE);
            sincronizarChipPlazaDialogo(chipsPlazas, actualizandoChips, plazaLimpia, true);
        }

        if (precioInicial > 0) {
            etPrecio.setText(String.format(Locale.US, "%.0f", precioInicial));
        }
        if (skuInicial != null && !skuInicial.isEmpty()) {
            etSku.setText(skuInicial.trim().toUpperCase(Locale.ROOT));
        }

        btnEscanear.setOnClickListener(v -> {
            pendingDialogSkuTarget = etSku;
            iniciarEscaneoCamara();
        });

        btnQuitar.setOnClickListener(v ->
                quitarFilaDialogo(fila, container, filasPlazas, chipsPlazas, actualizandoChips));

        filasPlazas.add(fila);
        container.addView(fila);
    }

    private void quitarFilaFijaDialogo(
            LinearLayout container,
            List<View> filasPlazas,
            LinkedHashMap<String, Chip> chipsPlazas,
            boolean[] actualizandoChips,
            String plaza) {
        for (int i = 0; i < filasPlazas.size(); i++) {
            View fila = filasPlazas.get(i);
            Object tag = fila.getTag();
            if (tag instanceof String && ((String) tag).equalsIgnoreCase(plaza)) {
                quitarFilaDialogo(fila, container, filasPlazas, chipsPlazas, actualizandoChips);
                return;
            }
        }
    }

    private void quitarFilaDialogo(
            View fila,
            LinearLayout container,
            List<View> filasPlazas,
            LinkedHashMap<String, Chip> chipsPlazas,
            boolean[] actualizandoChips) {
        filasPlazas.remove(fila);
        container.removeView(fila);
        Object tag = fila.getTag();
        if (tag instanceof String) {
            sincronizarChipPlazaDialogo(chipsPlazas, actualizandoChips, (String) tag, false);
        }
    }

    private static String obtenerMedidaDeFila(View fila) {
        Object tag = fila.getTag();
        if (tag instanceof String) {
            return ((String) tag).trim();
        }
        TextInputEditText etMedidaCustom = fila.findViewById(R.id.etPlazaMedidaCustomItem);
        return (etMedidaCustom != null && etMedidaCustom.getText() != null)
                ? etMedidaCustom.getText().toString().trim()
                : "";
    }

    private static boolean contieneChipIgnoreCase(LinkedHashMap<String, Chip> chipsPlazas, String plaza) {
        if (plaza == null) return false;
        for (String key : chipsPlazas.keySet()) {
            if (key.equalsIgnoreCase(plaza.trim())) return true;
        }
        return false;
    }

    private static void sincronizarChipPlazaDialogo(
            LinkedHashMap<String, Chip> chipsPlazas,
            boolean[] actualizandoChips,
            String plaza,
            boolean checked) {
        actualizandoChips[0] = true;
        for (Map.Entry<String, Chip> entry : chipsPlazas.entrySet()) {
            if (entry.getKey().equalsIgnoreCase(plaza) && entry.getValue() != null) {
                entry.getValue().setChecked(checked);
            }
        }
        actualizandoChips[0] = false;
    }

    private static List<String> ordenarPlazasCannon(List<String> plazas) {
        return CatalogAdapter.ordenarPlazasCannon(plazas);
    }

    private void hideKeyboard() {
        InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        View focus = getCurrentFocus();
        if (imm != null && focus != null) {
            imm.hideSoftInputFromWindow(focus.getWindowToken(), 0);
        }
    }

    private void actualizarEstadoNubeVisual() {
        actualizarVisibilidadAdmin();
        if (tvEstadoNube == null) return;
        String ultimaSync = syncManager.getUltimaSincronizacion();

        if (syncManager.tieneSesion()) {
            tvEstadoNube.setVisibility(View.VISIBLE);
            String alias = syncManager.getAlias();
            String prefijo = alias.isEmpty() ? "● Cannon Web" : ("● " + alias);
            if (!ultimaSync.isEmpty()) {
                tvEstadoNube.setText(prefijo + " · " + ultimaSync);
            } else {
                tvEstadoNube.setText(prefijo + " conectado");
            }
        } else {
            tvEstadoNube.setVisibility(View.VISIBLE);
            tvEstadoNube.setText("○ Sin sesión · Toca Sincronizar");
        }
    }

    private void ejecutarSincronizacion(boolean silencioso) {
        if (!syncManager.tieneSesion()) {
            if (!silencioso) {
                mostrarDialogoLoginCannonWeb();
            }
            return;
        }

        syncManager.sincronizar(new CannonApiSyncManager.SyncCallback() {
            @Override
            public void onIniciando() {
                btnSincronizarNube.setEnabled(false);
                btnSincronizarNube.setText("Conectando...");
                if (tvEstadoNube != null) {
                    tvEstadoNube.setVisibility(View.VISIBLE);
                    tvEstadoNube.setText("Sincronizando con Cannon Web...");
                }
            }

            @Override
            public void onSuccess(
                    HashMap<String, HashMap<String, Double>> precios,
                    HashMap<String, Double> descuentos,
                    HashMap<String, HashMap<String, Double>> descuentosPorPlaza,
                    HashMap<String, ExcelCatalogParser.SkuInfo> skuMap,
                    CannonApiSyncManager.CampanaInfo campana,
                    String horaSync) {
                btnSincronizarNube.setEnabled(true);
                btnSincronizarNube.setText("Sincronizar");

                repository.actualizarCatalogoCompleto(precios, descuentos, descuentosPorPlaza, skuMap);
                actualizarAdaptadorProductos();
                actualizarListaCatalogo();

                if (!productoSeleccionado.isEmpty() && repository.existeProducto(productoSeleccionado)) {
                    seleccionarProducto(productoSeleccionado);
                }

                actualizarEstadoNubeVisual();
                int totalSkus = (skuMap != null) ? skuMap.size() : repository.totalSkus();
                String extraCamp = (campana != null && campana.estaVigenteHoy())
                        ? (" · Campaña hasta " + campana.fin)
                        : "";
                Toast.makeText(
                        MainActivity.this,
                        "✅ Catálogo sincronizado (" + precios.size() + " productos, " + totalSkus + " SKUs" + extraCamp + ")",
                        Toast.LENGTH_LONG
                ).show();
            }

            @Override
            public void onSesionRequerida(String motivo) {
                btnSincronizarNube.setEnabled(true);
                btnSincronizarNube.setText("Sincronizar");
                actualizarEstadoNubeVisual();
                if (!silencioso) {
                    Toast.makeText(MainActivity.this, motivo, Toast.LENGTH_SHORT).show();
                    mostrarDialogoLoginCannonWeb();
                }
            }

            @Override
            public void onError(String mensajeError, boolean esErrorConexion) {
                btnSincronizarNube.setEnabled(true);
                btnSincronizarNube.setText("Sincronizar");

                if (esErrorConexion) {
                    if (tvEstadoNube != null) {
                        tvEstadoNube.setText("Sin conexión · Catálogo local");
                    }
                    if (!silencioso) {
                        Toast.makeText(MainActivity.this, "⚠️ Sin conexión con Cannon Web. Usando catálogo local.", Toast.LENGTH_LONG).show();
                    }
                } else {
                    if (tvEstadoNube != null) {
                        tvEstadoNube.setText("Error: " + mensajeError);
                    }
                    Toast.makeText(MainActivity.this, mensajeError, Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    private void mostrarDialogoLoginCannonWeb() {
        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (20 * getResources().getDisplayMetrics().density);
        container.setPadding(pad, pad / 2, pad, 0);

        final TextInputEditText inputAlias = new TextInputEditText(this);
        inputAlias.setHint("Tu nombre / alias (ej. Sebastián)");
        inputAlias.setText(syncManager.getAlias());
        container.addView(inputAlias);

        final TextInputEditText inputClave = new TextInputEditText(this);
        inputClave.setHint("Clave compartida de Cannon Web");
        inputClave.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        container.addView(inputClave);

        new AlertDialog.Builder(this)
                .setTitle("🌐 Conectar a Cannon Web")
                .setMessage("Inicia sesión en " + syncManager.getBaseUrl() + " para compartir el mismo catálogo y precios:")
                .setView(container)
                .setPositiveButton("Conectar y Sincronizar", (d, w) -> {
                    String alias = inputAlias.getText() != null ? inputAlias.getText().toString().trim() : "";
                    String clave = inputClave.getText() != null ? inputClave.getText().toString().trim() : "";
                    syncManager.login(alias, clave, new CannonApiSyncManager.LoginCallback() {
                        @Override
                        public void onIniciando() {
                            btnSincronizarNube.setEnabled(false);
                            btnSincronizarNube.setText("Ingresando...");
                        }

                        @Override
                        public void onSuccess(String aliasOk, String rol) {
                            btnSincronizarNube.setEnabled(true);
                            btnSincronizarNube.setText("Sincronizar");
                            actualizarEstadoNubeVisual();
                            ejecutarSincronizacion(false);
                        }

                        @Override
                        public void onError(String mensajeError, boolean esErrorConexion) {
                            btnSincronizarNube.setEnabled(true);
                            btnSincronizarNube.setText("Sincronizar");
                            Toast.makeText(MainActivity.this, mensajeError, Toast.LENGTH_LONG).show();
                        }
                    });
                })
                .setNegativeButton("Cancelar", null)
                .show();
    }

    private void iniciarEscaneoCamara() {
        ScanOptions options = new ScanOptions();
        options.setPrompt("Apunta la cámara al código de barras o SKU del producto");
        options.setBeepEnabled(true);
        options.setOrientationLocked(true);
        options.setCaptureActivity(PortraitCaptureActivity.class);
        options.setBarcodeImageEnabled(false);
        barcodeLauncher.launch(options);
    }

    private void procesarSkuEscaneado(String sku) {
        if (sku == null || sku.trim().isEmpty()) return;
        String skuLimpio = sku.trim().toUpperCase();
        ExcelCatalogParser.SkuInfo info = repository.buscarPorSku(skuLimpio);

        bottomNavigation.setSelectedItemId(R.id.nav_calculator);
        scrollCotizador.setVisibility(View.VISIBLE);
        layoutCatalogo.setVisibility(View.GONE);
        fabAgregarProducto.setVisibility(View.GONE);
        tvHeaderSubtitulo.setText("Cotizador Comercial");
        if (scrollCotizador != null) {
            scrollCotizador.post(() -> scrollCotizador.scrollTo(0, 0));
        }

        if (info != null) {
            autoProducto.setText(info.producto, false);
            seleccionarProducto(info.producto, info.plaza, skuLimpio);

            Toast.makeText(this, "🎯 SKU: " + skuLimpio + " • " + info.plaza, Toast.LENGTH_SHORT).show();
        } else {
            // Si no está en el XLSX local, consultamos directo en cannonhome.cl y permitimos agregarlo
            modoSoloWeb = true;
            productoSeleccionado = "SKU " + skuLimpio;
            plazaSeleccionada = "Única";
            skuActivo = skuLimpio;
            precioSeleccionado = 0.0;
            autoProducto.setText("", false);
            chipGroupPlazas.removeAllViews();
            layoutSelectorPlaza.setVisibility(View.GONE);
            tvResumenProducto.setText("Buscando SKU " + skuLimpio + "...");
            tvResumenPlaza.setText("Consulta directa a cannonhome.cl");
            if (btnEditarProductoCotizador != null) {
                btnEditarProductoCotizador.setText("Agregar");
                btnEditarProductoCotizador.setVisibility(View.VISIBLE);
            }
            actualizarResumenSkuYManual();
            actualizarUIPrecio();
            consultarWebParaSeleccionActual();

            Toast.makeText(this, "🔎 SKU no está en catálogo, buscando en cannonhome.cl...", Toast.LENGTH_SHORT).show();
        }
    }

    private void abrirDialogoParaSkuEscaneado() {
        String nombreSugerido = "";
        double precioSugerido = 0.0;
        if (ultimaInfoWeb != null && !ultimaInfoWeb.nombreWeb.isEmpty()) {
            nombreSugerido = ultimaInfoWeb.nombreWeb;
            precioSugerido = ultimaInfoWeb.precioNormalWeb;
        }
        mostrarDialogoProducto(null, null, skuActivo, nombreSugerido, precioSugerido);
    }

    private void seleccionarPlazaEspecifica(String plazaBuscada) {
        if (plazaBuscada == null || plazaBuscada.isEmpty()) return;
        for (int i = 0; i < chipGroupPlazas.getChildCount(); i++) {
            View v = chipGroupPlazas.getChildAt(i);
            if (v instanceof Chip) {
                Chip chip = (Chip) v;
                if (chip.getText().toString().equalsIgnoreCase(plazaBuscada)) {
                    chip.setChecked(true);
                    chip.performClick();
                    return;
                }
            }
        }
    }

    private void configurarPanelAdmin() {
        if (switchAdminCampanaFecha != null) {
            switchAdminCampanaFecha.setOnCheckedChangeListener((buttonView, isChecked) -> {
                if (tilAdminCampNombre != null) tilAdminCampNombre.setVisibility(isChecked ? View.VISIBLE : View.GONE);
                if (tilAdminCampFin != null) tilAdminCampFin.setVisibility(isChecked ? View.VISIBLE : View.GONE);
            });
        }
        if (etAdminCampFin != null) {
            etAdminCampFin.setOnClickListener(v -> {
                Calendar cal = Calendar.getInstance();
                String actual = etAdminCampFin.getText() != null ? etAdminCampFin.getText().toString().trim() : "";
                if (actual.matches("\\d{4}-\\d{2}-\\d{2}")) {
                    try {
                        String[] p = actual.split("-");
                        cal.set(Integer.parseInt(p[0]), Integer.parseInt(p[1]) - 1, Integer.parseInt(p[2]));
                    } catch (Exception ignored) {}
                }
                new DatePickerDialog(
                        this,
                        (picker, y, m, d) -> etAdminCampFin.setText(String.format(Locale.US, "%04d-%02d-%02d", y, m + 1, d)),
                        cal.get(Calendar.YEAR),
                        cal.get(Calendar.MONTH),
                        cal.get(Calendar.DAY_OF_MONTH)
                ).show();
            });
        }
        if (btnAdminRefrescar != null) {
            btnAdminRefrescar.setOnClickListener(v -> cargarPanelAdmin());
        }
        if (btnAdminGuardarCampana != null) {
            btnAdminGuardarCampana.setOnClickListener(v -> {
                boolean activa = switchAdminCampanaFecha != null && switchAdminCampanaFecha.isChecked();
                String nombre = (etAdminCampNombre != null && etAdminCampNombre.getText() != null)
                        ? etAdminCampNombre.getText().toString().trim() : "";
                String fin = (etAdminCampFin != null && etAdminCampFin.getText() != null)
                        ? etAdminCampFin.getText().toString().trim() : "";
                if (activa && fin.isEmpty()) {
                    Toast.makeText(this, "Selecciona una fecha de término para la campaña", Toast.LENGTH_SHORT).show();
                    return;
                }
                btnAdminGuardarCampana.setEnabled(false);
                syncManager.guardarCampanaAdmin(activa, nombre, activa ? fin : "", new CannonApiSyncManager.JsonCallback() {
                    @Override
                    public void onSuccess(JSONObject data) {
                        btnAdminGuardarCampana.setEnabled(true);
                        Toast.makeText(
                                MainActivity.this,
                                activa ? ("✅ Campaña guardada hasta " + fin) : "✅ Formato Lunes a Jueves activado",
                                Toast.LENGTH_SHORT
                        ).show();
                        ejecutarSincronizacion(true);
                    }

                    @Override
                    public void onError(String detalle) {
                        btnAdminGuardarCampana.setEnabled(true);
                        Toast.makeText(MainActivity.this, "Error: " + detalle, Toast.LENGTH_LONG).show();
                    }
                });
            });
        }
        if (btnAdminSubirExcel != null) {
            btnAdminSubirExcel.setOnClickListener(v -> excelPickerLauncher.launch(new String[]{
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    "application/vnd.ms-excel",
                    "*/*"
            }));
        }
        if (btnAdminRotarClave != null) {
            btnAdminRotarClave.setOnClickListener(v -> {
                String nueva = (etAdminNuevaClave != null && etAdminNuevaClave.getText() != null)
                        ? etAdminNuevaClave.getText().toString().trim() : "";
                if (nueva.length() < 4) {
                    Toast.makeText(this, "La clave debe tener al menos 4 caracteres", Toast.LENGTH_SHORT).show();
                    return;
                }
                new AlertDialog.Builder(this)
                        .setTitle("¿Cambiar clave compartida?")
                        .setMessage("Se cerrarán todas las sesiones de usuarios actuales.")
                        .setPositiveButton("Cambiar", (d, w) -> syncManager.rotarClaveAdmin(nueva, new CannonApiSyncManager.JsonCallback() {
                            @Override
                            public void onSuccess(JSONObject data) {
                                if (etAdminNuevaClave != null) etAdminNuevaClave.setText("");
                                Toast.makeText(MainActivity.this, "✅ Clave cambiada. Sesiones cerradas: " + data.optInt("sesiones_cerradas", 0), Toast.LENGTH_LONG).show();
                                cargarPanelAdmin();
                            }

                            @Override
                            public void onError(String detalle) {
                                Toast.makeText(MainActivity.this, "Error: " + detalle, Toast.LENGTH_LONG).show();
                            }
                        }))
                        .setNegativeButton("Cancelar", null)
                        .show();
            });
        }
    }

    private void cargarPanelAdmin() {
        if (!syncManager.esAdmin()) return;

        syncManager.obtenerCampanaAdmin(new CannonApiSyncManager.JsonCallback() {
            @Override
            public void onSuccess(JSONObject data) {
                boolean activa = data.optBoolean("campana_activa", false);
                String nombre = data.optString("campana_nombre", "");
                String fin = data.optString("campana_fin", "");
                if (switchAdminCampanaFecha != null) switchAdminCampanaFecha.setChecked(activa);
                if (etAdminCampNombre != null) etAdminCampNombre.setText(nombre);
                if (etAdminCampFin != null) etAdminCampFin.setText(fin);
                if (tilAdminCampNombre != null) tilAdminCampNombre.setVisibility(activa ? View.VISIBLE : View.GONE);
                if (tilAdminCampFin != null) tilAdminCampFin.setVisibility(activa ? View.VISIBLE : View.GONE);
            }

            @Override
            public void onError(String detalle) { }
        });

        syncManager.listarRevisionAdmin(new CannonApiSyncManager.JsonCallback() {
            @Override
            public void onSuccess(JSONObject data) {
                renderizarPendientesRevision(data.optJSONArray("pendientes"));
            }

            @Override
            public void onError(String detalle) { }
        });

        syncManager.listarSesionesAdmin(new CannonApiSyncManager.JsonCallback() {
            @Override
            public void onSuccess(JSONObject data) {
                renderizarSesionesAdmin(data.optJSONArray("sesiones"));
            }

            @Override
            public void onError(String detalle) { }
        });

        syncManager.obtenerHistorialWebAdmin(new CannonApiSyncManager.JsonCallback() {
            @Override
            public void onSuccess(JSONObject data) {
                if (tvAdminWebResumen != null) {
                    int total = data.optInt("total_guardados", 0);
                    JSONArray hist = data.optJSONArray("historial");
                    int cambios = hist != null ? hist.length() : 0;
                    tvAdminWebResumen.setText("Precios web en caché SQLite: " + total + " SKUs · Últimos cambios: " + cambios);
                }
            }

            @Override
            public void onError(String detalle) { }
        });

        syncManager.obtenerClaveActualAdmin(new CannonApiSyncManager.JsonCallback() {
            @Override
            public void onSuccess(JSONObject data) {
                if (tvAdminClaveActual != null) {
                    String clave = data.optString("clave_actual", "");
                    if (!clave.isEmpty()) {
                        tvAdminClaveActual.setText("Clave actual de usuarios: " + clave);
                    } else {
                        tvAdminClaveActual.setText("Clave actual: inicial del servidor (cámbiala una vez para verla aquí)");
                    }
                }
            }

            @Override
            public void onError(String detalle) { }
        });
    }

    private void renderizarPendientesRevision(JSONArray pendientes) {
        if (layoutAdminRevisionList == null) return;
        layoutAdminRevisionList.removeAllViews();
        int total = pendientes != null ? pendientes.length() : 0;
        if (tvAdminRevisionTitulo != null) {
            tvAdminRevisionTitulo.setText("Productos manuales por revisar (" + total + ")");
        }
        if (total == 0) {
            TextView tv = new TextView(this);
            tv.setText("No hay productos manuales pendientes.");
            tv.setTextColor(ContextCompat.getColor(this, R.color.text_secondary));
            tv.setTextSize(12.5f);
            layoutAdminRevisionList.addView(tv);
            return;
        }
        for (int i = 0; i < pendientes.length(); i++) {
            JSONObject item = pendientes.optJSONObject(i);
            if (item == null) continue;
            String sku = item.optString("sku", "");
            String nombre = item.optString("nombre", "");
            String plaza = item.optString("plaza_codigo", "");
            double precio = item.optDouble("precio_normal", 0);
            double dcto = item.optDouble("descuento", 0);
            String autor = item.optString("autor", "");

            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.VERTICAL);
            row.setPadding(0, 10, 0, 10);

            TextView tv = new TextView(this);
            tv.setText(nombre + " (" + plaza + ") · " + CotizadorEngine.formatearMoneda(precio) + " (-" + Math.round(dcto) + "%)\nAgregado por: " + autor);
            tv.setTextColor(ContextCompat.getColor(this, R.color.text_primary));
            tv.setTextSize(12.5f);
            row.addView(tv);

            LinearLayout btns = new LinearLayout(this);
            btns.setOrientation(LinearLayout.HORIZONTAL);
            btns.setPadding(0, 6, 0, 0);

            MaterialButton btnOk = new MaterialButton(this);
            btnOk.setText("Aprobar");
            btnOk.setTextSize(11.5f);
            btnOk.setOnClickListener(v -> resolverRevision(sku, "aprobar"));

            MaterialButton btnNo = new MaterialButton(this, null, com.google.android.material.R.attr.materialButtonOutlinedStyle);
            btnNo.setText("Rechazar");
            btnNo.setTextSize(11.5f);
            btnNo.setTextColor(ContextCompat.getColor(this, R.color.cannon_red));
            btnNo.setOnClickListener(v -> resolverRevision(sku, "rechazar"));

            btns.addView(btnOk);
            btns.addView(btnNo);
            row.addView(btns);
            layoutAdminRevisionList.addView(row);
        }
    }

    private void resolverRevision(String sku, String accion) {
        syncManager.resolverRevisionAdmin(sku, accion, new CannonApiSyncManager.JsonCallback() {
            @Override
            public void onSuccess(JSONObject data) {
                Toast.makeText(MainActivity.this, "Producto " + accion + "do", Toast.LENGTH_SHORT).show();
                cargarPanelAdmin();
                ejecutarSincronizacion(true);
            }

            @Override
            public void onError(String detalle) {
                Toast.makeText(MainActivity.this, "Error: " + detalle, Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void renderizarSesionesAdmin(JSONArray sesiones) {
        if (layoutAdminSesionesList == null) return;
        layoutAdminSesionesList.removeAllViews();
        int total = sesiones != null ? sesiones.length() : 0;
        if (total == 0) {
            TextView tv = new TextView(this);
            tv.setText("No hay sesiones activas.");
            tv.setTextColor(ContextCompat.getColor(this, R.color.text_secondary));
            tv.setTextSize(12.5f);
            layoutAdminSesionesList.addView(tv);
            return;
        }
        for (int i = 0; i < sesiones.length(); i++) {
            JSONObject s = sesiones.optJSONObject(i);
            if (s == null) continue;
            String id = s.optString("id", "");
            String alias = s.optString("alias", "");
            String rol = s.optString("rol", "usuario");
            String ultimo = s.optString("ultimo_acceso", "");

            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setPadding(0, 8, 0, 8);

            TextView tv = new TextView(this);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
            tv.setLayoutParams(lp);
            tv.setText(alias + " (" + rol + ")\nÚltimo: " + ultimo);
            tv.setTextColor(ContextCompat.getColor(this, R.color.text_primary));
            tv.setTextSize(12f);
            row.addView(tv);

            if (!"admin".equalsIgnoreCase(rol)) {
                MaterialButton btnExp = new MaterialButton(this, null, com.google.android.material.R.attr.materialButtonOutlinedStyle);
                btnExp.setText("Expulsar");
                btnExp.setTextSize(11f);
                btnExp.setTextColor(ContextCompat.getColor(this, R.color.cannon_red));
                btnExp.setOnClickListener(v -> syncManager.expulsarSesionAdmin(id, new CannonApiSyncManager.JsonCallback() {
                    @Override
                    public void onSuccess(JSONObject data) {
                        Toast.makeText(MainActivity.this, "Sesión expulsada", Toast.LENGTH_SHORT).show();
                        cargarPanelAdmin();
                    }

                    @Override
                    public void onError(String detalle) {
                        Toast.makeText(MainActivity.this, "Error: " + detalle, Toast.LENGTH_SHORT).show();
                    }
                }));
                row.addView(btnExp);
            }
            layoutAdminSesionesList.addView(row);
        }
    }

    private void subirExcelDesdeUri(Uri uri) {
        try {
            String nombre = "catalogo.xlsx";
            try (Cursor c = getContentResolver().query(uri, null, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (idx >= 0) nombre = c.getString(idx);
                }
            }
            if (!nombre.toLowerCase(Locale.ROOT).endsWith(".xlsx")) {
                Toast.makeText(this, "Selecciona un archivo .xlsx válido", Toast.LENGTH_LONG).show();
                return;
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            try (InputStream is = getContentResolver().openInputStream(uri)) {
                if (is == null) return;
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) != -1) {
                    baos.write(buf, 0, n);
                }
            }
            Toast.makeText(this, "Subiendo " + nombre + " al servidor...", Toast.LENGTH_SHORT).show();
            syncManager.subirExcelAdmin(nombre, baos.toByteArray(), new CannonApiSyncManager.JsonCallback() {
                @Override
                public void onSuccess(JSONObject data) {
                    int skus = data.optInt("total_skus", 0);
                    Toast.makeText(MainActivity.this, "✅ Catálogo actualizado en servidor (" + skus + " SKUs)", Toast.LENGTH_LONG).show();
                    ejecutarSincronizacion(true);
                }

                @Override
                public void onError(String detalle) {
                    Toast.makeText(MainActivity.this, "Error subiendo Excel: " + detalle, Toast.LENGTH_LONG).show();
                }
            });
        } catch (Exception e) {
            Toast.makeText(this, "Error leyendo archivo: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private void cargarImagenProducto(String url) {
        if (ivProductoResultado == null) return;
        String limpia = url != null ? url.trim() : "";
        imagenProductoActualUrl = limpia;
        if (limpia.isEmpty()) {
            ivProductoResultado.setVisibility(View.GONE);
            Glide.with(this).clear(ivProductoResultado);
            return;
        }
        ivProductoResultado.setVisibility(View.VISIBLE);
        Glide.with(this)
                .load(limpia)
                .diskCacheStrategy(DiskCacheStrategy.AUTOMATIC)
                .transition(DrawableTransitionOptions.withCrossFade(200))
                .into(ivProductoResultado);
    }

    private void mostrarDialogoImagenProducto() {
        String titulo = productoSeleccionado != null && !productoSeleccionado.isEmpty()
                ? productoSeleccionado
                : (ultimaInfoWeb != null ? ultimaInfoWeb.nombreWeb : "Producto Cannon");
        String skuMostrar = !skuActivo.isEmpty() ? skuActivo : (ultimaInfoWeb != null ? ultimaInfoWeb.sku : "");
        mostrarDialogoImagenProducto(imagenProductoActualUrl, titulo, skuMostrar);
    }

    private void mostrarDialogoImagenProducto(String url, String titulo, String skuMostrar) {
        String limpia = url != null ? url.trim() : "";
        if (limpia.isEmpty()) return;
        Dialog dialog = new Dialog(this);
        View view = LayoutInflater.from(this).inflate(R.layout.dialog_product_image, null);
        dialog.setContentView(view);
        if (dialog.getWindow() != null) {
            dialog.getWindow().setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            dialog.getWindow().setLayout(
                    (int) (getResources().getDisplayMetrics().widthPixels * 0.92),
                    android.view.ViewGroup.LayoutParams.WRAP_CONTENT);
        }

        TextView tvTitle = view.findViewById(R.id.tvDialogImageTitle);
        TextView tvSub = view.findViewById(R.id.tvDialogImageSub);
        ShapeableImageView ivFull = view.findViewById(R.id.ivDialogProductFull);
        MaterialButton btnCerrar = view.findViewById(R.id.btnCerrarImagenProducto);

        tvTitle.setText(titulo != null && !titulo.isEmpty() ? titulo : "Producto Cannon");
        if (skuMostrar != null && !skuMostrar.trim().isEmpty()) {
            tvSub.setVisibility(View.VISIBLE);
            tvSub.setText("SKU: " + skuMostrar.trim());
        }

        Glide.with(this)
                .load(limpia)
                .diskCacheStrategy(DiskCacheStrategy.AUTOMATIC)
                .transition(DrawableTransitionOptions.withCrossFade(200))
                .into(ivFull);

        btnCerrar.setOnClickListener(v -> dialog.dismiss());
        dialog.show();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (syncManager != null) {
            syncManager.shutdown();
        }
        if (webClient != null) {
            webClient.shutdown();
        }
    }
}
