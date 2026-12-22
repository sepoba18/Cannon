import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 1) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary);
}

async function crearVerificadorPbkdf2(clave: string, iterations = 10_000): Promise<string> {
	const encoder = new TextEncoder();
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const keyMaterial = await crypto.subtle.importKey("raw", encoder.encode(clave), "PBKDF2", false, [
		"deriveBits",
	]);
	const derived = await crypto.subtle.deriveBits(
		{
			name: "PBKDF2",
			hash: "SHA-256",
			salt,
			iterations,
		},
		keyMaterial,
		256,
	);
	return `pbkdf2_sha256$${iterations}$${bytesToBase64(salt)}$${bytesToBase64(new Uint8Array(derived))}`;
}

function extraerCookie(setCookieHeaders: Array<string>, nombre: string): string {
	for (const header of setCookieHeaders) {
		const par = header.split(";")[0]?.trim() ?? "";
		if (par.startsWith(`${nombre}=`)) {
			return par;
		}
	}
	return "";
}

describe("cannon-web-fallback Worker", () => {
	it("sirve robots.txt con headers de privacidad y modo fallback", async () => {
		const response = await exports.default.fetch("https://example.com/robots.txt");
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("Disallow: /");
		expect(response.headers.get("X-Robots-Tag")).toContain("noindex");
		expect(response.headers.get("X-Cannon-Mode")).toBe("fallback");
	});

	it("devuelve metadata en /api/health desde KV", async () => {
		await env.CANNON_BACKUP.put(
			"meta",
			JSON.stringify({
				skus_activos: 3091,
				catalogo_version: 6,
				updated_at: "2026-12-22T00:00:00Z",
				source: "test-kv",
			}),
		);

		const response = await exports.default.fetch("https://example.com/api/health");
		expect(response.status).toBe(200);
		const body = await response.json<{
			ok: boolean;
			mode: string;
			skus_activos: number;
			catalogo_version: number;
		}>();
		expect(body.ok).toBe(true);
		expect(body.mode).toBe("fallback");
		expect(body.skus_activos).toBe(3091);
		expect(body.catalogo_version).toBe(6);
	});

	it("protege rutas privadas sin sesión devolviendo 401", async () => {
		const rMe = await exports.default.fetch("https://example.com/api/me");
		const rCat = await exports.default.fetch("https://example.com/api/catalog");
		expect(rMe.status).toBe(401);
		expect(rCat.status).toBe(401);
	});

	it("gestiona login fallback, /api/me, /api/catalog con ETag y logout", async () => {
		const verifier = await crearVerificadorPbkdf2("clave-demo-123");
		await env.CANNON_BACKUP.put("auth_verifier", verifier);
		await env.CANNON_BACKUP.put(
			"meta",
			JSON.stringify({
				skus_activos: 1,
				catalogo_version: 2,
				etag: '"cannon-v2-s1-n1"',
				updated_at: "2026-12-22T00:00:00Z",
			}),
		);
		await env.CANNON_BACKUP.put(
			"catalog_v2",
			JSON.stringify({
				products: [{ id: "p1", name: "Plumón Prueba" }],
			}),
		);

		const rBad = await exports.default.fetch("https://example.com/api/login", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"CF-Connecting-IP": "198.51.100.10",
			},
			body: JSON.stringify({ alias: "Seba", clave: "clave-incorrecta" }),
		});
		expect(rBad.status).toBe(401);

		const rLogin = await exports.default.fetch("https://example.com/api/login", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"CF-Connecting-IP": "198.51.100.10",
			},
			body: JSON.stringify({ alias: "Seba", clave: "clave-demo-123" }),
		});
		expect(rLogin.status).toBe(200);
		const loginData = await rLogin.json<{ ok: boolean; fallback: boolean }>();
		expect(loginData.ok).toBe(true);
		expect(loginData.fallback).toBe(true);

		const setCookies = rLogin.headers.getSetCookie();
		const edgeSetCookie = setCookies.find((h) => h.startsWith("cannon_edge_session=")) ?? "";
		expect(edgeSetCookie).toContain("HttpOnly");
		expect(edgeSetCookie).toContain("Secure");
		expect(edgeSetCookie).toContain("SameSite=Strict");

		const cookieHeader = extraerCookie(setCookies, "cannon_edge_session");
		expect(cookieHeader).toBeTruthy();

		const rMe = await exports.default.fetch("https://example.com/api/me", {
			headers: { Cookie: cookieHeader },
		});
		expect(rMe.status).toBe(200);
		const meData = await rMe.json<{ alias: string; rol: string; fallback: boolean }>();
		expect(meData.alias).toBe("Seba");
		expect(meData.rol).toBe("usuario");
		expect(meData.fallback).toBe(true);

		const rCat = await exports.default.fetch("https://example.com/api/catalog", {
			headers: { Cookie: cookieHeader },
		});
		expect(rCat.status).toBe(200);
		const etag = rCat.headers.get("ETag") ?? "";
		expect(etag).toBe('"cannon-v2-s1-n1"-fb');

		const rNotMod = await exports.default.fetch("https://example.com/api/catalog", {
			headers: { Cookie: cookieHeader, "If-None-Match": etag },
		});
		expect(rNotMod.status).toBe(304);

		const rLogout = await exports.default.fetch("https://example.com/api/logout", {
			method: "POST",
			headers: { Cookie: cookieHeader },
		});
		expect(rLogout.status).toBe(200);
		const logoutCookies = rLogout.headers.getSetCookie();
		expect(logoutCookies.some((c) => c.includes("Max-Age=0"))).toBe(true);
	});

	it("bloquea escrituras en modo respaldo devolviendo 503", async () => {
		const response = await exports.default.fetch("https://example.com/api/catalogo/manual", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ nombre: "Prueba" }),
		});
		expect(response.status).toBe(503);
		const body = await response.json<{ fallback: boolean }>();
		expect(body.fallback).toBe(true);
	});

	it("renderiza ficha pública /p/{sku} y devuelve 404 para SKU inexistente", async () => {
		await env.CANNON_BACKUP.put(
			"catalog_v1",
			JSON.stringify({
				productos: [
					{
						nombre: "Sábana Prueba Algodón",
						categoria: "Sábanas",
						plazas: [
							{
								sku: "TEST123",
								plaza_codigo: "2.0",
								plaza: "2 Plazas",
								precio_normal: 50_000,
								descuento: 20,
							},
						],
					},
				],
			}),
		);

		const rOk = await exports.default.fetch("https://example.com/p/TEST123");
		expect(rOk.status).toBe(200);
		expect(rOk.headers.get("Content-Type")).toContain("text/html");
		const html = await rOk.text();
		expect(html).toContain("Sábana Prueba Algodón");
		expect(html).toContain("noindex");

		const rMissing = await exports.default.fetch("https://example.com/p/NOEXISTE");
		expect(rMissing.status).toBe(404);
	});
});
