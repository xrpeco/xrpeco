import { loadQuickJSWasm } from '@earendil-works/pi-codemode';

// Vitest runs on Node, where Vite does not emit Cloudflare's `CompiledWasm` module for `.wasm` imports.
// `vite.config.ts` aliases `quickjs-wasi/quickjs.wasm` here only inside the `node` test project.
export default await loadQuickJSWasm();
