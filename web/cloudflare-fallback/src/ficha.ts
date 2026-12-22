interface CatalogV1Plaza {
	sku: string;
	plaza_codigo: string;
	plaza: string;
	precio_normal: number;
	descuento: number;
	image_url?: string;
}

interface CatalogV1Producto {
	nombre: string;
	nombre_normalizado?: string;
	categoria: string;
	plazas: CatalogV1Plaza[];
}

export interface CatalogV1 {
	productos?: CatalogV1Producto[];
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function calcularOfertaCannon(precioNormal: number, descuento: number): number {
	if (!descuento || descuento <= 0) return Math.round(precioNormal);
	const raw = precioNormal * (1 - descuento / 100);
	return Math.max(0, Math.round(raw / 100) * 100 - 10);
}

function formatoClp(valor: number): string {
	const num = Math.round(valor);
	return `$ ${num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
}

const ORDEN_PLAZA: Record<string, number> = {
	"1.0": 1,
	"1.5": 2,
	"2.0": 3,
	"2.5": 4,
	"3.0": 5,
	"Única": 99,
};

export function renderizarFichaProducto(
	catalogo: CatalogV1 | null,
	skuRaw: string,
): { html: string; status: number } {
	const skuLimpio = (skuRaw || "").trim().toUpperCase();
	const productos = catalogo?.productos ?? [];

	let encontradoProd: CatalogV1Producto | null = null;
	let encontradoPlaza: CatalogV1Plaza | null = null;

	for (const prod of productos) {
		for (const pl of prod.plazas ?? []) {
			if ((pl.sku || "").trim().toUpperCase() === skuLimpio) {
				encontradoProd = prod;
				encontradoPlaza = pl;
				break;
			}
		}
		if (encontradoProd) break;
	}

	if (!skuLimpio || skuLimpio.length > 40 || !encontradoProd || !encontradoPlaza) {
		return {
			status: 404,
			html: `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Producto no encontrado — Cannon</title>
<style>body{font-family:system-ui,sans-serif;background:#f4f6f9;color:#111;display:grid;place-items:center;min-height:100vh;margin:0;padding:20px;text-align:center}.box{background:#fff;padding:28px 22px;border-radius:16px;max-width:380px;box-shadow:0 6px 24px rgba(0,0,0,.08)}</style>
</head><body><div class="box"><h1 style="font-size:1.25rem;margin:0 0 8px;color:#0f2d52">Producto no disponible</h1><p style="margin:0;color:#555;font-size:.95rem">Consulta con un vendedor en tienda.</p></div></body></html>`,
		};
	}

	const plazasOrd = [...(encontradoProd.plazas ?? [])].sort((a, b) => {
		const diffPrecio = Number(a.precio_normal || 0) - Number(b.precio_normal || 0);
		if (diffPrecio !== 0) return diffPrecio;
		const ordA = ORDEN_PLAZA[a.plaza_codigo] ?? 50;
		const ordB = ORDEN_PLAZA[b.plaza_codigo] ?? 50;
		if (ordA !== ordB) return ordA - ordB;
		return (a.plaza_codigo || "").localeCompare(b.plaza_codigo || "");
	});

	const nombreEsc = escapeHtml(encontradoProd.nombre);
	const catEsc = escapeHtml(encontradoProd.categoria);
	const skuEsc = escapeHtml(encontradoPlaza.sku);

	const filasHtml = plazasOrd
		.map((p) => {
			const plazaTxt = escapeHtml(p.plaza || p.plaza_codigo || "Única");
			const pSku = escapeHtml(p.sku);
			const normal = Number(p.precio_normal || 0);
			const dcto = Number(p.descuento || 0);
			const oferta = calcularOfertaCannon(normal, dcto);
			const esActual = (p.sku || "").trim().toUpperCase() === skuLimpio;
			const rowCls = esActual ? "row active" : "row";
			const badgeDcto = dcto > 0 ? `<span class="badge">-${Math.round(dcto)}%</span>` : "";
			const antesHtml = dcto > 0 ? `<span class="antes">${formatoClp(normal)}</span>` : "";
			return (
				`<div class="${rowCls}">` +
				`<div class="plaza-col"><strong>${plazaTxt}</strong><small>${pSku}</small></div>` +
				`<div class="price-col">${badgeDcto}${antesHtml}<span class="ahora">${formatoClp(oferta)}</span></div>` +
				`</div>`
			);
		})
		.join("");

	const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <title>${nombreEsc} — Cannon</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#eef2f6;color:#141a22;padding:16px}
    .wrap{max-width:480px;margin:0 auto}
    .card{background:#fff;border-radius:18px;padding:20px;box-shadow:0 8px 28px rgba(15,45,82,.1);border:1px solid #dbe3ec}
    .brand{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}
    .cat{background:#e8f0f8;color:#0f2d52;font-size:.75rem;font-weight:700;padding:4px 10px;border-radius:999px;text-transform:uppercase}
    .sku-tag{font-family:ui-monospace,Consolas,monospace;font-size:.78rem;color:#52606d}
    h1{font-size:1.3rem;line-height:1.25;margin:0 0 16px;color:#0c2340}
    .list{display:flex;flex-direction:column;gap:10px}
    .row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 14px;border-radius:12px;border:1px solid #e2e8f0;background:#fafbfd}
    .row.active{border-color:#1f4e79;background:#f0f7ff}
    .plaza-col{display:flex;flex-direction:column;gap:2px}
    .plaza-col strong{font-size:.98rem;color:#0f2d52}
    .plaza-col small{font-family:ui-monospace,Consolas,monospace;font-size:.72rem;color:#64748b}
    .price-col{display:flex;flex-direction:column;align-items:flex-end;gap:2px}
    .badge{background:#c00000;color:#fff;font-size:.72rem;font-weight:800;padding:2px 7px;border-radius:999px}
    .antes{font-size:.82rem;color:#64748b;text-decoration:line-through}
    .ahora{font-size:1.25rem;font-weight:900;color:#0c2340}
    .foot{margin-top:16px;text-align:center;font-size:.78rem;font-weight:700;letter-spacing:.08em;color:#475569;text-transform:uppercase}
  </style>
</head>
<body>
  <main class="wrap">
    <section class="card">
      <div class="brand">
        <span class="cat">${catEsc}</span>
        <span class="sku-tag">SKU ${skuEsc}</span>
      </div>
      <h1>${nombreEsc}</h1>
      <div class="list">${filasHtml}</div>
      <p class="foot">Confirmar precios en caja</p>
    </section>
  </main>
</body>
</html>`;

	return { status: 200, html };
}
