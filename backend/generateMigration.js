const { execSync } = require('node:child_process');

// Compares entities with the database pointed to by DB_* env vars and writes the SQL difference.
const name = process.argv[2];
if (!name || !/^[A-Za-z][A-Za-z0-9]*$/.test(name)) {
  console.error('Usage: npm run migration:generate -- <PascalCaseName>');
  process.exit(1);
}

execSync(
  `npx typeorm-ts-node-commonjs migration:generate -d ./src/libs/migration.ts ./src/libs/migration/${name}`,
  { stdio: 'inherit' },
);
