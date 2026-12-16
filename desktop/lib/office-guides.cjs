'use strict';
const guides={
 docx: "Word 新建用 from office_kit import Doc；d=Doc(); d.title('报告'); d.h1('结论'); d.p('正文'); d.table(['项','值'],[['A','1']]); d.save('报告.docx')。模板用 docx.Document(path)，先读 paragraphs、tables 和 sections。正文和表格跨格式片段替换用 office_tasks.replace_text(src,'修改版.docx',old,new)，返回次数。页眉、脚注、修订痕迹单独核对，避免整段覆盖。交付检查标题层级、分页和表格。",
 xlsx: "Excel 新建用 from office_kit import Book；b=Book(); b.add_sheet('明细',['项','金额'],[['A',10]]); b.save('账单.xlsx')。编辑用 openpyxl.load_workbook(src,data_only=False)，先读 sheetnames、合并区域、公式与单位。用单元格引用公式，区分输入、计算、结果。保留日期和百分比数值格式，检查总分相等、错误引用、筛选范围与列宽。openpyxl 不计算公式，用 Python 独立复算关键数值，需要缓存时在 Excel 或 LibreOffice 重算并另存。",
 pptx: "from office_kit import Deck；d=Deck(); d.cover(标题,副标题); d.kpi(标题,[(数值,标签,说明)]); d.two_col(标题,左题,左列表,右题,右列表); d.table(标题,表头,行); d.closing(结论); d.save('out.pptx')。每页一个结论，标题写洞察，数据配图。更多版式查 local_skills / ppt_design。修改用 pptx.Presentation(src)，先列出每页 shapes 的 name、文本和坐标。正文和表格替换用 office_tasks.replace_text(src,'新版.pptx',old,new)，检查替换次数、文字溢出和页数。母版、图表和讲者备注单独处理。",
 pdf: "PDF 用 from pypdf import PdfReader；r=PdfReader(src); print(len(r.pages),list(r.get_fields() or {}))。按页 extract_text()，无文字时先判断扫描件，需 OCR。from office_tasks import pdf_copy；合并 pdf_copy([a,b],'合并.pdf')，交互表单 pdf_copy([src],'填写.pdf',fields={'name':'Alex'})，字段名按原文件。新建用 reportlab.platypus.SimpleDocTemplate 和可嵌入的中文字体，核对页数、文字及表单值。"
};
function officeGuide(topic){
 const text=guides[topic];
 return {ok:true,format:topic,api:text,check:"输入用附件实际路径，另存到当前目录的新文件名。"};
}
module.exports={guides,officeGuide};
