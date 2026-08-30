# DSH Linux peer-lock GitHub Actions candidate

This directory is a local-only candidate for generating a complete strict-peer `package-lock.json` for `@deepseek-ai/dsh@0.1.1-rc.2` on GitHub-hosted Ubuntu.

## Locked contract

- Explicit `workflow_dispatch` only; no push, pull-request, schedule, `repository_dispatch`, or reusable-workflow trigger. A user with sufficient repository permission can explicitly dispatch it through the GitHub UI, CLI, or REST API.
- Top-level GitHub token permissions are `contents: read`; checkout does not persist credentials.
- Runner is `ubuntu-24.04`; the job stops unless the live environment proves Linux, x64, and glibc.
- Node is fixed to `24.14.1`; its bundled npm must be exactly `11.11.0` or the job stops. The complete bundled npm file tree is fingerprinted in provenance. Dependency resolution is fixed to `https://registry.npmjs.org/`.
- The root package has one exact dependency: `@deepseek-ai/dsh@0.1.1-rc.2`.
- Lock generation uses `--strict-peer-deps`, includes production, peer, and optional dependencies, omits dev dependencies, and never runs lifecycle scripts.
- `--legacy-peer-deps`, `--force`, overrides, non-official registries, secrets, caches, model calls, Feishu calls, server access, and deployment are excluded.
- Two fresh lockfiles are generated during one run and must be byte-identical before verification.
- The uploaded artifact is retained for one day and contains only six explicitly named regular files: the wrapper package, lock candidate, verifier result, provenance, normalized command template, and SHA-256 manifest.

## Local static validation

Run from this directory:

```powershell
node .\scripts\static-validate.mjs
```

This validates the local file set, hashes, explicit-dispatch and permission boundary, pinned action commits, fixed versions, registry and strict-peer flags, verifier constants, artifact policy, and lightweight YAML structure without downloading anything.

## Claim boundary

A local static PASS does not prove that GitHub accepts the workflow, that a hosted runner starts, that npm resolves the complete peer graph, that a package lock is produced, or that the candidate installs or runs. Even a future workflow PASS proves only a Linux x64 glibc virtual dependency-closure candidate. It does not install or start DSH, call a model, contact Feishu, modify the server, publish a release, or deploy anything.
