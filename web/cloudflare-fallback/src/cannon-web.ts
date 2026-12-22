const GRAPHQL_ENDPOINT = "https://cannonhome.cl/graphql";
const TIMEOUT_MS = 8000;
const PRODUCT_FIELDS =
	"items { name sku url_key stock_status small_image { url } image { url } " +
	"price_range { minimum_price { regular_price { value } final_price { value } discount { percent_off } } } }";

const STOPWORDS_BUSQUEDA = new Set([
	"plaza",
	"plazas",
	"king",
	"super",
	"unica",
	"del",
	"las",
	"los",
	"con",
	"para",
	"room",
]);

const TIPOS_PRODUCTO = [
	"funda plumon",
	"cubrecolchon",
	"room spray",
	"plumon",
	"sabana",
	"quilt",
	"cubrecama",
	"almohada",
	"topper",
	"toalla",
	"alfombra",
	"funda",
	"frazada",
	"cojin",
	"piecera",
	"difusor",
	"spray",
	"vela",
	"bata",
	"pantufla",
	"colchon",
	"cama",
	"respaldo",
	"velador",
	"manta",
	"cortina",
	"mantel",
	"protector",
];

export interface ResultadoWebCannon {
	sku: string;
	nombre: string;
	url: string;
	image_url: string;
	precio_normal: number;
	precio_oferta: number;
	descuento: number;
	stock: boolean;
	encontrado_por: "sku" | "nombre";
}

interface GraphQlProductItem {
	sku?: string;
	name?: string;
	url_key?: string;
	stock_status?: string;
	image?: { url?: string } | null;
	small_image?: { url?: string } | null;
	price_range?: {
		minimum_price?: {
			regular_price?: { value?: number };
			final_price?: { value?: number };
			discount?: { percent_off?: number };
		};
	};
}

interface GraphQlResponse {
	data?: {
		products?: {
			items?: GraphQlProductItem[];
		};
	};
}

function normalizarTexto(texto: string): string {
	if (!texto) return "";
	return texto
		.trim()
		.toLowerCase()
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.split(/\s+/)
		.filter(Boolean)
		.join(" ");
}

function escaparGraphql(texto: string): string {
	if (!texto) return "";
	return texto
		.replace(/\\/g, "\\\\")
		.replace(/"/g, '\\"')
		.replace(/\r/g, "\\r")
		.replace(/\n/g, "\\n")
		.replace(/\t/g, "\\t");
}

function normalizarPlazaParaBusqueda(plaza: string): string {
	if (!plaza) return "";
	const p = plaza.trim().toLowerCase();
	if (!p || p === "única" || p === "unica") return "";
	const mapa: Record<string, string> = {
		"1.0": "1 plaza",
		"1": "1 plaza",
		"1.5": "1.5 plazas",
		"2.0": "2 plazas",
		"2": "2 plazas",
		"2.5": "king",
		"3.0": "super king",
		"3": "super king",
	};
	return mapa[p] ?? plaza.trim();
}

function construirTerminoBusqueda(nombreProducto: string, plaza = ""): string {
	if (!nombreProducto) return "";
	let limpio = nombreProducto
		.replace(/\b(\d{3,4})\s*H\b/gi, "$1 Hilos")
		.replace(/\b100%(?:\s*Alg\b)?/gi, " ")
		.replace(/\b(CN|RS|AF|EC|BCF|WW|STWSH)\b/gi, " ")
		.replace(/\b[AWSVOI]\d{2}\b/gi, " ")
		.replace(/\bAlm\b\.?/gi, "Almohada")
		.replace(/\bSab\b\.?/gi, "Sabana")
		.replace(/\bFda\s*P\b\.?/gi, "Funda Plumon")
		.replace(/\bQ\b\.?/gi, "Quilt")
		.replace(/\b(ESTMP|ESTAMP)\b\.?/gi, "Estampado")
		.replace(/\bPLUM\b\.?/gi, "Pluma")
		.replace(/[^\w\s.]/g, " ")
		.replace(/(?<!\d)\.|\.(?!\d)/g, " ")
		.replace(/\s+/g, " ")
		.trim();

	const plazaNorm = normalizarPlazaParaBusqueda(plaza);
	if (plazaNorm && !limpio.toLowerCase().includes(plazaNorm.toLowerCase())) {
		limpio = `${limpio} ${plazaNorm}`.trim();
	}
	return limpio;
}

function detectarTipoProducto(locNorm: string): string | null {
	if (locNorm.includes("cubre colchon")) return "cubrecolchon";
	for (const t of TIPOS_PRODUCTO) {
		if (locNorm.includes(t)) return t;
	}
	return null;
}

function coincideTipoProducto(tipoDetectado: string, webNorm: string): boolean {
	if (tipoDetectado === "funda plumon") return webNorm.includes("funda") && webNorm.includes("plumon");
	if (tipoDetectado === "cubrecolchon") return webNorm.includes("cubrecolchon") || webNorm.includes("cubre colchon");
	if (tipoDetectado === "quilt" || tipoDetectado === "cubrecama") {
		return webNorm.includes("quilt") || webNorm.includes("cubrecama");
	}
	if (tipoDetectado === "room spray") return webNorm.includes("spray");
	return webNorm.includes(tipoDetectado);
}

function esTokenDeTipo(tok: string, tipoDetectado: string | null, palabrasTipo: string[]): boolean {
	if (tipoDetectado === "cubrecolchon" && (tok === "cubre" || tok === "colchon")) return true;
	for (const t of palabrasTipo) {
		if (tok === t || tok === `${t}s` || tok === `${t}es`) return true;
	}
	return false;
}

function contarCoincidenciasTokens(
	locNorm: string,
	webNorm: string,
	tipoDetectado: string | null,
): [number, number] {
	const palabrasTipo = tipoDetectado ? tipoDetectado.split(" ") : [];
	let significativos = 0;
	let coincidencias = 0;
	for (const tok of locNorm.split(" ")) {
		if (tok.length < 3 || STOPWORDS_BUSQUEDA.has(tok)) continue;
		if (esTokenDeTipo(tok, tipoDetectado, palabrasTipo)) continue;
		significativos += 1;
		if (webNorm.includes(tok) || (tok.length >= 5 && tok.endsWith("s") && webNorm.includes(tok.slice(0, -1)))) {
			coincidencias += 1;
		}
	}
	return [significativos, coincidencias];
}

function coincidePlazaEnNombre(nombreWeb: string, plazaPreferida: string): boolean {
	if (!nombreWeb || !plazaPreferida) return false;
	const n = normalizarTexto(nombreWeb);
	const p = normalizarTexto(plazaPreferida);
	if (n.includes(p)) return true;
	if (p === "1.0" || p === "1") return n.includes("1 plaza");
	if (p === "1.5") return n.includes("1.5") || n.includes("1,5");
	if (p === "2.0" || p === "2") return n.includes("2 plaza");
	if (p === "2.5" || p === "king") return n.includes("king") && !n.includes("super king");
	if (p === "3.0" || p === "super king") return n.includes("super king");
	return false;
}

function parsearRespuestaGraphql(
	dataJson: GraphQlResponse | null,
	opciones: {
		skuEsperado?: string;
		nombreEsperado?: string;
		plazaPreferida?: string;
		maxResultados?: number;
	},
): ResultadoWebCannon[] {
	const items = dataJson?.data?.products?.items ?? [];
	if (!Array.isArray(items) || items.length === 0) return [];

	const skuTarget = (opciones.skuEsperado || "").trim().toUpperCase();
	const nombreEsperado = (opciones.nombreEsperado || "").trim();
	const plazaPreferida = (opciones.plazaPreferida || "").trim();
	const maxResultados = opciones.maxResultados ?? 3;

	const validarNombre = !skuTarget && nombreEsperado.length > 0;
	const locNorm = validarNombre ? normalizarTexto(construirTerminoBusqueda(nombreEsperado, "")) : "";
	const tipoDetectado = validarNombre ? detectarTipoProducto(locNorm) : null;

	const candidatos: Array<{ puntaje: number; item: ResultadoWebCannon }> = [];
	for (let idx = 0; idx < items.length; idx += 1) {
		const raw = items[idx];
		if (!raw || typeof raw !== "object") continue;
		const itemSku = (raw.sku || "").trim().toUpperCase();
		const itemName = (raw.name || "").trim();
		if (skuTarget && itemSku !== skuTarget) continue;

		let tokenMatches = 0;
		if (validarNombre) {
			const webNorm = normalizarTexto(itemName);
			if (!locNorm || !webNorm) continue;
			if (tipoDetectado && !coincideTipoProducto(tipoDetectado, webNorm)) continue;
			const [signif, coinc] = contarCoincidenciasTokens(locNorm, webNorm, tipoDetectado);
			if (tipoDetectado === null && signif === 0) continue;
			if (coinc < Math.min(2, signif)) continue;
			tokenMatches = coinc;
		}

		const minPrice = raw.price_range?.minimum_price;
		if (!minPrice) continue;
		let regular = Number(minPrice.regular_price?.value ?? 0);
		let final = Number(minPrice.final_price?.value ?? 0);
		if (regular <= 0 && final > 0) regular = final;
		if (final <= 0 && regular > 0) final = regular;
		if (regular <= 0 && final <= 0) continue;

		let dcto = Number(minPrice.discount?.percent_off ?? 0);
		if (dcto <= 0 && regular > final) {
			dcto = ((regular - final) / regular) * 100;
		}

		const urlKey = (raw.url_key || "").trim();
		const urlProd = urlKey
			? `https://cannonhome.cl/${urlKey}.html`
			: `https://cannonhome.cl/catalogsearch/result/?q=${encodeURIComponent(itemSku || itemName)}`;

		const stockOk = (raw.stock_status || "").toUpperCase() === "IN_STOCK";
		let imageUrl = (raw.image?.url || raw.small_image?.url || "").trim();
		if (imageUrl.includes("placeholder")) imageUrl = "";

		let puntaje = 0;
		if (skuTarget && itemSku === skuTarget) puntaje += 1000;
		if (coincidePlazaEnNombre(itemName, plazaPreferida)) puntaje += 50;
		if (validarNombre) puntaje += 20 * tokenMatches;
		if (stockOk) puntaje += 15;
		puntaje += Math.max(0, 15 - idx);

		candidatos.push({
			puntaje,
			item: {
				sku: itemSku,
				nombre: itemName,
				url: urlProd,
				image_url: imageUrl,
				precio_normal: Math.round(regular),
				precio_oferta: Math.round(final),
				descuento: Math.round(dcto * 10) / 10,
				stock: stockOk,
				encontrado_por: skuTarget && itemSku === skuTarget ? "sku" : "nombre",
			},
		});
	}

	candidatos.sort((a, b) => b.puntaje - a.puntaje);
	return candidatos.slice(0, maxResultados).map((c) => c.item);
}

async function ejecutarGraphql(query: string): Promise<GraphQlResponse> {
	const resp = await fetch(GRAPHQL_ENDPOINT, {
		method: "POST",
		headers: {
			"Content-Type": "application/json; charset=UTF-8",
			Accept: "application/json",
			"User-Agent": "CannonWebFallback/1.0",
		},
		body: JSON.stringify({ query }),
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (!resp.ok) {
		throw new Error(`HTTP ${resp.status} desde cannonhome.cl`);
	}
	return (await resp.json()) as GraphQlResponse;
}

export async function consultarCannonhomeVivo(
	sku: string,
	nombre: string,
	plaza: string,
): Promise<ResultadoWebCannon[]> {
	const skuLimpio = (sku || "").trim().toUpperCase();
	const nombreLimpio = (nombre || "").trim();
	const plazaLimpia = (plaza || "").trim();
	if (!skuLimpio && !nombreLimpio) return [];

	if (skuLimpio) {
		const qSku = `{ products(filter: { sku: { eq: "${escaparGraphql(skuLimpio)}" } }) { ${PRODUCT_FIELDS} } }`;
		const dataSku = await ejecutarGraphql(qSku);
		const res = parsearRespuestaGraphql(dataSku, {
			skuEsperado: skuLimpio,
			plazaPreferida: plazaLimpia,
			maxResultados: 1,
		});
		if (res.length > 0) return res;
	}

	let terminoPlaza = "";
	if (nombreLimpio) {
		terminoPlaza = construirTerminoBusqueda(nombreLimpio, plazaLimpia);
		if (terminoPlaza) {
			const qNom = `{ products(search: "${escaparGraphql(terminoPlaza)}", sort: { relevance: DESC }, pageSize: 15) { ${PRODUCT_FIELDS} } }`;
			const dataNom = await ejecutarGraphql(qNom);
			const res = parsearRespuestaGraphql(dataNom, {
				nombreEsperado: nombreLimpio,
				plazaPreferida: plazaLimpia,
				maxResultados: 3,
			});
			if (res.length > 0) return res;
		}
	}

	if (nombreLimpio) {
		const terminoSin = construirTerminoBusqueda(nombreLimpio, "");
		if (terminoSin && terminoSin.toLowerCase() !== terminoPlaza.toLowerCase()) {
			const qSin = `{ products(search: "${escaparGraphql(terminoSin)}", sort: { relevance: DESC }, pageSize: 15) { ${PRODUCT_FIELDS} } }`;
			const dataSin = await ejecutarGraphql(qSin);
			const res = parsearRespuestaGraphql(dataSin, {
				nombreEsperado: nombreLimpio,
				plazaPreferida: plazaLimpia,
				maxResultados: 3,
			});
			if (res.length > 0) return res;
		}
	}

	return [];
}
