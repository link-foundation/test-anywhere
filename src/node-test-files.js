import { readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

// Node 24 treats a directory argument as a module. Expand only directories,
// leaving individual files and native glob arguments untouched.
function discover(dir, inTestDirectory = false) {
  const all = inTestDirectory || basename(dir) === 'test';
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules') {
      files.push(...discover(path, all));
    } else if (
      entry.isFile() &&
      /\.[cm]?[jt]s$/.test(entry.name) &&
      (all || /^(?:test-|(?:.*[._-])?test\.[cm]?[jt]s$)/.test(entry.name))
    ) {
      files.push(path);
    }
  }
  return files;
}

export function nodeTestFiles(paths = []) {
  return (paths.length ? paths : ['tests']).flatMap((path) => {
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
      return [path];
    }
    const files = discover(path).sort();
    if (!files.length) {
      throw new Error(`No Node test files in ${path}`);
    }
    return files;
  });
}
