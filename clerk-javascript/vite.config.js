import { defineConfig } from 'vite';

// The Clerk test page uses its own port so Sakura can keep port 3000.
export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
  },
});
