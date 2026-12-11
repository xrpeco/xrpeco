// Scan with the same pinned version each time: `npx -y react-doctor@0.9.23 --scope full`.
export default {
  ignore: {
    // Build output, and the security audit report that /audit serves on purpose.
    files: ['.cloudflare/**', 'dist/**', 'public/audit/**'],
    // Its `react-hooks-js/todo` comes from Babel's React Compiler, which refuses BigInt literals. The app ships
    // oxc's compiler, which compiles them; src/lib/__tests__/reactCompiler.test.ts runs that one on every component.
    rules: ['react-hooks-js/todo'],
  },
  rules: {
    // `<fbt:param>` and `<fbt:plural>` are rewritten by the fbtee Babel plugin before React sees them.
    'react-doctor/no-namespace': 'off',
  },
};
