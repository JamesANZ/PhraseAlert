/**
 * @title Database quota notice
 * @notice Shown when Neon rejects queries because the project is over its plan limit.
 */
export function DatabaseQuotaPage() {
  return (
    <main className="page-shell page-shell-app">
      <div className="app-page">
        <header className="app-page-head">
          <h1>Alerts are offline</h1>
          <p className="app-page-lede">
            The database has reached its plan limit, so this page cannot load.
            Upgrade the Neon project, or wait for the quota to reset, then
            reload.
          </p>
        </header>
      </div>
    </main>
  );
}
