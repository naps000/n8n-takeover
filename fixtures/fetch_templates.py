import json, os, urllib.request
H = {"User-Agent": "Mozilla/5.0 n8n-takeover-tests"}
get = lambda u: json.load(urllib.request.urlopen(urllib.request.Request(u, headers=H)))
out = os.path.join(os.path.dirname(__file__), "templates"); os.makedirs(out, exist_ok=True)
ids = [w["id"] for p in range(1, 5) for w in get(f"https://api.n8n.io/api/templates/search?rows=25&page={p}")["workflows"]]
for i in ids:
    w = get(f"https://api.n8n.io/api/templates/workflows/{i}")["workflow"]
    wf = w["workflow"]; wf["name"] = w["name"]; wf["id"] = str(i)
    json.dump(wf, open(os.path.join(out, f"{i}.json"), "w"))
print(len(ids), "templates")
