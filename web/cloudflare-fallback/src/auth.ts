export interface EdgeSessionPayload {
	alias: string;
	rol: "usuario" | "admin";
	iat: number;
	exp: number;
}

export const EDGE_COOKIE_NAME = "cannon_edge_session";
export const ORIGIN_COOKIE_NAME = "cannon_session";
export const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60;

const RATE_LIMIT_MAX_INTENTOS = 5;
const RATE_LIMIT_VENTANA_MS = 15 * 60 * 1000;
const intentosFallidos = new Map<string, number[]>();

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 1) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(input: string): Uint8Array | null {
	try {
		const padded = input.replace(/-/g, "+").replace(/_/g, "/");
		const mod = padded.length % 4;
		const b64 = mod === 0 ? padded : padded + "=".repeat(4 - mod);
		const binary = atob(b64);
		const out = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i += 1) {
			out[i] = binary.charCodeAt(i);
		}
		return out;
	} catch {
		return null;
	}
}

function base64ToBytes(input: string): Uint8Array | null {
	try {
		const binary = atob(input);
		const out = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i += 1) {
			out[i] = binary.charCodeAt(i);
		}
		return out;
	} catch {
		return null;
	}
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i += 1) {
		diff |= a[i] ^ b[i];
	}
	return diff === 0;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
	return crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign", "verify"],
	);
}

export async function firmarSesionEdge(
	payload: Pick<EdgeSessionPayload, "alias" | "rol">,
	secret: string,
): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	const full: EdgeSessionPayload = {
		alias: payload.alias.slice(0, 40),
		rol: payload.rol === "admin" ? "admin" : "usuario",
		iat: now,
		exp: now + SESSION_MAX_AGE_SEC,
	};
	const bodyB64 = bytesToBase64Url(encoder.encode(JSON.stringify(full)));
	const key = await importHmacKey(secret);
	const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(bodyB64));
	return `${bodyB64}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

export async function verificarSesionEdge(
	token: string | null | undefined,
	secret: string,
): Promise<EdgeSessionPayload | null> {
	if (!token || !secret) return null;
	const parts = token.split(".");
	if (parts.length !== 2) return null;
	const [bodyB64, sigB64] = parts;
	const sigBytes = base64UrlToBytes(sigB64);
	if (!sigBytes) return null;
	const key = await importHmacKey(secret);
	const ok = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(bodyB64));
	if (!ok) return null;
	const bodyBytes = base64UrlToBytes(bodyB64);
	if (!bodyBytes) return null;
	try {
		const parsed = JSON.parse(decoder.decode(bodyBytes)) as Partial<EdgeSessionPayload>;
		if (!parsed || typeof parsed.alias !== "string" || typeof parsed.exp !== "number") {
			return null;
		}
		const now = Math.floor(Date.now() / 1000);
		if (parsed.exp <= now) return null;
		return {
			alias: parsed.alias,
			rol: parsed.rol === "admin" ? "admin" : "usuario",
			iat: typeof parsed.iat === "number" ? parsed.iat : now,
			exp: parsed.exp,
		};
	} catch {
		return null;
	}
}

export async function verificarClavePbkdf2(clavePlana: string, verifier: string): Promise<boolean> {
	if (!clavePlana || !verifier) return false;
	const parts = verifier.trim().split("$");
	if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false;
	const iterations = Number.parseInt(parts[1], 10);
	if (!Number.isFinite(iterations) || iterations < 1000 || iterations > 500000) return false;
	const salt = base64ToBytes(parts[2]);
	const expected = base64ToBytes(parts[3]);
	if (!salt || !expected || salt.length < 8 || expected.length < 16) return false;

	const keyMaterial = await crypto.subtle.importKey(
		"raw",
		encoder.encode(clavePlana),
		"PBKDF2",
		false,
		["deriveBits"],
	);
	const derived = await crypto.subtle.deriveBits(
		{
			name: "PBKDF2",
			hash: "SHA-256",
			salt,
			iterations,
		},
		keyMaterial,
		expected.length * 8,
	);
	return timingSafeEqual(new Uint8Array(derived), expected);
}

export function leerCookie(request: Request, nombre: string): string | null {
	const header = request.headers.get("Cookie");
	if (!header) return null;
	for (const part of header.split(";")) {
		const idx = part.indexOf("=");
		if (idx === -1) continue;
		const k = part.slice(0, idx).trim();
		if (k === nombre) {
			return decodeURIComponent(part.slice(idx + 1).trim());
		}
	}
	return null;
}

export function extraerTokenEdge(request: Request): string | null {
	const cookieVal = leerCookie(request, EDGE_COOKIE_NAME);
	if (cookieVal) return cookieVal;
	const authHeader = request.headers.get("Authorization") || "";
	if (authHeader.toLowerCase().startsWith("bearer ")) {
		const token = authHeader.slice(7).trim();
		return token || null;
	}
	return null;
}

export function crearHeaderSetCookieEdge(token: string, maxAgeSec = SESSION_MAX_AGE_SEC): string {
	return `${EDGE_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeSec}`;
}

export function crearHeaderDeleteCookie(nombre: string): string {
	return `${nombre}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

export function obtenerIpCliente(request: Request): string {
	const cfIp = request.headers.get("CF-Connecting-IP");
	if (cfIp) return cfIp.trim();
	const xff = request.headers.get("X-Forwarded-For");
	if (xff) return xff.split(",")[0].trim();
	return "desconocida";
}

export function estaBloqueadaPorRateLimit(ip: string): boolean {
	const ahora = Date.now();
	const lista = (intentosFallidos.get(ip) || []).filter((t) => ahora - t < RATE_LIMIT_VENTANA_MS);
	intentosFallidos.set(ip, lista);
	return lista.length >= RATE_LIMIT_MAX_INTENTOS;
}

export function registrarIntentoFallido(ip: string): void {
	const ahora = Date.now();
	const lista = (intentosFallidos.get(ip) || []).filter((t) => ahora - t < RATE_LIMIT_VENTANA_MS);
	lista.push(ahora);
	intentosFallidos.set(ip, lista);
}

export function limpiarIntentosFallidos(ip: string): void {
	intentosFallidos.delete(ip);
}
