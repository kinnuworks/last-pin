#!/usr/bin/env bash
# Seeds the judge-image scene on the design harness (5188): lock 2 opened by test_kim,
# lock 3 live and narrowed by test accounts to a low counter.
set -eu
H=${H:-http://127.0.0.1:5188}
curl -s "$H/harness/reset?state=opened" > /dev/null
day=$(curl -s "$H/api/state" | python3 -c "import json,sys;print(json.load(sys.stdin)['view']['day'])")
lock=$(curl -s "$H/api/state" | python3 -c "import json,sys;print(json.load(sys.stdin)['view']['current'])")
code=$(curl -s "$H/harness/secret" | python3 -c "import json,sys;print(json.dumps(json.load(sys.stdin)['code']))")
curl -s -X POST "$H/api/guess?user=test_kim" -H 'content-type: application/json' \
  -d "{\"day\":\"$day\",\"lock\":$lock,\"guess\":$code,\"reqId\":\"scene-open\"}" > /dev/null
left=99999
for u in test_amy test_raj test_lee test_sam test_ana test_joe test_mo test_eve; do
  left=$(curl -s -X POST "$H/harness/guess-as/$u" | python3 -c "import json,sys;print(json.load(sys.stdin).get('left',0))")
  [ "$left" -le "${TARGET:-24}" ] && break
done
curl -s "$H/api/state" | python3 -c "import json,sys;v=json.load(sys.stdin)['view'];l=v['locks'][v['current']];print('lock',v['current']+1,'left',l['codesLeft'],'wall',l['wallCount'],'players',v['players'])"
