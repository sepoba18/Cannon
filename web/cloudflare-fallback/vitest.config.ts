import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [
		cloudflareTest({
			config: true,
			miniflare: {
				bindings: {
					EDGE_SESSION_SECRET: "test-edge-secret-for-vitest-32chars",
					USER_PASS_VERIFIER: "",
				},
			},
		}),
	],
});
