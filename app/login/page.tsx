export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main style={{ maxWidth: 360, marginTop: 80 }}>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Sign in</h2>
        {error && <p className="error">Wrong password.</p>}
        <form action="/api/login" method="post">
          <label>Password</label>
          <input type="password" name="password" required autoFocus />
          <p><button>Sign in</button></p>
        </form>
      </div>
    </main>
  );
}
