// Sign-in for the console: the OpenID Connect code flow with PKCE (oidc-client-ts), against any issuer
// (Keycloak in the dev stack, Cognito in AWS). The tokens stay in memory: a reload signs in again, which the
// issuer's own session makes silent. Nothing here logs a token.

interface Session {
  /** The current access token; renewed in the background, so read it per request. */
  token: () => string | undefined;
  name: string;
  email: string;
}

let end: (() => Promise<void>) | undefined;
/** Ends the browser's session at the issuer. On sample data there is none, and this does nothing. */
export const signOut = () => void end?.();

/**
 * Returns the signed-in person. With no sign-in in progress it sends the browser to the issuer and never
 * returns. `hostedDomain` is Cognito's sign-in domain, which its metadata does not name as a sign-out endpoint.
 */
export async function signIn(issuer: string, clientId: string, hostedDomain?: string): Promise<Session> {
  const { InMemoryWebStorage, UserManager, WebStorageStateStore } = await import("oidc-client-ts");
  const here = location.origin + location.pathname;
  const um = new UserManager({
    authority: issuer,
    client_id: clientId,
    redirect_uri: here,
    post_logout_redirect_uri: here,
    scope: "openid email profile",
    userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
  });
  if (!new URLSearchParams(location.search).has("code")) {
    await um.signinRedirect({ state: location.hash }); // the page to come back to
    return new Promise(() => {}); // the browser is leaving
  }
  const user = await um.signinCallback();
  if (!user) throw new Error("Sign-in did not complete.");
  // Drop the one-time code from the address bar and go back to the page the person asked for.
  history.replaceState(null, "", location.pathname + (typeof user.state === "string" ? user.state : ""));

  let token: string | undefined = user.access_token;
  um.events.addUserLoaded((u) => void (token = u.access_token));
  um.events.addUserUnloaded(() => void (token = undefined));
  end = async () => {
    // With the id token as a hint the issuer signs out without asking; signoutRedirect forgets the user itself.
    if ((await um.metadataService.getMetadata()).end_session_endpoint) return um.signoutRedirect();
    await um.removeUser();
    location.assign(
      hostedDomain
        ? `https://${hostedDomain}/logout?client_id=${encodeURIComponent(clientId)}&logout_uri=${encodeURIComponent(here)}`
        : here,
    );
  };
  const email = user.profile.email ?? "";
  return { token: () => token, name: user.profile.name ?? email, email };
}
