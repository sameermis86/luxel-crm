#!/usr/bin/env bash
# Print ORDERS_SYNC_TOKEN from Vercel (via the session proxy's Vercel credential) for use in a pipe; never echo it to a log.
set -euo pipefail
cd "$(dirname "$0")/.."
P=$(python3 -c "import json;print(json.load(open('.vercel/project.json'))['projectId'])")
O=$(python3 -c "import json;print(json.load(open('.vercel/project.json'))['orgId'])")
ID=$(curl -s -H "Authorization: Bearer placeholdertoken" "https://api.vercel.com/v9/projects/$P/env?teamId=$O" | python3 -c "import sys,json;print(next(e['id'] for e in json.load(sys.stdin)['envs'] if e['key']=='ORDERS_SYNC_TOKEN' and 'production' in e['target']))")
curl -s -H "Authorization: Bearer placeholdertoken" "https://api.vercel.com/v1/projects/$P/env/$ID?teamId=$O&decrypt=true" | python3 -c "import sys,json;sys.stdout.write(json.load(sys.stdin)['value'])"
