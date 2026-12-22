import { env } from "cloudflare:workers";
import {
	ORIGIN_COOKIE_NAME,
	EDGE_COOKIE_NAME,
	crearHeaderDeleteCookie,
	crearHeaderSetCookieEdge,
	estaBloqueadaPorRateLimit,
	extraerTokenEdge,
	firmarSesionEdge,
	limpiarIntentosFallidos,
	obtenerIpCliente,
	registrarIntentoFallido,
	verificarClavePbkdf2,
	verificarSesionEdge,
	type EdgeSessionPayload,
} from "./auth.ts";
import { consultarCannonhomeVivo } from "./cannon-web.ts";
import { renderizarFichaProducto, type CatalogV1 } from "./ficha.ts";

interface BackupMeta {
	updated_at?: string;
	etag?: string;
	skus_activos?: number;
	catalogo_version?: number;
	source?: string;
}

const ORIGIN_TIMEOUT_MS = 3000;
const CIRCUIT_OPEN_MS = 20_000;
const FAILOVER_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530]);
const FALLBACK_READONLY_MSG =
	"Servidor principal sin conexión (modo respaldo solo lectura). Intenta cuando vuelva internet.";

let originDownUntil = 0;

function aplicarHeadersPrivacidad(response: Response, modo?: "fallback"): Response {
	const headers = new Headers(response.headers);
	headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
	headers.set("X-Content-Type-Options", "nosniff");
	headers.set("Referrer-Policy", "no-referrer");
	if (modo === "fallback") {
		headers.set("X-Cannon-Mode", "fallback");
	}
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

function jsonFallback(
	data: unknown,
	status = 200,
	extraHeaders?: Record<string, string>,
): Response {
	const headers = new Headers({
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
	});
	if (extraHeaders) {
		for (const [k, v] of Object.entries(extraHeaders)) {
			headers.set(k, v);
		}
	}
	return aplicarHeadersPrivacidad(
		new Response(JSON.stringify(data), { status, headers }),
		"fallback",
	);
}

function textFallback(
	text: string,
	status = 200,
	contentType = "text/plain; charset=utf-8",
): Response {
	return aplicarHeadersPrivacidad(
		new Response(text, {
			status,
			headers: { "Content-Type": contentType },
		}),
		"fallback",
	);
}

async function leerJsonKv<T>(key: string): Promise<T | null> {
	const raw = await env.CANNON_BACKUP.get(key, "text");
	if (!raw) return null;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return null;
	}
}

async function exigirSesionEdge(request: Request): Promise<EdgeSessionPayload | null> {
	const token = extraerTokenEdge(request);
	return verificarSesionEdge(token, env.EDGE_SESSION_SECRET);
}

function obtenerContentTypePorRuta(pathname: string): string | null {
	const low = pathname.toLowerCase();
	if (low.endsWith(".wasm")) return "application/wasm";
	if (low.endsWith(".webmanifest")) return "application/manifest+json";
	if (low.endsWith(".js") || low.endsWith(".mjs")) return "application/javascript; charset=utf-8";
	if (low.endsWith(".css")) return "text/css; charset=utf-8";
	if (low.endsWith(".html")) return "text/html; charset=utf-8";
	if (low.endsWith(".svg")) return "image/svg+xml";
	if (low.endsWith(".png")) return "image/png";
	if (low.endsWith(".jpg") || low.endsWith(".jpeg")) return "image/jpeg";
	if (low.endsWith(".webp")) return "image/webp";
	if (low.endsWith(".woff2")) return "font/woff2";
	if (low.endsWith(".ttf")) return "font/ttf";
	return null;
}

async function servirAsset(
	request: Request,
	assetPath: string,
	extraHeaders?: Record<string, string>,
): Promise<Response> {
	const targetUrl = new URL(request.url);
	targetUrl.pathname = assetPath;
	targetUrl.search = "";
	if (!env.ASSETS) {
		return aplicarHeadersPrivacidad(
			new Response("Assets no disponibles", { status: 503 }),
			"fallback",
		);
	}
	const res = await env.ASSETS.fetch(new Request(targetUrl.toString(), { method: "GET" }));
	if (!res.ok) {
		return aplicarHeadersPrivacidad(
			new Response("No encontrado", { status: res.status }),
			"fallback",
		);
	}
	const headers = new Headers(res.headers);
	const mime = obtenerContentTypePorRuta(assetPath);
	if (mime) headers.set("Content-Type", mime);
	if (extraHeaders) {
		for (const [k, v] of Object.entries(extraHeaders)) {
			headers.set(k, v);
		}
	}
	return aplicarHeadersPrivacidad(
		new Response(res.body, { status: res.status, statusText: res.statusText, headers }),
		"fallback",
	);
}

async function intentarOrigen(request: Request, url: URL): Promise<Response | null> {
	if (url.hostname !== "c.spirifly.app") return null;
	if (String(env.FORCE_FALLBACK || "false").toLowerCase() === "true") return null;
	if (Date.now() < originDownUntil) return null;

	try {
		const upstreamReq = new Request(request, {
			signal: AbortSignal.timeout(ORIGIN_TIMEOUT_MS),
		});
		const upstreamRes = await fetch(upstreamReq);
		if (FAILOVER_STATUSES.has(upstreamRes.status)) {
			originDownUntil = Date.now() + CIRCUIT_OPEN_MS;
			return null;
		}

		// Mantener una cookie paralela firmada en el borde para sobrevivir cortes futuros
		const debeFirmarEdge =
			upstreamRes.status === 200 &&
			((request.method === "POST" && url.pathname === "/api/login") ||
				(request.method === "GET" && url.pathname === "/api/me"));

		if (debeFirmarEdge && env.EDGE_SESSION_SECRET) {
			const clone = upstreamRes.clone();
			const data = (await clone.json().catch(() => null)) as {
				alias?: string;
				rol?: string;
			} | null;
			if (data && typeof data.alias === "string" && data.alias.trim()) {
				const token = await firmarSesionEdge(
					{
						alias: data.alias.trim(),
						rol: data.rol === "admin" ? "admin" : "usuario",
					},
					env.EDGE_SESSION_SECRET,
				);
				const out = aplicarHeadersPrivacidad(upstreamRes);
				out.headers.append("Set-Cookie", crearHeaderSetCookieEdge(token));
				return out;
			}
		}

		return aplicarHeadersPrivacidad(upstreamRes);
	} catch {
		originDownUntil = Date.now() + CIRCUIT_OPEN_MS;
		return null;
	}
}

async function manejarFallback(request: Request, url: URL): Promise<Response> {
	const path = url.pathname;
	const method = request.method.toUpperCase();

	if (method === "GET" && path === "/robots.txt") {
		return textFallback("User-agent: *\nDisallow: /\n");
	}

	if (method === "GET" && path === "/api/health") {
		const meta = (await leerJsonKv<BackupMeta>("meta")) ?? {};
		return jsonFallback({
			ok: true,
			mode: "fallback",
			skus_activos: meta.skus_activos ?? 0,
			catalogo_version: meta.catalogo_version ?? 0,
			updated_at: meta.updated_at ?? "",
			source: meta.source ?? "",
		});
	}

	if (method === "POST" && path === "/api/login") {
		const ip = obtenerIpCliente(request);
		if (estaBloqueadaPorRateLimit(ip)) {
			return jsonFallback(
				{ detail: "Demasiados intentos fallidos. Intenta nuevamente en 15 minutos." },
				429,
			);
		}
		let payload: { alias?: unknown; clave?: unknown };
		try {
			payload = (await request.json()) as { alias?: unknown; clave?: unknown };
		} catch {
			return jsonFallback({ detail: "JSON inválido." }, 400);
		}
		const alias = typeof payload.alias === "string" ? payload.alias.trim().slice(0, 40) : "";
		const clave = typeof payload.clave === "string" ? payload.clave.trim() : "";
		if (!alias || !clave) {
			return jsonFallback({ detail: "Debes ingresar tu nombre/alias y la clave." }, 400);
		}

		const verifierKv = await env.CANNON_BACKUP.get("auth_verifier", "text");
		const verifier = (verifierKv || env.USER_PASS_VERIFIER || "").trim();
		const ok = await verificarClavePbkdf2(clave, verifier);
		if (!ok) {
			registrarIntentoFallido(ip);
			return jsonFallback({ detail: "Clave incorrecta." }, 401);
		}
		limpiarIntentosFallidos(ip);
		const token = await firmarSesionEdge({ alias, rol: "usuario" }, env.EDGE_SESSION_SECRET);
		const meta = (await leerJsonKv<BackupMeta>("meta")) ?? {};
		const res = jsonFallback({
			ok: true,
			alias,
			rol: "usuario",
			token,
			fallback: true,
			updated_at: meta.updated_at ?? "",
		});
		res.headers.append("Set-Cookie", crearHeaderSetCookieEdge(token));
		return res;
	}

	if (method === "POST" && path === "/api/logout") {
		const res = jsonFallback({ ok: true, fallback: true });
		res.headers.append("Set-Cookie", crearHeaderDeleteCookie(ORIGIN_COOKIE_NAME));
		res.headers.append("Set-Cookie", crearHeaderDeleteCookie(EDGE_COOKIE_NAME));
		return res;
	}

	if (method === "GET" && path === "/api/me") {
		const sesion = await exigirSesionEdge(request);
		if (!sesion) {
			return jsonFallback({ detail: "Sesión no iniciada." }, 401);
		}
		const meta = (await leerJsonKv<BackupMeta>("meta")) ?? {};
		return jsonFallback({
			alias: sesion.alias,
			rol: sesion.rol,
			fallback: true,
			updated_at: meta.updated_at ?? "",
		});
	}

	// Estáticos PWA públicos
	if (method === "GET" || method === "HEAD") {
		if (path === "/") {
			return servirAsset(request, "/index.html", { "Cache-Control": "no-cache" });
		}
		if (path === "/sw.js") {
			return servirAsset(request, "/sw.js", {
				"Cache-Control": "no-cache",
				"Service-Worker-Allowed": "/",
			});
		}
		if (path === "/manifest.webmanifest") {
			return servirAsset(request, "/manifest.webmanifest");
		}
		if (path === "/apple-touch-icon.png") {
			return servirAsset(request, "/apple-touch-icon.png");
		}
		if (path.startsWith("/static/")) {
			const relPath = path.slice("/static".length);
			if (!relPath || relPath.includes("..")) {
				return textFallback("No encontrado", 404);
			}
			return servirAsset(request, relPath);
		}
		if (path === "/carteles") {
			const sesion = await exigirSesionEdge(request);
			if (!sesion) {
				return aplicarHeadersPrivacidad(
					Response.redirect(new URL("/", url.origin).toString(), 302),
					"fallback",
				);
			}
			return servirAsset(request, "/carteles.html", { "Cache-Control": "no-cache" });
		}
		if (path.startsWith("/p/")) {
			const sku = decodeURIComponent(path.slice(3).split("/")[0] || "");
			const catalogV1 = await leerJsonKv<CatalogV1>("catalog_v1");
			const ficha = renderizarFichaProducto(catalogV1, sku);
			return textFallback(ficha.html, ficha.status, "text/html; charset=utf-8");
		}
	}

	// APIs de solo lectura protegidas por sesión
	if (method === "GET" && path === "/api/catalog") {
		const sesion = await exigirSesionEdge(request);
		if (!sesion) return jsonFallback({ detail: "Sesión no iniciada." }, 401);
		const meta = (await leerJsonKv<BackupMeta>("meta")) ?? {};
		const etag = meta.etag ? `${meta.etag}-fb` : '"cannon-fallback"';
		if (request.headers.get("If-None-Match") === etag) {
			return aplicarHeadersPrivacidad(
				new Response(null, { status: 304, headers: { ETag: etag } }),
				"fallback",
			);
		}
		const raw = await env.CANNON_BACKUP.get("catalog_v2", "text");
		if (!raw) {
			return jsonFallback({ detail: "Catálogo de respaldo aún no cargado." }, 503);
		}
		return aplicarHeadersPrivacidad(
			new Response(raw, {
				status: 200,
				headers: {
					"Content-Type": "application/json; charset=utf-8",
					"Cache-Control": "no-store",
					ETag: etag,
				},
			}),
			"fallback",
		);
	}

	if (method === "GET" && path === "/api/catalogo") {
		const sesion = await exigirSesionEdge(request);
		if (!sesion) return jsonFallback({ detail: "Sesión no iniciada." }, 401);
		const raw = await env.CANNON_BACKUP.get("catalog_v1", "text");
		if (!raw) {
			return jsonFallback({ detail: "Catálogo de respaldo aún no cargado." }, 503);
		}
		return aplicarHeadersPrivacidad(
			new Response(raw, {
				status: 200,
				headers: {
					"Content-Type": "application/json; charset=utf-8",
					"Cache-Control": "no-store",
				},
			}),
			"fallback",
		);
	}

	if (method === "GET" && path === "/api/sync/status") {
		const sesion = await exigirSesionEdge(request);
		if (!sesion) return jsonFallback({ detail: "Sesión no iniciada." }, 401);
		const status = (await leerJsonKv<Record<string, unknown>>("sync_status")) ?? { ok: true };
		return jsonFallback({ ...status, fallback: true });
	}

	if (method === "GET" && path === "/api/sign-headers") {
		const sesion = await exigirSesionEdge(request);
		if (!sesion) return jsonFallback({ detail: "Sesión no iniciada." }, 401);
		const headers = (await leerJsonKv<Record<string, unknown>>("sign_headers")) ?? { headers: [] };
		return jsonFallback(headers);
	}

	if (method === "GET" && path === "/api/web") {
		const sesion = await exigirSesionEdge(request);
		if (!sesion) return jsonFallback({ detail: "Sesión no iniciada." }, 401);
		const sku = url.searchParams.get("sku") || "";
		const nombre = url.searchParams.get("nombre") || "";
		const plaza = url.searchParams.get("plaza") || "";
		try {
			const resultados = await consultarCannonhomeVivo(sku, nombre, plaza);
			return jsonFallback({
				resultados,
				cache: "vivo",
				revalidar: false,
				catalogo_actualizado: false,
				fallback: true,
			});
		} catch (exc) {
			const msg = exc instanceof Error ? exc.message : String(exc);
			return jsonFallback({ detail: `No se pudo consultar cannonhome.cl: ${msg}` }, 502);
		}
	}

	// Escrituras y endpoints de administración bloqueados en modo respaldo
	if (path.startsWith("/api/")) {
		return jsonFallback({ detail: FALLBACK_READONLY_MSG, fallback: true }, 503);
	}

	return textFallback("No encontrado", 404);
}

export default {
	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const upstream = await intentarOrigen(request, url);
		if (upstream) return upstream;
		return manejarFallback(request, url);
	},
} satisfies ExportedHandler;
