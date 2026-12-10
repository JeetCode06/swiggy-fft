// OAuth 2.1 + PKCE client provider for Swiggy MCP, backed by a local file.
// Flow verified against docs/start/authenticate: discovery documents + Dynamic Client Registration
// (POST /auth/register) + /auth/authorize (phone + OTP in the browser) + /auth/token.
// http://localhost redirect URIs are allowed for local development.

import fs from 'node:fs';

export class FileOAuthProvider {
  constructor({ redirectUrl, file }) {
    this._redirectUrl = redirectUrl;
    this.file = file;
    this.pendingAuthUrl = null;
    this.data = {};
    try {
      this.data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      this.data = {};
    }
    // A client registered for a different redirect (say localhost, before PUBLIC_URL was set) can't
    // finish sign-in here, so start over with a fresh registration.
    const uris = this.data.client?.redirect_uris;
    if (Array.isArray(uris) && !uris.includes(redirectUrl)) this.data = {};
  }
  _save() {
    // Tokens are secrets: written to a git-ignored file, never logged.
    fs.writeFileSync(this.file, JSON.stringify(this.data), { mode: 0o600 });
  }
  get redirectUrl() {
    return this._redirectUrl;
  }
  get clientMetadata() {
    return {
      client_name: 'Swiggy Group Dine (prototype)',
      redirect_uris: [this._redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: 'mcp:tools',
    };
  }
  clientInformation() {
    return this.data.client;
  }
  saveClientInformation(info) {
    this.data.client = info;
    this._save();
  }
  tokens() {
    return this.data.tokens;
  }
  saveTokens(t) {
    this.data.tokens = t;
    this._save();
  }
  redirectToAuthorization(url) {
    this.pendingAuthUrl = url.toString();
  }
  saveCodeVerifier(v) {
    this.data.verifier = v;
    this._save();
  }
  codeVerifier() {
    return this.data.verifier;
  }
  invalidateCredentials(scope) {
    if (scope === 'all' || scope === 'tokens') delete this.data.tokens;
    if (scope === 'all' || scope === 'client') delete this.data.client;
    if (scope === 'all' || scope === 'verifier') delete this.data.verifier;
    this._save();
  }
  loggedIn() {
    return !!this.data.tokens?.access_token;
  }
  logout() {
    this.data = {};
    this._save();
  }
}
