import type { MigrationInterface, QueryRunner } from 'typeorm';

export class SeedProducts1765800000001 implements MigrationInterface {
  name = 'SeedProducts1765800000001';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO products (sku, name, price_cents, stock) VALUES
        ('KB-001', 'Mechanical Keyboard', 4999, 25),
        ('MS-002', 'Wireless Mouse',      1999, 40),
        ('MN-003', '27" Monitor',        18999, 5)
      ON CONFLICT (sku) DO NOTHING
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM products WHERE sku IN ('KB-001', 'MS-002', 'MN-003')`);
  }
}
