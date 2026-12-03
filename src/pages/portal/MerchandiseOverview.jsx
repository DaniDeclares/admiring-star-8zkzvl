import React, { useEffect, useRef, useState } from 'react';

export default function MerchandiseOverview({ accessToken }) {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const requestRef = useRef(null);

  useEffect(() => {
    setOverview(null);
    setError('');
    setLoading(false);
    return () => requestRef.current?.abort();
  }, [accessToken]);

  async function load(verifyPrintify) {
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setError('');
    setLoading(true);
    const path = '/api/portal-operations?merchandiseOverview=1' + (verifyPrintify ? '&verifyPrintify=1' : '');
    try {
      const result = await fetch(path, {
        headers: { Authorization: 'Bearer ' + accessToken },
        cache: 'no-store',
        signal: request.signal,
      });
      const body = await result.json();
      if (!result.ok || !body.success) throw new Error('Merchandise overview unavailable.');
      if (!request.signal.aborted) setOverview(body);
    } catch {
      if (!request.signal.aborted) setError('Merchandise overview unavailable.');
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }

  return (
    <section className="portal-card" id="merchandise" aria-labelledby="merchandise-title">
      <h2 id="merchandise-title">Merchandise</h2>
      <div className="portal-hero-actions">
        <button type="button" onClick={() => load(false)} disabled={loading || !accessToken}>Load candidates</button>
        <button type="button" onClick={() => load(true)} disabled={loading || !accessToken}>Verify Printify connection</button>
      </div>
      {loading && <p role="status">Loading merchandise evidence…</p>}
      {error && <p role="alert">{error}</p>}
      {overview?.supplier.state === 'AUTHENTICATED_READ' && (
        <p>Verified {overview.supplier.shop.title} ({overview.supplier.shop.salesChannel}) · {overview.supplier.productsOnFirstPage} products on the first page · {new Date(overview.supplier.checkedAt).toLocaleString()}</p>
      )}
      {overview?.supplier.state === 'SHOP_BINDING_REQUIRED' && (
        <>
          <p>Printify authenticated. Bind the authorized shop in the server environment.</p>
          <ul>{overview.supplier.shops.map(shop => (
            <li key={shop.id}>{shop.title} · {shop.salesChannel} · Shop ID {shop.id}</li>
          ))}</ul>
        </>
      )}
      {overview?.supplier.state === 'UNVERIFIED' && <p>Printify verification pending ({overview.supplier.reason}).</p>}
      {overview?.hasMoreCandidates && <p>Showing the 50 most recently updated candidates.</p>}
      {overview?.candidates.length === 0 && <p>No merchandise candidates found.</p>}
      {overview?.candidates.map(candidate => (
        <div className="portal-row" key={candidate.id}>
          <div><strong>{candidate.title}</strong><small>{candidate.canonical_sku || 'SKU pending'} · {candidate.assetCount} asset references</small></div>
          <small>{candidate.verification_state} · {candidate.approval_state} · {candidate.publication_state}</small>
        </div>
      ))}
    </section>
  );
}
