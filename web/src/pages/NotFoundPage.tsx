export function NotFoundPage() {
  return (
    <section className="container page-section narrow">
      <article className="card debt-card not-found-card" role="alert">
        <p className="card-kicker">404 · Not found</p>
        <h1 className="page-title">That page doesn&apos;t exist.</h1>
        <p className="error-copy">
          The link may be mistyped, or the page may have moved. Debt links look
          like <code>#/debt/1</code> and history links look like{" "}
          <code>#/history/G…</code>.
        </p>
        <div className="button-row">
          <a className="button button-primary" href="#/">
            Back home
          </a>
          <a className="button button-secondary" href="#/create">
            Record a debt
          </a>
          <a className="button button-secondary" href="#/history">
            Check a history
          </a>
        </div>
      </article>
    </section>
  );
}
