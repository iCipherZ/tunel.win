# Why Tunel uses Apache-2.0

| | MIT | Apache-2.0 | AGPL-3.0 |
|---|---|---|---|
| Companies can self-host and modify freely | Yes | Yes | Yes, but must publish changes if users reach it over a network |
| Explicit patent grant | No | **Yes** | Yes |
| Can be embedded in closed-source products | Yes | Yes | No |
| Corporate legal teams approve quickly | Yes | **Yes (very common)** | Often blocked |
| Matches dependencies (frp, Caddy) | No | **Yes** | No |

Tunel is aimed at organisations that self-host it for demos and shared dev databases. Apache-2.0 gives them the least friction plus a patent grant, and it matches frp and Caddy.

Choose AGPL-3.0 instead only if you want hosted forks and SaaS rebrands to share their changes, and you accept that many companies will refuse to adopt it. Choose MIT if you want the shortest licence and do not care about the patent grant.

This is general information, not legal advice.
