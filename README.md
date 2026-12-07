# MinHub 2

MinHub 2 is a hub for three connected services:

- **MinChat** — real-time chat
- **MinTube** — video browsing
- **MinCommunity** — community posts and comments

## Live services

- Hub: https://minhub2.mintube.workers.dev/
- MinChat: https://cf-chat-app.mintube.workers.dev/
- MinTube: https://mintube-v2.mintube.workers.dev/
- MinCommunity: https://dogulsoon-inside.mintube.workers.dev/

## Repository layout

The `cloudflare/` directory contains snapshots of the Worker code currently deployed to Cloudflare. These are deployment artifacts, not necessarily the original unbundled development sources. MinTube's HTML asset is included alongside its Worker bundle.

## Security

Cloudflare secrets and environment-variable values are not stored in this repository. Configure bindings, D1 databases, Durable Objects, static assets, and secrets in the Cloudflare dashboard or through Wrangler before deploying. Never commit API tokens, passwords, session secrets, or private user data.

## Notes

This repository snapshot documents the currently deployed code. Test changes in a separate environment before replacing production Workers.
