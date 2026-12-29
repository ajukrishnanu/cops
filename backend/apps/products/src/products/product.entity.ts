import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

// Column names come from SnakeNamingStrategy: priceCents -> price_cents, createdAt -> created_at.
@Entity({ name: 'products' })
export class Product {
  // bigint arrives from pg as a string (it can exceed JavaScript's safe integer range).
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ type: 'text', unique: true })
  sku: string;

  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'integer' })
  priceCents: number;

  @Column({ type: 'integer' })
  stock: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
