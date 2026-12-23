import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Every API call goes to oms-gateway, without rewriting: the session cookie and the gateway's Origin check need one origin.
// The one cross-origin call is the presigned product-import upload straight to file storage (allowed by the bucket's CORS
// rule in the development repo). Trailing slashes matter: Vite matches with startsWith. /internal/* is never proxied.
// App routes must not start with /v1/, /auth/, /internal/ or /assets/ (shared/lib/paths RESERVED_PREFIXES).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const gateway = { target: env.GATEWAY_URL || 'http://localhost:8078', changeOrigin: true };
  return {
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true, // the gateway allows this origin only: on another port every write is a 403
      proxy: { '/v1/': gateway, '/auth/': gateway },
    },
  };
});
