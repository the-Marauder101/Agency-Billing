export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <div className="auth">
      <div className="card">
        <div className="brand" style={{ color: "var(--ink)", padding: "0 0 18px" }}><span className="brand-mark">₹</span>Agency Billing</div>
        <h2>Welcome back</h2>
        <p className="muted" style={{ marginTop: 0 }}>Sign in to manage clients, proposals and invoices.</p>
        {error && <p className="error">That password didn&apos;t match.</p>}
        <form action="/api/login" method="post">
          <label>Password</label>
          <input type="password" name="password" required autoFocus />
          <div className="form-actions"><button style={{ width: "100%" }}>Sign in</button></div>
        </form>
      </div>
    </div>
  );
}
