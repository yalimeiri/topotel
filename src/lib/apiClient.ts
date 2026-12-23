import { auth } from "../firebase";

const DEV_BYPASS_STORAGE_KEY = "topotel_dev_auth_bypass";

function shouldBypassAuth(): boolean {
  if (!import.meta.env.DEV) return false;
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  if (host !== "localhost" && host !== "127.0.0.1") return false;
  return window.localStorage.getItem(DEV_BYPASS_STORAGE_KEY) !== "0";
}

/**
 * Authenticated fetch wrapper. Attaches the Firebase ID token
 * as a Bearer token on all requests to /api/*.
 * Returns a synthetic 401 response if no user is signed in,
 * avoiding a round-trip the server will reject anyway.
 */
export async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  if (shouldBypassAuth()) {
    const headers = new Headers(init?.headers);
    headers.set("x-dev-auth-bypass", "1");
    return fetch(input, { ...init, headers });
  }

  const user = auth.currentUser;
  if (!user) {
    return new Response(JSON.stringify({ error: "Not authenticated" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const headers = new Headers(init?.headers);
  const token = await user.getIdToken();
  headers.set("Authorization", `Bearer ${token}`);

  return fetch(input, { ...init, headers });
}
