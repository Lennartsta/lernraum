export function projectedWrite(params, select, method, body, prefer = "return=representation") {
  if (typeof select !== "string" || !select.trim() || select.split(",").some((col) => col.trim() === "*")) {
    throw new TypeError("projectedWrite requires an explicit non-wildcard select projection");
  }
  if (typeof prefer !== "string" || !prefer.split(",").map((part) => part.trim()).includes("return=representation")) {
    throw new TypeError("projectedWrite requires Prefer: return=representation");
  }
  return [{ ...params, select }, { method, body, prefer }];
}

export function isSupabasePausedError(error) {
  if (!error || typeof error !== "object") return false;
  if (error.paused === true || error.status === 540) return true;
  if (error.supabase && error.network) return true;
  if (error instanceof TypeError && /^(?:failed to fetch|fetch failed)$/i.test((error.message ?? "").trim())) return true;
  return false;
}

export function supabaseClient(env) {
  const { SUPABASE_URL: url, SUPABASE_SECRET_KEY: key } = env;
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url ?? "") || !key?.startsWith("sb_secret_")) return null;
  const origin = new URL(url).origin;

  async function request(endpoint, { method = "GET", body, token, prefer, timeoutMs = 8000 } = {}) {
    const headers = { apikey: key, Accept: "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    if (prefer) headers.Prefer = prefer;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let response;
    try {
      response = await fetch(origin + endpoint, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs), redirect: "error"
      });
    } catch (cause) {
      const error = new Error("Supabase request failed", { cause });
      error.supabase = true;
      if (cause?.name === "TimeoutError" || cause?.name === "AbortError") error.timeout = true;
      else {
        error.network = true;
        error.paused = true;
      }
      throw error;
    }
    if (!response.ok) {
      let data = null;
      let rawText = "";
      if (response.status !== 204) {
        if (typeof response.text === "function") {
          rawText = await response.text().catch(() => "");
          if (rawText) {
            try { data = JSON.parse(rawText); } catch { data = null; }
          }
        } else {
          data = await response.json().catch(() => null);
        }
      }
      const detail = String(data?.message ?? data?.msg ?? data?.error ?? rawText.slice(0, 300));
      const error = new Error("Supabase request failed");
      error.status = response.status;
      error.code = data?.code ?? null;
      error.supabase = true;
      if (response.status === 540 || (response.status >= 500 && /project.{0,24}paused/i.test(detail))) {
        error.paused = true;
      }
      if (response.status === 429) error.retryAfter = response.headers.get("retry-after");
      throw error;
    }
    return response.status === 204 ? null : await response.json().catch(() => null);
  }

  return {
    auth: (path, options) => request("/auth/v1/" + path, options),
    rpc(name, args, {timeoutMs}={}) {
      return request("/rest/v1/rpc/" + name, {method:"POST",body:args,timeoutMs});
    },
    table(table, params, options) {
      const query = new URLSearchParams(params);
      return request("/rest/v1/" + table + "?" + query, options);
    }
  };
}
