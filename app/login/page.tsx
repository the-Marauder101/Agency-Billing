import Brand from "@/components/Brand";

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <div className="auth">
      <div className="card">
        <Brand />
        <h2>Sign in</h2>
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
