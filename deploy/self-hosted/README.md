# Legacy self-hosted deployment

The [GCP deployment](../gcp/README.md) handles hosted releases. The shared release toolkit does not call the homelab webhook. Keep the existing protections and credentials on `self-hosted-testing` isolated from Development and Release.

## Webhook contract

The private service accepts the following request without a body or deployment overrides.

```http
POST /deploy/calibratehealth
Authorization: Bearer <Calibrate-specific deployment token>
```

The homelab maps `calibratehealth` to its locally configured Compose project and `app` service, pulls the configured
`latest` image, upgrades only that service, and waits for Docker health. Success returns HTTP **200** and the following response.

```json
{"service":"calibratehealth","status":"succeeded","healthy":true}
```

| Secret | Value |
| --- | --- |
| `DEPLOY_WG_ENDPOINT` | Reachable VPN hostname/IPv4 and UDP port, e.g. `vpn.example.com:51820` |
| `DEPLOY_WG_PRIVATE_KEY` | Existing Calibrate runner peer's WireGuard private key |
| `DEPLOY_TOKEN` | Calibrate-specific token from darkmachines (43-128 base64url characters) |

| Variable | Value |
| --- | --- |
| `DEPLOY_HOST` | Private IPv4 serving the deployment HTTPS endpoint through WireGuard |
| `DEPLOY_URL` | Full endpoint: `https://deployer.darkmachines.net/deploy/calibratehealth` |
| `DEPLOY_WG_ADDRESS` | Existing runner peer's IPv4 address, without CIDR suffix |
| `DEPLOY_WG_PUBLIC_KEY` | WireGuard server's public key |

A timeout can leave the homelab operation running. Check service health and the deployer logs before retrying.
