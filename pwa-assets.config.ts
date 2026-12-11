import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config';

// The padded icons sit on the mark's own indigo (`public/icon.svg`) instead of the default white.
const background = '#1e2a52';

export default defineConfig({
  headLinkOptions: { preset: '2023' },
  images: ['public/icon.svg'],
  preset: {
    ...minimal2023Preset,
    apple: { padding: 0.15, resizeOptions: { background }, sizes: [180] },
    maskable: { padding: 0.3, resizeOptions: { background }, sizes: [192, 512] },
  },
});
