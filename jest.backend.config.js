/**
 * Backend tests: run against the local Supabase (`npx supabase start`).
 * `npm run test:backend`. They create throwaway accounts and delete them after.
 * `npm run test:dropped` runs the dropped-connection stories (tests/backend/dropped.ts), which take minutes.
 */
const dropped = '**/tests/backend/dropped-*.test.ts';

module.exports = {
  testEnvironment: 'node',
  // Only these are searched: the browser tests leave tens of thousands of files next door.
  roots: ['<rootDir>/tests/backend', '<rootDir>/src'],
  testMatch: process.env.STORIES ? [dropped] : ['<rootDir>/tests/backend/**/*.test.ts', `!${dropped}`],
  transform: { '^.+\\.[jt]sx?$': ['babel-jest', { presets: ['babel-preset-expo'] }] },
  transformIgnorePatterns: ['node_modules/(?!(@scure|@noble)/)'],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1', '^react-native-libsodium$': 'libsodium-wrappers', '^react-native$': '<rootDir>/tests/backend/react-native-stub.js' },
  testTimeout: 60000,
  maxWorkers: 1,
  forceExit: !!process.env.STORIES, // phones that were closed in a story still wait for their answers
};
