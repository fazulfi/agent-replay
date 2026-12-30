import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';

const crashAt = Number(process.env.AGENT_REPLAY_TEST_CRASH_AT ?? '0');
const mutationOperations = ['writeFile', 'appendFile', 'truncate', 'rm', 'mkdir', 'copyFile', 'rename'];
let mutationCount = 0;

function pathValue(value) {
  if (typeof value === 'string') return value;
  if (value instanceof URL) return value.pathname;
  return undefined;
}

function recordMutation(operation, args) {
  mutationCount += 1;
  const index = mutationCount;
  if (typeof process.send === 'function') {
    process.send({
      type: 'mutation',
      index,
      operation,
      paths: args.map(pathValue).filter((value) => value !== undefined).slice(0, 2),
    });
  }
  if (crashAt === index) {
    if (typeof process.send === 'function') {
      process.send({ type: 'crash', index }, () => process.exit(97));
    } else {
      process.exit(97);
    }
  }
}

for (const operation of mutationOperations) {
  const originalSync = fs[`${operation}Sync`];
  if (typeof originalSync === 'function') {
    fs[`${operation}Sync`] = function (...args) {
      const result = originalSync.apply(this, args);
      recordMutation(`${operation}Sync`, args);
      return result;
    };
  }

  const originalPromise = fsp[operation];
  fsp[operation] = async function (...args) {
    const result = await originalPromise.apply(this, args);
    recordMutation(operation, args);
    return result;
  };

  const originalCallback = fs[operation];
  fs[operation] = function (...args) {
    const callback = args.at(-1);
    if (typeof callback !== 'function') return originalCallback.apply(this, args);
    args[args.length - 1] = function (...callbackArgs) {
      recordMutation(operation, args.slice(0, -1));
      return callback.apply(this, callbackArgs);
    };
    return originalCallback.apply(this, args);
  };
}

syncBuiltinESMExports();
