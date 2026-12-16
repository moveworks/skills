# Moveworks developer plugins

Plugins for Claude Code and Codex that help you build on the Moveworks APIs. Your coding agent walks you
through the API, step by step, in your own environment.

| Plugin | What it does |
|---|---|
| [`evals`](plugins/evals/) | Evaluate your Moveworks agents with the [Eval API](https://docs.moveworks.com/api-reference/alpha-eval-api/overview): access, simulated or existing systems, tasks, runs, results you can act on, and checks you agree with |

## Install

### Claude Code

```
/plugin install evals --marketplace moveworks/skills
```

On Claude Code older than 2.1.275, add the marketplace first:

```
/plugin marketplace add moveworks/skills
/plugin install evals@moveworks-skills
```

### Codex

```
codex plugin marketplace add moveworks/skills
```

Then open the plugin browser in Codex, choose **Moveworks**, and install **evals**.

### Use it

Ask your agent: "Connect me to the Moveworks Eval API", then "I want to test my plugin."

### Updates

Fixes reach you when you refresh the marketplace:

- Claude Code: `/plugin marketplace update moveworks-skills`
- Codex: `codex plugin marketplace upgrade moveworks-skills`

## Requirements

`bash`, `curl`, `jq`, `openssl` and `python3`, plus access to the Moveworks API you're using. Each plugin's README lists what it needs.

## Support

See [SUPPORT.md](SUPPORT.md). Report security issues privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE.txt)
