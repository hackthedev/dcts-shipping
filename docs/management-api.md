# Management API

This document will explain how the DCTS management API works, how its session token is handled and which endpoints are currently available.

The management API is HTTP only. The web interface is a separate client and can be built however you want.

------

## How it works

The management API runs inside the main thread of `index.mjs`. It does not start its own DCTS worker and it does not contain another copy of the chat server.

`index.mjs` creates one `WorkerManager` for all DCTS instances and passes it to the management API. Server start, stop and restart requests are therefore handled by the same worker manager that starts the normal DCTS workers.

The same applies to Caddy. The management API receives one `CaddyManager`, which extends `@hackthedev/caddy-sdk` from `node_modules` without modifying the package. The SDK handles the marked Caddyfile sections, while the DCTS manager adds the generated route and the `caddy reload` call.

> [!NOTE]
> Each DCTS server gets its own Caddy section named *`dcts:server-<serverId>`*. The old shared section *`dcts:dcts`* is removed when the management API starts.

------

## Bundled web client

A small management client is included in the `public/management` folder and is served by every DCTS web server.

```text
http://127.0.0.1:<serverPort>/management/
```

Enter only the session token printed in the terminal. The browser talks to `/management/api` on the same origin and the DCTS worker forwards those requests to the loopback management API.

The token is stored in `sessionStorage`, so closing the browser tab removes access.

The bundled client covers server creation and settings, worker actions, member access and role assignments, Caddy routes and server deletion. Role permissions can be edited through the API, but the bundled client only assigns existing roles. All editable values use regular form controls; there are no raw JSON editors.

The server settings form intentionally exposes only the common per-server options: name, description, port, URL, limits and feature switches. More specialized API fields are not exposed as a raw settings payload.

------

## Starting the API

The API can only listen on localhost. Its port is assigned by the operating system through an ephemeral port (`port: 0`), and DCTS creates a new session token every time it starts. The assigned port can differ between starts, but it is not guaranteed to change.

Only the session token is printed into the terminal:

```text
Management API session token: <token>
```

The bundled web interface never needs the API port. It uses the same-origin proxy exposed by a running DCTS server.

Because the port and token are generated on startup, they are not stored inside `config.json` and they cannot be reused after a restart.

> [!TIP]
> Keep the terminal open until you have copied the token into the management interface. The token itself is never written into a file.

### IP whitelist

The API socket always stays on `127.0.0.1`. Remote clients access it through the `/management/api` proxy of a running DCTS server.

Allowed client IPs and CIDR ranges are stored globally in `config.json`:

```json
{
    "serverinfo": {
        "management": {
            "ipWhitelist": ["127.0.0.1", "::1"]
        }
    }
}
```

The same list can be edited in the management interface under Settings > Management access.

> [!WARNING]
> The proxy checks the actual client IP before forwarding a request. `127.0.0.1` and `::1` are always included so local management cannot lock itself out.

------

## Authentication

`GET /api/health` is the only endpoint that does not need the session token. Every request still has to pass the IP whitelist first.

```http
Authorization: Bearer <token>
```

The token belongs to the management API session. It is not a normal DCTS member token and it is not one of the administrator keys used by the chat client.

You can verify the token with:

```bash
curl -H "Authorization: Bearer <token>" http://127.0.0.1:<port>/api/session
```

------

## Management access

```text
GET /api/management
PATCH /api/management
```

The response always reports that the API itself is loopback-only and returns the normalized IP whitelist:

```json
{
    "loopbackOnly": true,
    "ipWhitelist": ["127.0.0.1", "::1"]
}
```

Update the whitelist with an array:

```json
{
    "ipWhitelist": ["127.0.0.1", "::1", "203.0.113.0/24"]
}
```

------

## Servers

```text
GET    /api/health
GET    /api/session
GET    /api/permissions
GET    /api/management
PATCH  /api/management

GET    /api/servers
POST   /api/servers
GET    /api/servers/:serverId
PATCH  /api/servers/:serverId
DELETE /api/servers/:serverId

GET    /api/servers/:serverId/status
POST   /api/servers/:serverId/start
POST   /api/servers/:serverId/stop
POST   /api/servers/:serverId/restart
```

Creating a server without an ID uses the next numeric server ID. If no port is provided, DCTS selects the lowest port at or above `2052` that is not assigned to another server in the shared database. This check does not detect unrelated local processes, so an explicitly checked port should be provided when another application may be using the selected one.

```json
{
    "name": "My second server",
    "url": "chat.example.com",
    "start": true
}
```

With `"start": false` the server and its default database rows are created, but no worker is started yet.

Server settings can be sent using the database field names or the setting names used by DCTS.

```json
{
    "name": "DCTS Community",
    "port": 2053,
    "url": "chat.example.com",
    "maxUploadStorageMb": 2048,
    "registration_enabled": true,
    "serverinfo.system.welcome.message": "<p>Welcome!</p>"
}
```

Nested moderation, contact and discovery settings are also supported:

```json
{
    "moderation.ip.blockTor": true,
    "moderation.ratelimit.actions.user_slowmode": 5,
    "instance.contact.email": "admin@example.com",
    "discovery.enabled": false
}
```

------

## Members

```text
GET    /api/servers/:serverId/members
GET    /api/servers/:serverId/members?includeSystem=true
GET    /api/servers/:serverId/members/:memberId
PATCH  /api/servers/:serverId/members/:memberId
DELETE /api/servers/:serverId/members/:memberId/public-key
POST   /api/servers/:serverId/members/:memberId/kick
POST   /api/servers/:serverId/members/:memberId/ban
DELETE /api/servers/:serverId/members/:memberId/ban
POST   /api/servers/:serverId/members/:memberId/timeout
DELETE /api/servers/:serverId/members/:memberId/timeout

GET    /api/servers/:serverId/members/:memberId/roles
PUT    /api/servers/:serverId/members/:memberId/roles
POST   /api/servers/:serverId/members/:memberId/roles/:roleId
DELETE /api/servers/:serverId/members/:memberId/roles/:roleId

DELETE /api/members/:memberId
```

Member accounts are global, while membership and role assignments are scoped to a DCTS server. The system account is excluded by default; use `?includeSystem=true` to include it. Newly created servers start with an empty member list.

Membership is inferred from the server-scoped `role_members` rows. Assigning a role to a global account through *`PUT /api/servers/:serverId/roles/:roleId/members`* therefore also associates that account with the server if it was not associated before.

Moderation applies only to the selected server. All three POST requests accept an optional `reason` of up to 500 characters.

- A kick disconnects the member's active sessions. They can reconnect immediately. An offline member returns HTTP 409.
- A ban disconnects the member and prevents rejoining until the ban is removed.
- A timeout blocks chat messages for the specified number of minutes. Send a body such as `{"minutes":10,"reason":"Spam"}`. The duration must be a whole number from 1 to 10080. Use DELETE to end a timeout early.

The member patch endpoint accepts the following fields:

- *`onboarding`*

Public keys are returned for the member detail view but are read-only. They can only be removed with the dedicated *`public-key`* endpoint, which stores `NULL` and resets `isVerifiedKey`. Member tokens and password hashes are never returned or changed through these endpoints.

Roles can be replaced with one request:

```json
{
    "roleIds": ["0", "1234"]
}
```

The default Member role *`0`* is always kept.

Deleting a member through *`DELETE /api/members/:memberId`* removes the global account, its role assignments, DM memberships, bans and mutes. This route should only be used after the interface clearly warned the user.

> [!IMPORTANT]
> The last assigned administrator of a server cannot be removed. The API also refuses to remove the administrator permission from the last role that grants it.

------

## Roles

```text
GET    /api/servers/:serverId/roles
POST   /api/servers/:serverId/roles
GET    /api/servers/:serverId/roles/:roleId
PATCH  /api/servers/:serverId/roles/:roleId
DELETE /api/servers/:serverId/roles/:roleId

GET    /api/servers/:serverId/roles/:roleId/members
PUT    /api/servers/:serverId/roles/:roleId/members
```

Role keys are not included in the normal role list. Create and update permissions with a permission object:

```json
{
    "name": "Moderator",
    "color": "#ff9900",
    "permissions": {
        "manageMessages": 1,
        "manageMembers": 1,
        "kickUsers": 1
    }
}
```

Built-in roles cannot be deleted. Roles carrying the *`administrator`* permission are also protected against deletion.

The bundled management client can assign these roles to members, but editing their permissions is currently an API-only feature.

------

## Caddy

```text
GET    /api/servers/:serverId/caddy
PUT    /api/servers/:serverId/caddy
DELETE /api/servers/:serverId/caddy
POST   /api/caddy/reload
```

Set or change the domain of one server:

```json
{
    "domain": "chat.example.com"
}
```

The generated route points to the port stored in the server row:

```text
chat.example.com {
    reverse_proxy 127.0.0.1:<server.port>
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "DENY"
        Referrer-Policy "strict-origin-when-cross-origin"
        -Server
    }
}
```

Changing the server `url` or `port` through `PATCH /api/servers/:serverId` updates its Caddy section as well. Deleting a server removes its section before the database rows are removed.

With `--skip-caddy`, route generation and Caddy reloads are disabled. The management endpoints still work, but report Caddy as unavailable.

> [!WARNING]
> Deleting a server is destructive. The worker is stopped, the Caddy section is removed, all server-scoped database rows are deleted, and the server-specific upload and emoji directories are removed. Global member accounts are not deleted.

------

## Responses and errors

Successful requests return normal JSON objects or arrays. A successful delete can return HTTP `204` without a body.

Errors use this structure:

```json
{
    "error": {
        "code": "last_administrator",
        "message": "At least one administrator must remain assigned"
    }
}
```

The *`code`* field is intended for the management interface. The *`message`* field can be shown to a human.
