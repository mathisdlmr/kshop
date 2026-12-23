import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/next-env.d.ts',
      'contracts/gen/**',
      '**/generated/**',
      'docs/**',
    ],
  },
  ...tseslint.configs.recommended,
);
