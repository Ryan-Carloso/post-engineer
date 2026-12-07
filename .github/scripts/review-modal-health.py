#!/usr/bin/env python3
"""Return 0 when the Modal OpenAI-compatible endpoint responds to GET /v1/models."""
from __future__ import annotations

import os
import sys
import urllib.error
import urllib.request


def main() -> int:
    url = os.environ.get("MODAL_LLM_URL", "").rstrip("/")
    key = os.environ.get("MODAL_LLM_API_KEY", "")
    if not url or not key:
        print("modal health: MODAL_LLM_URL and MODAL_LLM_API_KEY must both be set", file=sys.stderr)
        return 1
    request = urllib.request.Request(
        f"{url}/v1/models",
        headers={"Authorization": f"Bearer {key}"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            if 200 <= response.status < 300:
                print("modal health: ok")
                return 0
            print(f"modal health: unexpected status {response.status}", file=sys.stderr)
            return 1
    except urllib.error.HTTPError as error:
        body = error.read().decode("utf-8", errors="replace")[:500]
        print(f"modal health: HTTP {error.code}: {body}", file=sys.stderr)
        return 1
    except urllib.error.URLError as error:
        print(f"modal health: {error.reason}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())