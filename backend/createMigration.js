const { execSync } = require('node:child_process');

const name = process.argv[2];
if (!name || !/^[A-Za-z][A-Za-z0-9]*$/.test(name)) {
  console.error('Usage: npm run migration:create -- <PascalCaseName>');
  process.exit(1);
}

execSync(`npx ts-node -r tsconfig-paths/register ./node_modules/typeorm/cli.js migration:create ./apps/products/src/db/migration/${name}`, { stdio: 'inherit' });
