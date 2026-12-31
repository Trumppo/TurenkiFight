# Secret files and `.gitignore`

The root `.gitignore` ignores common secret files by default, in every folder.

## Ignored

- Environment variable files: `.env`, `.env.*`, `*.env`, `*.env.*` (for example `secrets.env`, `local.env`, `local.env.bak`) and `.envrc`.
- Key files: `*.pem`, `*.key`, `*.ppk`, `id_rsa`, `id_ed25519`.

## Example templates

A template whose name ends in `.example` and follows one of these forms can be committed: `.env.example`, `.env.<name>.example`, `<name>.env.example`, `<name>.env.<more>.example`. Put placeholders only in them, never real values: the name is all Git checks.

Other suffixes such as `.sample` or `.template` are not excepted.

## What this does not do

- It does not stop anyone or anything with access to the machine from reading a file, including local tools and agents.
- It does not stop `git add -f`.
- It does not affect files Git already tracks, and it does not remove anything from history. A secret that was committed must be revoked and replaced.
- It matches names, not contents. Secrets under other names are not covered, for example `id_ecdsa`, custom key names such as `deploy_ed25519`, `*.pfx`, `*.p12` or `credentials.json`.
- Matching follows the clone's case sensitivity (`core.ignorecase`): on a case-sensitive file system `SERVER.PEM` is not matched.

## Side effect

The patterns also hide non-secret files with these names, such as a public certificate saved as `.pem` or a source file called `config.env.ts`. If such a file is needed, rename it or add a narrow `!path` exception and have it reviewed.

## Check a name

```sh
git check-ignore -v --no-index path/to/file
```

Exit code 0 with a pattern that does not start with `!` means the file is ignored. With `-v`, a matching `!` exception is also printed and also exits 0.
