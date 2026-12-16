---
name: setup
description: Confirm that someone can reach the Moveworks Eval API, starting from a credential or access token they already hold. Use when someone asks to "check my eval access", "connect me to the Eval API", "set up evals", "my token is not working", or starts eval work with nothing set up. It never creates a credential.
---

# Setup

Ends when `eval.sh connect` prints "Connected as". Read `<KIT>/reference/basics.md` first.

## Procedure

```bash
bash <KIT>/eval.sh connect
```

It finds the data center, gets a token and checks access. Never ask the user which data center
they are in: the command tries each one, and they rarely know.

```
What did connect print?
├── "Connected as ..."            → tell the user they are connected and as whom. Repeat the line
│                                   about systems staying connected or being switched off. Stop.
├── "nothing to connect with yet" → ask: "Do you have a credential for your Moveworks org, or an
│                                   access token?"
│   ├── A credential → ask for these four, one per message, in this order:
│   │     1. the path to the key file (never its contents)
│   │     2. the Issuer
│   │     3. the Audience
│   │     4. their email in that org, then their full name
│   │   Then:  token.sh use-key <path>
│   │          token.sh configure "<issuer>" "<audience>" "<email>" "<name>"
│   │          eval.sh connect
│   ├── A token only → tell them to save it themselves at ~/.moveworks/eval_api/token. Ask for
│   │   their email and full name. Then:  token.sh identify "<email>" "<name>"   and   eval.sh connect
│   │   Tell them it lasts about an hour and cannot renew, so a long run will need a new one.
│   └── Neither → do not improvise one. Write moveworks-evals/access-request.md for them to
│       forward to their org's Moveworks admin (contents below). Stop.
└── Anything else → find the row in the table below. Say what is wrong and who fixes it.
```

Issuer and Audience are not secrets. The key file is. That is why you ask for its path only.

## When it does not connect

| Message contains | Cause | Who fixes it |
|---|---|---|
| no published credential | Issuer or Audience differs by a character, or the credential was saved and never published | User rechecks both. Admin publishes. |
| key file does not belong | Wrong key file for this credential | User |
| not a user in this org | The email is not on a user record in this org | User gives the email shown for them in Moveworks Setup |
| 403 and "Conversations API" | The user is not on the org's Conversations API bot | Admin. Takes up to a few hours to apply. |
| 403, other | The user lacks view access to Tool Studio (shown as Creator Studio in Moveworks Setup) | Admin |
| 404 | The Eval API is not turned on for the org | Their Moveworks team |
| no Moveworks data center accepted | The credential is wrong in a way the lines above it name, or the network blocks Moveworks | User, then their IT team |

For anything an admin fixes, give the user one sentence to forward.

## The access request

A credential is created by someone with admin access to the org. Moveworks documents how:
https://docs.moveworks.com/api-reference/conversations-api/set-up-service-to-service-authentication

`access-request.md` asks the admin for exactly this, with the user's email filled in:

- Turn on the Eval API and the Files API for the org (through the Moveworks team).
- Put this user on the org's Conversations API bot.
- Give this user view access to Tool Studio.
- Create and publish a JWT OAuth credential with Identifier Type Email and Identifier Claim `sub`,
  and send back three things: the private key file, the Issuer, and the Audience.
