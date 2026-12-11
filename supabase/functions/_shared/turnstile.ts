// Cloudflare Turnstile (the "I'm not a robot" check) for open forms on the website.
// Off until the TURNSTILE_SECRET secret is set; then every website form must pass it.
export async function humanCheck(token: unknown, ip: string): Promise<boolean> {
  const secret = Deno.env.get('TURNSTILE_SECRET');
  if (!secret) return true;
  if (typeof token !== 'string' || !token || token.length > 4096) return false;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(8000),
    });
    return (await r.json())?.success === true;
  } catch {
    return false;
  }
}
