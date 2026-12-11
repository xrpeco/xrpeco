import { defineConfig } from 'vite';

// The deck reads no env. alchemy builds it with the repo's process env, so only SLIDES_* may reach the public bundle.
export default defineConfig({ envPrefix: 'SLIDES_' });
