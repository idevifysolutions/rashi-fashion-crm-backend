"""Flag changes to the three external forms without submitting any answers."""
import hashlib,json,re,urllib.request
from pathlib import Path
urls=["https://docs.google.com/forms/d/e/1FAIpQLSeGqxL1mzTpbSF2dIGXjstjAzXbppyZOL4BSpA4ISHWTfRlgQ/viewform","https://docs.google.com/forms/d/e/1FAIpQLSexANLzg3xTKQYC3jUNc8i7VFyP_1k6Mpfhs6bQVAi3znbA4w/viewform","https://docs.google.com/forms/d/e/1FAIpQLSfqoVUvNttLdEWOhm8rcH8mvQbWlR5aolnTVLf5f7crC7To-A/viewform"]
fields=[]
for url in urls:
 with urllib.request.urlopen(url,timeout=15) as response:
  html=response.read().decode()
 data=json.loads(re.search('FB_PUBLIC_LOAD_DATA_ = (.*?);</script>',html).group(1))[1]
 questions=[[r[1].strip(),r[3],r[4][0][2],[o[0] for o in r[4][0][1] or []]] for r in data[1]]
 signature=hashlib.sha256(json.dumps(questions,ensure_ascii=False).encode()).hexdigest()
 fields.append(dict(title=data[8],url=url,count=len(questions),signature=signature))
 print(data[8],len(questions))
reference=Path(__file__).with_name('forms.json')
assert json.loads(reference.read_text())==fields,'Review updated Google Form questions against the CRM'
