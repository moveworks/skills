#!/usr/bin/env python3
"""Looks up the Moveworks simulators that can stand in for a real system during an eval.

Everything comes from public pages: the simulator catalog, and each simulator's own description of
the paths it serves. Standard library only.

usage:
  simulators.py apps [--grep WORD]                  every simulator and the collections it reads
  simulators.py paths <app> [--grep WORD]           the paths one simulator serves
  simulators.py check-url <eval_URL><path> [--method M]   does a simulator serve this exact address?
  simulators.py fields <app> [--grep WORD]          the field names of each kind of record it holds
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.error
import urllib.request
from typing import Any

PS_BASE = 'https://marketplace.moveworks.com/api/purple-suite'
CATALOG_URL = f'{PS_BASE}/instances/systems'
APP_URL_RE = re.compile(rf'^{re.escape(PS_BASE)}/([a-z0-9-]+)(/[^?#]*)?$')
HTTP_METHODS = ('get', 'post', 'put', 'patch', 'delete')

def fail(message: str) -> None:
    sys.exit(f'error: {message}')


def fetch_json(url: str) -> Any:
    try:
        with urllib.request.urlopen(url, timeout=30) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        fail(f'GET {url} answered {exc.code}')
    # OSError covers URLError and, on Python 3.9, socket.timeout (not yet an alias of TimeoutError).
    except OSError as exc:
        fail(f'GET {url} failed: {exc}')
    except ValueError:
        fail(f'GET {url} did not return JSON (a proxy or error page?)')


_fetched: dict[str, Any] = {}


def fetch_once(url: str) -> Any:
    if url not in _fetched:
        _fetched[url] = fetch_json(url)
    return _fetched[url]


def catalog() -> dict[str, list[dict[str, str]]]:
    return {s['id']: s['collections'] for s in fetch_once(CATALOG_URL)['systems']}


def openapi(app: str) -> dict[str, Any]:
    return fetch_once(f'{PS_BASE}/{app}/openapi.json')


def path_regex(template: str) -> re.Pattern[str]:
    return re.compile('^' + re.sub(r'\\\{[^}]+\\\}', '[^/]+', re.escape(template)) + '/?$')


def find_path(spec: dict[str, Any], path: str) -> str | None:
    paths = spec.get('paths', {})
    if path in paths:
        return path
    return next((t for t in paths if path_regex(t).match(path)), None)


def methods(ops: dict[str, Any]) -> str:
    return ', '.join(m.upper() for m in HTTP_METHODS if m in ops)


def cmd_apps(args: argparse.Namespace) -> None:
    for app, collections in sorted(catalog().items()):
        names = ', '.join(c['name'] for c in collections)
        if args.grep and args.grep.lower() not in f'{app} {names}'.lower():
            continue
        print(f'{app}: {names}')


def cmd_paths(args: argparse.Namespace) -> None:
    spec = openapi(args.app)
    print(f'# {spec.get("info", {}).get("title", args.app)}  base: {PS_BASE}/{args.app}')
    for path, ops in spec.get('paths', {}).items():
        for method in HTTP_METHODS:
            if method not in ops:
                continue
            line = f'{method.upper():6} {path}  {ops[method].get("summary", "")}'
            if not args.grep or args.grep.lower() in line.lower():
                print(line)


def check_url(eval_url: str, method: str | None) -> tuple[bool, str]:
    match = APP_URL_RE.match(eval_url)
    if not match:
        return False, f'{eval_url} is not a {PS_BASE}/<app>/<path> URL'
    app, path = match.group(1), match.group(2) or '/'
    if app not in catalog():
        return False, f'no simulator named {app!r}; see simulators.py apps'
    if not path.strip('/'):
        return True, (
            f'{app} is a simulator, but this address has no path after it, so no path was checked. '
            f'Add the path the action calls, or compare the paths yourself: simulators.py paths {app}'
        )
    template = find_path(openapi(app), path)
    if not template:
        return False, f'{app} serves no path matching {path}; see simulators.py paths {app}'
    ops = openapi(app)['paths'][template]
    if method and method.lower() not in ops:
        return False, f'{app} {template} serves {methods(ops)}, not {method.upper()}'
    return True, f'{app} serves {template} ({methods(ops)})'


def cmd_check_url(args: argparse.Namespace) -> None:
    ok, message = check_url(args.eval_url, args.method)
    print(('ok: ' if ok else 'no: ') + message)
    sys.exit(0 if ok else 1)


def cmd_fields(args: argparse.Namespace) -> None:
    schemas = (openapi(args.app).get('components') or {}).get('schemas') or {}
    shown = 0
    for name, schema in schemas.items():
        props = schema.get('properties') or {}
        if not props or (args.grep and args.grep.lower() not in name.lower()):
            continue
        required = set(schema.get('required') or [])
        print(f'{name}: ' + ', '.join(f'{p}*' if p in required else p for p in props))
        shown += 1
    if not shown:
        fail(f'{args.app} lists no record with fields' + (f' matching {args.grep}' if args.grep else ''))
    print('(* marks a field the simulator requires)')


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    sub = parser.add_subparsers(dest='command', required=True)
    p = sub.add_parser('apps')
    p.add_argument('--grep')
    p.set_defaults(func=cmd_apps)
    p = sub.add_parser('paths')
    p.add_argument('app')
    p.add_argument('--grep')
    p.set_defaults(func=cmd_paths)
    p = sub.add_parser('fields')
    p.add_argument('app')
    p.add_argument('--grep')
    p.set_defaults(func=cmd_fields)
    p = sub.add_parser('check-url')
    p.add_argument('eval_url')
    p.add_argument('--method')
    p.set_defaults(func=cmd_check_url)
    args = parser.parse_args()
    args.func(args)


if __name__ == '__main__':
    main()
