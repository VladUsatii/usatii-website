"use client";

async function signOut() {
  const response = await fetch("/api/portal/auth/logout", { method: "POST" });
  if (response.ok) window.location.assign("/admin/login");
}

export function LogoutButton({ className = "" }) {
  return (
    <button
      type="button"
      onClick={signOut}
      className={
        className ||
        "inline-flex min-h-9 items-center rounded-md border border-rose-500/50 bg-rose-500/10 px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/20"
      }
    >
      Log Out
    </button>
  );
}
