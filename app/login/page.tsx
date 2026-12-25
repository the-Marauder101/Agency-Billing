import Brand from "@/components/Brand";

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <div className="auth">
      <div className="card">
        <Brand />
        <h2>Sign in</h2>
        {error && <p className="error">That ID or password didn&apos;t match.</p>}
        <form action="/api/login" method="post">
          <label htmlFor="login_id">Login ID</label>
          <input id="login_id" name="login_id" autoComplete="username" autoCapitalize="none" autoFocus />
          <p className="help">Main admin: enter admin or leave this empty.</p>
          <label htmlFor="password">Password</label>
          <input id="password" type="password" name="password" autoComplete="current-password" required />
          <div className="form-actions"><button style={{ width: "100%" }}>Sign in</button></div>
        </form>
      </div>
    </div>
  );
}
