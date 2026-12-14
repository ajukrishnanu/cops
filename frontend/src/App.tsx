import { useCallback, useEffect, useState } from 'react';
import { getHealth, getProducts } from './api/client';
import type { HealthDetails, HealthStatus, Product } from './api/types';

function StatusPill({ status }: { status?: HealthStatus }) {
  const cls = status === 'up' ? 'pill ok' : status ? 'pill bad' : 'pill';
  return <span className={cls}>{status ?? '…'}</span>;
}

const formatPrice = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export default function App() {
  const [health, setHealth] = useState<HealthDetails | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [h, p] = await Promise.all([getHealth(), getProducts().catch(() => [])]);
      setHealth(h);
      setProducts(p);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const api = health?.api;
  const db = health?.database;
  const redis = health?.redis;

  return (
    <main>
      <header>
        <h1>COPS</h1>
        <p>Concurrent Order Processing System · infrastructure check</p>
      </header>

      <section className="card">
        <div className="row">
          <h2>Service health</h2>
          <button onClick={() => void load()}>Refresh</button>
        </div>
        {error && <p className="err">Could not reach API: {error}</p>}
        <table>
          <tbody>
            <tr>
              <td>Frontend</td>
              <td><StatusPill status="up" /></td>
              <td>{window.location.host}</td>
            </tr>
            <tr>
              <td>API (NestJS)</td>
              <td><StatusPill status={api?.status} /></td>
              <td>version {api?.version}</td>
            </tr>
            <tr>
              <td>PostgreSQL</td>
              <td><StatusPill status={db?.status} /></td>
              <td>
                {db?.version ?? db?.message} {db?.ssl ? '· TLS' : ''}
              </td>
            </tr>
            <tr>
              <td>Redis / Valkey</td>
              <td><StatusPill status={redis?.status} /></td>
              <td>{redis?.message}</td>
            </tr>
          </tbody>
        </table>
        <p className="hint">
          <a href="/api/docs">API docs (Swagger)</a>
        </p>
      </section>

      <section className="card">
        <h2>Products (from database)</h2>
        <table>
          <thead>
            <tr><th>SKU</th><th>Name</th><th>Price</th><th>Stock</th></tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id}>
                <td>{p.sku}</td>
                <td>{p.name}</td>
                <td>{formatPrice(p.priceCents)}</td>
                <td>{p.stock}</td>
              </tr>
            ))}
            {products.length === 0 && (
              <tr><td colSpan={4}>No products yet (migrations not run?)</td></tr>
            )}
          </tbody>
        </table>
      </section>
    </main>
  );
}
