Public n8n templates used for the corpus test are not committed. To fetch your own copy:

```bash
python3 fixtures/fetch_templates.py   # writes fixtures/templates/*.json
npm test                              # the corpus test runs if that folder exists
```
