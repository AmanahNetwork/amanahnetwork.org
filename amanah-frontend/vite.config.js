import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: {
    'import.meta.env.VITE_SENTRY_ENV': JSON.stringify(
      process.env.VITE_SENTRY_ENV || process.env.VERCEL_ENV || ''
    ),
    'import.meta.env.VITE_SENTRY_RELEASE': JSON.stringify(
      process.env.VITE_SENTRY_RELEASE || process.env.VERCEL_GIT_COMMIT_SHA || ''
    )
  },
  build: {
    sourcemap: process.env.SENTRY_UPLOAD_SOURCEMAPS === '1' ? 'hidden' : false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@sentry')) return 'vendor-sentry';
          if (id.includes('@tanstack')) return 'vendor-query';
          if (id.includes('axios')) return 'vendor-http';
          if (id.includes('react-router') || id.includes('react-dom') || id.includes('/react/')) {
            return 'vendor-react';
          }
          return undefined;
        }
      }
    }
  },
  preview: {
    headers: {
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy':
        'camera=(), microphone=(), geolocation=(), payment=(self "https://api.razorpay.com")',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://images.unsplash.com https://checkout.razorpay.com; font-src 'self' data:; connect-src 'self' https://api.razorpay.com https://*.sentry.io https://*.ingest.sentry.io https://*.ingest.us.sentry.io; frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'"
    }
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.js'],
    globals: true,
    exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**']
  }
});
