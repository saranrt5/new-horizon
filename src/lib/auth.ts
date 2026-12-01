/**
 * HTTP Basic check against APP_PASSWORD (any user name). The app has one
 * user; this keeps the review screen, its approve/submit buttons and the
 * extension's data off the open internet. No password set = nobody gets in.
 */
export function isAuthorized(header: string | null, password: string | undefined): boolean {
  if (!password || !header?.startsWith("Basic ")) return false;
  let decoded: string;
  try {
    decoded = atob(header.slice(6));
  } catch {
    return false;
  }
  const given = decoded.slice(decoded.indexOf(":") + 1);
  // Constant-time compare (the edge runtime has no crypto.timingSafeEqual).
  let diff = given.length ^ password.length;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ password.charCodeAt(i % password.length);
  return diff === 0;
}
