"""Builds examples/inherited-lumberyard.json: a FICTIONAL n8n instance export used for the demo.
Every name, email, ID and key in it is made up."""
import json, itertools
_id = itertools.count(1)
def node(name, type_, params=None, x=0, creds=None, **extra):
    n = {"id": f"node-{next(_id)}", "name": name, "type": type_, "typeVersion": 1, "position": [x, 0], "parameters": params or {}}
    if creds: n["credentials"] = creds
    n.update(extra); return n
def chain(*names):
    conns = {}
    for a, b in zip(names, names[1:]):
        conns.setdefault(a, {"main": [[]]})["main"][0].append({"node": b, "type": "main", "index": 0})
    return conns
GMAIL = {"gmailOAuth2": {"id": "cr01", "name": "Gmail - mike@oldagency.example"}}
SHEETS = {"googleSheetsOAuth2Api": {"id": "cr02", "name": "Google Sheets - mike@oldagency.example"}}
SLACK = {"slackApi": {"id": "cr03", "name": "Slack bot (yard-ops)"}}
GEMINI = {"googlePalmApi": {"id": "cr04", "name": "Gemini - personal key (mike)"}}
TWILIO = {"twilioApi": {"id": "cr05", "name": "Twilio main"}}
QBO = {"quickBooksOAuth2Api": {"id": "cr06", "name": "QuickBooks - office@yard"}}

wfs = []
# 1. PO intake (the good-ish one)
n = [node("Gmail Trigger", "n8n-nodes-base.gmailTrigger", {"filters": {"labelIds": ["Label_PO"]}, "pollTimes": {"item": [{"mode": "everyX", "value": 5, "unit": "minutes"}]}}, creds=GMAIL),
     node("Extract PO (Gemini)", "@n8n/n8n-nodes-langchain.googleGemini", {"modelId": {"__rl": True, "value": "models/gemini-2.5-flash", "mode": "list"}}, creds=GEMINI),
     node("Only real POs", "n8n-nodes-base.filter", {}),
     node("Append to POs sheet", "n8n-nodes-base.googleSheets", {"operation": "append", "documentId": {"__rl": True, "value": "1AbCfakeSheetId", "mode": "id", "cachedResultName": "Open POs 2026"}, "sheetName": {"__rl": True, "value": "gid=0", "mode": "list", "cachedResultName": "Documents"}}, creds=SHEETS),
     node("Note", "n8n-nodes-base.stickyNote", {"content": "## PO intake\nLabel incoming POs `PO` in Gmail. Lines go to the Lines tab (TODO)."})]
wfs.append({"id": "wf01", "name": "PO intake: Gmail → Sheets", "active": True, "nodes": n, "connections": chain("Gmail Trigger", "Extract PO (Gemini)", "Only real POs", "Append to POs sheet"), "settings": {"errorWorkflow": "wf06", "timezone": "America/Chicago"}, "tags": [{"name": "orders"}]})
# 2. Quote request webhook
n = [node("Quote form webhook", "n8n-nodes-base.webhook", {"httpMethod": "POST", "path": "quote-request"}),
     node("Post to #quotes", "n8n-nodes-base.slack", {"operation": "post", "channelId": {"__rl": True, "value": "C0FAKE", "mode": "list", "cachedResultName": "#quotes"}}, creds=SLACK),
     node("Log quote", "n8n-nodes-base.googleSheets", {"operation": "append", "documentId": {"__rl": True, "value": "1QfakeQuotes", "mode": "id", "cachedResultName": "Quote log"}}, creds=SHEETS, onError="continueRegularOutput")]
wfs.append({"id": "wf02", "name": "Website quote requests → Slack", "active": True, "nodes": n, "connections": chain("Quote form webhook", "Post to #quotes", "Log quote"), "settings": {}})
# 3. Overdue invoice reminders
n = [node("Every weekday 7am", "n8n-nodes-base.scheduleTrigger", {"rule": {"interval": [{"field": "cronExpression", "expression": "0 7 * * 1-5"}]}}),
     node("Overdue invoices", "n8n-nodes-base.quickbooks", {"resource": "invoice", "operation": "getAll"}, creds=QBO),
     node("More than 30 days?", "n8n-nodes-base.if", {}),
     node("Send reminder", "n8n-nodes-base.gmail", {"operation": "send", "sendTo": "={{ $json.BillEmail.Address }}"}, creds=GMAIL),
     node("Mark reminded", "n8n-nodes-base.httpRequest", {"method": "POST", "url": "https://hooks.yard-crm.example/api/reminded", "sendHeaders": True, "headerParameters": {"parameters": [{"name": "Authorization", "value": "Bearer sk-proj-DEMOnotArealKEY0000000000000000000000"}]}, "options": {}})]
wfs.append({"id": "wf03", "name": "Overdue invoice reminders", "active": True, "nodes": n, "connections": chain("Every weekday 7am", "Overdue invoices", "More than 30 days?", "Send reminder", "Mark reminded"), "settings": {"timezone": "America/Chicago"}})
# 4. Delivery SMS
n = [node("Daily 5:30am", "n8n-nodes-base.scheduleTrigger", {"rule": {"interval": [{"triggerAtHour": 5, "triggerAtMinute": 30}]}}),
     node("Today's deliveries", "n8n-nodes-base.googleSheets", {"operation": "read", "documentId": {"__rl": True, "value": "1DfakeDeliveries", "mode": "id", "cachedResultName": "Delivery board"}}, creds=SHEETS, alwaysOutputData=True),
     node("Text the customer", "n8n-nodes-base.twilio", {"operation": "send", "to": "={{ $json.phone }}"}, creds=TWILIO)]
wfs.append({"id": "wf04", "name": "Delivery-day SMS to customers", "active": True, "nodes": n, "connections": chain("Daily 5:30am", "Today's deliveries", "Text the customer"), "settings": {}})
# 5. AI inbox triage agent
n = [node("Gmail Trigger", "n8n-nodes-base.gmailTrigger", {"pollTimes": {"item": [{"mode": "everyMinute"}]}}, creds=GMAIL),
     node("Triage agent", "@n8n/n8n-nodes-langchain.agent", {"text": "={{ $json.snippet }}"}),
     node("Gemini Chat Model", "@n8n/n8n-nodes-langchain.lmChatGoogleGemini", {"modelName": "models/gemini-2.5-flash"}, creds=GEMINI),
     node("Look up order", "n8n-nodes-base.googleSheetsTool", {"operation": "read"}, creds=SHEETS),
     node("Draft reply", "n8n-nodes-base.gmail", {"operation": "reply"}, creds=GMAIL),
     node("Call pricing sub-flow", "n8n-nodes-base.executeWorkflow", {"workflowId": {"__rl": True, "value": "wf99", "mode": "list", "cachedResultName": "Price lookup (old)"}}, disabled=True)]
c = chain("Gmail Trigger", "Triage agent", "Draft reply")
c["Gemini Chat Model"] = {"ai_languageModel": [[{"node": "Triage agent", "type": "ai_languageModel", "index": 0}]]}
c["Look up order"] = {"ai_tool": [[{"node": "Triage agent", "type": "ai_tool", "index": 0}]]}
wfs.append({"id": "wf05", "name": "AI inbox triage (drafts replies)", "active": False, "nodes": n, "connections": c, "settings": {}, "pinData": {"Gmail Trigger": [{"json": {"from": "customer@example.com", "snippet": "where is my order"}}]}})
# 6. Error handler
n = [node("Error Trigger", "n8n-nodes-base.errorTrigger", {}),
     node("Alert #ops", "n8n-nodes-base.slack", {"operation": "post", "channelId": {"__rl": True, "value": "C0OPS", "mode": "list", "cachedResultName": "#ops-alerts"}}, creds=SLACK)]
wfs.append({"id": "wf06", "name": "Error handler → Slack", "active": True, "nodes": n, "connections": chain("Error Trigger", "Alert #ops"), "settings": {}})
# 7. Weekly stock report
n = [node("Mondays 6am", "n8n-nodes-base.scheduleTrigger", {"rule": {"interval": [{"field": "weeks", "triggerAtDay": [1], "triggerAtHour": 6}]}}),
     node("Fetch stock levels", "n8n-nodes-base.httpRequest", {"url": "https://erp.yard.example/api/stock", "options": {"timeout": 20000}}, retryOnFail=True),
     node("Summarise", "n8n-nodes-base.code", {"jsCode": "return items;"}),
     node("Email the owner", "n8n-nodes-base.emailSend", {"toEmail": "owner@yard.example"}, creds={"smtp": {"id": "cr07", "name": "SMTP office"}})]
wfs.append({"id": "wf07", "name": "Weekly stock report", "active": True, "nodes": n, "connections": chain("Mondays 6am", "Fetch stock levels", "Summarise", "Email the owner"), "settings": {"errorWorkflow": "wf06"}})
json.dump(wfs, open("examples/inherited-lumberyard.json", "w"), indent=1)
print(len(wfs), "workflows")
