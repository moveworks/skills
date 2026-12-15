#!/usr/bin/env python3
"""Turn an Eval API report.json into one trace per conversation, as a JSON Lines file.

Usage: python3 traces.py report.json [-o traces.jsonl]

Each line is one conversation and holds everything the Eval API returned about it:

  run            the run id, title and when the report was made
  test_case      its id, the task file it came from, whether it ran, and its timings
  messages       the conversation as a chat transcript: user, assistant and tool messages in
                 order, with each tool call's arguments and result. Ready for tools that read
                 the common chat-message format.
  turns          the same conversation with full detail per turn: the tools the agent could
                 choose from, every tool call with its timestamps, status and connector, and
                 token counts when the API recorded them
  checks         every check, how it was marked, and each judge line with its verdict
  passed         true when every check passed

Nothing is added or inferred. A field the API did not return is left out. Standard library only.
"""

import argparse
import json
import sys
from pathlib import Path


def strip(value, prefix):
    return value.removeprefix(prefix) if isinstance(value, str) else value


def merged_calls(tool_calls):
    """The API lists a call once when it starts and again when it ends. Keep one record per call,
    in the order the calls started, with the fields of both."""
    order, by_id = [], {}
    for call in tool_calls or []:
        key = call.get('call_id') or id(call)
        if key not in by_id:
            order.append(key)
            by_id[key] = {}
        by_id[key].update({k: v for k, v in call.items() if v is not None})
    calls = []
    for key in order:
        c = by_id[key]
        tool = c.get('tool') or {}
        record = {
            'call_id': c.get('call_id'),
            'tool': tool.get('name'),
            'namespace': tool.get('namespace'),
            'arguments': c.get('arguments'),
            'result': c.get('output'),
            'error': c.get('error'),
            'status': strip(c.get('status'), 'TOOL_CALL_STATUS_'),
            'status_reason': strip(c.get('status_reason'), 'TOOL_CALL_STATUS_REASON_'),
            'requested_at': c.get('requested_at'),
            'dispatched_at': c.get('dispatched_at'),
            'completed_at': c.get('completed_at'),
            'connectors': [
                {'name': x.get('name'), 'mode': strip(x.get('mode'), 'CONNECTOR_MODE_')}
                for x in c.get('connectors') or []
            ] or None,
            'truncation': c.get('truncation'),
        }
        calls.append({k: v for k, v in record.items() if v is not None})
    return calls


def as_text(value):
    return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)


def call_steps(calls):
    """Group a turn's tool calls into the steps the agent took. Calls requested before the
    earlier ones finished were made together; a call requested after they finished is a new step,
    because the agent had their results by then."""
    steps, current, latest_end = [], [], ''
    for c in sorted(calls, key=lambda c: c.get('requested_at') or ''):
        started = c.get('requested_at') or ''
        if current and latest_end and started > latest_end:
            steps.append(current)
            current, latest_end = [], ''
        current.append(c)
        ended = c.get('completed_at') or ''
        latest_end = max(latest_end, ended) if ended else latest_end
    if current:
        steps.append(current)
    return steps


def chat_messages(turns):
    messages = []
    for turn in turns:
        if turn.get('user', {}).get('content'):
            messages.append({'role': 'user', 'content': turn['user']['content']})
        for calls in call_steps(turn['tool_calls']):
            messages.append({
                'role': 'assistant',
                'content': None,
                'tool_calls': [
                    {'id': c.get('call_id'), 'type': 'function',
                     'function': {'name': c.get('tool'), 'arguments': as_text(c.get('arguments', {}))}}
                    for c in calls
                ],
            })
            for c in calls:
                messages.append({
                    'role': 'tool',
                    'tool_call_id': c.get('call_id'),
                    'name': c.get('tool'),
                    'content': as_text(c['error'] if c.get('error') is not None else c.get('result', '')),
                })
        for message in turn['assistant_messages']:
            messages.append({'role': 'assistant', 'content': message})
    return messages


def check_record(g):
    record = {
        'name': g.get('name'),
        'type': strip(g.get('type'), 'GRADER_TYPE_'),
        'status': strip(g.get('status'), 'GRADER_STATUS_'),
        'score': g.get('score'),
        'error': g.get('error'),
    }
    if g.get('judge'):
        record['lines'] = g['judge'].get('assertions') or []
        for key, value in g['judge'].items():
            if key != 'assertions':
                record[f'judge_{key}'] = value
    if g.get('tool_sequence'):
        record['tool_sequence'] = g['tool_sequence']
    if g.get('deterministic'):
        record['data_check'] = g['deterministic']
    return {k: v for k, v in record.items() if v is not None}


def trace(report, task):
    turns = []
    for t in (task.get('conversation') or {}).get('turns') or []:
        trajectory = t.get('trajectory') or {}
        available = trajectory.get('available_tools') or {}
        assistant = t.get('assistant') or {}
        turn = {
            'index': t.get('index'),
            'user': t.get('user'),
            'tools_available': [x.get('name') for x in available.get('tools') or []] if available.get('recorded', True) else None,
            'tool_calls': merged_calls(trajectory.get('tool_calls')),
            'assistant_messages': [m.get('content') for m in assistant.get('messages') or []],
            'assistant_status': strip(assistant.get('status'), 'ASSISTANT_TURN_STATUS_'),
            'assistant_completed_at': assistant.get('completed_at'),
            'response_id': assistant.get('response_id'),
            'usage': t.get('usage') or trajectory.get('usage') or assistant.get('usage'),
            'error': t.get('error'),
        }
        turns.append({k: v for k, v in turn.items() if v is not None})
    checks = [check_record(g) for g in task.get('graders') or []]
    return {
        'run': {'id': report.get('eval_run_id'), 'title': report.get('title'), 'report_generated_at': report.get('generated_at')},
        'test_case': {k: v for k, v in {
            'id': task.get('task_id'),
            'file': task.get('file'),
            'index': task.get('index'),
            'status': strip(task.get('status'), 'TASK_STATUS_'),
            'error': task.get('error'),
            'conversation_id': (task.get('conversation') or {}).get('conversation_id'),
            'metrics': task.get('metrics'),
        }.items() if v is not None},
        'passed': bool(checks) and all(c.get('status') == 'PASSED' for c in checks),
        'messages': chat_messages(turns),
        'turns': turns,
        'checks': checks,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('report')
    parser.add_argument('-o', '--out')
    args = parser.parse_args()
    report = json.loads(Path(args.report).read_text())
    out = Path(args.out) if args.out else Path(args.report).with_name('traces.jsonl')
    traces = [trace(report, task) for task in report.get('tasks') or []]
    with out.open('w') as f:
        for t in traces:
            f.write(json.dumps(t, ensure_ascii=False) + '\n')
    calls = sum(len(turn['tool_calls']) for t in traces for turn in t['turns'])
    has = lambda key: any(key in turn for t in traces for turn in t['turns'])
    print(f'wrote {out}: {len(traces)} conversations, {sum(len(t["turns"]) for t in traces)} turns, {calls} tool calls')
    print('recorded by the API for this run:')
    print(f'  tools the agent could choose from: {"yes" if has("tools_available") else "no"}')
    print(f'  token counts: {"yes" if has("usage") else "no"}')
    print(f'  where each tool call went (simulator or real): {"yes" if any("connectors" in c for t in traces for turn in t["turns"] for c in turn["tool_calls"]) else "no"}')
    print('not returned by the Eval API: the model name, the system prompt, tool descriptions and')
    print('input formats, and the model\'s reasoning between calls.')


if __name__ == '__main__':
    sys.exit(main())
