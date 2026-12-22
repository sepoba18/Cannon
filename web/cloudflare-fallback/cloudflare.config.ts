import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "cannon-web-fallback",
		compatibilityDate: "2026-12-16",
		entrypoint,
		workersDev: true,
		triggers: [
			triggers.fetch({ pattern: "c.spirifly.app/*", zone: "spirifly.app" }),
		],
		assets: {
			runWorkerFirst: true,
			notFoundHandling: "none",
			htmlHandling: "none",
		},
		env: {
			ASSETS: bindings.assets(),
			CANNON_BACKUP: bindings.kv({ id: "be1f0ebb64d744d2a9f7140a4e37ce8d" }),
			EDGE_SESSION_SECRET: bindings.secret(),
			USER_PASS_VERIFIER: bindings.secret(),
			FORCE_FALLBACK: bindings.text("false"),
		},
	},
});
