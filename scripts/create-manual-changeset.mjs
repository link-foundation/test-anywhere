#!/usr/bin/env node

/**
 * Create a changeset file for manual releases
 * Usage: node scripts/create-manual-changeset.mjs --bump-type <major|minor|patch> [--description <description>]
 *
 */

import { writeFileSync } from 'fs';
import { randomBytes } from 'crypto';

import { execFileSync } from 'node:child_process';
import { makeConfig } from 'lino-arguments';

// Parse CLI arguments using lino-arguments
const config = makeConfig({
  yargs: ({ yargs, getenv }) =>
    yargs
      .option('bump-type', {
        type: 'string',
        default: getenv('BUMP_TYPE', ''),
        describe: 'Version bump type: major, minor, or patch',
        choices: ['major', 'minor', 'patch'],
      })
      .option('description', {
        type: 'string',
        default: getenv('DESCRIPTION', ''),
        describe: 'Description for the changeset',
      }),
});

try {
  const { bumpType, description: descriptionArg } = config;

  // Use provided description or default based on bump type
  const description = descriptionArg || `Manual ${bumpType} release`;

  if (!bumpType || !['major', 'minor', 'patch'].includes(bumpType)) {
    console.error(
      'Usage: node scripts/create-manual-changeset.mjs --bump-type <major|minor|patch> [--description <description>]'
    );
    process.exit(1);
  }

  // Generate a random changeset ID
  const changesetId = randomBytes(4).toString('hex');
  const changesetFile = `.changeset/manual-release-${changesetId}.md`;

  // Create the changeset file with single quotes to match Prettier config
  const content = `---
'test-anywhere': ${bumpType}
---

${description}
`;

  writeFileSync(changesetFile, content, 'utf-8');

  console.log(`Created changeset: ${changesetFile}`);

  // Format with Prettier
  console.log('\nFormatting with Prettier...');
  execFileSync(
    process.execPath,
    ['node_modules/prettier/bin/prettier.cjs', '--write', changesetFile],
    { stdio: 'inherit' }
  );

  console.log('\n✅ Changeset created and formatted successfully');
} catch (error) {
  console.error('Error creating changeset:', error.message);
  if (process.env.DEBUG) {
    console.error('Stack trace:', error.stack);
  }
  process.exit(1);
}
