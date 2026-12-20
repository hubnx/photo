import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/', 'packages/*/spike/', 'node_modules/', 'local/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
);
