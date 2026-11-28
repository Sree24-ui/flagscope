# Flagsmith CLI notes (v2.0.0, verified against Flagsmith 2.295.2)

Everything the skill does to Flagsmith goes through `flagsmith`. Always pass `--jq` to keep output small; `--json` is implied by `--jq`.

```bash
flagsmith auth status                                   # who am I (does NOT validate the key against the server)
flagsmith api api/v1/environments/<sdk-key>/ --jq '{name,project}'
flagsmith api api/v1/environments/<sdk-key>/experiments/ --jq '[(.results//.)[]|{id,name,status,flag:.feature.name}]'
flagsmith api api/v1/environments/<sdk-key>/experiment-metrics/ --jq '[(.results//.)[]|.definition.event]'
flagsmith api api/v1/environments/<sdk-key>/warehouse-connections/ --jq '[.[]|{id,status}]'
flagsmith -p <project> -e <sdk-key> feature variant list <flag> --jq '[.[]|{id,value,weight,key}]'
flagsmith -p <project> -e <sdk-key> evaluate --identity <id> --json   # {flags:{<name>:{name,enabled,value,reason}}}; no variant name field, so filter in code, never inside a jq string built from data
```

## Authentication
- Cloud: `flagsmith login` (browser OAuth). Self-hosted: a **Master API key** in `FLAGSMITH_API_KEY_<host>`, host written with `.` and `:` as `_` (`127.0.0.1:8000` -> `FLAGSMITH_API_KEY_127_0_0_1_8000`) plus `FLAGSMITH_API_URL`.
- The plain `FLAGSMITH_API_KEY` is intentionally ignored for non-Cloud hosts (host-scoped credentials). Legacy user tokens are rejected.
- The CLI can print `Error: ...` on stderr and still exit 0, so the scripts treat both as failure.

## Known server/CLI incompatibility (found while building this skill)
`flagsmith feature variant update <flag> <variant> --key <name>` sends `PATCH .../mv-options/<id>/`. On Flagsmith 2.295.2 that returns HTTP 500 (`KeyError: 'feature'`). `PUT` with the full option works, so the skill uses:
```bash
flagsmith api api/v1/projects/<p>/features/<f>/mv-options/<o>/ -X PUT -F feature=<f> -F type=unicode -F string_value=<value> -F key=<name> -F default_percentage_allocation=<weight>
```
`weight` is sent back unchanged so the traffic split is untouched. If a later server fixes PATCH, `feature variant update --key` becomes the simpler option.

## Experiments are not CLI-native (v2.0.0)
There are no `experiment` commands; `flagsmith api` reaches the experimentation endpoints with the CLI's credentials. These endpoints are beta and may change.
