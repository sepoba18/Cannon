import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const srcDir = path.resolve(rootDir, "..", "static");
const destDir = path.resolve(rootDir, ".assets-dist");

if (!fs.existsSync(srcDir)) {
	console.error(`[prepare-assets] No existe el directorio origen: ${srcDir}`);
	process.exit(1);
}

fs.mkdirSync(destDir, { recursive: true });
fs.cpSync(srcDir, destDir, { recursive: true, force: true });

// Contar archivos copiados
let totalFiles = 0;
let totalBytes = 0;
function walk(dir) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			walk(full);
		} else if (entry.isFile()) {
			totalFiles += 1;
			totalBytes += fs.statSync(full).size;
		}
	}
}
walk(destDir);
console.log(
	`[prepare-assets] Copiados ${totalFiles} archivos (${totalBytes.toLocaleString("es-CL")} bytes) a ${destDir}`,
);
