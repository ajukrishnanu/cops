import { useEffect, useState } from 'react';

// Relative URL: the browser calls the same origin that served the page.
// Locally nginx proxies /api to the api container; on AWS CloudFront routes /api/* to the ALB.
const API = '/api';

function StatusPill({ status }) {
  const cls = status === 'up' ? 'pill ok' : status ? 'pill bad' : 'pill';
  return <span className={cls}>{status ?? '…'}</span>;
}

export default function App() {
  const [health, setHealth] = useState(null);
  const [products, setProducts] = useState([]);
  const [error, setError] = useState(null);

  async function load() {
    setError(null);
    try {
      // 200: Terminus result as-is. 503 (a dependency is down): error envelope with the same details in errorDetail.
      const h = await fetch(`${API}/health`).then((r) => r.json());
      setHealth(h.details ?? h.errorDetail?.details ?? {});
      // Business endpoints are versioned and wrapped: { success, data, meta }.
      const p = await fetch(`${API}/v1/products`).then((r) => r.json());
      setProducts(p.success ? p.data : []);
    } catch (e) {
      setError(e.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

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
          <button onClick={load}>Refresh</button>
        </div>
        {error && <p className="err">Could not reach API: {error}</p>}
        <table>
          <tbody>
            <tr><td>Frontend</td><td><StatusPill status="up" /></td><td>{window.location.host}</td></tr>
            <tr><td>API (NestJS)</td><td><StatusPill status={api?.status} /></td><td>version {api?.version}</td></tr>
            <tr>
              <td>PostgreSQL</td>
              <td><StatusPill status={db?.status} /></td>
              <td>{db?.version ?? db?.message} {db?.ssl ? '· TLS' : ''}</td>
            </tr>
            <tr><td>Redis / Valkey</td><td><StatusPill status={redis?.status} /></td><td>{redis?.message}</td></tr>
          </tbody>
        </table>
        <p className="hint"><a href="/api/docs">API docs (Swagger)</a></p>
      </section>

      <section className="card">
        <h2>Products (from database)</h2>
        <table>
          <thead><tr><th>SKU</th><th>Name</th><th>Price</th><th>Stock</th></tr></thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id}>
                <td>{p.sku}</td><td>{p.name}</td><td>${(p.priceCents / 100).toFixed(2)}</td><td>{p.stock}</td>
              </tr>
            ))}
            {products.length === 0 && <tr><td colSpan={4}>No products yet (migrations not run?)</td></tr>}
          </tbody>
        </table>
      </section>
    </main>
  );
}
