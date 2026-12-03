/** Pure-logic tests only (engines, indicators) — no RN component tests yet. */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.test.ts'],
  globals: { 'ts-jest': { tsconfig: './tsconfig.test.json' } },
};
