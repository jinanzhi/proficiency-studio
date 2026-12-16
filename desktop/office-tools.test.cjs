const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('fs'),path=require('path'),os=require('os');
const {runPython,getToolGuide,getToolDefinitions}=require('./tools.cjs');
const {requiredGuides}=require('./lib/tool-workflow.cjs');
test('each office format has an accessible dedicated workflow',()=>{
  const topics=getToolDefinitions().find(x=>x.function.name==='get_tool_guide').function.parameters.properties.topic.enum;
  for(const [module,topic] of Object.entries({docx:'docx',pptx:'pptx',openpyxl:'xlsx',reportlab:'pdf',pypdf:'pdf'})){
    assert.ok(topics.includes(topic));
    assert.deepEqual(requiredGuides('run_python',{code:'import '+module}),[topic]);
    const guide=getToolGuide(topic);
    assert.ok(guide.ok&&guide.api);
    assert.match(JSON.stringify(guide),/office_tasks|openpyxl/);
  }
  assert.ok(!getToolGuide('docx').design_guide);
});
test('office documents round trip with audit, formulas, styled runs and forms',async t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'office-test-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const python=path.resolve(__dirname,'../apps/python/tools/python.exe');
  if(fs.existsSync(python))process.env.PROFICIENCY_PYTHON=python;
  const r=await runPython(tmp,{code:String.raw`
from office_tasks import replace_text, pdf_copy, inspect_file
from docx import Document
from pptx import Presentation
from pptx.util import Inches
from openpyxl import Workbook
from reportlab.pdfgen.canvas import Canvas
from pypdf import PdfReader
d=Document()
p=d.add_paragraph()
p.add_run('季度报').bold=True
p.add_run('告 · 收入与成本分析')
d.save('a.docx')
assert replace_text('a.docx','b.docx','季度报告','年度报告')==1
assert Document('a.docx').paragraphs[0].text.startswith('季度')
p=Document('b.docx').paragraphs[0]
assert p.runs[0].bold and p.text=='年度报告 · 收入与成本分析'
d=Presentation()
s=d.slides.add_slide(d.slide_layouts[6])
s.shapes.add_textbox(*map(Inches,[1,1,6,1])).text='Before'
d.save('a.pptx')
assert replace_text('a.pptx','b.pptx','Before','After')==1
assert Presentation('b.pptx').slides[0].shapes[0].text=='After'
w=Workbook()
w.active.append([4,5,'=A1+B1'])
w.save('a.xlsx')
assert inspect_file('a.xlsx')['formulas']==1
c=Canvas('a.pdf')
c.drawString(60,750,'Sample')
c.acroForm.textfield(name='label',x=60,y=650,width=120,height=20)
c.showPage()
c.save()
assert pdf_copy(['a.pdf'],'b.pdf',{'label':'Alex'})==1
assert PdfReader('b.pdf').get_fields()['label']['/V']=='Alex'
assert pdf_copy(['a.pdf','b.pdf'],'merged.pdf')==2
try: pdf_copy(['a.pdf'],'b.pdf')
except FileExistsError: pass
else: raise AssertionError('overwritten')
`});
  assert.ok(r.ok,r.stderr);
  assert.equal(r.files.length,8);
  assert.match(r.stdout,/\[Office check\]/);
  assert.doesNotMatch(r.stdout,/"error"|incomplete/);
  assert.match(r.stdout,/merged\.pdf ✓ 2p/);
});
