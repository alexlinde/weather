/**
 * Jest setup. Reanimated 4 / worklets have no native runtime under Jest, and reanimated's bundled mock loads its
 * web build (needs a DOM); `shared/test/reanimatedMock.tsx` stands in for it (animations jump to their end state).
 */
import { jest } from '@jest/globals';

jest.mock('react-native-reanimated', () => require('./shared/test/reanimatedMock'));
