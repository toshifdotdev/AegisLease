# Workspace and account lifecycle

Browser sessions span workspaces. Leaving removes membership, invalidates personal, service and proxy tokens in that workspace, and ends live audit access. Other workspaces remain available. Existing database leases follow their own revocation and expiry workflow.

Workspace deletion requires an owner signed in interactively. Confirm with a password, a current authenticator code or an unused recovery code. SSO-only users without a password must enroll and confirm an authenticator in **Sign-in & SSO**, then use a code. A successful deletion consumes a recovery code. A blocked attempt does not.

Resolve active or unconfirmed leases, disconnect external databases, revoke connectors (including pending enrollment) and end paid subscriptions, including payment retries. The built-in sandbox is removed with its project. The workspace delete transaction clears the live KEK envelope, removes the workspace and its audit chain, and appends ORG_DELETED to the platform chain. This cannot erase previous backups, exported values or keys already in use. Storage cleanup for logos is best effort.

Project deletion preserves signed project IDs in workspace audit history. A project with pending access requests also requires review before deletion.

## Personal data

Account export and deletion require an interactive session. Export includes audit activity attributed to this email since account creation. Raw audit metadata, hashed credentials, secret values and key material are excluded. Deletion uses the same confirmation options as workspace deletion. First transfer or delete every workspace where you are the last active owner. Deletion removes the account, personal overrides and sessions. Previous audit actors remain unchanged to preserve verification. Profile image cleanup is best effort.
