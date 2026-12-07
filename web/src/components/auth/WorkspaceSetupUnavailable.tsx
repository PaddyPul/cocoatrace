export default function WorkspaceSetupUnavailable({
  message,
  retry,
}: {
  message: string;
  retry: () => void;
}) {
  return (
    <main className="min-h-screen bg-surface-darker p-6 text-text-primary">
      <section className="mx-auto max-w-xl space-y-4">
        <h1 className="text-xl font-bold">Workspace setup unavailable</h1>
        <p role="alert">{message}</p>
        <p>
          Your setup state is unknown. Retry before continuing; no empty or completed setup is
          assumed.
        </p>
        <button type="button" className="btn" onClick={retry}>
          Retry workspace setup
        </button>
        <a className="ml-4 underline" href="/service-status">
          Check service status
        </a>
      </section>
    </main>
  );
}
