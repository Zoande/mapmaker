import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/', 'reports/', 'out/', '.cache/'] },
  tseslint.configs.recommended,
);
