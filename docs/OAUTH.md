# How an assistant signs in

Claude and other MCP clients connect to the CRM with OAuth 2.1. A person signs in, sees what is asking, and agrees. The assistant then works as that person, in one workspace.

## The steps

1. The client calls `/mcp` with no token and gets a 401. Its `WWW-Authenticate` header points at `/.well-known/oauth-protected-resource`, which points at `/.well-known/oauth-authorization-server`.
2. It introduces itself at `/oauth/register` and gets a `client_id`. There is no client secret.
3. It opens `/oauth/authorize` in the browser. The person signs in if they need to, then sees the consent page.
4. If they agree, the browser goes back to the client with a code that works once, for ten minutes.
5. The client swaps the code at `/oauth/token` for an access token (one hour) and a refresh token (60 days).
6. When the access token runs out, it swaps the refresh token for a new pair. The old refresh token is then spent.
7. `/oauth/revoke` ends the connection from the client's side. Settings, AI access ends it from ours.

## The rules

| Rule | Where |
|---|---|
| A client may send people back only to `claude.ai`, `claude.com`, this computer (`localhost`, `127.0.0.1`), or a host in `OAUTH_EXTRA_REDIRECT_HOSTS` | `lib/oauth/redirect-uri.ts` |
| `http` is for this computer only, and an address cannot carry a name or password | `lib/oauth/redirect-uri.ts` |
| PKCE with S256 is required | `lib/oauth/authorize-request.ts` |
| `resource`, when sent, has to be this CRM | `lib/oauth/config.ts` |
| Codes and tokens are stored as SHA-256 hashes | `lib/oauth/tokens.ts` |
| A code or refresh token used a second time ends the whole connection. The same request again within ten seconds is a client that missed our answer, and is allowed | `lib/oauth/grants.ts` |
| Removing somebody from the team ends their connections | `lib/workspace/team.ts` |
| Changing a password ends that person's connections | `app/(auth)/actions.ts` |
| Every address has a limit for each caller | `lib/rate-limit.ts` |

Tokens issued before refresh tokens existed work until they expire, and never for more than 90 days from when they were issued.

The addresses in the metadata come from `APP_URL`. Set it to the address assistants use, or they will be sent somewhere else. Only when it is missing does the CRM go by the request.

## Trying it

`lib/oauth/oauth.test.ts` covers the rules. To go through it by hand, run the app, then add `http://localhost:3000/mcp` to an MCP client on the same computer.
