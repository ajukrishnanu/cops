import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateProducts1765800000000 implements MigrationInterface {
  name = 'CreateProducts1765800000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE products (
        id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        sku         TEXT        NOT NULL UNIQUE,
        name        TEXT        NOT NULL,
        price_cents INTEGER     NOT NULL CHECK (price_cents >= 0),
        stock       INTEGER     NOT NULL CHECK (stock >= 0),
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE products');
  }
}
