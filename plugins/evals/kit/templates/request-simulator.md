# Request: simulate a connector for Eval API runs

Send this to your Moveworks team when no simulator fits one of your agent's connectors.

**Organization:** <ORG>
**Agent (scoped agent) name and id:** <AGENT NAME>, <SCOPED AGENT ID>
**Connector name:** <CONNECTOR NAME>
**Real system (product and API):** <FOR EXAMPLE "an HR system's REST API v2">

## Actions the agent calls through it

| Action | Method | URL (path only is fine) | What it reads or changes |
|---|---|---|---|
| <ACTION NAME> | <GET/POST/...> | <PATH> | <ONE LINE> |

## A sample response for each action

Paste one realistic response body per action, with made-up data. It shows the shape the agent
expects back.

## Closest simulated system we tried

<APP AND PATH, AND WHAT DIFFERED, OR "NONE">

## What the evaluation should cover

<ONE OR TWO SENTENCES: THE TEST CASES YOU WANT TO RUN AGAINST IT>
